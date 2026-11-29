import { createHmac } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../errors.js';

const RATE_WINDOW_SECONDS = 15 * 60;
const MAX_FAILED_ATTEMPTS = 5;

export interface LoginAttempt {
  attemptId: string | null;
  allowed: boolean;
  retryAfterSeconds: number;
}

export function hashLoginIdentifier(secret: string): string {
  return createHmac('sha256', secret).update('media-madrasah:root-admin-login').digest('hex');
}

export async function beginLoginAttempt(
  client: SupabaseClient,
  identifierHash: string,
): Promise<LoginAttempt> {
  const { data, error } = await client.rpc('begin_admin_login_attempt', {
    p_identifier_hashes: [identifierHash],
  });
  if (error || !Array.isArray(data) || data.length !== 1) {
    throw new ApiError(503, 'rate_limit_unavailable', 'Login is temporarily unavailable.');
  }

  const result = data[0] as {
    attempt_id?: unknown;
    allowed?: unknown;
    retry_after_seconds?: unknown;
  };
  if (
    typeof result.allowed !== 'boolean' ||
    typeof result.retry_after_seconds !== 'number' ||
    (result.allowed && typeof result.attempt_id !== 'string') ||
    (!result.allowed && result.attempt_id !== null)
  ) {
    throw new ApiError(503, 'rate_limit_unavailable', 'Login is temporarily unavailable.');
  }

  return {
    attemptId: typeof result.attempt_id === 'string' ? result.attempt_id : null,
    allowed: result.allowed,
    retryAfterSeconds: result.retry_after_seconds,
  };
}

export async function finishLoginAttempt(
  client: SupabaseClient,
  attemptId: string,
  succeeded: boolean,
): Promise<void> {
  const { error } = await client.rpc('finish_admin_login_attempt', {
    p_attempt_id: attemptId,
    p_succeeded: succeeded,
  });
  if (error) {
    throw new ApiError(503, 'rate_limit_unavailable', 'Login is temporarily unavailable.');
  }
}
