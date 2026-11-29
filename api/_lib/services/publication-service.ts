import { ApiError } from '../errors.js';
import type { Database, PublicationRecord } from '../database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

type PublicationDeletionClient = {
  from(table: 'publications'): {
    delete(): {
      eq(column: 'id', value: string): {
        select(columns: 'id'): {
          maybeSingle(): PromiseLike<{
            data: { id: string } | null;
            error: unknown;
          }>;
        };
      };
    };
  };
};

export async function getPublishedPublication(
  client: SupabaseClient<Database>,
  slug: string,
): Promise<Pick<PublicationRecord, 'id' | 'slug' | 'storage_bucket' | 'storage_path'> | null> {
  const { data, error } = await client
    .from('publications')
    .select('id, slug, storage_bucket, storage_path')
    .eq('slug', slug)
    .eq('status', 'published')
    .maybeSingle();

  if (error) throw new ApiError(503, 'publication_unavailable', 'Publication is temporarily unavailable.');
  return data;
}

export async function getAdminPublication(
  client: SupabaseClient<Database>,
  id: string,
): Promise<PublicationRecord> {
  const { data, error } = await client.from('publications').select('*').eq('id', id).maybeSingle();
  if (error) throw new ApiError(503, 'publication_unavailable', 'Publication is temporarily unavailable.');
  if (!data) throw new ApiError(404, 'not_found', 'Publication not found.');
  return data;
}

export function assertTrustedStoragePath(path: string): void {
  if (!/^publications\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/.test(path)) {
    throw new ApiError(500, 'invalid_storage_record', 'Publication storage record is invalid.');
  }
}

export async function deleteAdminPublicationRecord(
  client: PublicationDeletionClient,
  id: string,
): Promise<{ data: { id: string } | null; error: unknown }> {
  return client
    .from('publications')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle();
}
