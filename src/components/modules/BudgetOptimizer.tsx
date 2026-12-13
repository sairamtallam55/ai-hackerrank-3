import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiJson } from '../../lib/apiClient';

interface ChannelOptionForm {
  id: string;
  name: string;
  blockCostUsd: number;
  maxBlocks: number;
  expectedOutcomesPerBlock: number;
  outcomeValueUsd: number | null;
  incentiveCostUsd: number;
  secondaryMetricPct: number;
  requireFullBlocks: boolean;
}

interface BudgetOptimizationResult {
  objective: string;
  totalBudgetUsd: number;
  allocatedSpendUsd: number;
  unallocatedBudgetUsd: number;
  totalExpectedOutcomes: number;
  blendedCpoUsd: number | null;
  totalNetValueUsd: number | null;
  allocations: Array<{
    optionId: string;
    name: string;
    allocatedBlocks: number;
    allocatedSpendUsd: number;
    expectedOutcomes: number;
    expectedNetValueUsd: number | null;
    expectedCpoUsd: number | null;
    secondaryMetricPct: number;
    eligibleUnderSecondary: boolean;
  }>;
  notes: string[];
}

const DEFAULT_OPTIONS: ChannelOptionForm[] = [
  {
    id: 'ch-search',
    name: 'Paid Search Exact',
    blockCostUsd: 10000,
    maxBlocks: 4,
    expectedOutcomesPerBlock: 130,
    outcomeValueUsd: 160,
    incentiveCostUsd: 10,
    secondaryMetricPct: 5.2,
    requireFullBlocks: true,
  },
  {
    id: 'ch-social',
    name: 'Paid Social Retargeting',
    blockCostUsd: 8000,
    maxBlocks: 4,
    expectedOutcomesPerBlock: 112,
    outcomeValueUsd: 160,
    incentiveCostUsd: 15,
    secondaryMetricPct: 7.4,
    requireFullBlocks: true,
  },
  {
    id: 'ch-affiliate',
    name: 'Affiliate High-Volume',
    blockCostUsd: 6000,
    maxBlocks: 5,
    expectedOutcomesPerBlock: 95,
    outcomeValueUsd: 160,
    incentiveCostUsd: 20,
    secondaryMetricPct: 11.8,
    requireFullBlocks: true,
  },
];

export function BudgetOptimizer() {
  const [totalBudgetUsd, setTotalBudgetUsd] = useState(55000);
  const [objective, setObjective] = useState<'cost_per_outcome' | 'net_value' | 'max_confirmed_outcomes'>('net_value');
  const [secondaryOperator, setSecondaryOperator] = useState<'<=' | '>='>('<=');
  const [secondaryLimitPct, setSecondaryLimitPct] = useState(8.5);
  const [options, setOptions] = useState<ChannelOptionForm[]>(DEFAULT_OPTIONS);
  const [result, setResult] = useState<BudgetOptimizationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const runOptimization = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      const res = await apiJson<BudgetOptimizationResult>('/api/v1/optimize/budget', {
        method: 'POST',
        body: JSON.stringify({
          totalBudgetUsd: Number(totalBudgetUsd),
          objective,
          secondaryOperator,
          secondaryLimitPct: Number(secondaryLimitPct),
          options,
        }),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Optimization failed.');
    } finally {
      setRunning(false);
    }
  };

  const updateOption = (idx: number, patch: Partial<ChannelOptionForm>) => {
    setOptions((prev) => prev.map((o, i) => (i === idx ? { ...o, ...patch } : o)));
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Deterministic Budget Optimizer</h1>
        <p className="text-sm text-slate-600 mt-1">
          Enforces full booking blocks (no partial blocks), secondary constraint guardrails, and negative net-value protection using exact server-side arithmetic.
        </p>
      </div>

      <form onSubmit={runOptimization} className="rounded-xl bg-white border border-slate-200 p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="opt-budget" className="block text-xs font-medium text-slate-700 mb-1">
              Total Budget Cap (USD)
            </label>
            <input
              id="opt-budget"
              type="number"
              min={100}
              value={totalBudgetUsd}
              onChange={(e) => setTotalBudgetUsd(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="opt-objective" className="block text-xs font-medium text-slate-700 mb-1">
              Primary Objective
            </label>
            <select
              id="opt-objective"
              value={objective}
              onChange={(e) => setObjective(e.target.value as typeof objective)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="cost_per_outcome">cost_per_outcome</option>
              <option value="net_value">net_value</option>
              <option value="max_confirmed_outcomes">max_confirmed_outcomes</option>
            </select>
          </div>

          <div>
            <label htmlFor="opt-op" className="block text-xs font-medium text-slate-700 mb-1">
              Secondary Operator
            </label>
            <select
              id="opt-op"
              value={secondaryOperator}
              onChange={(e) => setSecondaryOperator(e.target.value as '<=' | '>=')}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-mono"
            >
              <option value="<=">&lt;= (Max Ceiling)</option>
              <option value=">=">&gt;= (Min Floor)</option>
            </select>
          </div>

          <div>
            <label htmlFor="opt-limit" className="block text-xs font-medium text-slate-700 mb-1">
              Secondary Limit (%)
            </label>
            <input
              id="opt-limit"
              type="number"
              step="0.1"
              value={secondaryLimitPct}
              onChange={(e) => setSecondaryLimitPct(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3">Channel / Booking Option</th>
                <th className="py-2.5 px-3">Block Cost ($)</th>
                <th className="py-2.5 px-3">Max Blocks</th>
                <th className="py-2.5 px-3">Outcomes / Block</th>
                <th className="py-2.5 px-3">Secondary Metric (%)</th>
                <th className="py-2.5 px-3">Full Blocks Only</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {options.map((opt, idx) => (
                <tr key={opt.id}>
                  <td className="py-2 px-3 font-medium text-slate-900">{opt.name}</td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`${opt.name} block cost`}
                      type="number"
                      value={opt.blockCostUsd}
                      onChange={(e) => updateOption(idx, { blockCostUsd: Number(e.target.value) })}
                      className="w-24 rounded border border-slate-300 px-2 py-1 font-mono"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`${opt.name} max blocks`}
                      type="number"
                      value={opt.maxBlocks}
                      onChange={(e) => updateOption(idx, { maxBlocks: Number(e.target.value) })}
                      className="w-16 rounded border border-slate-300 px-2 py-1 font-mono"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`${opt.name} outcomes per block`}
                      type="number"
                      value={opt.expectedOutcomesPerBlock}
                      onChange={(e) =>
                        updateOption(idx, { expectedOutcomesPerBlock: Number(e.target.value) })
                      }
                      className="w-20 rounded border border-slate-300 px-2 py-1 font-mono"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`${opt.name} secondary metric`}
                      type="number"
                      step="0.1"
                      value={opt.secondaryMetricPct}
                      onChange={(e) =>
                        updateOption(idx, { secondaryMetricPct: Number(e.target.value) })
                      }
                      className="w-20 rounded border border-slate-300 px-2 py-1 font-mono"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`${opt.name} full blocks only`}
                      type="checkbox"
                      checked={opt.requireFullBlocks}
                      onChange={(e) => updateOption(idx, { requireFullBlocks: e.target.checked })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={running}
            className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {running ? 'Optimizing...' : 'Compute Deterministic Allocation'}
          </button>
        </div>
      </form>

      {error && <p className="text-sm text-red-700">{error}</p>}

      {result && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Allocation Plan</h2>
            <div className="grid grid-cols-2 gap-4 text-xs font-mono tabular-nums">
              <div>
                <span className="text-slate-500 block font-sans">Allocated Spend</span>
                <span className="text-base font-bold text-slate-900">
                  ${result.allocatedSpendUsd.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">Unallocated Remainder</span>
                <span className="text-base font-bold text-slate-900">
                  ${result.unallocatedBudgetUsd.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">Expected Outcomes</span>
                <span className="text-base font-bold text-slate-900">
                  {result.totalExpectedOutcomes}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block font-sans">Blended CPO / Net Value</span>
                <span className="text-base font-bold text-slate-900">
                  ${result.blendedCpoUsd ?? 'N/A'} / ${result.totalNetValueUsd?.toLocaleString() ?? 'N/A'}
                </span>
              </div>
            </div>

            <div className="divide-y divide-slate-100 border-t border-slate-200 pt-2 text-xs">
              {result.allocations.map((line) => (
                <div key={line.optionId} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">{line.name}</p>
                    <p className="text-slate-500">
                      {line.eligibleUnderSecondary
                        ? `${line.allocatedBlocks} blocks · ${line.expectedOutcomes} outcomes`
                        : `Excluded: secondary ${line.secondaryMetricPct}% violates guardrail`}
                    </p>
                  </div>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    ${line.allocatedSpendUsd.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 p-6">
            <h2 className="text-base font-bold text-slate-900 mb-4">Spend Allocation Chart</h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={result.allocations}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip formatter={(val) => `$${Number(val).toLocaleString()}`} />
                  <Bar dataKey="allocatedSpendUsd" fill="#1d4ed8" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
