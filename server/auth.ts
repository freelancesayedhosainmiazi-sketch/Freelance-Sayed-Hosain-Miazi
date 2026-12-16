import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { workspaceStore } from './store.ts';
import type { UserRole, WorkspaceUser } from './types.ts';

function resolveSessionSecret(): string {
  if (process.env.OSBD_SESSION_SECRET && process.env.OSBD_SESSION_SECRET.length >= 16) {
    return process.env.OSBD_SESSION_SECRET;
  }
  const secretPath = path.resolve(process.cwd(), 'data', '.session-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolveSessionSecret();

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export interface AuthenticatedRequest extends Request {
  user?: WorkspaceUser;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(storedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyAdminPasscodeEnv(candidate: string): boolean {
  const envPass = process.env.OSBD_ADMIN_PASSCODE?.trim();
  if (!envPass) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(envPass);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isAuthLockEnabled(): boolean {
  return Boolean(process.env.OSBD_ADMIN_PASSCODE?.trim()) || workspaceStore.state.adminClaimed;
}

export function signSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      exp: Date.now() + SESSION_TTL_MS,
      jti: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): { sub: string; exp: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      sub?: string;
      exp?: number;
    };
    if (!decoded.sub || typeof decoded.exp !== 'number' || Date.now() > decoded.exp) {
      return null;
    }
    return { sub: decoded.sub, exp: decoded.exp };
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in to OSBD AI Agent.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const user = workspaceStore.state.users.find((u) => u.id === payload.sub);
  if (!user || !user.active) {
    res.status(403).json({ error: 'Account is inactive or no longer authorized.' });
    return;
  }
  user.lastActiveAt = new Date().toISOString();
  req.user = user;
  next();
}

export function requireRoles(allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      workspaceStore.addAuditLog({
        actorId: req.user.id,
        actorName: req.user.name,
        actorRole: req.user.role,
        action: 'UNAUTHORIZED_ADMIN_ACCESS',
        target: `${req.method} ${req.path}`,
        outcome: 'denied',
      });
      res.status(403).json({
        error: `Access denied. Requires ${allowedRoles.join(' or ')} privileges.`,
      });
      return;
    }
    next();
  };
}

// Sliding window rate limiter per authenticated user (or IP)
const rateWindows = new Map<string, number[]>();

export function aiRateLimit(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const provider = workspaceStore.state.providers[0];
  const limit = provider?.rateLimitPerMinute || 30;
  const key = req.user?.id || req.ip || 'anonymous';
  const now = Date.now();
  const windowStart = now - 60_000;

  const existing = (rateWindows.get(key) || []).filter((ts) => ts > windowStart);
  if (existing.length >= limit) {
    res.status(429).json({
      error: `Rate limit reached (${limit} AI requests per minute). Please pause briefly before retrying.`,
    });
    return;
  }
  existing.push(now);
  rateWindows.set(key, existing);
  next();
}
