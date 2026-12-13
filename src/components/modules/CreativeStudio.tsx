import React, { useEffect, useRef, useState } from 'react';
import type { DatasetNamespace, EvidenceRecord } from '../../shared/types';
import { apiJson } from '../../lib/apiClient';

interface CreativeStudioProps {
  namespace: DatasetNamespace;
  evidence: EvidenceRecord[];
  onRefresh: () => Promise<void>;
}

export function CreativeStudio({ namespace, evidence, onRefresh }: CreativeStudioProps) {
  const mediaEvidence = evidence.filter((e) => e.fileType === 'image' || e.fileType === 'video');
  const [campaignId, setCampaignId] = useState('');
  const [analyzeWithGemini, setAnalyzeWithGemini] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Scenario 9 defensive audio-route change listener for local preview videos
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [routePauseNotice, setRoutePauseNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!navigator.mediaDevices || !('addEventListener' in navigator.mediaDevices)) return;
    const handleDeviceChange = () => {
      if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
        setRoutePauseNotice(
          'Playback paused automatically after an audio output device change to avoid unintended speaker audio.'
        );
      }
    };
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
  }, []);

  const handleUploadCreative = async (file: File) => {
    setUploading(true);
    setError(null);
    setMessage(null);

    if (file.type.startsWith('video/')) {
      setPreviewUrl(URL.createObjectURL(file));
    }

    try {
      const form = new FormData();
      form.append('file', file);
      form.append('namespace', namespace);
      form.append('relatedCampaignIds', campaignId);
      form.append('analyzeWithGemini', String(analyzeWithGemini));

      await apiJson('/api/v1/evidence/upload', { method: 'POST', body: form });
      setMessage(`Uploaded creative asset ${file.name} and linked to evidence registry.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Creative upload failed.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Creative Intelligence Studio</h1>
        <p className="text-sm text-slate-600 mt-1">
          Inspect real uploaded campaign images and video assets via server-side Gemini multimodal analysis without fabricating timestamps or unproven causal claims.
        </p>
      </div>

      <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label htmlFor="creative-cmp" className="block text-xs font-medium text-slate-700 mb-1">
              Campaign ID (optional)
            </label>
            <input
              id="creative-cmp"
              value={campaignId}
              onChange={(e) => setCampaignId(e.target.value)}
              placeholder="CMP-BETA"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pb-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={analyzeWithGemini}
              onChange={(e) => setAnalyzeWithGemini(e.target.checked)}
            />
            Run Gemini multimodal inspection on upload
          </label>
          <label className="block cursor-pointer text-center rounded-lg bg-blue-600 hover:bg-blue-700 text-white py-2.5 px-4 text-xs font-semibold transition-colors">
            {uploading ? 'Uploading & Analyzing...' : 'Upload Image / Video Asset'}
            <input
              type="file"
              accept="image/*,video/*"
              disabled={uploading}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadCreative(file);
                e.currentTarget.value = '';
              }}
            />
          </label>
        </div>

        {message && <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-3">{message}</p>}
        {error && <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">{error}</p>}
        {routePauseNotice && (
          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
            {routePauseNotice}
          </p>
        )}

        {previewUrl && (
          <div className="pt-2">
            <p className="text-xs font-medium text-slate-600 mb-1.5">Local Video Preview (Audio-Route Safe Guard Active)</p>
            <video ref={videoRef} src={previewUrl} controls className="max-h-64 rounded-lg border border-slate-200" />
          </div>
        )}
      </div>

      <div className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Uploaded Media Evidence</h2>
          <span className="text-xs font-mono text-slate-500">{mediaEvidence.length} media file(s)</span>
        </div>

        {mediaEvidence.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center border border-dashed border-slate-200 rounded-lg">
            No image or video creatives have been uploaded for this workspace yet. Visual findings and video timestamps are never invented.
          </p>
        ) : (
          <div className="divide-y divide-slate-200">
            {mediaEvidence.map((item) => (
              <div key={item.id} className="py-4 space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">{item.fileName}</p>
                  <span className="text-xs font-mono text-slate-500">
                    {item.mimeType} · {(item.byteSize / 1024).toFixed(1)} KB
                  </span>
                </div>
                <p className="text-xs text-slate-700">{item.summary}</p>
                <p className="text-xs text-amber-800">
                  Causal attribution policy: Visual inspection describes creative attributes only and never claims lift without a valid randomized A/B experiment.
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
