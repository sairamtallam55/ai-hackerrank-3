import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Search, X } from 'lucide-react';
import type {
  AgentEvent,
  CaseDecision,
  ConditionEntry,
  DatasetNamespace,
  EvaluationResult,
  EvidenceRecord,
  MarketingRequest,
} from '../../shared/types';
import { apiJson } from '../../lib/apiClient';
import { createIdempotencyKey } from '../../lib/resilience';

interface RequestListItem extends MarketingRequest {
  decisionStatus: string;
  evaluationStatus: string;
  evidenceCount: number;
}

interface CaseDetailPayload {
  request: MarketingRequest;
  evidence: EvidenceRecord[];
  conditions: ConditionEntry[];
  decision: CaseDecision | null;
  events: AgentEvent[];
  evaluation: EvaluationResult | null;
}

interface RequestCenterProps {
  namespace: DatasetNamespace;
  campaignIds: string[];
  onDataUpdated: () => Promise<void>;
}

export function RequestCenter({ namespace, campaignIds, onDataUpdated }: RequestCenterProps) {
  const [search, setSearch] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [objective, setObjective] = useState('');
  const [operator, setOperator] = useState('');
  const [sortBy, setSortBy] = useState('row_index');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);

  const [items, setItems] = useState<RequestListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CaseDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [executingCase, setExecutingCase] = useState(false);
  const [useGemini, setUseGemini] = useState(false);
  const [execNotice, setExecNotice] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        namespace,
        page: String(page),
        pageSize: String(pageSize),
        sortBy,
        sortDir,
      });
      if (search.trim()) qs.set('search', search.trim());
      if (campaignId) qs.set('campaignId', campaignId);
      if (objective) qs.set('objective', objective);
      if (operator) qs.set('operator', operator);

      const res = await apiJson<{
        total: number;
        totalPages: number;
        items: RequestListItem[];
      }>(`/api/v1/requests?${qs.toString()}`);

      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load marketing requests.');
    } finally {
      setLoading(false);
    }
  }, [namespace, page, pageSize, sortBy, sortDir, search, campaignId, objective, operator]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadDetail = useCallback(
    async (caseId: string) => {
      setSelectedCaseId(caseId);
      setDetailLoading(true);
      setExecNotice(null);
      try {
        const res = await apiJson<CaseDetailPayload>(
          `/api/v1/requests/${encodeURIComponent(caseId)}?namespace=${namespace}`
        );
        setDetail(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load case details.');
      } finally {
        setDetailLoading(false);
      }
    },
    [namespace]
  );

  const handleExecuteCase = async (caseId: string) => {
    setExecutingCase(true);
    setExecNotice(null);
    try {
      const res = await apiJson<{ decision: CaseDecision; geminiError?: string }>(
        '/api/v1/agents/execute',
        {
          method: 'POST',
          idempotencyKey: createIdempotencyKey(`case-${caseId}`),
          body: JSON.stringify({ namespace, caseId, useGemini }),
        }
      );
      setExecNotice(
        res.geminiError
          ? `Executed deterministically (${res.geminiError})`
          : `12-agent pipeline completed for ${caseId} (${res.decision.decisionStatus}).`
      );
      await loadDetail(caseId);
      await loadList();
      await onDataUpdated();
    } catch (err) {
      setExecNotice(err instanceof Error ? err.message : 'Execution failed.');
    } finally {
      setExecutingCase(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Marketing Request Center</h1>
          <p className="text-sm text-slate-600 mt-1">
            Inspect every ingested request verbatim, preserve blank financial fields, and execute single-case 12-agent pipelines.
          </p>
        </div>
        <p className="text-xs font-mono text-slate-600 tabular-nums">
          Showing {items.length} of {total} requests
        </p>
      </div>

      {/* Filter & Sort Toolbar */}
      <div className="rounded-xl bg-white border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search case ID, question, metric..."
            aria-label="Search marketing requests"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300"
          />
        </div>

        <select
          aria-label="Filter by campaign"
          value={campaignId}
          onChange={(e) => {
            setCampaignId(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="">All Campaigns</option>
          {campaignIds.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by objective"
          value={objective}
          onChange={(e) => {
            setObjective(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="">All Objectives</option>
          <option value="cost_per_outcome">cost_per_outcome</option>
          <option value="net_value">net_value</option>
          <option value="max_confirmed_outcomes">max_confirmed_outcomes</option>
        </select>

        <select
          aria-label="Filter by secondary operator"
          value={operator}
          onChange={(e) => {
            setOperator(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="">All Operators</option>
          <option value="<=">&lt;=</option>
          <option value=">=">&gt;=</option>
        </select>

        <select
          aria-label="Sort requests"
          value={`${sortBy}:${sortDir}`}
          onChange={(e) => {
            const [field, dir] = e.target.value.split(':');
            setSortBy(field);
            setSortDir(dir === 'desc' ? 'desc' : 'asc');
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="row_index:asc">CSV Row Order</option>
          <option value="budget_usd:desc">Budget High to Low</option>
          <option value="budget_usd:asc">Budget Low to High</option>
          <option value="decision_deadline:asc">Earliest Deadline</option>
          <option value="case_id:asc">Case ID A-Z</option>
        </select>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* High-density tabular grid */}
      <div className="rounded-xl bg-white border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Case ID</th>
                <th className="py-3 px-4">Campaign</th>
                <th className="py-3 px-4">Objective & Success Event</th>
                <th className="py-3 px-4 text-right">Budget USD</th>
                <th className="py-3 px-4">Secondary Guardrail</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Loading marketing requests...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No matching marketing requests in this workspace. Upload marketing_requests.csv or adjust filters.
                  </td>
                </tr>
              ) : (
                items.map((r) => (
                  <tr
                    key={r.case_id}
                    className={`hover:bg-slate-50/90 transition-colors ${
                      selectedCaseId === r.case_id ? 'bg-blue-50/50' : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {r.case_id}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {r.campaign_id}
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <p className="text-xs font-semibold text-slate-900">{r.objective}</p>
                      <p className="text-xs text-slate-500 truncate">{r.success_event}</p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      {r.budget_usd !== null ? `$${r.budget_usd.toLocaleString()}` : 'blank'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {r.secondary_metric} {r.secondary_operator} {r.secondary_limit_raw || 'blank'}%
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span
                        className={
                          r.decisionStatus === 'verified'
                            ? 'text-emerald-700 font-semibold'
                            : r.decisionStatus === 'constraint_violated' || r.decisionStatus === 'blocked'
                              ? 'text-red-700 font-semibold'
                              : 'text-amber-700 font-medium'
                        }
                      >
                        {r.decisionStatus.replace(/_/g, ' ')}
                      </span>
                      <span className="text-slate-400"> · </span>
                      <span className="text-slate-500 font-mono">{r.evidenceCount} ev</span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void loadDetail(r.case_id)}
                        className="px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-300 text-slate-800 hover:bg-slate-100"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 bg-slate-50/70 text-xs text-slate-600">
          <span className="font-mono tabular-nums">
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
              className="p-1.5 rounded-md border border-slate-300 bg-white disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next page"
              className="p-1.5 rounded-md border border-slate-300 bg-white disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Case Detail Inspector Panel */}
      {selectedCaseId && (
        <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 font-mono">
                Case Inspector: {selectedCaseId}
              </h2>
              {detail && (
                <p className="text-xs text-slate-500 mt-0.5">
                  Campaign {detail.request.campaign_id} · Row #{detail.request.row_index} · As of {detail.request.as_of} · Deadline {detail.request.decision_deadline}
                </p>
              )}
            </div>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useGemini}
                  onChange={(e) => setUseGemini(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Use Gemini synthesis
              </label>
              <button
                type="button"
                disabled={executingCase}
                onClick={() => void handleExecuteCase(selectedCaseId)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {executingCase ? 'Executing...' : 'Run 12-Agent Pipeline'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedCaseId(null);
                  setDetail(null);
                }}
                aria-label="Close case inspector"
                className="p-2 rounded-md text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {execNotice && (
            <p className="text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
              {execNotice}
            </p>
          )}

          {detailLoading || !detail ? (
            <p className="text-sm text-slate-500">Loading case record...</p>
          ) : (
            <div className="space-y-5">
              <div>
                <p className="text-xs font-semibold text-slate-500 mb-1">Full Verbatim Request Question</p>
                <p className="text-sm text-slate-900 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                  {detail.request.question}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <p className="text-slate-500">outcome_value_usd</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {detail.request.outcome_value_usd !== null
                      ? `$${detail.request.outcome_value_usd}`
                      : 'null (blank preserved)'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">incentive_cost_usd</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {detail.request.incentive_cost_usd !== null
                      ? `$${detail.request.incentive_cost_usd}`
                      : 'null (blank preserved)'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Outcome Class</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {detail.request.parsed.outcomeCategory}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Days to Deadline</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    {detail.request.parsed.daysUntilDeadline ?? 'N/A'}
                  </p>
                </div>
              </div>

              {detail.decision && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">Audited Decision Output</h3>
                    <span className="text-xs font-mono text-slate-600">
                      Status: {detail.decision.decisionStatus} · Confidence: {detail.decision.confidenceLevel}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900">{detail.decision.recommendation}</p>
                  <p className="text-xs text-slate-700 leading-relaxed">{detail.decision.rationale}</p>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-slate-500 block font-sans">Eligible Spend</span>
                      {detail.decision.financialCalculation.eligibleSpendUsd !== null
                        ? `$${detail.decision.financialCalculation.eligibleSpendUsd.toLocaleString()}`
                        : 'Missing evidence'}
                    </div>
                    <div>
                      <span className="text-slate-500 block font-sans">Confirmed Outcomes</span>
                      {detail.decision.outcomeVerification.eligibleConfirmedOutcomes ?? 'Missing evidence'}
                    </div>
                    <div>
                      <span className="text-slate-500 block font-sans">Computed CPO</span>
                      {detail.decision.computedCpoUsd !== null ? `$${detail.decision.computedCpoUsd}` : 'N/A'}
                    </div>
                    <div>
                      <span className="text-slate-500 block font-sans">Computed Net Value</span>
                      {detail.decision.computedNetValueUsd !== null
                        ? `$${detail.decision.computedNetValueUsd.toLocaleString()}`
                        : 'N/A'}
                    </div>
                  </div>

                  <div className="text-xs text-slate-700 border-t border-slate-200 pt-2">
                    <span className="font-semibold text-slate-900">Secondary Metric Evaluation: </span>
                    {detail.decision.secondaryEvaluation.explanation}
                    {detail.decision.secondaryEvaluation.unknownRecords > 0 && (
                      <span className="block font-mono text-amber-800 mt-1">
                        Bounds with {detail.decision.secondaryEvaluation.unknownRecords} unknown records: best={detail.decision.secondaryEvaluation.bestCasePct}% / worst={detail.decision.secondaryEvaluation.worstCasePct}%
                      </span>
                    )}
                  </div>
                </div>
              )}

              {detail.events.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-600">
                    12-Agent Auditable Execution Trace ({detail.events.length} steps)
                  </h3>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {detail.events.map((ev) => (
                      <div key={ev.eventId} className="px-3.5 py-2.5 flex flex-wrap items-baseline justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-mono text-slate-400 mr-2">{String(ev.stepIndex).padStart(2, '0')}.</span>
                          <span className="font-semibold text-slate-900">{ev.agentName}</span>
                          <span className="text-slate-400"> · </span>
                          <span className="text-slate-600">{ev.summary}</span>
                        </div>
                        <span
                          className={`font-mono shrink-0 ${
                            ev.status === 'completed'
                              ? 'text-emerald-700'
                              : ev.status === 'failed'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {ev.status} ({ev.durationMs}ms)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
