import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { ApiError } from '../errors.js';

const TRUSTED_OBJECT_PATH = /^publications\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;

type StorageObjectRemovalClient = {
  storage: {
    from(bucket: string): {
      remove(paths: string[]): PromiseLike<{ error: unknown }>;
    };
  };
};

export function isStorageObjectNotFound(error: unknown): boolean {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('status' in error) ||
    error.status !== 404
  ) {
    return false;
  }

  return (
    ('code' in error && error.code === 'NoSuchKey') ||
    ('statusCode' in error && error.statusCode === 'NoSuchKey')
  );
}

export async function verifyPdfSignature(
  client: SupabaseClient<Database>,
  bucket: string,
  path: string,
): Promise<boolean> {
  const { data, error } = await client.storage.from(bucket).createSignedUrl(path, 60);
  if (error || !data?.signedUrl) {
    throw new ApiError(422, 'uploaded_file_unavailable', 'Uploaded PDF could not be verified.');
  }

  let response: Response;
  try {
    response = await fetch(data.signedUrl, {
      headers: { Range: 'bytes=0-4' },
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new ApiError(503, 'storage_unavailable', 'Storage is temporarily unavailable.');
  }

  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw new ApiError(422, 'uploaded_file_unavailable', 'Uploaded PDF could not be verified.');
  }

  const reader = response.body.getReader();
  const prefix = new Uint8Array(5);
  let bytesRead = 0;
  try {
    while (bytesRead < prefix.byteLength) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = Math.min(value.byteLength, prefix.byteLength - bytesRead);
      prefix.set(value.subarray(0, take), bytesRead);
      bytesRead += take;
    }
  } catch {
    throw new ApiError(503, 'storage_unavailable', 'Storage is temporarily unavailable.');
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  return (
    bytesRead === 5 &&
    prefix[0] === 0x25 &&
    prefix[1] === 0x50 &&
    prefix[2] === 0x44 &&
    prefix[3] === 0x46 &&
    prefix[4] === 0x2d
  );
}

export async function removeStoredObject(
  client: StorageObjectRemovalClient,
  bucket: string,
  path: string,
): Promise<void> {
  if (!TRUSTED_OBJECT_PATH.test(path)) {
    throw new ApiError(500, 'invalid_storage_record', 'Storage record is invalid.');
  }
  const { error: removeError } = await client.storage.from(bucket).remove([path]);
  if (removeError) {
    throw new ApiError(503, 'storage_unavailable', 'Storage is temporarily unavailable.');
  }
}
