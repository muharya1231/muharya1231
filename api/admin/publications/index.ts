import type { VercelApiHandler } from '@vercel/node';
import { requireAdmin } from '../../_lib/auth/session.js';
import { ApiError } from '../../_lib/errors.js';
import { apiHandler, sendData } from '../../_lib/http.js';
import { getAdminClient } from '../../_lib/supabase-admin.js';
import { parseListQuery } from '../../_lib/validation.js';

const handler: VercelApiHandler = apiHandler('GET', async (req, res) => {
  requireAdmin(req);
  const query = parseListQuery(req.query);
  const client = getAdminClient();
  const offset = (query.page - 1) * query.pageSize;

  const { data, error } = await client.rpc('admin_list_publications', {
    p_search: query.search || null,
    p_status: query.status,
    p_type: query.type,
    p_limit: query.pageSize,
    p_offset: offset,
  });
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ApiError(503, 'publication_unavailable', 'Publications are temporarily unavailable.');
  }

  const result = data as { items?: unknown; total?: unknown };
  if (!Array.isArray(result.items) || typeof result.total !== 'number') {
    throw new ApiError(503, 'publication_unavailable', 'Publications are temporarily unavailable.');
  }

  sendData(res, 200, {
    items: result.items,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total: result.total,
      totalPages: Math.ceil(result.total / query.pageSize),
    },
  });
});

export default handler;
