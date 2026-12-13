import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import type { DatasetNamespace } from '../shared/types.ts';
import { store } from './store.ts';

function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildOutputCsv(namespace: DatasetNamespace): {
  fileName: string;
  content: string;
  rowCount: number;
} {
  const nsData = store.getNamespace(namespace);
  const headers = [
    'case_id',
    'campaign_id',
    'objective',
    'decision_status',
    'recommendation',
    'allocated_budget_usd',
    'expected_outcomes',
    'computed_cpo_usd',
    'computed_net_value_usd',
    'secondary_metric',
    'secondary_operator',
    'secondary_limit_pct',
    'secondary_metric_value_pct',
    'secondary_constraint_passed',
    'confidence_level',
    'evaluation_status',
    'evidence_citations',
    'rationale',
  ];

  const rows: string[] = [headers.join(',')];

  for (const req of nsData.requests) {
    const dec = nsData.decisions[req.case_id];
    const ev = nsData.evaluations[req.case_id];
    const citations = dec
      ? dec.citations.map((c) => `${c.fileName}#${c.locationRef}`).join(' | ')
      : '';

    rows.push(
      [
        req.case_id,
        req.campaign_id,
        req.objective,
        dec?.decisionStatus ?? 'not_executed',
        dec?.recommendation ?? 'PENDING_EXECUTION',
        dec?.allocatedBudgetUsd ?? '',
        dec?.expectedOutcomes ?? '',
        dec?.computedCpoUsd ?? '',
        dec?.computedNetValueUsd ?? '',
        req.secondary_metric,
        req.secondary_operator,
        req.secondary_limit_raw,
        dec?.secondaryMetricValuePct ?? '',
        dec?.secondaryConstraintPassed ?? '',
        dec?.confidenceLevel ?? 'uncertain',
        ev?.status ?? 'unresolved',
        citations,
        dec?.rationale ?? 'Case has not been executed yet.',
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  return {
    fileName: namespace === 'official' ? 'output.csv' : 'dev_fixture_output.csv',
    content: rows.join('\n') + '\n',
    rowCount: nsData.requests.length,
  };
}

export function buildExecutionLogTxt(namespace: DatasetNamespace): {
  fileName: string;
  content: string;
} {
  const nsData = store.getNamespace(namespace);
  const lines: string[] = [
    `CampaignIQ AI Execution Log`,
    `Generated At: ${new Date().toISOString()}`,
    `Dataset Namespace: ${namespace}`,
    `Source File: ${nsData.ingestionReport?.fileName ?? 'None uploaded'}`,
    `Total Requests Ingested: ${nsData.requests.length}`,
    `Decisions Recorded: ${Object.keys(nsData.decisions).length}`,
    `Evidence Records Linked: ${nsData.evidence.length}`,
    `Conditions Registered: ${nsData.conditions.length}`,
    '',
    '=== BATCH JOB HISTORY ===',
  ];

  if (nsData.batchJobs.length === 0) {
    lines.push('No batch jobs have been executed in this namespace.');
  } else {
    for (const j of nsData.batchJobs) {
      lines.push(
        `[${j.startedAt}] Job ${j.jobId} | status=${j.status} | processed=${j.processedCases}/${j.totalCases} | ok=${j.succeededCases} | err=${j.failedCases} | checkpoint=${j.checkpointCaseId ?? 'start'}`
      );
    }
  }

  lines.push('', '=== AUDIT LOG ===');
  for (const a of store.getState().auditRecords.slice(0, 200)) {
    lines.push(`[${a.timestamp}] ${a.actor} | ${a.action} | ${a.resourceType}:${a.resourceId} | ${a.details}`);
  }

  return {
    fileName: namespace === 'official' ? 'log.txt' : 'dev_fixture_log.txt',
    content: lines.join('\n') + '\n',
  };
}

export async function buildAgentTracesZip(namespace: DatasetNamespace): Promise<{
  fileName: string;
  buffer: Buffer;
  fileCount: number;
}> {
  const nsData = store.getNamespace(namespace);
  const zip = new JSZip();
  let fileCount = 0;

  for (const [caseId, events] of Object.entries(nsData.agentEvents)) {
    const decision = nsData.decisions[caseId] ?? null;
    const evaluation = nsData.evaluations[caseId] ?? null;
    const safeCaseId = caseId.replace(/[^a-zA-Z0-9._-]/g, '_');
    zip.file(
      `traces/${safeCaseId}.json`,
      JSON.stringify({ case_id: caseId, decision, evaluation, events }, null, 2)
    );
    fileCount++;
  }

  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        namespace,
        generatedAt: new Date().toISOString(),
        traceCount: fileCount,
        totalRequests: nsData.requests.length,
      },
      null,
      2
    )
  );

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return {
    fileName: namespace === 'official' ? 'agent_traces.zip' : 'dev_fixture_agent_traces.zip',
    buffer,
    fileCount,
  };
}

const EXCLUDED_SOURCE_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.playwright-cli',
  'data',
  '.aistudio',
]);

export async function buildCleanSourceZip(): Promise<{
  fileName: string;
  buffer: Buffer;
  fileCount: number;
}> {
  const rootDir = process.cwd();
  const zip = new JSZip();
  let fileCount = 0;

  const walk = (dir: string, relBase: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (EXCLUDED_SOURCE_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.env') && entry.name !== '.env.example') continue;
      const full = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.isFile()) {
        zip.file(rel, fs.readFileSync(full));
        fileCount++;
      }
    }
  };

  walk(rootDir, '');
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return {
    fileName: 'campaigniq_ai_source.zip',
    buffer,
    fileCount,
  };
}
