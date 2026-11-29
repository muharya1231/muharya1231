import type { VercelApiHandler } from '@vercel/node';
import { apiHandler, sendData } from './_lib/http.js';

const handler: VercelApiHandler = apiHandler('GET', async (_req, res) => {
  sendData(res, 200, { status: 'ok' });
});

export default handler;
