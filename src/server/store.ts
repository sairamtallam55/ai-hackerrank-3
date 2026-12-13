import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentEvent,
  AuditRecord,
  BatchJob,
  CampaignSummary,
  CaseDecision,
  ConditionEntry,
  DatasetNamespace,
  EvaluationResult,
  EvidenceRecord,
  IngestionReport,
  MarketingRequest,
  UserRole,
} from '../shared/types.ts';

export interface StoredUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  passwordSalt: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface ChunkedUploadSession {
  uploadId: string;
  fileName: string;
  mimeType: string;
  totalChunks: number;
  receivedChunks: number[];
  namespace: DatasetNamespace;
  uploadKind: 'marketing_csv' | 'problem_statement' | 'evidence';
  relatedCampaignIds: string[];
  relatedCaseIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface NamespaceData {
  ingestionReport: IngestionReport | null;
  requests: MarketingRequest[];
  problemStatement: { fileName: string; content: string; uploadedAt: string } | null;
  evidence: EvidenceRecord[];
  conditions: ConditionEntry[];
  decisions: Record<string, CaseDecision>;
  agentEvents: Record<string, AgentEvent[]>; // keyed by case_id
  evaluations: Record<string, EvaluationResult>;
  batchJobs: BatchJob[];
}

export interface PersistentStoreState {
  version: number;
  users: StoredUser[];
  namespaces: Record<DatasetNamespace, NamespaceData>;
  auditRecords: AuditRecord[];
  idempotencyCache: Record<string, { statusCode: number; body: unknown; createdAt: string }>;
  chunkSessions: Record<string, ChunkedUploadSession>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'campaigniq_store.json');
const CHUNKS_DIR = path.resolve(DATA_DIR, 'chunks');

function createEmptyNamespace(): NamespaceData {
  return {
    ingestionReport: null,
    requests: [],
    problemStatement: null,
    evidence: [],
    conditions: [],
    decisions: {},
    agentEvents: {},
    evaluations: {},
    batchJobs: [],
  };
}

function createInitialState(): PersistentStoreState {
  return {
    version: 1,
    users: [],
    namespaces: {
      official: createEmptyNamespace(),
      dev_fixture: createEmptyNamespace(),
    },
    auditRecords: [],
    idempotencyCache: {},
    chunkSessions: {},
  };
}

class AtomicPersistentStore {
  private state: PersistentStoreState;

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(CHUNKS_DIR, { recursive: true });
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistentStoreState {
    try {
      if (!fs.existsSync(STORE_PATH)) {
        return createInitialState();
      }
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistentStoreState>;
      const base = createInitialState();
      return {
        version: parsed.version ?? 1,
        users: Array.isArray(parsed.users) ? parsed.users : [],
        namespaces: {
          official: { ...base.namespaces.official, ...(parsed.namespaces?.official ?? {}) },
          dev_fixture: { ...base.namespaces.dev_fixture, ...(parsed.namespaces?.dev_fixture ?? {}) },
        },
        auditRecords: Array.isArray(parsed.auditRecords) ? parsed.auditRecords : [],
        idempotencyCache: parsed.idempotencyCache ?? {},
        chunkSessions: parsed.chunkSessions ?? {},
      };
    } catch {
      // Preserve corrupted file backup instead of silently overwriting
      if (fs.existsSync(STORE_PATH)) {
        const backupPath = `${STORE_PATH}.corrupt.${Date.now()}.bak`;
        try {
          fs.copyFileSync(STORE_PATH, backupPath);
        } catch {
          // ignore
        }
      }
      return createInitialState();
    }
  }

  /**
   * Atomic write-to-temp-then-rename so crashes or battery loss mid-save
   * never leave a partially written or corrupted store file.
   */
  public persistAtomic(): void {
    const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
    const serialized = JSON.stringify(this.state, null, 2);
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, STORE_PATH);
  }

  public getState(): PersistentStoreState {
    return this.state;
  }

  public getNamespace(ns: DatasetNamespace): NamespaceData {
    return this.state.namespaces[ns];
  }

  public getStoreFilePath(): string {
    return STORE_PATH;
  }

  public getChunksDir(): string {
    return CHUNKS_DIR;
  }

  public addAudit(record: Omit<AuditRecord, 'id' | 'timestamp'>): AuditRecord {
    const entry: AuditRecord = {
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      ...record,
    };
    this.state.auditRecords.unshift(entry);
    if (this.state.auditRecords.length > 500) {
      this.state.auditRecords = this.state.auditRecords.slice(0, 500);
    }
    this.persistAtomic();
    return entry;
  }

  public getCampaignSummaries(ns: DatasetNamespace): CampaignSummary[] {
    const data = this.state.namespaces[ns];
    const map = new Map<string, MarketingRequest[]>();
    for (const req of data.requests) {
      const list = map.get(req.campaign_id) ?? [];
      list.push(req);
      map.set(req.campaign_id, list);
    }

    const summaries: CampaignSummary[] = [];
    for (const [campaign_id, reqs] of map.entries()) {
      const objectives: Record<string, number> = {};
      const successEvents = new Set<string>();
      const secondaryMetrics = new Set<string>();
      let totalBudget = 0;
      let budgetCount = 0;
      let earliestAsOf: string | null = null;
      let latestDeadline: string | null = null;
      let decidedCount = 0;

      for (const r of reqs) {
        objectives[r.objective] = (objectives[r.objective] ?? 0) + 1;
        successEvents.add(r.success_event);
        secondaryMetrics.add(r.secondary_metric);
        if (r.budget_usd !== null) {
          totalBudget += r.budget_usd;
          budgetCount++;
        }
        if (r.parsed.asOfIso && (!earliestAsOf || r.parsed.asOfIso < earliestAsOf)) {
          earliestAsOf = r.parsed.asOfIso;
        }
        if (r.parsed.deadlineIso && (!latestDeadline || r.parsed.deadlineIso > latestDeadline)) {
          latestDeadline = r.parsed.deadlineIso;
        }
        if (data.decisions[r.case_id]) {
          decidedCount++;
        }
      }

      const evidenceCount = data.evidence.filter(
        (ev) =>
          ev.relatedCampaignIds.includes(campaign_id) ||
          ev.relatedCaseIds.some((cid) => reqs.some((r) => r.case_id === cid))
      ).length;

      summaries.push({
        campaign_id,
        dataset_namespace: ns,
        requestCount: reqs.length,
        totalBudgetUsd: Math.round(totalBudget * 100) / 100,
        avgBudgetUsd: budgetCount > 0 ? Math.round((totalBudget / budgetCount) * 100) / 100 : 0,
        objectives,
        successEvents: Array.from(successEvents).sort(),
        secondaryMetrics: Array.from(secondaryMetrics).sort(),
        earliestAsOf,
        latestDeadline,
        evidenceCount,
        decidedCount,
      });
    }

    return summaries.sort((a, b) => b.totalBudgetUsd - a.totalBudgetUsd);
  }
}

export const store = new AtomicPersistentStore();
