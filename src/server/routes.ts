import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import JSZip from 'jszip';
import multer from 'multer';
import { z } from 'zod';
import type {
  DatasetNamespace,
  EvidenceRecord,
  HealthResponse,
} from '../shared/types.ts';
import { analyzeAbExperimentDeterministic } from '../engine/attributionEngine.ts';
import { buildDynamicConditionRegistry } from '../engine/conditionRegistry.ts';
import { ingestMarketingRequestsCsv } from '../engine/csvIngestion.ts';
import {
  DEV_FIXTURE_CSV,
  DEV_FIXTURE_CSV_FILENAME,
  DEV_FIXTURE_PROBLEM_STATEMENT,
  createDevFixtureEvidence,
} from '../engine/devFixtures.ts';
import { evaluateDecisionIndependent } from '../engine/evaluationEngine.ts';
import { optimizeBudgetDeterministic } from '../engine/financialEngine.ts';
import {
  controlBatchJob,
  executeAgentPipelineForCase,
  startResumableBatchJob,
} from './agentOrchestrator.ts';
import {
  attachSession,
  authenticateUser,
  claimFirstRunAdmin,
  createMfaChallenge,
  getActiveSessionCount,
  isAdminConfigured,
  revokeSession,
  verifyMfaChallenge,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  GEMINI_MODEL,
  analyzeMediaEvidenceWithGemini,
  isGeminiConfigured,
} from './geminiService.ts';
import { store } from './store.ts';
import {
  buildAgentTracesZip,
  buildCleanSourceZip,
  buildExecutionLogTxt,
  buildOutputCsv,
} from './submissionBuilder.ts';

const ALLOWED_EXTENSIONS = new Set([
  '.csv',
  '.json',
  '.md',
  '.txt',
  '.pdf',
  '.zip',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.mp4',
  '.webm',
  '.xlsx',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB max
    files: 5,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error(`Unsupported file extension "${ext}".`));
      return;
    }
    cb(null, true);
  },
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded. Retry shortly.' },
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'AI execution rate limit reached. Retry after a short pause.' },
});

function parseNamespace(raw: unknown): DatasetNamespace {
  return raw === 'dev_fixture' ? 'dev_fixture' : 'official';
}

function inferEvidenceFileType(fileName: string, mimeType: string): EvidenceRecord['fileType'] {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.csv') return 'csv';
  if (ext === '.json') return 'json';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.md' || ext === '.txt') return 'markdown';
  if (ext === '.xlsx') return 'spreadsheet';
  if (ext === '.zip') return 'zip';
  if (mimeType.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return 'image';
  if (mimeType.startsWith('video/') || ['.mp4', '.webm'].includes(ext)) return 'video';
  return 'other';
}

function recomputeConditions(namespace: DatasetNamespace): void {
  const nsData = store.getNamespace(namespace);
  nsData.conditions = buildDynamicConditionRegistry({
    namespace,
    requests: nsData.requests,
    evidence: nsData.evidence,
    problemStatementText: nsData.problemStatement?.content ?? null,
    sourceFileName: nsData.ingestionReport?.fileName ?? 'marketing_requests.csv',
  });
  store.persistAtomic();
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(apiLimiter);
  router.use(attachSession);

  // 1. Real dependency-aware Health Endpoint
  router.get('/health', (_req: Request, res: Response) => {
    const official = store.getNamespace('official');
    const dev = store.getNamespace('dev_fixture');
    const storageOk = fs.existsSync(path.dirname(store.getStoreFilePath()));
    const geminiConfigured = isGeminiConfigured();

    const payload: HealthResponse = {
      status: storageOk ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSec: Math.round(process.uptime()),
      version: '1.0.0',
      dependencies: {
        storage: {
          ok: storageOk,
          engine: 'Atomic Relational JSON Store (PostgreSQL migrations ready)',
          filePath: 'data/campaigniq_store.json',
          officialRows: official.requests.length,
          devFixtureRows: dev.requests.length,
        },
        gemini: {
          ok: geminiConfigured,
          configured: geminiConfigured,
          model: GEMINI_MODEL,
        },
        auth: {
          ok: true,
          adminConfigured: isAdminConfigured(),
          activeSessions: getActiveSessionCount(),
        },
      },
      officialMaterialsStatus: {
        marketingRequestsCsvLoaded: official.requests.length > 0,
        officialRowCount: official.requests.length,
        problemStatementLoaded: Boolean(official.problemStatement),
        evidenceFileCount: official.evidence.length,
      },
    };
    res.json(payload);
  });

  // 2. Authentication & RBAC Endpoints
  router.get('/auth/status', (req: AuthenticatedRequest, res: Response) => {
    res.json({
      adminConfigured: isAdminConfigured(),
      authenticated: Boolean(req.session),
      user: req.session
        ? {
            id: req.session.userId,
            email: req.session.email,
            displayName: req.session.displayName,
            role: req.session.role,
            expiresAt: new Date(req.session.expiresAt).toISOString(),
          }
        : null,
    });
  });

  const claimSchema = z.object({
    email: z.string().email(),
    displayName: z.string().min(2).max(80),
    password: z.string().min(8).max(128),
  });

  router.post('/auth/claim-admin', (req: Request, res: Response) => {
    const parsed = claimSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid admin setup input.', details: parsed.error.flatten() });
      return;
    }
    try {
      const session = claimFirstRunAdmin(parsed.data);
      res.status(201).json({
        token: session.token,
        user: {
          id: session.userId,
          email: session.email,
          displayName: session.displayName,
          role: session.role,
          expiresAt: new Date(session.expiresAt).toISOString(),
        },
      });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Unable to claim admin.' });
    }
  });

  const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });

  router.post('/auth/login', (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required.' });
      return;
    }
    const session = authenticateUser(parsed.data.email, parsed.data.password);
    if (!session) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    res.json({
      token: session.token,
      user: {
        id: session.userId,
        email: session.email,
        displayName: session.displayName,
        role: session.role,
        expiresAt: new Date(session.expiresAt).toISOString(),
      },
    });
  });

  router.post('/auth/logout', (req: AuthenticatedRequest, res: Response) => {
    const authHeader = req.header('authorization') ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (token) revokeSession(token);
    res.json({ ok: true });
  });

  router.post('/auth/mfa/challenge', (req: AuthenticatedRequest, res: Response) => {
    const userId = req.session?.userId ?? 'guest-mfa-test';
    res.json(createMfaChallenge(userId));
  });

  router.post('/auth/mfa/verify', (req: Request, res: Response) => {
    const schema = z.object({ challengeId: z.string().min(4), code: z.string().min(4).max(10) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Challenge ID and 6-digit code are required.' });
      return;
    }
    const result = verifyMfaChallenge(parsed.data.challengeId, parsed.data.code);
    res.status(result.valid ? 200 : 400).json(result);
  });

  // 3. Dataset Ingestion, Validation & Quarantined Dev Fixture Loading
  router.post('/datasets/ingest-csv', upload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const namespace = parseNamespace(req.body?.namespace ?? req.query.namespace);
    let rawCsv = '';
    let fileName = 'marketing_requests.csv';

    if (req.file) {
      rawCsv = req.file.buffer.toString('utf8');
      fileName = req.file.originalname;
    } else if (typeof req.body?.csvText === 'string' && req.body.csvText.trim().length > 0) {
      rawCsv = req.body.csvText;
      fileName = typeof req.body.fileName === 'string' ? req.body.fileName : 'marketing_requests.csv';
    } else {
      res.status(400).json({ error: 'Upload a marketing_requests.csv file or provide csvText.' });
      return;
    }

    try {
      const { requests, report } = ingestMarketingRequestsCsv(rawCsv, fileName, namespace);
      const nsData = store.getNamespace(namespace);
      nsData.requests = requests;
      nsData.ingestionReport = report;
      recomputeConditions(namespace);

      store.addAudit({
        actor: req.session?.email ?? 'workspace-operator',
        action: 'CSV_INGESTED',
        resourceType: 'dataset',
        resourceId: `${namespace}:${fileName}`,
        details: `Ingested ${report.totalRowsRead} rows (${report.uniqueCampaigns} campaigns, ${report.distinctSuccessEvents.length} success events, ${report.distinctSecondaryMetrics.length} secondary metrics).`,
      });

      res.status(201).json({ report, conditionCount: nsData.conditions.length });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'CSV validation failed.' });
    }
  });

  // Load strictly isolated non-official dev fixture (never touches 'official')
  router.post('/datasets/load-dev-fixture', (req: AuthenticatedRequest, res: Response) => {
    const { requests, report } = ingestMarketingRequestsCsv(
      DEV_FIXTURE_CSV,
      DEV_FIXTURE_CSV_FILENAME,
      'dev_fixture'
    );
    const devData = store.getNamespace('dev_fixture');
    devData.requests = requests;
    devData.ingestionReport = report;
    devData.problemStatement = {
      fileName: 'dev_fixture_problem_statement.md',
      content: DEV_FIXTURE_PROBLEM_STATEMENT,
      uploadedAt: new Date().toISOString(),
    };
    devData.evidence = createDevFixtureEvidence();
    recomputeConditions('dev_fixture');

    store.addAudit({
      actor: req.session?.email ?? 'workspace-operator',
      action: 'DEV_FIXTURE_LOADED',
      resourceType: 'dataset',
      resourceId: 'dev_fixture',
      details: `Loaded ${requests.length} non-official dev fixture cases and ${devData.evidence.length} evidence records into quarantined dev_fixture namespace.`,
    });

    res.status(201).json({
      namespace: 'dev_fixture',
      notice: 'Quarantined development fixture loaded. Official dataset remains untouched.',
      report,
      evidenceCount: devData.evidence.length,
      conditionCount: devData.conditions.length,
    });
  });

  router.get('/datasets/report', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const nsData = store.getNamespace(namespace);
    res.json({
      namespace,
      report: nsData.ingestionReport,
      problemStatementLoaded: Boolean(nsData.problemStatement),
      problemStatementFileName: nsData.problemStatement?.fileName ?? null,
      evidenceCount: nsData.evidence.length,
      conditionCount: nsData.conditions.length,
      decidedCount: Object.keys(nsData.decisions).length,
      evaluatedCount: Object.keys(nsData.evaluations).length,
    });
  });

  // 4. Resumable Chunked Upload Endpoints (Scenario 6 Interruption Resilience)
  router.post('/uploads/chunk/init', (req: Request, res: Response) => {
    const schema = z.object({
      fileName: z.string().min(1).max(200),
      mimeType: z.string().default('text/plain'),
      totalChunks: z.number().int().min(1).max(200),
      namespace: z.enum(['official', 'dev_fixture']).default('official'),
      uploadKind: z.enum(['marketing_csv', 'problem_statement', 'evidence']).default('marketing_csv'),
      relatedCampaignIds: z.array(z.string()).default([]),
      relatedCaseIds: z.array(z.string()).default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chunk upload init payload.' });
      return;
    }
    const ext = path.extname(parsed.data.fileName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      res.status(400).json({ error: `Unsupported file type: ${ext}` });
      return;
    }

    const uploadId = `upl-${crypto.randomUUID().slice(0, 12)}`;
    const session = {
      uploadId,
      ...parsed.data,
      receivedChunks: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    store.getState().chunkSessions[uploadId] = session;
    store.persistAtomic();
    res.status(201).json(session);
  });

  router.post('/uploads/chunk/:uploadId/:chunkIndex', express.raw({ type: '*/*', limit: '5mb' }), (req: Request, res: Response) => {
    const uploadId = String(req.params.uploadId).replace(/[^a-zA-Z0-9_-]/g, '');
    const chunkIndex = Number(req.params.chunkIndex);
    const session = store.getState().chunkSessions[uploadId];
    if (!session) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.totalChunks) {
      res.status(400).json({ error: 'Invalid chunk index.' });
      return;
    }

    const chunkDir = path.resolve(store.getChunksDir(), uploadId);
    if (!chunkDir.startsWith(store.getChunksDir() + path.sep)) {
      res.status(400).json({ error: 'Invalid upload directory.' });
      return;
    }
    fs.mkdirSync(chunkDir, { recursive: true });
    const chunkFile = path.resolve(chunkDir, `part_${chunkIndex}`);
    const payload = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''), 'utf8');
    fs.writeFileSync(chunkFile, payload);

    if (!session.receivedChunks.includes(chunkIndex)) {
      session.receivedChunks.push(chunkIndex);
      session.receivedChunks.sort((a, b) => a - b);
    }
    session.updatedAt = new Date().toISOString();
    store.persistAtomic();

    res.json({
      uploadId,
      chunkIndex,
      receivedCount: session.receivedChunks.length,
      totalChunks: session.totalChunks,
    });
  });

  router.post('/uploads/chunk/:uploadId/complete', (req: AuthenticatedRequest, res: Response) => {
    const uploadId = String(req.params.uploadId).replace(/[^a-zA-Z0-9_-]/g, '');
    const session = store.getState().chunkSessions[uploadId];
    if (!session) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    if (session.receivedChunks.length < session.totalChunks) {
      res.status(400).json({
        error: `Missing chunks: received ${session.receivedChunks.length} of ${session.totalChunks}.`,
        receivedChunks: session.receivedChunks,
      });
      return;
    }

    const chunkDir = path.resolve(store.getChunksDir(), uploadId);
    const buffers: Buffer[] = [];
    for (let i = 0; i < session.totalChunks; i++) {
      const partPath = path.resolve(chunkDir, `part_${i}`);
      buffers.push(fs.readFileSync(partPath));
    }
    const combined = Buffer.concat(buffers);
    const text = combined.toString('utf8');

    try {
      const nsData = store.getNamespace(session.namespace);
      let result: Record<string, unknown> = {};

      if (session.uploadKind === 'marketing_csv') {
        const ingested = ingestMarketingRequestsCsv(text, session.fileName, session.namespace);
        nsData.requests = ingested.requests;
        nsData.ingestionReport = ingested.report;
        recomputeConditions(session.namespace);
        result = { report: ingested.report };
      } else if (session.uploadKind === 'problem_statement') {
        nsData.problemStatement = {
          fileName: session.fileName,
          content: text,
          uploadedAt: new Date().toISOString(),
        };
        recomputeConditions(session.namespace);
        result = { problemStatementFileName: session.fileName, conditionCount: nsData.conditions.length };
      } else {
        const evRecord: EvidenceRecord = {
          id: `ev-${crypto.randomUUID().slice(0, 10)}`,
          dataset_namespace: session.namespace,
          title: session.fileName,
          fileName: session.fileName,
          fileType: inferEvidenceFileType(session.fileName, session.mimeType),
          mimeType: session.mimeType,
          byteSize: combined.byteLength,
          sha256: crypto.createHash('sha256').update(combined).digest('hex'),
          locationRef: 'chunked_upload',
          relatedCampaignIds: session.relatedCampaignIds,
          relatedCaseIds: session.relatedCaseIds,
          effectiveDate: null,
          version: '1.0',
          confidence: 'medium',
          conflictFlag: false,
          summary: `Uploaded via resumable chunked pipeline (${session.totalChunks} chunks, ${combined.byteLength} bytes).`,
          rawTextExcerpt: text.slice(0, 2000),
          uploadedAt: new Date().toISOString(),
        };
        nsData.evidence.unshift(evRecord);
        recomputeConditions(session.namespace);
        result = { evidence: evRecord };
      }

      // Cleanup chunks after successful commit
      fs.rmSync(chunkDir, { recursive: true, force: true });
      delete store.getState().chunkSessions[uploadId];
      store.persistAtomic();

      res.json({ ok: true, uploadId, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to assemble upload.' });
    }
  });

  // 5. Problem Statement & Evidence File Upload (CSV, JSON, MD, PDF, ZIP, Images, Video)
  router.post('/upload/problem-statement', upload.single('file'), (req: AuthenticatedRequest, res: Response) => {
    const namespace = parseNamespace(req.body?.namespace ?? req.query.namespace);
    const content = req.file
      ? req.file.buffer.toString('utf8')
      : typeof req.body?.content === 'string'
        ? req.body.content
        : '';
    const fileName = req.file?.originalname ?? (req.body?.fileName || 'problem_statement.md');

    if (!content.trim()) {
      res.status(400).json({ error: 'Problem statement file or content is required.' });
      return;
    }

    const nsData = store.getNamespace(namespace);
    nsData.problemStatement = {
      fileName,
      content,
      uploadedAt: new Date().toISOString(),
    };
    recomputeConditions(namespace);
    store.addAudit({
      actor: req.session?.email ?? 'workspace-operator',
      action: 'PROBLEM_STATEMENT_UPLOADED',
      resourceType: 'specification',
      resourceId: `${namespace}:${fileName}`,
      details: `Ingested specification (${content.length} chars) and refreshed ${nsData.conditions.length} conditions.`,
    });

    res.status(201).json({
      fileName,
      charCount: content.length,
      conditionCount: nsData.conditions.length,
    });
  });

  router.post('/evidence/upload', upload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
    const namespace = parseNamespace(req.body?.namespace ?? req.query.namespace);
    if (!req.file) {
      res.status(400).json({ error: 'Please attach an evidence file (CSV, JSON, PDF, MD, ZIP, image, or video).' });
      return;
    }

    const nsData = store.getNamespace(namespace);
    const relatedCampaignIds = String(req.body?.relatedCampaignIds ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const relatedCaseIds = String(req.body?.relatedCaseIds ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const analyzeWithGemini = req.body?.analyzeWithGemini === 'true' || req.body?.analyzeWithGemini === true;

    const fileType = inferEvidenceFileType(req.file.originalname, req.file.mimetype);
    const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');

    // Duplicate prevention by SHA-256 inside namespace
    const existing = nsData.evidence.find((e) => e.sha256 === sha256);
    if (existing) {
      res.status(200).json({ duplicate: true, evidence: existing });
      return;
    }

    const created: EvidenceRecord[] = [];

    // ZIP extraction support
    if (fileType === 'zip') {
      try {
        const zip = await JSZip.loadAsync(req.file.buffer);
        for (const [entryName, entry] of Object.entries(zip.files)) {
          if (entry.dir || entryName.includes('..')) continue;
          const buf = await entry.async('nodebuffer');
          const innerType = inferEvidenceFileType(entryName, 'application/octet-stream');
          let structuredData: Record<string, unknown> | undefined;
          let excerpt: string | undefined;
          if (innerType === 'json') {
            try {
              structuredData = JSON.parse(buf.toString('utf8')) as Record<string, unknown>;
            } catch {
              excerpt = buf.toString('utf8').slice(0, 1500);
            }
          } else if (innerType === 'csv' || innerType === 'markdown') {
            excerpt = buf.toString('utf8').slice(0, 1500);
          }

          created.push({
            id: `ev-${crypto.randomUUID().slice(0, 10)}`,
            dataset_namespace: namespace,
            title: `${req.file.originalname} :: ${entryName}`,
            fileName: entryName,
            fileType: innerType,
            mimeType: 'application/octet-stream',
            byteSize: buf.byteLength,
            sha256: crypto.createHash('sha256').update(buf).digest('hex'),
            locationRef: `zip:${req.file.originalname}/${entryName}`,
            relatedCampaignIds,
            relatedCaseIds,
            effectiveDate: null,
            version: '1.0',
            confidence: 'medium',
            conflictFlag: false,
            summary: `Extracted from ${req.file.originalname} (${buf.byteLength} bytes).`,
            rawTextExcerpt: excerpt,
            structuredData,
            uploadedAt: new Date().toISOString(),
          });
        }
      } catch (err) {
        res.status(400).json({ error: `Invalid ZIP archive: ${err instanceof Error ? err.message : String(err)}` });
        return;
      }
    } else {
      let structuredData: Record<string, unknown> | undefined;
      let excerpt: string | undefined;
      let geminiVisualAnalysis: string | undefined;
      let summary = `Uploaded ${fileType.toUpperCase()} evidence (${req.file.size.toLocaleString()} bytes).`;

      if (fileType === 'json') {
        try {
          structuredData = JSON.parse(req.file.buffer.toString('utf8')) as Record<string, unknown>;
          summary = `Structured JSON evidence with keys: ${Object.keys(structuredData).slice(0, 6).join(', ')}.`;
        } catch {
          excerpt = req.file.buffer.toString('utf8').slice(0, 2000);
        }
      } else if (fileType === 'csv' || fileType === 'markdown') {
        excerpt = req.file.buffer.toString('utf8').slice(0, 2000);
        const lineCount = req.file.buffer.toString('utf8').split(/\r?\n/).length;
        summary = `Uploaded ${fileType.toUpperCase()} document (${lineCount} lines).`;
      }

      if (analyzeWithGemini && (fileType === 'image' || fileType === 'pdf')) {
        if (!isGeminiConfigured()) {
          summary += ' (Gemini multimodal analysis skipped: GEMINI_API_KEY not configured.)';
        } else {
          try {
            const analysis = await analyzeMediaEvidenceWithGemini({
              fileName: req.file.originalname,
              mimeType: req.file.mimetype,
              base64Data: req.file.buffer.toString('base64'),
              campaignContext: relatedCampaignIds.join(', ') || 'General campaign evidence',
            });
            geminiVisualAnalysis = analysis.summary;
            structuredData = { ...(structuredData ?? {}), multimodalAnalysis: analysis };
            summary = analysis.summary;
          } catch (err) {
            summary += ` (Gemini multimodal analysis error: ${err instanceof Error ? err.message : String(err)})`;
          }
        }
      }

      created.push({
        id: `ev-${crypto.randomUUID().slice(0, 10)}`,
        dataset_namespace: namespace,
        title: req.body?.title || req.file.originalname,
        fileName: req.file.originalname,
        fileType,
        mimeType: req.file.mimetype,
        byteSize: req.file.size,
        sha256,
        locationRef: fileType === 'pdf' ? 'page:1+' : 'full_document',
        relatedCampaignIds,
        relatedCaseIds,
        effectiveDate: typeof req.body?.effectiveDate === 'string' && req.body.effectiveDate ? req.body.effectiveDate : null,
        version: '1.0',
        confidence: 'medium',
        conflictFlag: false,
        summary,
        rawTextExcerpt: excerpt,
        structuredData,
        mediaMetadata:
          fileType === 'image' || fileType === 'video'
            ? { mimeType: req.file.mimetype, geminiVisualAnalysis }
            : undefined,
        uploadedAt: new Date().toISOString(),
      });
    }

    nsData.evidence.unshift(...created);
    recomputeConditions(namespace);
    store.addAudit({
      actor: req.session?.email ?? 'workspace-operator',
      action: 'EVIDENCE_UPLOADED',
      resourceType: 'evidence',
      resourceId: req.file.originalname,
      details: `Added ${created.length} evidence record(s) to ${namespace}.`,
    });

    res.status(201).json({ count: created.length, records: created });
  });

  // 6. Marketing Requests Retrieval (Search, Filter, Sort, Pagination)
  router.get('/requests', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const nsData = store.getNamespace(namespace);
    const search = String(req.query.search ?? '').trim().toLowerCase();
    const campaignId = String(req.query.campaignId ?? '').trim();
    const objective = String(req.query.objective ?? '').trim();
    const operator = String(req.query.operator ?? '').trim();
    const sortBy = String(req.query.sortBy ?? 'row_index');
    const sortDir = req.query.sortDir === 'desc' ? -1 : 1;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.max(1, Math.min(100, Number(req.query.pageSize ?? 25)));

    let filtered = nsData.requests;
    if (search) {
      filtered = filtered.filter(
        (r) =>
          r.case_id.toLowerCase().includes(search) ||
          r.campaign_id.toLowerCase().includes(search) ||
          r.question.toLowerCase().includes(search) ||
          r.success_event.toLowerCase().includes(search) ||
          r.secondary_metric.toLowerCase().includes(search)
      );
    }
    if (campaignId) filtered = filtered.filter((r) => r.campaign_id === campaignId);
    if (objective) filtered = filtered.filter((r) => r.objective === objective);
    if (operator) filtered = filtered.filter((r) => r.secondary_operator === operator);

    filtered = [...filtered].sort((a, b) => {
      if (sortBy === 'budget_usd') {
        return ((a.budget_usd ?? -1) - (b.budget_usd ?? -1)) * sortDir;
      }
      if (sortBy === 'decision_deadline') {
        return a.decision_deadline.localeCompare(b.decision_deadline) * sortDir;
      }
      if (sortBy === 'case_id') {
        return a.case_id.localeCompare(b.case_id) * sortDir;
      }
      return (a.row_index - b.row_index) * sortDir;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize).map((r) => ({
      ...r,
      decisionStatus: nsData.decisions[r.case_id]?.decisionStatus ?? 'not_executed',
      evaluationStatus: nsData.evaluations[r.case_id]?.status ?? 'unresolved',
      evidenceCount: nsData.evidence.filter(
        (e) => e.relatedCaseIds.includes(r.case_id) || e.relatedCampaignIds.includes(r.campaign_id)
      ).length,
    }));

    res.json({ namespace, total, page, pageSize, totalPages, items });
  });

  router.get('/requests/:caseId', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const nsData = store.getNamespace(namespace);
    const request = nsData.requests.find((r) => r.case_id === req.params.caseId);
    if (!request) {
      res.status(404).json({ error: `Case ${req.params.caseId} not found.` });
      return;
    }
    const evidence = nsData.evidence.filter(
      (e) =>
        e.relatedCaseIds.includes(request.case_id) ||
        e.relatedCampaignIds.includes(request.campaign_id)
    );
    const conditions = nsData.conditions.filter((c) => c.related_case_ids.includes(request.case_id));

    res.json({
      request,
      evidence,
      conditions,
      decision: nsData.decisions[request.case_id] ?? null,
      events: nsData.agentEvents[request.case_id] ?? [],
      evaluation: nsData.evaluations[request.case_id] ?? null,
    });
  });

  // 7. Campaigns, Conditions & Evidence Retrieval
  router.get('/campaigns', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    res.json({ namespace, campaigns: store.getCampaignSummaries(namespace) });
  });

  router.get('/conditions', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const nsData = store.getNamespace(namespace);
    res.json({ namespace, total: nsData.conditions.length, conditions: nsData.conditions });
  });

  router.get('/evidence', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const nsData = store.getNamespace(namespace);
    res.json({ namespace, total: nsData.evidence.length, evidence: nsData.evidence });
  });

  // 8. Deterministic Budget Optimizer & Attribution APIs
  const budgetOptSchema = z.object({
    totalBudgetUsd: z.number().positive(),
    objective: z.enum(['cost_per_outcome', 'net_value', 'max_confirmed_outcomes']),
    secondaryOperator: z.enum(['<=', '>=']),
    secondaryLimitPct: z.number().min(0).max(100),
    options: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          blockCostUsd: z.number().positive(),
          maxBlocks: z.number().int().min(1),
          expectedOutcomesPerBlock: z.number().positive(),
          outcomeValueUsd: z.number().nullable(),
          incentiveCostUsd: z.number().min(0),
          secondaryMetricPct: z.number().min(0).max(100),
          requireFullBlocks: z.boolean(),
        })
      )
      .min(1),
  });

  router.post('/optimize/budget', (req: Request, res: Response) => {
    const parsed = budgetOptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid budget optimization parameters.', details: parsed.error.flatten() });
      return;
    }
    res.json(optimizeBudgetDeterministic(parsed.data));
  });

  const abTestSchema = z.object({
    variantAName: z.string().min(1),
    exposedA: z.number().int().positive(),
    outcomesA: z.number().int().min(0),
    variantBName: z.string().min(1),
    exposedB: z.number().int().positive(),
    outcomesB: z.number().int().min(0),
    expectedSplitRatio: z.number().min(0.05).max(0.95).default(0.5),
    randomized: z.boolean().default(true),
  });

  router.post('/attribution/analyze', (req: Request, res: Response) => {
    const parsed = abTestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid experiment parameters.', details: parsed.error.flatten() });
      return;
    }
    res.json(analyzeAbExperimentDeterministic(parsed.data));
  });

  // 9. AI Agent Execution, Idempotency Guard & Resumable Batch Processing
  router.post('/agents/execute', aiLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const idempKey = req.header('idempotency-key');
    if (idempKey && store.getState().idempotencyCache[idempKey]) {
      const cached = store.getState().idempotencyCache[idempKey];
      res.status(cached.statusCode).json({ ...(cached.body as object), idempotentReplay: true });
      return;
    }

    const schema = z.object({
      namespace: z.enum(['official', 'dev_fixture']).default('official'),
      caseId: z.string().min(1),
      useGemini: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid agent execution payload.' });
      return;
    }

    try {
      const result = await executeAgentPipelineForCase({
        namespace: parsed.data.namespace,
        caseId: parsed.data.caseId,
        useGemini: parsed.data.useGemini,
        actor: req.session?.email ?? 'workspace-operator',
      });

      if (idempKey) {
        store.getState().idempotencyCache[idempKey] = {
          statusCode: 200,
          body: result,
          createdAt: new Date().toISOString(),
        };
        store.persistAtomic();
      }
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Agent execution failed.' });
    }
  });

  router.post('/batches/start', aiLimiter, (req: AuthenticatedRequest, res: Response) => {
    const idempKey = req.header('idempotency-key');
    if (idempKey && store.getState().idempotencyCache[idempKey]) {
      const cached = store.getState().idempotencyCache[idempKey];
      res.status(cached.statusCode).json({ ...(cached.body as object), idempotentReplay: true });
      return;
    }

    const schema = z.object({
      namespace: z.enum(['official', 'dev_fixture']).default('official'),
      concurrency: z.number().int().min(1).max(4).default(2),
      useGemini: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid batch configuration.' });
      return;
    }

    try {
      const job = startResumableBatchJob({
        namespace: parsed.data.namespace,
        concurrency: parsed.data.concurrency,
        useGemini: parsed.data.useGemini,
        actor: req.session?.email ?? 'workspace-operator',
      });
      if (idempKey) {
        store.getState().idempotencyCache[idempKey] = {
          statusCode: 202,
          body: { job },
          createdAt: new Date().toISOString(),
        };
        store.persistAtomic();
      }
      res.status(202).json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Batch start failed.' });
    }
  });

  router.get('/batches', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    res.json({ namespace, jobs: store.getNamespace(namespace).batchJobs });
  });

  router.post('/batches/:jobId/:action', (req: AuthenticatedRequest, res: Response) => {
    const namespace = parseNamespace(req.body?.namespace ?? req.query.namespace);
    const action = req.params.action;
    if (action !== 'pause' && action !== 'resume' && action !== 'cancel') {
      res.status(400).json({ error: 'Action must be pause, resume, or cancel.' });
      return;
    }
    try {
      const job = controlBatchJob(
        namespace,
        String(req.params.jobId),
        action,
        req.session?.email ?? 'workspace-operator'
      );
      res.json({ job });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Batch control failed.' });
    }
  });

  // 10. Independent Evaluation Center Endpoints
  router.get('/evaluations', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const nsData = store.getNamespace(namespace);
    const results = nsData.requests.map(
      (r) => nsData.evaluations[r.case_id] ?? evaluateDecisionIndependent(r, nsData.decisions[r.case_id])
    );

    const summary = {
      total: results.length,
      passed: results.filter((r) => r.status === 'passed').length,
      failed: results.filter((r) => r.status === 'failed').length,
      partially_passed: results.filter((r) => r.status === 'partially_passed').length,
      unresolved: results.filter((r) => r.status === 'unresolved').length,
      not_testable_missing_evidence: results.filter(
        (r) => r.status === 'not_testable_missing_evidence'
      ).length,
    };

    res.json({ namespace, summary, results });
  });

  router.post('/evaluations/run', (req: AuthenticatedRequest, res: Response) => {
    const namespace = parseNamespace(req.body?.namespace ?? req.query.namespace);
    const nsData = store.getNamespace(namespace);
    for (const r of nsData.requests) {
      nsData.evaluations[r.case_id] = evaluateDecisionIndependent(r, nsData.decisions[r.case_id]);
    }
    store.addAudit({
      actor: req.session?.email ?? 'workspace-operator',
      action: 'INDEPENDENT_EVALUATION_RUN',
      resourceType: 'evaluation',
      resourceId: namespace,
      details: `Evaluated ${nsData.requests.length} requests deterministically.`,
    });
    res.json({ evaluated: nsData.requests.length });
  });

  // 11. Logs & Agent Traces
  router.get('/logs', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const nsData = store.getNamespace(namespace);
    res.json({
      auditRecords: store.getState().auditRecords.slice(0, 150),
      tracedCaseIds: Object.keys(nsData.agentEvents),
    });
  });

  // 12. Submission Artifacts (output.csv, log.txt, agent_traces.zip, source.zip)
  router.get('/submission/summary', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const nsData = store.getNamespace(namespace);
    const csv = buildOutputCsv(namespace);
    const log = buildExecutionLogTxt(namespace);
    res.json({
      namespace,
      totalRequests: nsData.requests.length,
      decidedCases: Object.keys(nsData.decisions).length,
      tracedCases: Object.keys(nsData.agentEvents).length,
      artifacts: [
        {
          id: 'output_csv',
          fileName: csv.fileName,
          byteSize: Buffer.byteLength(csv.content, 'utf8'),
          rowCount: csv.rowCount,
          downloadUrl: `/api/v1/submission/download/output.csv?namespace=${namespace}`,
        },
        {
          id: 'log_txt',
          fileName: log.fileName,
          byteSize: Buffer.byteLength(log.content, 'utf8'),
          downloadUrl: `/api/v1/submission/download/log.txt?namespace=${namespace}`,
        },
        {
          id: 'traces_zip',
          fileName: namespace === 'official' ? 'agent_traces.zip' : 'dev_fixture_agent_traces.zip',
          traceCount: Object.keys(nsData.agentEvents).length,
          downloadUrl: `/api/v1/submission/download/traces.zip?namespace=${namespace}`,
        },
        {
          id: 'source_zip',
          fileName: 'campaigniq_ai_source.zip',
          downloadUrl: `/api/v1/submission/download/source.zip`,
        },
      ],
    });
  });

  router.get('/submission/download/output.csv', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const csv = buildOutputCsv(namespace);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${csv.fileName}"`);
    res.send(csv.content);
  });

  router.get('/submission/download/log.txt', (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const log = buildExecutionLogTxt(namespace);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${log.fileName}"`);
    res.send(log.content);
  });

  router.get('/submission/download/traces.zip', async (req: Request, res: Response) => {
    const namespace = parseNamespace(req.query.namespace);
    const archive = await buildAgentTracesZip(namespace);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${archive.fileName}"`);
    res.send(archive.buffer);
  });

  router.get('/submission/download/source.zip', async (_req: Request, res: Response) => {
    const archive = await buildCleanSourceZip();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${archive.fileName}"`);
    res.send(archive.buffer);
  });

  // Explicit JSON 404 handler for any unknown /api/v1/* route (never return HTML!)
  router.use((_req: Request, res: Response) => {
    res.status(404).json({
      error: 'API route not found.',
      code: 'API_NOT_FOUND',
    });
  });

  return router;
}
