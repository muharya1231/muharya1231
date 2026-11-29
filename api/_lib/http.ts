import { randomUUID } from 'node:crypto';
import type { VercelApiHandler, VercelRequest, VercelResponse } from '@vercel/node';
import { ApiError, internalError } from './errors.js';

const JSON_BODY_LIMIT_BYTES = 64 * 1024;

export function apiHandler(method: string | string[], handler: VercelApiHandler): VercelApiHandler {
  return async (req, res) => {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");

    try {
      const allowedMethods = Array.isArray(method) ? method : [method];
      if (!req.method || !allowedMethods.includes(req.method)) {
        res.setHeader('Allow', allowedMethods.join(', '));
        throw new ApiError(405, 'method_not_allowed', 'Method not allowed.');
      }

      await handler(req, res);
    } catch (error) {
      const apiError = error instanceof ApiError ? error : internalError();
      if (!(error instanceof ApiError)) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'api_request_failed',
            requestId,
            code: apiError.code,
          }),
        );
      }

      for (const [name, value] of Object.entries(apiError.headers)) {
        res.setHeader(name, value);
      }
      if (!res.headersSent) {
        res.status(apiError.statusCode).json({
          error: {
            code: apiError.code,
            message: apiError.message,
            requestId,
          },
        });
      }
    }
  };
}

export function sendData(
  res: VercelResponse,
  statusCode: number,
  data: unknown,
): void {
  res.status(statusCode).json({ data });
}

export async function readJsonBody(req: VercelRequest): Promise<unknown> {
  const contentType = req.headers['content-type'];
  if (
    typeof contentType !== 'string' ||
    !/^application\/json(?:\s*;|$)/i.test(contentType)
  ) {
    throw new ApiError(415, 'unsupported_media_type', 'Content-Type must be application/json.');
  }

  const contentLength = req.headers['content-length'];
  if (
    typeof contentLength === 'string' &&
    Number.isFinite(Number(contentLength)) &&
    Number(contentLength) > JSON_BODY_LIMIT_BYTES
  ) {
    throw new ApiError(413, 'request_too_large', 'Request body is too large.');
  }

  const body: unknown = req.body;
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    const text = body.toString();
    if (Buffer.byteLength(text, 'utf8') > JSON_BODY_LIMIT_BYTES) {
      throw new ApiError(413, 'request_too_large', 'Request body is too large.');
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ApiError(400, 'invalid_json', 'Request body must be valid JSON.');
    }
  }

  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'invalid_json', 'Request body must be a JSON object.');
  }
  if (Buffer.byteLength(JSON.stringify(body), 'utf8') > JSON_BODY_LIMIT_BYTES) {
    throw new ApiError(413, 'request_too_large', 'Request body is too large.');
  }

  return body;
}

export function assertEmptyBody(req: VercelRequest): void {
  const contentLength = req.headers['content-length'];
  const hasTransferEncoding = req.headers['transfer-encoding'] !== undefined;
  const hasParsedBody =
    req.body !== undefined &&
    req.body !== null &&
    !(typeof req.body === 'object' && !Array.isArray(req.body) && Object.keys(req.body).length === 0);

  if (
    (typeof contentLength === 'string' && Number(contentLength) > 0) ||
    hasTransferEncoding ||
    hasParsedBody
  ) {
    throw new ApiError(400, 'unexpected_body', 'This endpoint does not accept a request body.');
  }
}

export function logEvent(event: string, requestId: string, details?: Record<string, string | number>) {
  console.info(JSON.stringify({ level: 'info', event, requestId, ...details }));
}

export function requestIdFromResponse(res: VercelResponse): string {
  const value = res.getHeader('X-Request-Id');
  return typeof value === 'string' ? value : 'unknown';
}
