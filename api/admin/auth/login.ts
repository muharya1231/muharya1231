import argon2 from 'argon2';
import { timingSafeEqual } from 'node:crypto';
import type { VercelApiHandler } from '@vercel/node';
import { assertSameOrigin } from '../../_lib/auth/origin-check.js';
import {
  beginLoginAttempt,
  finishLoginAttempt,
  hashLoginIdentifier,
} from '../../_lib/auth/rate-limit.js';
import { createSessionToken, setSessionCookie } from '../../_lib/auth/session.js';
import { readEnv } from '../../_lib/env.js';
import { ApiError } from '../../_lib/errors.js';
import { apiHandler, logEvent, readJsonBody, requestIdFromResponse, sendData } from '../../_lib/http.js';
import { getAdminClient } from '../../_lib/supabase-admin.js';
import { loginBodySchema, parseBody } from '../../_lib/validation.js';

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'utf8');
  const rightBytes = Buffer.from(right, 'utf8');
  return leftBytes.byteLength === rightBytes.byteLength && timingSafeEqual(leftBytes, rightBytes);
}

const handler: VercelApiHandler = apiHandler('POST', async (req, res) => {
  const env = readEnv();
  assertSameOrigin(req, env.appOrigin);

  const input = parseBody(loginBodySchema, await readJsonBody(req));
  const client = getAdminClient();
  const attempt = await beginLoginAttempt(client, hashLoginIdentifier(env.sessionSecret));
  if (!attempt.allowed) {
    throw new ApiError(429, 'rate_limited', 'Too many login attempts. Please try again later.', {
      'Retry-After': String(Math.max(1, attempt.retryAfterSeconds)),
    });
  }
  if (!attempt.attemptId) {
    throw new ApiError(503, 'rate_limit_unavailable', 'Login is temporarily unavailable.');
  }

  const passwordMatches = await argon2.verify(env.adminPasswordHash, input.password);
  const usernameMatches = constantTimeEqual(input.username, env.adminUsername);
  const authenticated = passwordMatches && usernameMatches;

  await finishLoginAttempt(client, attempt.attemptId, authenticated);
  if (!authenticated) {
    logEvent('admin_login_failed', requestIdFromResponse(res));
    throw new ApiError(401, 'invalid_credentials', 'Invalid username or password.');
  }

  setSessionCookie(res, createSessionToken(env.sessionSecret), env.isProduction);
  logEvent('admin_login_succeeded', requestIdFromResponse(res));
  sendData(res, 200, {
    admin: { id: 'root-admin', username: env.adminUsername },
  });
});

export default handler;
