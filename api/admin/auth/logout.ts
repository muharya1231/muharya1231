import type { VercelApiHandler } from '@vercel/node';
import { assertSameOrigin } from '../../_lib/auth/origin-check.js';
import { requireAdmin, clearSessionCookie } from '../../_lib/auth/session.js';
import { readEnv } from '../../_lib/env.js';
import { apiHandler, sendData } from '../../_lib/http.js';

const handler: VercelApiHandler = apiHandler('POST', async (req, res) => {
  const env = readEnv();
  assertSameOrigin(req, env.appOrigin);
  requireAdmin(req);
  clearSessionCookie(res, env.isProduction);
  sendData(res, 200, { success: true });
});

export default handler;
