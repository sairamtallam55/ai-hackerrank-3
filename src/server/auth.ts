import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../shared/types.ts';
import { store, type StoredUser } from './store.ts';

export interface AuthSession {
  token: string;
  userId: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: number;
  expiresAt: number;
}

interface PendingMfaChallenge {
  challengeId: string;
  userId: string;
  codeHash: string;
  expiresAt: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MFA_TTL_MS = 5 * 60 * 1000; // 5 minutes
const activeSessions = new Map<string, AuthSession>();
const pendingChallenges = new Map<string, PendingMfaChallenge>();

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashPassword(password, salt), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function isAdminConfigured(): boolean {
  const envPass = (process.env.ADMIN_PASSCODE ?? '').trim();
  if (envPass.length >= 8) return true;
  return store.getState().users.some((u) => u.role === 'admin');
}

export function getActiveSessionCount(): number {
  const now = Date.now();
  for (const [token, session] of activeSessions.entries()) {
    if (session.expiresAt <= now) activeSessions.delete(token);
  }
  return activeSessions.size;
}

export function claimFirstRunAdmin(params: {
  email: string;
  displayName: string;
  password: string;
}): AuthSession {
  if (isAdminConfigured()) {
    throw new Error('Admin account is already configured. Sign in with existing credentials.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(params.password, salt);
  const user: StoredUser = {
    id: `usr-${crypto.randomUUID()}`,
    email: params.email.trim().toLowerCase(),
    displayName: params.displayName.trim(),
    role: 'admin',
    passwordHash,
    passwordSalt: salt,
    createdAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
  };

  store.getState().users.push(user);
  store.addAudit({
    actor: user.email,
    action: 'ADMIN_CLAIMED',
    resourceType: 'user',
    resourceId: user.id,
    details: 'First-run admin account securely initialized with scrypt hash.',
  });

  return issueSession(user);
}

export function authenticateUser(email: string, password: string): AuthSession | null {
  const normalizedEmail = email.trim().toLowerCase();
  const envPass = (process.env.ADMIN_PASSCODE ?? '').trim();

  // Configured ADMIN_PASSCODE overrides any claimed fallback hash
  if (envPass.length >= 8) {
    const passBuf = Buffer.from(password, 'utf8');
    const envBuf = Buffer.from(envPass, 'utf8');
    if (passBuf.length === envBuf.length && crypto.timingSafeEqual(passBuf, envBuf)) {
      const existing = store.getState().users.find((u) => u.email === normalizedEmail);
      const adminUser: StoredUser = existing ?? {
        id: 'usr-env-admin',
        email: normalizedEmail || 'admin@campaigniq.local',
        displayName: 'Workspace Administrator',
        role: 'admin',
        passwordHash: '',
        passwordSalt: '',
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      };
      return issueSession(adminUser);
    }
  }

  const user = store.getState().users.find((u) => u.email === normalizedEmail);
  if (!user) return null;
  if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) return null;

  user.lastLoginAt = new Date().toISOString();
  store.persistAtomic();
  return issueSession(user);
}

function issueSession(user: StoredUser): AuthSession {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const session: AuthSession = {
    token,
    userId: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  activeSessions.set(token, session);
  return session;
}

export function revokeSession(token: string): void {
  activeSessions.delete(token);
}

export function getSessionFromToken(token: string | undefined): AuthSession | null {
  if (!token) return null;
  const session = activeSessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    activeSessions.delete(token);
    return null;
  }
  return session;
}

/**
 * Generates an ephemeral 6-digit MFA verification challenge (Scenario 5 test support).
 * Never logs or persists raw codes to disk.
 */
export function createMfaChallenge(userId: string): { challengeId: string; expiresInSec: number; demoVerificationHint: string } {
  const code = String(crypto.randomInt(100000, 999999));
  const challengeId = crypto.randomUUID();
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  pendingChallenges.set(challengeId, {
    challengeId,
    userId,
    codeHash,
    expiresAt: Date.now() + MFA_TTL_MS,
  });
  return {
    challengeId,
    expiresInSec: Math.round(MFA_TTL_MS / 1000),
    // Returned strictly over TLS/API response for in-app Scenario 5 verification; never written to logs or localStorage
    demoVerificationHint: code,
  };
}

export function verifyMfaChallenge(challengeId: string, submittedCode: string): { valid: boolean; reason?: string } {
  const challenge = pendingChallenges.get(challengeId);
  if (!challenge) return { valid: false, reason: 'Challenge not found or already used.' };
  if (Date.now() > challenge.expiresAt) {
    pendingChallenges.delete(challengeId);
    return { valid: false, reason: 'Verification code expired. Request a new code.' };
  }
  const submittedHash = crypto.createHash('sha256').update(submittedCode.trim()).digest('hex');
  const valid = crypto.timingSafeEqual(
    Buffer.from(submittedHash, 'hex'),
    Buffer.from(challenge.codeHash, 'hex')
  );
  if (valid) {
    pendingChallenges.delete(challengeId);
  }
  return valid ? { valid: true } : { valid: false, reason: 'Invalid verification code.' };
}

export interface AuthenticatedRequest extends Request {
  session?: AuthSession | null;
}

export function attachSession(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.header('authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  req.session = getSessionFromToken(token);
  next();
}

export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.session) {
      res.status(401).json({
        error: 'Authentication required. Please sign in to perform this action.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    if (!allowedRoles.includes(req.session.role)) {
      res.status(403).json({
        error: `Insufficient permissions. Requires role: ${allowedRoles.join(' or ')}.`,
        code: 'FORBIDDEN_ROLE',
      });
      return;
    }
    next();
  };
}
