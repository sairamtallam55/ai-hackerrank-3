import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import type { DatasetNamespace } from '../../shared/types';
import { apiJson, buildApiUrl } from '../../lib/apiClient';

interface ArtifactInfo {
  id: string;
  fileName: string;
  byteSize?: number;
  rowCount?: number;
  traceCount?: number;
  downloadUrl: string;
}

interface SubmissionSummary {
  namespace: DatasetNamespace;
  totalRequests: number;
  decidedCases: number;
  tracedCases: number;
  artifacts: ArtifactInfo[];
}

interface SubmissionCenterProps {
  namespace: DatasetNamespace;
}

export function SubmissionCenter({ namespace }: SubmissionCenterProps) {
  const [summary, setSummary] = useState<SubmissionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiJson<SubmissionSummary>(
        `/api/v1/submission/summary?namespace=${namespace}`
      );
      setSummary(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load submission artifacts.');
    }
  }, [namespace]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Submission Artifact Center</h1>
        <p className="text-sm text-slate-600 mt-1">
          Generate and download authentic <span className="font-mono text-slate-900">output.csv</span>, <span className="font-mono text-slate-900">log.txt</span>, raw agent traces ZIP, and clean source ZIP (excluding node_modules, dist, and dataset folders).
        </p>
      </div>

      {error && <p className="text-xs text-red-700">{error}</p>}

      {summary && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <p className="text-xs text-slate-500">Total Requests Preserved</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {summary.totalRequests}
              </p>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <p className="text-xs text-slate-500">Cases with Decisions</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {summary.decidedCases}
              </p>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <p className="text-xs text-slate-500">Raw Agent Trace Files</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {summary.tracedCases}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 divide-y divide-slate-200">
            {summary.artifacts.map((art) => (
              <div
                key={art.id}
                className="p-5 flex flex-wrap items-center justify-between gap-4"
              >
                <div>
                  <p className="text-sm font-bold font-mono text-slate-900">{art.fileName}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {art.rowCount !== undefined && `${art.rowCount} rows · `}
                    {art.traceCount !== undefined && `${art.traceCount} trace files · `}
                    {art.byteSize !== undefined
                      ? `${(art.byteSize / 1024).toFixed(2)} KB`
                      : 'Generated on demand as compressed ZIP'}
                  </p>
                </div>
                <a
                  href={buildApiUrl(art.downloadUrl)}
                  download={art.fileName}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download {art.fileName}
                </a>
              </div>
            ))}
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-5 text-xs text-slate-600 space-y-1.5">
            <p className="font-semibold text-slate-900">Submission Integrity Notice</p>
            <p>
              Artifacts reflect actual stored decisions and execution traces only. CampaignIQ AI never fabricates expected answers and never claims a submission was uploaded to HackerRank or any external competition portal.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
