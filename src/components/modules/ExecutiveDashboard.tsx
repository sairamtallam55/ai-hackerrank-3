import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CampaignSummary,
  DatasetNamespace,
  HealthResponse,
  IngestionReport,
} from '../../shared/types';
import { SilkHeroCanvas } from '../SilkHeroCanvas';
import type { ModuleId } from '../SidebarNav';

interface ExecutiveDashboardProps {
  namespace: DatasetNamespace;
  report: IngestionReport | null;
  campaigns: CampaignSummary[];
  health: HealthResponse | null;
  counts: {
    evidenceCount: number;
    conditionCount: number;
    decidedCount: number;
    evaluatedCount: number;
    problemStatementLoaded: boolean;
  };
  lowPowerMode: boolean;
  onNavigate: (id: ModuleId) => void;
  onLoadDevFixture: () => Promise<void>;
  loadingFixture: boolean;
}

const CHART_COLORS = ['#1d4ed8', '#0f766e', '#b45309', '#475569'];

export function ExecutiveDashboard({
  namespace,
  report,
  campaigns,
  health,
  counts,
  lowPowerMode,
  onNavigate,
  onLoadDevFixture,
  loadingFixture,
}: ExecutiveDashboardProps) {
  const objectiveChartData = report
    ? Object.entries(report.objectiveDistribution).map(([name, value]) => ({
        name,
        requests: value,
      }))
    : [];

  const topCampaignData = campaigns.slice(0, 8).map((c) => ({
    campaign: c.campaign_id,
    budget: c.totalBudgetUsd,
    requests: c.requestCount,
  }));

  const isOfficialEmpty = namespace === 'official' && (!report || report.totalRowsRead === 0);

  return (
    <div className="space-y-8">
      {/* Interactive Silk Hero Surface */}
      <SilkHeroCanvas lowPowerMode={lowPowerMode}>
        <div className="max-w-3xl space-y-4">
          <p className="text-xs font-medium tracking-wide text-blue-300">
            CampaignIQ AI · Evidence-Driven Marketing Decision Platform
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
            Deterministic marketing optimization, verified outcomes, and auditable agent execution
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
            Move your pointer across the silk surface. Every recommendation on this platform is backed by exact financial arithmetic, preserved blank-value semantics, and cited source evidence—never fabricated metrics.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('upload')}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap"
            >
              Open Data Upload Center
            </button>
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-white/10 text-white border border-white/20 hover:bg-white/20 transition-colors whitespace-nowrap"
            >
              Launch Agent Workspace
            </button>
            {isOfficialEmpty && (
              <button
                type="button"
                disabled={loadingFixture}
                onClick={() => void onLoadDevFixture()}
                className="px-4 py-2.5 text-sm font-medium rounded-lg text-amber-200 border border-amber-400/40 hover:bg-amber-500/15 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {loadingFixture ? 'Loading Fixture...' : 'Load Non-Official Dev Fixture'}
              </button>
            )}
          </div>
        </div>
      </SilkHeroCanvas>

      {/* Honest Stage 1 Missing Materials Notice when Official CSV is absent */}
      {isOfficialEmpty && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-6 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">
              Official Challenge Dataset Not Yet Uploaded
            </h2>
            <span className="text-xs font-mono text-amber-900 tabular-nums">
              Official Rows Ingested: 0 / 500
            </span>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            No fabricated official rows are shown. Upload the official <span className="font-mono text-slate-900">marketing_requests.csv</span>, <span className="font-mono text-slate-900">problem_statement.md</span>, and supporting evidence files in the Data Upload Center to verify all 500 requests, 30 campaigns, 30 success events, and 33 secondary metrics. To test all 15 modules immediately without touching the official namespace, load the quarantined Non-Official Dev Fixture.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-amber-200/80 text-xs text-slate-700">
            <div>
              <p className="font-semibold text-slate-900">marketing_requests.csv</p>
              <p className="mt-0.5 text-amber-800">Missing — Required for 500-row validation</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">problem_statement.md</p>
              <p className="mt-0.5 text-amber-800">
                {counts.problemStatementLoaded ? 'Loaded' : 'Missing — Required for blank-value & spec rules'}
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">Evidence & Media Corpus</p>
              <p className="mt-0.5 text-amber-800">
                {counts.evidenceCount > 0 ? `${counts.evidenceCount} files linked` : 'Missing — Required for verified outcomes'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Primary KPI Summary Strip (Clean unboxed typography with subtle hairline grid) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Requests Ingested</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {report?.totalRowsRead ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {report ? `${report.uniqueCaseIds} unique IDs · ${report.uniqueCampaigns} campaigns` : 'Awaiting CSV upload'}
          </p>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Decisions Executed</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {counts.decidedCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {counts.evaluatedCount} independently evaluated
          </p>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Evidence & Conditions</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {counts.evidenceCount} / {counts.conditionCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Evidence records / registered conditions
          </p>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Backend & Gemini Status</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {health?.status === 'healthy' ? 'Healthy' : 'Checking'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {health?.dependencies.gemini.configured
              ? `Server Gemini ready (${health.dependencies.gemini.model})`
              : 'Deterministic mode (API key unset)'}
          </p>
        </div>
      </div>

      {/* Real Analytical Charts (Recharts) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl bg-white border border-slate-200 p-6">
          <div className="mb-4">
            <h2 className="text-base font-bold text-slate-900">Objective Distribution</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Actual counts parsed from the active dataset ({namespace === 'official' ? 'Official' : 'Dev Fixture'})
            </p>
          </div>
          {objectiveChartData.length === 0 ? (
            <div className="h-60 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 rounded-lg p-6">
              <p className="text-sm font-medium text-slate-700">No objective data ingested yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Upload marketing_requests.csv or load the development fixture to populate distributions.
              </p>
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={objectiveChartData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip />
                  <Bar
                    dataKey="requests"
                    radius={[6, 6, 0, 0]}
                    isAnimationActive={!lowPowerMode}
                    animationDuration={250}
                  >
                    {objectiveChartData.map((entry, idx) => (
                      <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-6">
          <div className="mb-4">
            <h2 className="text-base font-bold text-slate-900">Top Campaigns by Budget Cap (USD)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Aggregated from preserved budget_usd values across unique campaign IDs
            </p>
          </div>
          {topCampaignData.length === 0 ? (
            <div className="h-60 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 rounded-lg p-6">
              <p className="text-sm font-medium text-slate-700">No campaign budgets available</p>
              <p className="text-xs text-slate-500 mt-1">
                Ingest a CSV dataset to analyze campaign spend ceilings and request coverage.
              </p>
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topCampaignData} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="campaign" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip formatter={(val) => `$${Number(val).toLocaleString()}`} />
                  <Bar
                    dataKey="budget"
                    fill="#1d4ed8"
                    radius={[6, 6, 0, 0]}
                    isAnimationActive={!lowPowerMode}
                    animationDuration={250}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Data Quality & Blank-Value Audit Summary */}
      {report && (
        <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Dataset Verification & Blank-Value Audit</h2>
            <span className="text-xs font-mono text-slate-500">
              {report.fileName} · SHA-256: {report.sha256.slice(0, 12)}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-sm">
            <div>
              <p className="text-xs text-slate-500">Columns</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums">{report.columnCount} / 13</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Success Events</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums">{report.distinctSuccessEvents.length}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Secondary Metrics</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums">{report.distinctSecondaryMetrics.length}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Blank outcome_value</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums">{report.blankCounts.outcome_value_usd}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Blank incentive_cost</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums">{report.blankCounts.incentive_cost_usd}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Operators (&lt;= / &gt;=)</p>
              <p className="font-mono font-semibold text-slate-900 tabular-nums">
                {report.secondaryOperatorDistribution['<='] ?? 0} / {report.secondaryOperatorDistribution['>='] ?? 0}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
