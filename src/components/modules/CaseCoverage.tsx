import React, { useEffect, useState } from 'react';
import type { DatasetNamespace, MarketingRequest } from '../../shared/types';
import { apiJson } from '../../lib/apiClient';

interface CaseCoverageRow extends MarketingRequest {
  decisionStatus: string;
  evaluationStatus: string;
  evidenceCount: number;
}

interface CaseCoverageProps {
  namespace: DatasetNamespace;
}

export function CaseCoverage({ namespace }: CaseCoverageProps) {
  const [rows, setRows] = useState<CaseCoverageRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    apiJson<{ total: number; items: CaseCoverageRow[] }>(
      `/api/v1/requests?namespace=${namespace}&page=1&pageSize=100`
    )
      .then((res) => {
        setRows(res.items);
        setTotal(res.total);
      })
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [namespace]);

  const executedCount = rows.filter((r) => r.decisionStatus !== 'not_executed').length;
  const withEvidence = rows.filter((r) => r.evidenceCount > 0).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Case Coverage Traceability Matrix</h1>
          <p className="text-sm text-slate-600 mt-1">
            Tracks every ingested case_id back to its CSV row index, campaign, evidence linkage, decision status, and independent evaluation verdict.
          </p>
        </div>
        <p className="text-xs font-mono text-slate-600 tabular-nums">
          Total: {total} · Executed (page): {executedCount} · Evidence-linked: {withEvidence}
        </p>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-4">CSV Row</th>
                <th className="py-2.5 px-4">Case ID</th>
                <th className="py-2.5 px-4">Campaign</th>
                <th className="py-2.5 px-4">Objective</th>
                <th className="py-2.5 px-4">Evidence</th>
                <th className="py-2.5 px-4">Decision</th>
                <th className="py-2.5 px-4">Evaluation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Loading coverage matrix...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No cases ingested in this workspace yet.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.case_id} className="hover:bg-slate-50 font-mono">
                    <td className="py-2.5 px-4 text-slate-400 tabular-nums">#{r.row_index}</td>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{r.case_id}</td>
                    <td className="py-2.5 px-4 text-slate-700">{r.campaign_id}</td>
                    <td className="py-2.5 px-4 text-slate-700">{r.objective}</td>
                    <td className="py-2.5 px-4 tabular-nums">
                      <span className={r.evidenceCount > 0 ? 'text-emerald-700' : 'text-amber-700'}>
                        {r.evidenceCount} linked
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-800">{r.decisionStatus}</td>
                    <td className="py-2.5 px-4 text-slate-800">{r.evaluationStatus}</td>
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
