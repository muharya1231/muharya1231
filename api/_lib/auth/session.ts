import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { readEnv } from '../env.js';
import { ApiError } from '../errors.js';

export const SESSION_COOKIE_NAME = 'mm_admin_session';
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

export interface AdminSession {
  sub: 'root-admin';
  iat: number;
  exp: number;
  nonce: string;
}

function sign(payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(payload).digest();
}

export function createSessionToken(secret: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const session: AdminSession = {
    sub: 'root-admin',
    iat: nowSeconds,
    exp: nowSeconds + SESSION_TTL_SECONDS,
    nonce: randomUUID(),
  };
  const encodedPayload = Buffer.from(JSON.stringify(session)).toString('base64url');
  const signature = sign(encodedPayload, secret).toString('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): AdminSession | null {
  const parts = token.split('.');
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1])) {
    return null;
  }

  const expected = sign(parts[0], secret);
  const supplied = Buffer.from(parts[1], 'base64url');
  if (supplied.byteLength !== expected.byteLength || !timingSafeEqual(supplied, expected)) {
    return null;
  }

  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object') return null;
    const session = payload as Partial<AdminSession>;
    if (
      session.sub !== 'root-admin' ||
      !Number.isInteger(session.iat) ||
      !Number.isInteger(session.exp) ||
      typeof session.nonce !== 'string' ||
      session.nonce.length > 100 ||
      (session.iat as number) > nowSeconds + 60 ||
      (session.exp as number) <= nowSeconds ||
      (session.exp as number) <= (session.iat as number) ||
      (session.exp as number) - (session.iat as number) > SESSION_TTL_SECONDS
    ) {
      return null;
    }
    return session as AdminSession;
  } catch {
    return null;
  }
}

function readCookie(req: VercelRequest): string | null {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return null;
  for (const pair of header.split(';')) {
    const separator = pair.indexOf('=');
    if (separator < 0 || pair.slice(0, separator).trim() !== SESSION_COOKIE_NAME) continue;
    return pair.slice(separator + 1).trim() || null;
  }
  return null;
}

export function setSessionCookie(res: VercelResponse, token: string, isProduction: boolean): void {
  const secure = isProduction ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}${secure}`,
  );
}

export function clearSessionCookie(res: VercelResponse, isProduction: boolean): void {
  const secure = isProduction ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
  );
}

export function requireAdmin(req: VercelRequest): AdminSession {
  const token = readCookie(req);
  if (!token) throw new ApiError(401, 'unauthenticated', 'Authentication required.');
  const session = verifySessionToken(token, readEnv().sessionSecret);
  if (!session) throw new ApiError(401, 'unauthenticated', 'Authentication required.');
  return session;
}
