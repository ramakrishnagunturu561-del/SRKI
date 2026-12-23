import * as crypto from 'crypto';
import * as path from 'path';

const TOKEN_SECRET = process.env.AUTH_SECRET || 'aurora-local-dev-secret-change-in-production';

export interface AuthPayload {
  id: string;
  email: string;
  name?: string;
  exp: number;
}

/**
 * Create a lightweight HMAC-SHA256 signed bearer token (no extra deps required).
 */
export function signAuthToken(user: { id: string; email: string; name?: string }, ttlHours = 72): string {
  const payload: AuthPayload = {
    id: user.id,
    email: user.email,
    ...(user.name ? { name: user.name } : {}),
    exp: Date.now() + ttlHours * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token: string | undefined): AuthPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthPayload;
    if (!payload.id || !payload.email || typeof payload.exp !== 'number') return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractRequestUser(headers: Record<string, any>): AuthPayload | null {
  const auth = headers['authorization'] || headers['Authorization'];
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return verifyAuthToken(auth.slice(7).trim());
  }
  return null;
}

/**
 * Sanitize a single path segment (folder name or filename) to prevent path traversal.
 */
export function sanitizePathSegment(segment: string): string {
  const base = path.basename(segment || '');
  return base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.{2,}/g, '.').trim() || 'unnamed';
}

/**
 * Safely resolve a target path and verify it stays strictly inside baseDir.
 */
export function resolveSafePath(baseDir: string, ...segments: string[]): string | null {
  const resolvedBase = path.resolve(baseDir);
  const safeSegments = segments.map(sanitizePathSegment);
  const resolvedTarget = path.resolve(resolvedBase, ...safeSegments);
  if (resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return resolvedTarget;
  }
  return null;
}

const ALLOWED_CONTRACT_EXTS = new Set(['.pdf', '.docx', '.doc', '.txt']);

export function isAllowedContractFile(filename: string): boolean {
  const ext = path.extname(filename || '').toLowerCase();
  return ALLOWED_CONTRACT_EXTS.has(ext);
}

/**
 * Return a safe error payload without leaking stack traces.
 */
export function safeErrorMessage(err: unknown, fallback = 'Internal server error'): string {
  if (err instanceof Error && err.message) {
    return err.message.replace(/AIza[0-9A-Za-z\-_]+/g, '[REDACTED]').slice(0, 300);
  }
  return fallback;
}

/**
 * Escape HTML special characters for safe output rendering.
 */
export function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
