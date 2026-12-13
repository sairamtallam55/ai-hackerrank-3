import React, { useCallback, useEffect, useState } from 'react';
import type { DatasetNamespace, EvaluationResult } from '../../shared/types';
import { apiJson } from '../../lib/apiClient';

interface EvaluationCenterProps {
  namespace: DatasetNamespace;
  onRefreshAll: () => Promise<void>;
}

interface EvalPayload {
  summary: {
    total: number;
    passed: number;
    failed: number;
    partially_passed: number;
    unresolved: number;
    not_testable_missing_evidence: number;
  };
  results: EvaluationResult[];
}

export function EvaluationCenter({ namespace, onRefreshAll }: EvaluationCenterProps) {
  const [data, setData] = useState<EvalPayload | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiJson<EvalPayload>(`/api/v1/evaluations?namespace=${namespace}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load evaluations.');
    }
  }, [namespace]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRunEval = async () => {
    setRunning(true);
    setError(null);
    try {
      await apiJson('/api/v1/evaluations/run', {
        method: 'POST',
        body: JSON.stringify({ namespace }),
      });
      await load();
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed.');
    } finally {
      setRunning(false);
    }
  };

  const rows = (data?.results ?? []).filter((r) => !statusFilter || r.status === statusFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Independent Evaluation Center</h1>
          <p className="text-sm text-slate-600 mt-1">
            Audits 10 independent deterministic checks per case—never awarding a pass merely because an output row exists.
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={() => void handleRunEval()}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {running ? 'Evaluating...' : 'Re-Run Independent Evaluation'}
        </button>
      </div>

      {error && <p className="text-xs text-red-700">{error}</p>}

      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Total Cases', value: data.summary.total, tone: 'text-slate-900' },
            { label: 'Passed', value: data.summary.passed, tone: 'text-emerald-700' },
            { label: 'Partially Passed', value: data.summary.partially_passed, tone: 'text-blue-700' },
            { label: 'Unresolved', value: data.summary.unresolved, tone: 'text-amber-700' },
            { label: 'Missing Evidence', value: data.summary.not_testable_missing_evidence, tone: 'text-slate-600' },
            { label: 'Failed', value: data.summary.failed, tone: 'text-red-700' },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl bg-white border border-slate-200 p-4">
              <p className="text-xs text-slate-500">{stat.label}</p>
              <p className={`mt-1 text-xl font-bold font-mono tabular-nums ${stat.tone}`}>
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl bg-white border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold text-slate-700">Case Verification Breakdown</p>
          <select
            aria-label="Filter evaluation status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
          >
            <option value="">All Statuses</option>
            <option value="passed">passed</option>
            <option value="partially_passed">partially_passed</option>
            <option value="unresolved">unresolved</option>
            <option value="not_testable_missing_evidence">not_testable_missing_evidence</option>
            <option value="failed">failed</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-4">Case ID</th>
                <th className="py-2.5 px-4">Verdict</th>
                <th className="py-2.5 px-4 text-right">Checks Passed</th>
                <th className="py-2.5 px-4">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-slate-500">
                    No evaluation records available yet.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.case_id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">{r.case_id}</td>
                    <td className="py-3 px-4 font-mono">
                      <span
                        className={
                          r.status === 'passed'
                            ? 'text-emerald-700 font-semibold'
                            : r.status === 'failed'
                              ? 'text-red-700 font-semibold'
                              : 'text-amber-800 font-medium'
                        }
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.scorePct}%</td>
                    <td className="py-3 px-4 text-slate-600">{r.notes.join(' ')}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
