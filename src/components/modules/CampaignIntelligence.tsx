import React, { useState } from 'react';
import type { AttributionAnalysisResult, CampaignSummary } from '../../shared/types';
import { apiJson } from '../../lib/apiClient';

interface CampaignIntelligenceProps {
  campaigns: CampaignSummary[];
}

export function CampaignIntelligence({ campaigns }: CampaignIntelligenceProps) {
  const [variantAName, setVariantAName] = useState('Control Creative A');
  const [exposedA, setExposedA] = useState(4000);
  const [outcomesA, setOutcomesA] = useState(120);
  const [variantBName, setVariantBName] = useState('Variant Creative B');
  const [exposedB, setExposedB] = useState(4000);
  const [outcomesB, setOutcomesB] = useState(165);
  const [randomized, setRandomized] = useState(true);
  const [abResult, setAbResult] = useState<AttributionAnalysisResult | null>(null);
  const [abError, setAbError] = useState<string | null>(null);
  const [runningAb, setRunningAb] = useState(false);

  const runAttributionCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningAb(true);
    setAbError(null);
    try {
      const res = await apiJson<AttributionAnalysisResult>('/api/v1/attribution/analyze', {
        method: 'POST',
        body: JSON.stringify({
          variantAName,
          exposedA: Number(exposedA),
          outcomesA: Number(outcomesA),
          variantBName,
          exposedB: Number(exposedB),
          outcomesB: Number(outcomesB),
          expectedSplitRatio: 0.5,
          randomized,
        }),
      });
      setAbResult(res);
    } catch (err) {
      setAbError(err instanceof Error ? err.message : 'Attribution analysis failed.');
    } finally {
      setRunningAb(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Campaign Intelligence & Attribution</h1>
        <p className="text-sm text-slate-600 mt-1">
          Campaign-level portfolio visibility across all discovered campaign IDs plus deterministic A/B experiment & Sample Ratio Mismatch (SRM) auditing.
        </p>
      </div>

      {/* Campaigns Table */}
      <div className="rounded-xl bg-white border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Discovered Campaigns</h2>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {campaigns.length} campaign(s)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Campaign ID</th>
                <th className="py-3 px-4 text-right">Requests</th>
                <th className="py-3 px-4 text-right">Total Budget Cap</th>
                <th className="py-3 px-4">Objectives</th>
                <th className="py-3 px-4 text-right">Evidence Files</th>
                <th className="py-3 px-4 text-right">Decided</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {campaigns.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No campaigns loaded yet. Ingest marketing_requests.csv or load the development fixture.
                  </td>
                </tr>
              ) : (
                campaigns.map((c) => (
                  <tr key={c.campaign_id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                      {c.campaign_id}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {c.requestCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      ${c.totalBudgetUsd.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {Object.entries(c.objectives)
                        .map(([k, v]) => `${k} (${v})`)
                        .join(' · ')}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {c.evidenceCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {c.decidedCount} / {c.requestCount}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Deterministic A/B & Causal Attribution Workbench */}
      <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-5">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            A/B Experiment & Causal Attribution Audit
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Computes two-proportion z-test p-value, Sample Ratio Mismatch chi-square check, and separates demonstrated causal lift from observational correlation.
          </p>
        </div>

        <form onSubmit={runAttributionCheck} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="ab-a-name" className="block text-xs font-medium text-slate-700 mb-1">Variant A Label</label>
            <input id="ab-a-name" value={variantAName} onChange={(e) => setVariantAName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="ab-a-exp" className="block text-xs font-medium text-slate-700 mb-1">Variant A Exposed</label>
            <input id="ab-a-exp" type="number" min={1} value={exposedA} onChange={(e) => setExposedA(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
          </div>
          <div>
            <label htmlFor="ab-a-out" className="block text-xs font-medium text-slate-700 mb-1">Variant A Outcomes</label>
            <input id="ab-a-out" type="number" min={0} value={outcomesA} onChange={(e) => setOutcomesA(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
          </div>
          <div className="flex items-end">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pb-2.5 cursor-pointer">
              <input type="checkbox" checked={randomized} onChange={(e) => setRandomized(e.target.checked)} />
              Randomized assignment verified
            </label>
          </div>

          <div>
            <label htmlFor="ab-b-name" className="block text-xs font-medium text-slate-700 mb-1">Variant B Label</label>
            <input id="ab-b-name" value={variantBName} onChange={(e) => setVariantBName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="ab-b-exp" className="block text-xs font-medium text-slate-700 mb-1">Variant B Exposed</label>
            <input id="ab-b-exp" type="number" min={1} value={exposedB} onChange={(e) => setExposedB(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
          </div>
          <div>
            <label htmlFor="ab-b-out" className="block text-xs font-medium text-slate-700 mb-1">Variant B Outcomes</label>
            <input id="ab-b-out" type="number" min={0} value={outcomesB} onChange={(e) => setOutcomesB(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={runningAb}
              className="w-full py-2 px-4 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {runningAb ? 'Auditing...' : 'Run Statistical Audit'}
            </button>
          </div>
        </form>

        {abError && <p className="text-xs text-red-700">{abError}</p>}

        {abResult && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
              <div>
                <span className="text-slate-500 block font-sans">Relative Lift</span>
                <span className="font-semibold text-slate-900">{abResult.liftPct ?? 'N/A'}%</span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">Two-Tailed p-Value</span>
                <span className="font-semibold text-slate-900">{abResult.pValue ?? 'N/A'}</span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">SRM Assignment Audit</span>
                <span className={abResult.assignmentAuditPassed ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                  {abResult.assignmentAuditPassed ? 'PASSED' : 'FAILED'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">Causal Classification</span>
                <span className="font-semibold text-slate-900">{abResult.causalClaimLevel}</span>
              </div>
            </div>
            <p className="text-slate-700 pt-2 border-t border-slate-200">{abResult.summary}</p>
          </div>
        )}
      </div>
    </div>
  );
}
