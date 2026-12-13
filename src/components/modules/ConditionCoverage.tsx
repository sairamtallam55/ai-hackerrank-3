import React, { useState } from 'react';
import type { ConditionEntry } from '../../shared/types';

interface ConditionCoverageProps {
  conditions: ConditionEntry[];
}

export function ConditionCoverage({ conditions }: ConditionCoverageProps) {
  const [category, setCategory] = useState('');
  const [unresolvedOnly, setUnresolvedOnly] = useState(false);

  const filtered = conditions.filter((c) => {
    if (category && c.category !== category) return false;
    if (unresolvedOnly && c.unresolved_status === 'resolved') return false;
    return true;
  });

  const resolvedCount = conditions.filter((c) => c.unresolved_status === 'resolved').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Dynamic Condition Registry</h1>
          <p className="text-sm text-slate-600 mt-1">
            Counted directly from ingested source files and specifications—never assuming an arbitrary fixed count.
          </p>
        </div>
        <p className="text-xs font-mono text-slate-600 tabular-nums">
          {conditions.length} discovered · {resolvedCount} resolved
        </p>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 p-4 flex flex-wrap items-center gap-4">
        <select
          aria-label="Filter condition category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
        >
          <option value="">All Categories</option>
          <option value="objective">objective</option>
          <option value="secondary_metric">secondary_metric</option>
          <option value="success_event">success_event</option>
          <option value="missing_value_policy">missing_value_policy</option>
          <option value="financial_rule">financial_rule</option>
          <option value="evidence_rule">evidence_rule</option>
        </select>

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={unresolvedOnly}
            onChange={(e) => setUnresolvedOnly(e.target.checked)}
          />
          Show unresolved / missing evidence only
        </label>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-4">Condition ID</th>
                <th className="py-3 px-4">Description & Rule</th>
                <th className="py-3 px-4">Source Location</th>
                <th className="py-3 px-4 text-right">Cases</th>
                <th className="py-3 px-4">Implementation / Test / Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    No conditions discovered yet. Upload marketing_requests.csv and problem_statement.md to generate the registry.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr key={c.condition_id} className="hover:bg-slate-50 align-top">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {c.condition_id}
                      <span className="block text-slate-400 font-normal">{c.category}</span>
                    </td>
                    <td className="py-3 px-4 max-w-md">
                      <p className="text-slate-900 font-medium">{c.description}</p>
                      <p className="text-slate-500 mt-0.5">{c.required_rule}</p>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      {c.source_file}
                      <span className="block text-slate-400">{c.source_location}</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {c.related_case_ids.length}
                    </td>
                    <td className="py-3 px-4 font-mono whitespace-nowrap">
                      <span className="text-slate-800">{c.implementation_status}</span>
                      <span className="text-slate-400"> · </span>
                      <span className={c.test_status === 'passed' ? 'text-emerald-700' : 'text-amber-700'}>
                        {c.test_status}
                      </span>
                      <span className="text-slate-400"> · </span>
                      <span className={c.evidence_status === 'verified' ? 'text-emerald-700' : 'text-amber-700'}>
                        ev:{c.evidence_status}
                      </span>
                    </td>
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
