import type { VercelApiHandler } from '@vercel/node';
import { assertSameOrigin } from '../../_lib/auth/origin-check.js';
import { requireAdmin } from '../../_lib/auth/session.js';
import type { EditorialStage, PublicationStatus } from '../../_lib/database.types';
import { readEnv } from '../../_lib/env.js';
import { ApiError } from '../../_lib/errors.js';
import { apiHandler, logEvent, readJsonBody, requestIdFromResponse, sendData } from '../../_lib/http.js';
import { getAdminClient } from '../../_lib/supabase-admin.js';
import {
  assertTrustedStoragePath,
  deleteAdminPublicationRecord,
  getAdminPublication,
} from '../../_lib/services/publication-service.js';
import { parseBody, parseQueryValue, updatePublicationBodySchema } from '../../_lib/validation.js';
import { removeStoredObject } from '../../_lib/services/storage-service.js';
import { z } from 'zod';

const idSchema = z.string().uuid();

const handler: VercelApiHandler = async (req, res) => {
  if (req.method === 'GET') {
    await apiHandler('GET', async (request, response) => {
      requireAdmin(request);
      const id = parseQueryValue(idSchema, request.query.id, 'publication id');
      const publication = await getAdminPublication(getAdminClient(), id);
      sendData(response, 200, publication);
    })(req, res);
    return;
  }

  if (req.method === 'PATCH') {
    await apiHandler('PATCH', async (request, response) => {
      const env = readEnv();
      assertSameOrigin(request, env.appOrigin);
      requireAdmin(request);
      const id = parseQueryValue(idSchema, request.query.id, 'publication id');
      const input = parseBody(updatePublicationBodySchema, await readJsonBody(request));
      const client = getAdminClient();
      const existing = await getAdminPublication(client, id);

      const updates: {
        title?: string;
        description?: string;
        semester?: string | null;
        theme?: string | null;
        status?: PublicationStatus;
        editorial_stage?: EditorialStage;
        publication_type?: 'work' | 'magazine_issue';
        published_at?: string | null;
      } = {};
      if (input.title !== undefined) updates.title = input.title;
      if (input.description !== undefined) updates.description = input.description;
      if (input.semester !== undefined) updates.semester = input.semester;
      if (input.theme !== undefined) updates.theme = input.theme;
      if (input.publicationType !== undefined) updates.publication_type = input.publicationType;
      const nextEditorialStage =
        input.editorialStage ??
        (input.status === 'published'
          ? 'published'
          : input.status === 'draft' && existing.editorial_stage === 'published'
            ? 'review'
            : undefined);
      const nextStatus =
        input.editorialStage !== undefined
          ? input.editorialStage === 'published' ? 'published' : 'draft'
          : input.status;

      if (nextEditorialStage !== undefined) updates.editorial_stage = nextEditorialStage;
      if (nextStatus !== undefined) {
        updates.status = nextStatus;
        updates.published_at =
          nextStatus === 'draft'
            ? null
            : existing.status === 'published' && existing.published_at
              ? existing.published_at
              : new Date().toISOString();
      }

      const { data, error } = await client
        .from('publications')
        .update(updates)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) {
        throw new ApiError(503, 'publication_unavailable', 'Publication could not be updated.');
      }
      if (!data) throw new ApiError(404, 'not_found', 'Publication not found.');

      logEvent('publication_updated', requestIdFromResponse(response));
      sendData(response, 200, data);
    })(req, res);
    return;
  }

  if (req.method === 'DELETE') {
    await apiHandler('DELETE', async (request, response) => {
      const env = readEnv();
      assertSameOrigin(request, env.appOrigin);
      requireAdmin(request);
      const id = parseQueryValue(idSchema, request.query.id, 'publication id');
      const client = getAdminClient();
      const publication = await getAdminPublication(client, id);
      assertTrustedStoragePath(publication.storage_path);
      if (publication.storage_bucket !== env.storageBucket) {
        throw new ApiError(503, 'storage_unavailable', 'Storage is temporarily unavailable.');
      }

      try {
        await removeStoredObject(client, env.storageBucket, publication.storage_path);
      } catch (error) {
        logEvent('publication_delete_storage_failed', requestIdFromResponse(response), {
          errorCode: error instanceof ApiError ? error.code : 'storage_error',
        });
        throw error;
      }

      const { data, error: deleteError } = await deleteAdminPublicationRecord(client, id);
      if (deleteError || !data) {
        const errorCode =
          typeof deleteError === 'object' &&
          deleteError !== null &&
          'code' in deleteError &&
          typeof deleteError.code === 'string'
            ? deleteError.code
            : 'row_not_deleted';
        logEvent('publication_delete_reconciliation_required', requestIdFromResponse(response), {
          errorCode,
        });
        throw new ApiError(503, 'publication_delete_incomplete', 'Publication deletion is incomplete.');
      }

      logEvent('publication_deleted', requestIdFromResponse(response));
      sendData(response, 200, { id });
    })(req, res);
    return;
  }

  await apiHandler(['GET', 'PATCH', 'DELETE'], async () => {
    throw new ApiError(405, 'method_not_allowed', 'Method not allowed.');
  })(req, res);
};

export default handler;
