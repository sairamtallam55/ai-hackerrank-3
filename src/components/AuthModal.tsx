import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiJson, setAuthToken } from '../lib/apiClient';
import { clearAtomicDraft, loadAtomicDraft, saveAtomicDraft } from '../lib/resilience';

const AUTH_DRAFT_KEY = 'campaigniq_auth_form_draft';

interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  expiresAt: string;
}

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  adminConfigured: boolean;
  onAuthChange: (user: AuthUser | null, adminConfigured: boolean) => void;
}

export function AuthModal({
  open,
  onClose,
  user,
  adminConfigured,
  onAuthChange,
}: AuthModalProps) {
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // MFA Scenario 5 verification state (in-memory only; never stored in localStorage)
  const [mfaChallenge, setMfaChallenge] = useState<{ challengeId: string; hint: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaMessage, setMfaMessage] = useState<string | null>(null);

  // Scenario 4: Autosave non-secret fields (email & displayName only; NEVER password)
  useEffect(() => {
    if (!open) return;
    const { data } = loadAtomicDraft<{ email: string; displayName: string }>(AUTH_DRAFT_KEY);
    if (data) {
      if (data.email) setEmail(data.email);
      if (data.displayName) setDisplayName(data.displayName);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (email || displayName) {
      saveAtomicDraft(AUTH_DRAFT_KEY, { email, displayName });
    }
  }, [open, email, displayName]);

  if (!open) return null;

  const handleClaimOrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = adminConfigured ? '/api/v1/auth/login' : '/api/v1/auth/claim-admin';
      const body = adminConfigured
        ? { email, password }
        : { email, displayName: displayName || 'Workspace Admin', password };

      const result = await apiJson<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      setAuthToken(result.token);
      setPassword('');
      clearAtomicDraft(AUTH_DRAFT_KEY);
      onAuthChange(result.user, true);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await apiJson('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    onAuthChange(null, adminConfigured);
    onClose();
  };

  const handleRequestMfa = async () => {
    setMfaMessage(null);
    try {
      const res = await apiJson<{ challengeId: string; demoVerificationHint: string }>(
        '/api/v1/auth/mfa/challenge',
        { method: 'POST' }
      );
      setMfaChallenge({ challengeId: res.challengeId, hint: res.demoVerificationHint });
    } catch (err) {
      setMfaMessage(err instanceof Error ? err.message : 'Failed to request 2FA challenge.');
    }
  };

  const handleVerifyMfa = async () => {
    if (!mfaChallenge) return;
    setMfaMessage(null);
    try {
      const res = await apiJson<{ valid: boolean; reason?: string }>('/api/v1/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ challengeId: mfaChallenge.challengeId, code: mfaCode }),
      });
      if (res.valid) {
        setMfaMessage('2FA code verified cleanly.');
        setMfaCode('');
        setMfaChallenge(null);
      } else {
        setMfaMessage(res.reason ?? 'Verification failed.');
      }
    } catch (err) {
      setMfaMessage(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 id="auth-modal-title" className="text-lg font-bold text-slate-900">
            {user
              ? 'Active Workspace Session'
              : adminConfigured
                ? 'Sign In to CampaignIQ AI'
                : 'Claim First-Run Admin Account'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication dialog"
            className="p-2 rounded-md text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {user ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm space-y-1">
              <p className="font-semibold text-slate-900">{user.displayName}</p>
              <p className="text-slate-600">{user.email} · Role: {user.role}</p>
              <p className="text-xs text-slate-500 font-mono">
                Session expires: {new Date(user.expiresAt).toLocaleString()}
              </p>
            </div>

            {/* Ephemeral 2FA Verification Check (Scenario 5) */}
            <div className="rounded-lg border border-slate-200 p-4 space-y-3">
              <p className="text-sm font-semibold text-slate-900">Two-Factor Code Verification</p>
              <p className="text-xs text-slate-600">
                Test switching tabs to copy a 6-digit code. Codes are verified via SHA-256 on the server and never written to browser storage or logs.
              </p>
              {!mfaChallenge ? (
                <button
                  type="button"
                  onClick={handleRequestMfa}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 text-slate-800 hover:bg-slate-50"
                >
                  Generate 5-Minute 2FA Challenge
                </button>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-slate-600">
                    Active test code: <span className="font-mono font-semibold text-slate-900">{mfaChallenge.hint}</span>
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      placeholder="Paste 6-digit code"
                      aria-label="Six-digit verification code"
                      className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono"
                    />
                    <button
                      type="button"
                      onClick={handleVerifyMfa}
                      className="px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700"
                    >
                      Verify
                    </button>
                  </div>
                </div>
              )}
              {mfaMessage && <p className="text-xs text-blue-700 font-medium">{mfaMessage}</p>}
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              className="w-full py-2 px-4 text-sm font-semibold rounded-lg border border-red-200 text-red-700 hover:bg-red-50"
            >
              Sign Out
            </button>
          </div>
        ) : (
          <form onSubmit={handleClaimOrLogin} className="space-y-4">
            {!adminConfigured && (
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                First-run setup: choose your administrator credentials. Passwords are hashed on the server with scrypt and session tokens remain in memory only.
              </p>
            )}

            {!adminConfigured && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Display Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">
                Work Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="analyst@company.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1">
                Password (min 8 characters)
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {submitting
                ? 'Verifying...'
                : adminConfigured
                  ? 'Sign In'
                  : 'Create Admin Account'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
