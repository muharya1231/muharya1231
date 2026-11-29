import type { VercelRequest } from '@vercel/node';
import { ApiError } from '../errors.js';

export function assertSameOrigin(req: VercelRequest, expectedOrigin: string): void {
  const origin = req.headers.origin;
  if (typeof origin !== 'string') {
    throw new ApiError(403, 'invalid_origin', 'Request origin is not allowed.');
  }

  let actualOrigin: string;
  try {
    actualOrigin = new URL(origin).origin;
  } catch {
    throw new ApiError(403, 'invalid_origin', 'Request origin is not allowed.');
  }

  if (actualOrigin !== expectedOrigin || origin !== actualOrigin) {
    throw new ApiError(403, 'invalid_origin', 'Request origin is not allowed.');
  }
}
