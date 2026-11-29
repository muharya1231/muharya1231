import type { VercelApiHandler } from '@vercel/node';
import { assertSameOrigin } from '../../../_lib/auth/origin-check.js';
import { requireAdmin } from '../../../_lib/auth/session.js';
import { readEnv } from '../../../_lib/env.js';
import { ApiError } from '../../../_lib/errors.js';
import { apiHandler, assertEmptyBody, logEvent, requestIdFromResponse, sendData } from '../../../_lib/http.js';
import { getAdminClient } from '../../../_lib/supabase-admin.js';
import { completeUploadIntent } from '../../../_lib/services/upload-service.js';
import { parseQueryValue } from '../../../_lib/validation.js';
import { z } from 'zod';

const intentIdSchema = z.string().uuid();

const handler: VercelApiHandler = apiHandler('POST', async (req, res) => {
  const env = readEnv();
  assertSameOrigin(req, env.appOrigin);
  requireAdmin(req);
  assertEmptyBody(req);
  const intentId = parseQueryValue(intentIdSchema, req.query.intentId, 'upload intent id');
  const publication = await completeUploadIntent(getAdminClient(), intentId);
  logEvent('upload_intent_completed', requestIdFromResponse(res));
  sendData(res, 201, publication);
});

export default handler;
