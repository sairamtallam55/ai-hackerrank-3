import React, { useCallback, useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, Square } from 'lucide-react';
import type { BatchJob, DatasetNamespace } from '../../shared/types';
import { apiJson } from '../../lib/apiClient';
import { createIdempotencyKey } from '../../lib/resilience';

const TWELVE_AGENTS = [
  { step: 1, name: 'Data Ingestion Agent', role: 'Validates CSV row structure and preserves null financial inputs.' },
  { step: 2, name: 'Request Understanding Agent', role: 'Extracts objective, geography, deadlines, blocks, and restrictions.' },
  { step: 3, name: 'Evidence Retrieval Agent', role: 'Links campaign/case source files and flags conflicting records.' },
  { step: 4, name: 'Historical Analysis Agent', role: 'Benchmarks sibling campaign cases and budget caps.' },
  { step: 5, name: 'Outcome Verification Agent', role: 'Verifies exact success-event counts after dedup and exclusions.' },
  { step: 6, name: 'Financial Analysis Agent', role: 'Runs deterministic CPO, net value, and deduction formulas.' },
  { step: 7, name: 'Budget Optimization Agent', role: 'Enforces full booking blocks and shared budget caps.' },
  { step: 8, name: 'Creative Intelligence Agent', role: 'Audits uploaded image/video assets without inventing timestamps.' },
  { step: 9, name: 'Attribution Analysis Agent', role: 'Runs A/B SRM and p-value checks separating causality from correlation.' },
  { step: 10, name: 'Constraint Validation Agent', role: 'Evaluates secondary metric observed, best-case, and worst-case bounds.' },
  { step: 11, name: 'Decision Agent', role: 'Synthesizes cited recommendation via Gemini over deterministic math.' },
  { step: 12, name: 'Independent Evaluation Agent', role: 'Audits 10 independent verification checks per case.' },
];

interface AgentWorkspaceProps {
  namespace: DatasetNamespace;
  totalRequests: number;
  lowPowerMode: boolean;
  onRefreshAll: () => Promise<void>;
}

export function AgentWorkspace({
  namespace,
  totalRequests,
  lowPowerMode,
  onRefreshAll,
}: AgentWorkspaceProps) {
  const [jobs, setJobs] = useState<BatchJob[]>([]);
  const [concurrency, setConcurrency] = useState(2);
  const [useGemini, setUseGemini] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    try {
      const res = await apiJson<{ jobs: BatchJob[] }>(`/api/v1/batches?namespace=${namespace}`);
      setJobs(res.jobs);
    } catch {
      // ignore transient poll error
    }
  }, [namespace]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  // Poll while a job is running; throttle interval in Low Power Mode (Scenario 11)
  useEffect(() => {
    const hasRunning = jobs.some((j) => j.status === 'running');
    if (!hasRunning) return;
    const intervalMs = lowPowerMode ? 5000 : 1500;
    const timer = window.setInterval(() => {
      void loadJobs();
      void onRefreshAll();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [jobs, lowPowerMode, loadJobs, onRefreshAll]);

  const handleStartBatch = async () => {
    setStarting(true);
    setError(null);
    try {
      await apiJson('/api/v1/batches/start', {
        method: 'POST',
        idempotencyKey: createIdempotencyKey(`batch-${namespace}`),
        body: JSON.stringify({ namespace, concurrency, useGemini }),
      });
      await loadJobs();
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start batch job.');
    } finally {
      setStarting(false);
    }
  };

  const handleJobAction = async (jobId: string, action: 'pause' | 'resume' | 'cancel') => {
    setError(null);
    try {
      await apiJson(`/api/v1/batches/${encodeURIComponent(jobId)}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ namespace }),
      });
      await loadJobs();
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to ${action} job.`);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">AI Agent Workspace & Resumable Batch Runner</h1>
        <p className="text-sm text-slate-600 mt-1">
          Orchestrates all 12 specialized agents with atomic per-case checkpoints so large 500-request batches survive interruptions and restarts.
        </p>
      </div>

      {/* Resumable Batch Launcher */}
      <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">Checkpointed Batch Execution</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Active namespace: <span className="font-mono font-semibold text-slate-800">{namespace}</span> · {totalRequests} request(s) queued
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-xs text-slate-700">
              Concurrency
              <select
                value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value))}
                className="rounded-md border border-slate-300 px-2 py-1 text-xs font-mono bg-white"
              >
                <option value={1}>1 worker</option>
                <option value={2}>2 workers</option>
                <option value={4}>4 workers</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={useGemini}
                onChange={(e) => setUseGemini(e.target.checked)}
              />
              Enable Gemini 4 synthesis
            </label>
            <button
              type="button"
              disabled={starting || totalRequests === 0}
              onClick={() => void handleStartBatch()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {starting ? 'Starting Batch...' : `Execute All ${totalRequests} Cases`}
            </button>
          </div>
        </div>

        {error && <p className="text-xs text-red-700">{error}</p>}

        {/* Persistent Batch Job List */}
        {jobs.length > 0 && (
          <div className="divide-y divide-slate-200 border-t border-slate-200 pt-2">
            {jobs.map((job) => {
              const pct =
                job.totalCases > 0 ? Math.round((job.processedCases / job.totalCases) * 100) : 0;
              return (
                <div key={job.jobId} className="py-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="font-mono">
                      <span className="font-semibold text-slate-900">{job.jobId}</span>
                      <span className="text-slate-400"> · </span>
                      <span className="text-slate-700">status: {job.status}</span>
                      <span className="text-slate-400"> · </span>
                      <span className="tabular-nums text-slate-700">
                        {job.processedCases}/{job.totalCases} ({pct}%)
                      </span>
                      {job.checkpointCaseId && (
                        <>
                          <span className="text-slate-400"> · </span>
                          <span className="text-slate-500">checkpoint: {job.checkpointCaseId}</span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {job.status === 'running' && (
                        <button
                          type="button"
                          onClick={() => void handleJobAction(job.jobId, 'pause')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50"
                        >
                          <Pause className="h-3 w-3" /> Pause
                        </button>
                      )}
                      {job.status === 'paused' && (
                        <button
                          type="button"
                          onClick={() => void handleJobAction(job.jobId, 'resume')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white hover:bg-blue-700"
                        >
                          <RotateCcw className="h-3 w-3" /> Resume
                        </button>
                      )}
                      {(job.status === 'running' || job.status === 'paused') && (
                        <button
                          type="button"
                          onClick={() => void handleJobAction(job.jobId, 'cancel')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50"
                        >
                          <Square className="h-3 w-3" /> Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 12-Agent Architecture Roster */}
      <div className="rounded-xl bg-white border border-slate-200 p-6">
        <h2 className="text-base font-bold text-slate-900 mb-4">12-Agent Modular Architecture</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {TWELVE_AGENTS.map((a) => (
            <div key={a.step} className="rounded-lg border border-slate-200 p-4 space-y-1">
              <p className="text-xs font-mono text-slate-400">{String(a.step).padStart(2, '0')}.</p>
              <p className="text-sm font-semibold text-slate-900">{a.name}</p>
              <p className="text-xs text-slate-600 leading-relaxed">{a.role}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
