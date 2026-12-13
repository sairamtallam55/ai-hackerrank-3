import React, { useState } from 'react';
import type { ConditionEntry, IngestionReport } from '../../shared/types';

interface InterviewPrepProps {
  report: IngestionReport | null;
  conditions: ConditionEntry[];
  decidedCount: number;
  evidenceCount: number;
}

export function InterviewPrep({
  report,
  conditions,
  decidedCount,
  evidenceCount,
}: InterviewPrepProps) {
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  const qaList = [
    {
      q: 'Why does CampaignIQ AI run deterministic TypeScript financial engines instead of asking Gemini to calculate CPO and net value?',
      a: `Language models are probabilistic and can introduce rounding drift or silently coerce blank cells to zero. Our Financial Analysis Agent executes exact TypeScript formulas for cost_per_outcome, net_value, max_confirmed_outcomes, full booking blocks (floor(budget / blockSize)), and deductions. Gemini ('gemini-4-hydrogen') only synthesizes structured rationales strictly bounded to those deterministic outputs.`,
    },
    {
      q: 'How do you handle blank outcome_value_usd and incentive_cost_usd cells in the dataset?',
      a: report
        ? `In the currently loaded file (${report.fileName}), ${report.blankCounts.outcome_value_usd} rows have blank outcome_value_usd and ${report.blankCounts.incentive_cost_usd} rows have blank incentive_cost_usd. Our CSV parser preserves every blank as null rather than zero. Net value computation halts as incomplete unless an uploaded financial agreement or official problem_statement.md rule explicitly defines the missing value.`
        : 'Every blank numeric cell is preserved as null during RFC-4180 CSV ingestion and never coerced to zero without an explicit official specification or linked evidence ledger.',
    },
    {
      q: 'How does the Secondary Metric Engine prevent constraint inversion and handle unresolved records?',
      a: `Every metric uses its explicit operator (<=, >=, <, >, =) from the dataset without inverting direction. When unknown or pending audit records exist, the engine computes observed, best-case, and worst-case bounds ([lowPct, highPct]) plus additional tolerable failures. If bounds straddle the threshold, the case is marked uncertain_unknown_records instead of assuming unknown equals zero.`,
    },
    {
      q: 'How do you prevent false causal claims when comparing ad creatives or variants?',
      a: `Our Attribution Analysis Agent computes a pooled two-proportion z-test (two-tailed p-value) AND runs a Sample Ratio Mismatch (SRM) chi-square audit on variant exposure splits. Only randomized experiments passing both SRM (chi-square < 6.635) and statistical significance (p < 0.05) with zero unaddressed confounders are classified as demonstrated_causal.`,
    },
    {
      q: 'How does batch execution scale safely to 500 marketing requests without losing progress on server restarts?',
      a: `Batch jobs never execute 500 cases in a single unbounded HTTP request. The Batch Runner uses bounded concurrency (1–4 workers), per-case atomic disk checkpoints (write-to-temp + fs.renameSync), pause/resume/cancel controls, and Idempotency-Key deduplication. Currently ${decidedCount} case(s) have persisted decisions, ${evidenceCount} evidence record(s) are linked, and ${conditions.length} dynamic condition(s) are registered.`,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">AI Interview & Technical Defense Prep</h1>
        <p className="text-sm text-slate-600 mt-1">
          Grounded technical Q&A tied directly to your active dataset counts, deterministic math architecture, and verification methodology.
        </p>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 divide-y divide-slate-200">
        {qaList.map((item, idx) => {
          const isOpen = openIdx === idx;
          return (
            <div key={idx} className="p-5">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenIdx(isOpen ? null : idx)}
                className="w-full flex items-center justify-between gap-4 text-left"
              >
                <span className="text-sm font-bold text-slate-900">
                  {String(idx + 1).padStart(2, '0')}. {item.q}
                </span>
                <span className="text-xs font-mono text-blue-700 shrink-0">
                  {isOpen ? 'Hide' : 'Show'}
                </span>
              </button>
              {isOpen && (
                <p className="mt-3 text-sm text-slate-700 leading-relaxed border-t border-slate-100 pt-3">
                  {item.a}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
