import React, { useState } from 'react';
import type { EvidenceRecord } from '../../shared/types';

interface EvidenceExplorerProps {
  evidence: EvidenceRecord[];
}

export function EvidenceExplorer({ evidence }: EvidenceExplorerProps) {
  const [query, setQuery] = useState('');
  const [onlyConflicts, setOnlyConflicts] = useState(false);

  const filtered = evidence.filter((ev) => {
    if (onlyConflicts && !ev.conflictFlag) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      ev.title.toLowerCase().includes(q) ||
      ev.fileName.toLowerCase().includes(q) ||
      ev.summary.toLowerCase().includes(q) ||
      ev.relatedCampaignIds.some((c) => c.toLowerCase().includes(q)) ||
      ev.relatedCaseIds.some((c) => c.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Evidence Explorer & Citation Audit</h1>
          <p className="text-sm text-slate-600 mt-1">
            Inspect every uploaded ledger, agreement, experiment log, and document linked to campaigns and case IDs.
          </p>
        </div>
        <span className="text-xs font-mono text-slate-600 tabular-nums">
          {filtered.length} of {evidence.length} records
        </span>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 p-4 flex flex-wrap items-center gap-4">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by file name, campaign ID, case ID, or summary..."
          aria-label="Filter evidence records"
          className="flex-1 min-w-[220px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={onlyConflicts}
            onChange={(e) => setOnlyConflicts(e.target.checked)}
          />
          Show flagged conflicts / unknowns only
        </label>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl bg-white border border-slate-200 p-10 text-center">
          <p className="text-sm font-medium text-slate-700">No evidence records match the current filter.</p>
          <p className="text-xs text-slate-500 mt-1">
            Upload official CSV, JSON, PDF, Markdown, or ZIP evidence files in the Data Upload Center.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((ev) => (
            <article key={ev.id} className="rounded-xl bg-white border border-slate-200 p-5 space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">{ev.title}</h2>
                <span className="text-xs font-mono text-slate-500">
                  {ev.fileName} · {ev.locationRef} · v{ev.version}
                </span>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">{ev.summary}</p>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 pt-1">
                <span>Confidence: <strong className="text-slate-800">{ev.confidence}</strong></span>
                <span aria-hidden="true">·</span>
                <span>Campaigns: <span className="font-mono text-slate-800">{ev.relatedCampaignIds.join(', ') || 'Unassigned'}</span></span>
                <span aria-hidden="true">·</span>
                <span>Cases: <span className="font-mono text-slate-800">{ev.relatedCaseIds.join(', ') || 'Campaign-wide'}</span></span>
                {ev.effectiveDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Effective: <span className="font-mono text-slate-800">{ev.effectiveDate}</span></span>
                  </>
                )}
              </div>
              {ev.conflictFlag && ev.conflictNotes && (
                <p className="text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Conflict / Unresolved Record Notice: {ev.conflictNotes}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
