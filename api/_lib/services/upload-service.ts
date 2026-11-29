import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, PublicationRecord, UploadIntentRecord } from '../database.types';
import { readEnv } from '../env.js';
import { ApiError } from '../errors.js';
import type { z } from 'zod';
import { toSlug, uploadIntentBodySchema } from '../validation.js';
import { removeStoredObject, verifyPdfSignature } from './storage-service.js';

const UPLOAD_TOKEN_TTL_SECONDS = 2 * 60 * 60;
const UPLOAD_INTENT_TTL_SECONDS = UPLOAD_TOKEN_TTL_SECONDS - 60;
type UploadIntentInput = z.output<typeof uploadIntentBodySchema>;

async function assertSlugAvailable(client: SupabaseClient<Database>, slug: string): Promise<void> {
  const now = new Date().toISOString();
  const { error: expireError } = await client
    .from('upload_intents')
    .update({ status: 'expired' })
    .eq('slug', slug)
    .eq('status', 'pending')
    .lte('expires_at', now);
  if (expireError) {
    throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
  }

  const [publication, intent] = await Promise.all([
    client.from('publications').select('id').eq('slug', slug).maybeSingle(),
    client
      .from('upload_intents')
      .select('id')
      .eq('slug', slug)
      .eq('status', 'pending')
      .gt('expires_at', now)
      .maybeSingle(),
  ]);
  if (publication.error || intent.error) {
    throw new ApiError(503, 'publication_unavailable', 'Publication is temporarily unavailable.');
  }
  if (publication.data || intent.data) {
    throw new ApiError(409, 'slug_conflict', 'A publication with this title already exists.');
  }
}

export async function createUploadIntent(
  client: SupabaseClient<Database>,
  input: UploadIntentInput,
): Promise<{
  intentId: string;
  slug: string;
  storagePath: string;
  uploadToken: string;
  bucket: string;
  expiresAt: string;
}> {
  const env = readEnv();
  if (input.fileSizeBytes > env.maxPdfSizeBytes) {
    throw new ApiError(413, 'file_too_large', 'PDF exceeds the configured size limit.');
  }

  const slug = toSlug(input.title);
  await assertSlugAvailable(client, slug);

  const intentId = randomUUID();
  const storagePath = `publications/${intentId}/${randomUUID()}.pdf`;
  const intentExpiry = new Date(Date.now() + UPLOAD_INTENT_TTL_SECONDS * 1000).toISOString();

  const { error: insertError } = await client.from('upload_intents').insert({
    id: intentId,
    title: input.title,
    slug,
    description: input.description,
    publication_type: input.publicationType,
    semester: input.semester ?? null,
    theme: input.theme ?? null,
    original_filename: input.originalFilename,
    storage_bucket: env.storageBucket,
    storage_path: storagePath,
    mime_type: 'application/pdf',
    file_size_bytes: input.fileSizeBytes,
    desired_status: input.desiredStatus,
    status: 'pending',
    expires_at: intentExpiry,
  });
  if (insertError) {
    if (insertError.code === '23505') {
      throw new ApiError(409, 'slug_conflict', 'A publication with this title already exists.');
    }
    throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
  }

  const { data, error } = await client.storage
    .from(env.storageBucket)
    .createSignedUploadUrl(storagePath, { upsert: false });

  if (error || !data?.token) {
    const { error: updateError } = await client
      .from('upload_intents')
      .update({ status: 'failed' })
      .eq('id', intentId)
      .eq('status', 'pending');
    if (updateError) {
      console.error(JSON.stringify({ level: 'error', event: 'upload_intent_cleanup_failed', intentId }));
    }
    throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
  }

  return {
    intentId,
    slug,
    storagePath,
    uploadToken: data.token,
    bucket: env.storageBucket,
    expiresAt: intentExpiry,
  };
}

export async function completeUploadIntent(
  client: SupabaseClient<Database>,
  intentId: string,
): Promise<PublicationRecord> {
  const env = readEnv();
  const { data: intent, error: intentError } = await client
    .from('upload_intents')
    .select('*')
    .eq('id', intentId)
    .maybeSingle();
  if (intentError) {
    throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
  }
  if (!intent) throw new ApiError(404, 'not_found', 'Upload intent not found.');
  if (intent.status !== 'pending') {
    throw new ApiError(409, 'upload_intent_unavailable', 'Upload intent is no longer available.');
  }

  if (Date.parse(intent.expires_at) <= Date.now()) {
    const { error: updateError } = await client
      .from('upload_intents')
      .update({ status: 'expired' })
      .eq('id', intentId)
      .eq('status', 'pending');
    if (updateError) {
      throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
    }
    await removeStoredObject(client, env.storageBucket, intent.storage_path);
    throw new ApiError(409, 'upload_intent_expired', 'Upload intent has expired.');
  }

  const { data: objectInfo, error: objectError } = await client.storage
    .from(env.storageBucket)
    .info(intent.storage_path);
  if (objectError || !objectInfo) {
    throw new ApiError(422, 'uploaded_file_not_found', 'Upload the PDF before completing the request.');
  }
  if (
    intent.storage_bucket !== env.storageBucket ||
    objectInfo.size !== intent.file_size_bytes ||
    objectInfo.contentType?.toLowerCase() !== 'application/pdf' ||
    intent.file_size_bytes > env.maxPdfSizeBytes
  ) {
    await failIntentAndRemoveObject(client, env.storageBucket, intent);
    throw new ApiError(422, 'uploaded_file_invalid', 'Uploaded file metadata is invalid.');
  }

  const signatureValid = await verifyPdfSignature(client, env.storageBucket, intent.storage_path);
  if (!signatureValid) {
    await failIntentAndRemoveObject(client, env.storageBucket, intent);
    throw new ApiError(422, 'uploaded_file_invalid', 'Uploaded file is not a valid PDF.');
  }

  const { data, error } = await client.rpc('complete_upload_intent', { p_intent_id: intentId });
  if (error) {
    if (error.code === '23505') {
      await failIntentAndRemoveObject(client, env.storageBucket, intent);
      throw new ApiError(409, 'slug_conflict', 'A publication with this title already exists.');
    }
    if (error.message.includes('intent_not_pending') || error.message.includes('intent_expired')) {
      if (error.message.includes('intent_expired')) {
        const { error: expireError } = await client
          .from('upload_intents')
          .update({ status: 'expired' })
          .eq('id', intentId)
          .eq('status', 'pending');
        if (expireError) {
          throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
        }
        await removeStoredObject(client, env.storageBucket, intent.storage_path);
      }
      throw new ApiError(409, 'upload_intent_unavailable', 'Upload intent is no longer available.');
    }
    throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
  }

  const publication = (data as { publication?: PublicationRecord } | null)?.publication;
  if (!publication) {
    throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
  }
  return publication;
}

async function failIntentAndRemoveObject(
  client: SupabaseClient<Database>,
  bucket: string,
  intent: UploadIntentRecord,
): Promise<void> {
  const { error } = await client
    .from('upload_intents')
    .update({ status: 'failed' })
    .eq('id', intent.id)
    .eq('status', 'pending');
  if (error) {
    throw new ApiError(503, 'upload_unavailable', 'Upload is temporarily unavailable.');
  }
  await removeStoredObject(client, bucket, intent.storage_path);
}
