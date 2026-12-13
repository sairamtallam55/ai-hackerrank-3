import React, { useState } from 'react';
import type { DatasetNamespace, IngestionReport } from '../../shared/types';
import { apiJson } from '../../lib/apiClient';
import { uploadFileResumable } from '../../lib/resilience';

interface DataUploadCenterProps {
  namespace: DatasetNamespace;
  report: IngestionReport | null;
  problemStatementFileName: string | null;
  evidenceCount: number;
  onRefreshAll: () => Promise<void>;
  onSwitchNamespace: (ns: DatasetNamespace) => void;
}

export function DataUploadCenter({
  namespace,
  report,
  problemStatementFileName,
  evidenceCount,
  onRefreshAll,
  onSwitchNamespace,
}: DataUploadCenterProps) {
  const [csvProgress, setCsvProgress] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [specText, setSpecText] = useState('');
  const [evidenceCampaigns, setEvidenceCampaigns] = useState('');
  const [evidenceCases, setEvidenceCases] = useState('');

  const handleCsvUpload = async (file: File) => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    setCsvProgress(0);
    try {
      const res = await uploadFileResumable({
        file,
        namespace,
        uploadKind: 'marketing_csv',
        onProgress: (pct) => setCsvProgress(pct),
      });
      const rpt = res.report as IngestionReport | undefined;
      setStatusMessage(
        `Ingested ${rpt?.totalRowsRead ?? 0} rows from ${file.name} into "${namespace}" namespace (${rpt?.uniqueCampaigns ?? 0} campaigns, ${rpt?.distinctSuccessEvents.length ?? 0} success events).`
      );
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSpecFileUpload = async (file: File) => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('namespace', namespace);
      const res = await apiJson<{ fileName: string; conditionCount: number }>(
        '/api/v1/upload/problem-statement',
        { method: 'POST', body: form }
      );
      setStatusMessage(
        `Uploaded specification ${res.fileName}. Dynamic condition registry updated to ${res.conditionCount} entries.`
      );
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Specification upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSpecText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!specText.trim()) return;
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await apiJson<{ fileName: string; conditionCount: number }>(
        '/api/v1/upload/problem-statement',
        {
          method: 'POST',
          body: JSON.stringify({
            namespace,
            fileName: 'problem_statement.md',
            content: specText,
          }),
        }
      );
      setStatusMessage(
        `Saved ${res.fileName}. Condition registry now contains ${res.conditionCount} entries.`
      );
      setSpecText('');
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save specification.');
    } finally {
      setBusy(false);
    }
  };

  const handleEvidenceFile = async (file: File) => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('namespace', namespace);
      form.append('relatedCampaignIds', evidenceCampaigns);
      form.append('relatedCaseIds', evidenceCases);
      const res = await apiJson<{ count?: number; duplicate?: boolean }>('/api/v1/evidence/upload', {
        method: 'POST',
        body: form,
      });
      setStatusMessage(
        res.duplicate
          ? `File ${file.name} already exists in this namespace (duplicate prevented via SHA-256).`
          : `Added ${res.count ?? 1} evidence record(s) from ${file.name}.`
      );
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evidence upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDevFixture = async () => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await apiJson<{ notice: string; evidenceCount: number; conditionCount: number }>(
        '/api/v1/datasets/load-dev-fixture',
        { method: 'POST' }
      );
      onSwitchNamespace('dev_fixture');
      setStatusMessage(
        `${res.notice} (${res.evidenceCount} evidence files, ${res.conditionCount} conditions).`
      );
      await onRefreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load development fixture.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Data Upload & Validation Center</h1>
          <p className="text-sm text-slate-600 mt-1">
            Ingest <span className="font-mono text-slate-900">marketing_requests.csv</span> via resumable chunked uploads, attach <span className="font-mono text-slate-900">problem_statement.md</span>, and link supporting evidence files.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleLoadDevFixture()}
          className="px-4 py-2 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          Load Quarantined Dev Fixture (Non-Official)
        </button>
      </div>

      {statusMessage && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {statusMessage}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 1. Official CSV Upload */}
        <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">1. Marketing Requests CSV</h2>
            <p className="text-xs text-slate-500 mt-1">
              Target namespace: <span className="font-mono font-semibold text-slate-800">{namespace}</span> · Validates all 13 columns, preserves blank cells, and checks unique case IDs.
            </p>
          </div>
          <label className="block cursor-pointer rounded-lg border-2 border-dashed border-slate-300 hover:border-blue-500 bg-slate-50 p-5 text-center transition-colors">
            <span className="block text-sm font-semibold text-slate-800">
              Select marketing_requests.csv
            </span>
            <span className="block text-xs text-slate-500 mt-1">
              Resumable 256 KiB chunked transfer with SHA-256 verification
            </span>
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleCsvUpload(file);
                e.currentTarget.value = '';
              }}
            />
          </label>
          {csvProgress !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-slate-600 font-mono">
                <span>Chunk upload progress</span>
                <span>{csvProgress}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{ width: `${csvProgress}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* 2. Problem Statement Upload */}
        <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">2. Problem Statement & Rules</h2>
            <p className="text-xs text-slate-500 mt-1">
              Status: {problemStatementFileName ? `Loaded (${problemStatementFileName})` : 'Not uploaded yet'}
            </p>
          </div>
          <label className="block cursor-pointer rounded-lg border border-dashed border-slate-300 hover:border-blue-500 bg-slate-50 p-3 text-center">
            <span className="text-xs font-semibold text-slate-800">Upload problem_statement.md / .txt</span>
            <input
              type="file"
              accept=".md,.txt,text/markdown,text/plain"
              disabled={busy}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleSpecFileUpload(file);
                e.currentTarget.value = '';
              }}
            />
          </label>
          <form onSubmit={handleSaveSpecText} className="space-y-2">
            <label htmlFor="spec-paste" className="block text-xs font-medium text-slate-700">
              Or paste official rule notes
            </label>
            <textarea
              id="spec-paste"
              rows={3}
              value={specText}
              onChange={(e) => setSpecText(e.target.value)}
              placeholder="- Missing incentive_cost_usd rules&#10;- Attribution & return-window definitions"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={busy || !specText.trim()}
              className="w-full py-2 px-3 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Parse & Register Rules
            </button>
          </form>
        </div>

        {/* 3. Evidence & Media Upload */}
        <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">3. Evidence & Media Corpus</h2>
            <p className="text-xs text-slate-500 mt-1">
              Currently linked: <span className="font-mono font-semibold text-slate-900">{evidenceCount}</span> file(s) · Supports CSV, JSON, PDF, MD, ZIP, PNG/JPG, MP4
            </p>
          </div>
          <div className="space-y-2">
            <label htmlFor="ev-campaigns" className="block text-xs font-medium text-slate-700">
              Link Campaign IDs (comma-separated)
            </label>
            <input
              id="ev-campaigns"
              type="text"
              value={evidenceCampaigns}
              onChange={(e) => setEvidenceCampaigns(e.target.value)}
              placeholder="CMP-ALPHA, CMP-BETA"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
            />
            <label htmlFor="ev-cases" className="block text-xs font-medium text-slate-700">
              Link Case IDs (optional, comma-separated)
            </label>
            <input
              id="ev-cases"
              type="text"
              value={evidenceCases}
              onChange={(e) => setEvidenceCases(e.target.value)}
              placeholder="CASE-101, CASE-102"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
            />
          </div>
          <label className="block cursor-pointer rounded-lg border-2 border-dashed border-slate-300 hover:border-blue-500 bg-slate-50 p-4 text-center">
            <span className="block text-xs font-semibold text-slate-800">
              Attach Evidence Document or ZIP Archive
            </span>
            <input
              type="file"
              disabled={busy}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleEvidenceFile(file);
                e.currentTarget.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {/* Detailed Ingestion Report */}
      {report && (
        <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Verified Ingestion Report</h2>
            <span className="text-xs font-mono text-slate-500">
              Ingested {new Date(report.ingestedAt).toLocaleString()}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">500 Rows Check</p>
              <p className="mt-1 font-mono font-semibold text-slate-900">
                {report.totalRowsRead} ({report.matchesOfficialProfile.rows500 ? 'PASS' : 'DIFF'})
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">Unique Case IDs</p>
              <p className="mt-1 font-mono font-semibold text-slate-900">
                {report.uniqueCaseIds} ({report.duplicateCaseIds.length} dup)
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">Unique Campaigns</p>
              <p className="mt-1 font-mono font-semibold text-slate-900">
                {report.uniqueCampaigns} (target 30)
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">Success Events</p>
              <p className="mt-1 font-mono font-semibold text-slate-900">
                {report.distinctSuccessEvents.length} (target 30)
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">Secondary Metrics</p>
              <p className="mt-1 font-mono font-semibold text-slate-900">
                {report.distinctSecondaryMetrics.length} (target 33)
              </p>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">Invalid Dates</p>
              <p className="mt-1 font-mono font-semibold text-slate-900">
                {report.invalidDateRows.length}
              </p>
            </div>
          </div>

          {report.warnings.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-200 pt-4">
              <p className="text-xs font-semibold text-slate-800">Data Quality Observations</p>
              <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1">
                {report.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
