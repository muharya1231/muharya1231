import type { VercelApiHandler } from '@vercel/node';
import { assertSameOrigin } from '../../_lib/auth/origin-check.js';
import { requireAdmin } from '../../_lib/auth/session.js';
import { readEnv } from '../../_lib/env.js';
import { apiHandler, logEvent, readJsonBody, requestIdFromResponse, sendData } from '../../_lib/http.js';
import { getAdminClient } from '../../_lib/supabase-admin.js';
import { createUploadIntent } from '../../_lib/services/upload-service.js';
import { parseBody, uploadIntentBodySchema } from '../../_lib/validation.js';

const handler: VercelApiHandler = apiHandler('POST', async (req, res) => {
  const env = readEnv();
  assertSameOrigin(req, env.appOrigin);
  requireAdmin(req);
  const input = parseBody(uploadIntentBodySchema, await readJsonBody(req));
  const intent = await createUploadIntent(getAdminClient(), input);
  logEvent('upload_intent_created', requestIdFromResponse(res));
  sendData(res, 201, intent);
});

export default handler;
