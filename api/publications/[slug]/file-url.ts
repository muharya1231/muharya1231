import type { VercelApiHandler } from '@vercel/node';
import { readEnv } from '../../_lib/env.js';
import { ApiError } from '../../_lib/errors.js';
import { apiHandler, sendData } from '../../_lib/http.js';
import { getAdminClient } from '../../_lib/supabase-admin.js';
import {
  assertTrustedStoragePath,
  getPublishedPublication,
} from '../../_lib/services/publication-service.js';
import { isStorageObjectNotFound } from '../../_lib/services/storage-service.js';
import { parseQueryValue } from '../../_lib/validation.js';
import { z } from 'zod';

const slugSchema = z.string().min(1).max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const handler: VercelApiHandler = apiHandler('GET', async (req, res) => {
  const env = readEnv();
  const slug = parseQueryValue(slugSchema, req.query.slug, 'publication slug');
  const publication = await getPublishedPublication(getAdminClient(), slug);
  if (!publication) throw new ApiError(404, 'not_found', 'Publication not found.');
  if (publication.storage_bucket !== env.storageBucket) {
    throw new ApiError(503, 'storage_unavailable', 'Storage is temporarily unavailable.');
  }
  assertTrustedStoragePath(publication.storage_path);

  const { data, error } = await getAdminClient()
    .storage
    .from(env.storageBucket)
    .createSignedUrl(publication.storage_path, env.signedPdfUrlTtlSeconds);
  if (error || !data?.signedUrl) {
    if (isStorageObjectNotFound(error)) {
      throw new ApiError(404, 'file_not_found', 'Berkas PDF publikasi ini sudah tidak tersedia.');
    }
    throw new ApiError(503, 'storage_unavailable', 'Storage is temporarily unavailable.');
  }

  sendData(res, 200, {
    url: data.signedUrl,
    expiresAt: new Date(Date.now() + env.signedPdfUrlTtlSeconds * 1000).toISOString(),
  });
});

export default handler;
