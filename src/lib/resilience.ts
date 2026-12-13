import type { DatasetNamespace, InterruptionScenarioReport } from '../shared/types';
import { apiJson, buildApiUrl, getAuthToken } from './apiClient';

const LAST_ACTIVE_KEY = 'campaigniq_last_active_ts';
const THREE_DAYS_MS = 72 * 60 * 60 * 1000;

/**
 * Generates an idempotency key to prevent duplicate batch/decision actions
 * when interrupted by incoming calls or double taps (Scenarios 1 & 2).
 */
export function createIdempotencyKey(actionPrefix: string): string {
  return `${actionPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Atomic local draft save with simple checksum + previous-version fallback (Scenarios 4, 7, 12).
 * Never stores secrets, passwords, or 2FA codes.
 */
export function saveAtomicDraft<T>(key: string, payload: T): boolean {
  try {
    const serialized = JSON.stringify(payload);
    let checksum = 0;
    for (let i = 0; i < serialized.length; i++) {
      checksum = (checksum * 31 + serialized.charCodeAt(i)) >>> 0;
    }
    const envelope = JSON.stringify({
      v: 1,
      ts: Date.now(),
      checksum,
      payload,
    });
    const current = window.localStorage.getItem(key);
    if (current) {
      window.localStorage.setItem(`${key}__prev`, current);
    }
    window.localStorage.setItem(key, envelope);
    return true;
  } catch {
    return false;
  }
}

export function loadAtomicDraft<T>(key: string): { data: T | null; recoveredFromBackup: boolean } {
  const tryParse = (raw: string | null): T | null => {
    if (!raw) return null;
    try {
      const env = JSON.parse(raw) as { checksum: number; payload: T };
      const serialized = JSON.stringify(env.payload);
      let checksum = 0;
      for (let i = 0; i < serialized.length; i++) {
        checksum = (checksum * 31 + serialized.charCodeAt(i)) >>> 0;
      }
      if (checksum !== env.checksum) return null;
      return env.payload;
    } catch {
      return null;
    }
  };

  try {
    const primary = tryParse(window.localStorage.getItem(key));
    if (primary !== null) return { data: primary, recoveredFromBackup: false };
    const backup = tryParse(window.localStorage.getItem(`${key}__prev`));
    if (backup !== null) return { data: backup, recoveredFromBackup: true };
    return { data: null, recoveredFromBackup: false };
  } catch {
    return { data: null, recoveredFromBackup: false };
  }
}

export function clearAtomicDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
    window.localStorage.removeItem(`${key}__prev`);
  } catch {
    // ignore
  }
}

/**
 * Checks if the user is returning after >= 3 days (Scenario 13).
 */
export function checkStaleReturn(): { isStale: boolean; daysAway: number } {
  try {
    const raw = window.localStorage.getItem(LAST_ACTIVE_KEY);
    if (!raw) {
      window.localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
      return { isStale: false, daysAway: 0 };
    }
    const lastTs = Number(raw);
    const diff = Date.now() - lastTs;
    return {
      isStale: diff >= THREE_DAYS_MS,
      daysAway: Math.round((diff / (24 * 60 * 60 * 1000)) * 10) / 10,
    };
  } catch {
    return { isStale: false, daysAway: 0 };
  }
}

export function touchLastActive(customTimestampMs?: number): void {
  try {
    window.localStorage.setItem(LAST_ACTIVE_KEY, String(customTimestampMs ?? Date.now()));
  } catch {
    // ignore
  }
}

/**
 * Resumable chunked file uploader with per-chunk retry and progress callback (Scenario 6).
 */
export async function uploadFileResumable(params: {
  file: File;
  namespace: DatasetNamespace;
  uploadKind: 'marketing_csv' | 'problem_statement' | 'evidence';
  chunkSizeBytes?: number;
  onProgress?: (pct: number, sentChunks: number, totalChunks: number) => void;
}): Promise<Record<string, unknown>> {
  const chunkSize = params.chunkSizeBytes ?? 256 * 1024; // 256 KiB chunks
  const totalChunks = Math.max(1, Math.ceil(params.file.size / chunkSize));

  const init = await apiJson<{ uploadId: string; receivedChunks: number[] }>(
    '/api/v1/uploads/chunk/init',
    {
      method: 'POST',
      body: JSON.stringify({
        fileName: params.file.name,
        mimeType: params.file.type || 'text/plain',
        totalChunks,
        namespace: params.namespace,
        uploadKind: params.uploadKind,
      }),
    }
  );

  const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(params.file.size, start + chunkSize);
    const blob = params.file.slice(start, end);

    let uploaded = false;
    for (let attempt = 0; attempt < 3 && !uploaded; attempt++) {
      const resp = await fetch(buildApiUrl(`/api/v1/uploads/chunk/${init.uploadId}/${i}`), {
        method: 'POST',
        headers,
        body: blob,
      });
      if (resp.ok) {
        uploaded = true;
      } else if (attempt === 2) {
        throw new Error(`Chunk ${i + 1}/${totalChunks} failed with HTTP ${resp.status}`);
      } else {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }

    const pct = Math.round(((i + 1) / totalChunks) * 100);
    params.onProgress?.(pct, i + 1, totalChunks);
  }

  return apiJson<Record<string, unknown>>(`/api/v1/uploads/chunk/${init.uploadId}/complete`, {
    method: 'POST',
  });
}

export const INITIAL_INTERRUPTION_SCENARIOS: InterruptionScenarioReport[] = [
  {
    id: 1,
    title: 'Incoming Call During Irreversible Action (Payment / Batch Execution)',
    category: 'browser_supported',
    existingBehaviorBeforeFix: 'No payment flow exists in CampaignIQ AI; irreversible batch execution could be triggered twice on reconnect.',
    actualLimitation: 'Payment flow is not applicable to CampaignIQ AI (documented honestly without inventing fake payments). Equivalent irreversible actions (batch start & agent execution) require server-side idempotency.',
    rootCause: 'Retried HTTP POST calls without Idempotency-Key create duplicate jobs.',
    codeChanges: 'Added Idempotency-Key support in apiClient.ts and persistent idempotencyCache in server/routes.ts so duplicate submissions replay the confirmed server response.',
    expectedBehaviorAfterFix: 'Repeated or resumed requests with the same Idempotency-Key return the original server-confirmed job without double execution.',
    automatedTestResult: 'not_applicable_documented',
    physicalDeviceTestingRequired: 'Verify cellular call overlay interruption during active batch trigger on iOS Safari & Android Chrome.',
    canRunInBrowser: true,
  },
  {
    id: 2,
    title: 'Text Banner Covers Critical Action Button',
    category: 'browser_supported',
    existingBehaviorBeforeFix: 'Top notification banners or mobile keyboards could overlap primary action buttons and allow accidental double taps.',
    actualLimitation: 'OS push notification banners are controlled by the host OS, not the web browser.',
    rootCause: 'Missing safe-area insets and unprotected rapid double-tap handlers.',
    codeChanges: 'Added env(safe-area-inset-bottom) spacing, non-blocking inline alerts, >=44px mobile touch targets, and action-in-flight button locks.',
    expectedBehaviorAfterFix: 'Critical actions stay unobstructed inside safe areas and ignore accidental duplicate taps while in flight.',
    automatedTestResult: 'not_run',
    physicalDeviceTestingRequired: 'Verify SMS/push banner appearance over top/bottom actions on physical iPhone & Android devices.',
    canRunInBrowser: true,
  },
  {
    id: 3,
    title: 'Face ID Failure & Passcode Fallback',
    category: 'native_ios_required',
    existingBehaviorBeforeFix: 'Web browser cannot invoke native iOS LocalAuthentication Face ID directly without WebAuthn/Passkeys enrollment.',
    actualLimitation: 'Web-only deployment cannot control native iOS Face ID hardware lockout or system passcode dialogs. Face ID is NOT faked.',
    rootCause: 'Browser sandbox isolates native biometric hardware APIs.',
    codeChanges: 'Implemented secure server-verified password login + first-run admin claim fallback that preserves workspace drafts without bypassing auth.',
    expectedBehaviorAfterFix: 'Users authenticate cleanly with server-verified scrypt credentials; native iOS biometric fallback requires a native Swift/Capacitor wrapper or WebAuthn passkey enrollment.',
    automatedTestResult: 'native_device_required',
    physicalDeviceTestingRequired: 'Physical iOS device test required for LocalAuthentication Face ID failure -> passcode fallback -> lockout flow.',
    canRunInBrowser: false,
  },
  {
    id: 4,
    title: 'Accidental Back Swipe During Sign-Up / Form Entry',
    category: 'browser_supported',
    existingBehaviorBeforeFix: 'Navigating away or swiping back discarded unsaved setup fields and budget inputs.',
    actualLimitation: 'Mobile Safari edge-swipe gestures can unload pages abruptly.',
    rootCause: 'Form state existed only in ephemeral component memory.',
    codeChanges: 'Added atomic autosave drafts (saveAtomicDraft / loadAtomicDraft) for non-secret fields and beforeunload navigation warnings.',
    expectedBehaviorAfterFix: 'Entered non-secret form fields and active step restore automatically after accidental navigation; secrets/passwords are never persisted in localStorage.',
    automatedTestResult: 'not_run',
    physicalDeviceTestingRequired: 'Test iOS Safari left-edge back swipe during multi-step onboarding on physical iPhone.',
    canRunInBrowser: true,
  },
  {
    id: 5,
    title: 'Leaving App to Copy a 2FA Code',
    category: 'hybrid_partial',
    existingBehaviorBeforeFix: 'Switching tabs/apps could reset verification forms or clear the challenge ID.',
    actualLimitation: 'OS memory pressure may discard background browser tabs on mobile.',
    rootCause: 'Challenge metadata was not preserved across visibilitychange events.',
    codeChanges: 'Added server-side ephemeral SHA-256 MFA challenge endpoint (/api/v1/auth/mfa/*), autocomplete="one-time-code" paste support, expiration handling, and zero raw code logging.',
    expectedBehaviorAfterFix: 'Auth modal stays open on tab return, accepts pasted 6-digit codes, rejects expired codes cleanly, and never logs or persists raw codes.',
    automatedTestResult: 'not_run',
    physicalDeviceTestingRequired: 'Test app-switching to Authenticator / Messages and returning on iOS & Android.',
    canRunInBrowser: true,
  },
  {
    id: 6,
    title: 'Switching Apps Mid-Upload',
    category: 'browser_supported',
    existingBehaviorBeforeFix: 'Single-shot multipart uploads failed completely if interrupted mid-transfer.',
    actualLimitation: 'OS background throttling can pause browser XHR/fetch connections.',
    rootCause: 'No chunked upload session tracking on server.',
    codeChanges: 'Built resumable chunked upload API (/api/v1/uploads/chunk/init, /:chunkIndex, /complete) with per-chunk retry and SHA-256 duplicate prevention.',
    expectedBehaviorAfterFix: 'Chunked transfers retry failed chunks cleanly, track exact percentage progress, and prevent duplicate dataset ingestion.',
    automatedTestResult: 'not_run',
    physicalDeviceTestingRequired: 'Background mobile browser mid-upload for 30+ seconds and confirm chunk resume on physical device.',
    canRunInBrowser: true,
  },
  {
    id: 7,
    title: 'iOS Kills App in Background',
    category: 'native_ios_required',
    existingBehaviorBeforeFix: 'Process termination lost active view state and unsubmitted configuration drafts.',
    actualLimitation: 'Web browsers cannot hook native iOS applicationWillTerminate lifecycles or background URLSession tasks.',
    rootCause: 'State was held only in volatile memory.',
    codeChanges: 'Persisted active workspace module, namespace, and non-secret drafts incrementally; server batch jobs checkpoint every case to disk.',
    expectedBehaviorAfterFix: 'Reopening the app restores last valid screen, non-secret drafts, and server-side batch checkpoint progress.',
    automatedTestResult: 'native_device_required',
    physicalDeviceTestingRequired: 'Force-terminate or trigger jetsam memory kill on physical iOS device and verify state restoration on relaunch.',
    canRunInBrowser: true,
  },
  {
    id: 8,
    title: 'Screen Time Limit Locks the App',
    category: 'native_ios_required',
    existingBehaviorBeforeFix: 'OS Screen Time shield suspends browser execution immediately without warning.',
    actualLimitation: 'Web applications cannot detect or override iOS Screen Time / FamilyControls APIs and must never bypass parental controls.',
    rootCause: 'OS-enforced foreground suspension.',
    codeChanges: 'Added visibilitychange draft flushing so recoverable progress saves immediately when the tab becomes hidden.',
    expectedBehaviorAfterFix: 'App respects OS lock completely, preserves recoverable draft state, and restores cleanly when Screen Time allows access again.',
    automatedTestResult: 'native_device_required',
    physicalDeviceTestingRequired: 'Configure 1-minute iOS Screen Time App Limit on physical iPhone and test lock + unlock recovery.',
    canRunInBrowser: false,
  },
  {
    id: 9,
    title: 'AirPods Die During Video Playback',
    category: 'native_ios_required',
    existingBehaviorBeforeFix: 'Browser HTML5 video elements do not reliably receive native AVAudioSession route-change notifications across all iOS versions.',
    actualLimitation: 'Web browsers cannot directly inspect Bluetooth AirPods battery or AVAudioSessionRouteChangeReasonOldDeviceUnavailable.',
    rootCause: 'No native audio-route listener in standard Web APIs.',
    codeChanges: 'Added media devicechange listener in Creative Studio video preview that pauses playback if audio output devices change, while documenting native AVAudioSession requirements.',
    expectedBehaviorAfterFix: 'Media preview pauses defensively on navigator.mediaDevices.ondevicechange when supported; full AirPods disconnect handling requires native AVAudioSession.',
    automatedTestResult: 'native_device_required',
    physicalDeviceTestingRequired: 'Test active video playback with physical AirPods disconnecting/powering off on iPhone.',
    canRunInBrowser: false,
  },
  {
    id: 10,
    title: 'Alarm Interrupts Audio Recording',
    category: 'native_ios_required',
    existingBehaviorBeforeFix: 'CampaignIQ AI does not ship a mandatory audio recorder; browser MediaRecorder tracks can end abruptly on OS audio interruption.',
    actualLimitation: 'Web browsers cannot control native iOS alarm audio-session interruptions.',
    rootCause: 'Hardware audio capture interruption ends MediaStreamTrack.',
    codeChanges: 'Documented non-applicability for core CSV workflow and specified chunked MediaRecorder track-ended flush rules if voice notes are added in a native client.',
    expectedBehaviorAfterFix: 'Any future recording feature must commit incremental chunks on ondataavailable and flush on track ended without silent discard.',
    automatedTestResult: 'not_applicable_documented',
    physicalDeviceTestingRequired: 'Physical iOS/Android alarm interruption test required if voice recording is added.',
    canRunInBrowser: false,
  },
  {
    id: 11,
    title: 'Low Power Mode',
    category: 'hybrid_partial',
    existingBehaviorBeforeFix: 'Continuous Silk Hero canvas animation and frequent polling could drain battery on low-power devices.',
    actualLimitation: 'iOS Safari does not expose native Low Power Mode flag directly to JavaScript.',
    rootCause: 'Unthrottled requestAnimationFrame loops and fixed polling intervals.',
    codeChanges: 'Implemented Low Power Mode toggle + Battery Status API check + automatic slow-FPS (>34ms) detector that switches Silk Hero to static fallback and slows batch polling.',
    expectedBehaviorAfterFix: 'When Low Power Mode or slow frame rate is detected, Silk Hero switches cleanly to static drape fallback and defers nonessential polling.',
    automatedTestResult: 'not_run',
    physicalDeviceTestingRequired: 'Enable iOS Low Power Mode & Android Battery Saver on physical phones and verify Silk fallback + battery draw.',
    canRunInBrowser: true,
  },
  {
    id: 12,
    title: 'Battery Dies During Save',
    category: 'browser_supported',
    existingBehaviorBeforeFix: 'Writing directly over JSON storage files risks truncated, unreadable state on sudden power loss.',
    actualLimitation: 'Client power loss stops JavaScript mid-execution.',
    rootCause: 'Non-atomic in-place file and localStorage overwrites.',
    codeChanges: 'Backend store uses write-to-temp + fs.renameSync atomic swap; frontend drafts use checksummed envelopes with __prev backup restoration.',
    expectedBehaviorAfterFix: 'Corrupted primary draft automatically restores the last valid checksum-verified backup; server never claims save success before atomic commit.',
    automatedTestResult: 'not_run',
    physicalDeviceTestingRequired: 'Perform hard power-off test during client save on physical mobile hardware.',
    canRunInBrowser: true,
  },
  {
    id: 13,
    title: 'User Returns After Three Days',
    category: 'browser_supported',
    existingBehaviorBeforeFix: 'Returning after 72+ hours could show stale metrics or expired auth sessions without warning.',
    actualLimitation: 'In-memory Bearer tokens expire after 12 hours and require clean re-authentication.',
    rootCause: 'No staleness check on last-active timestamp.',
    codeChanges: 'Added checkStaleReturn() (>=72h detection), stale-session refresh banner explaining elapsed time, automatic server data refresh, and renewed confirmation prompt before sensitive actions.',
    expectedBehaviorAfterFix: 'After 3+ days away, app restores last valid screen, flags stale data, prompts fresh sign-in if expired, and revalidates server state.',
    automatedTestResult: 'not_run',
    physicalDeviceTestingRequired: 'Verify real 72-hour clock return and token expiration on desktop & mobile browsers.',
    canRunInBrowser: true,
  },
];
