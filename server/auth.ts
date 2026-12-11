import crypto from 'node:crypto';
import type { Request } from 'express';
import type { AuthUser, UserRole } from '../src/types/marketplace.ts';

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32);
const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 hours

function getSigningKey(): Buffer {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const expected = Buffer.from(expectedHex, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

interface SessionPayload {
  sub: string;
  name: string;
  email: string;
  role: UserRole;
  shopId?: string;
  exp: number;
}

export function signSessionToken(user: AuthUser): string {
  const payload: SessionPayload = {
    sub: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    ...(user.shopId ? { shopId: user.shopId } : {}),
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const signature = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as SessionPayload;

    if (
      typeof parsed.sub !== 'string' ||
      typeof parsed.email !== 'string' ||
      typeof parsed.name !== 'string' ||
      (parsed.role !== 'customer' && parsed.role !== 'admin') ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }

    if (parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }

    return {
      id: parsed.sub,
      name: parsed.name,
      email: parsed.email,
      role: parsed.role,
      ...(typeof parsed.shopId === 'string' ? { shopId: parsed.shopId } : {}),
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const raw = req.headers.authorization;
  if (typeof raw !== 'string') return null;
  const match = raw.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export function getAuthenticatedUser(req: Request): AuthUser | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  return verifySessionToken(token);
}

export type McpAuthCheckResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; error: string };

export function verifyMcpBearerAuth(req: Request): McpAuthCheckResult {
  const expected = process.env.MCP_AUTH_TOKEN?.trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error:
        'MCP endpoint is unavailable because MCP_AUTH_TOKEN is not configured on the server.',
    };
  }

  const provided = extractBearerToken(req);
  if (!provided) {
    return {
      ok: false,
      status: 401,
      error: 'Missing Authorization Bearer token.',
    };
  }

  // Compare SHA-256 digests so timingSafeEqual always operates on equal-length buffers
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  const providedDigest = crypto.createHash('sha256').update(provided).digest();

  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid MCP authentication token.',
    };
  }

  return { ok: true };
}
