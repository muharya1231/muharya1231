import { z } from 'zod';
import { ApiError } from './errors.js';

const integerEnv = (fallback: number, minimum: number, maximum: number) =>
  z
    .string()
    .optional()
    .transform((value) => (value === undefined ? fallback : Number(value)))
    .pipe(z.number().int().min(minimum).max(maximum));

const envSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SECRET_KEY: z.string().min(1),
  ADMIN_USERNAME: z.string().trim().min(1).max(128),
  ADMIN_PASSWORD_HASH: z.string().min(1),
  SESSION_SECRET: z.string().min(32),
  APP_ORIGIN: z.string().url(),
  SUPABASE_STORAGE_BUCKET: z.string().trim().min(1).default('media-pdfs'),
  MAX_PDF_SIZE_MB: integerEnv(100, 1, 100),
  SIGNED_PDF_URL_TTL_SECONDS: integerEnv(3600, 60, 3600),
});

export interface AppEnv {
  supabaseUrl: string;
  supabaseSecretKey: string;
  adminUsername: string;
  adminPasswordHash: string;
  sessionSecret: string;
  appOrigin: string;
  storageBucket: string;
  maxPdfSizeBytes: number;
  signedPdfUrlTtlSeconds: number;
  isProduction: boolean;
}

export function readEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const vercelOrigin =
    source.VERCEL_ENV === 'preview'
      ? source.VERCEL_URL
      : source.VERCEL_ENV === 'production'
        ? source.VERCEL_PROJECT_PRODUCTION_URL
        : undefined;
  const configuredOrigin =
    source.VERCEL_ENV === 'preview' && vercelOrigin
      ? `https://${vercelOrigin}`
      : source.APP_ORIGIN ?? (vercelOrigin ? `https://${vercelOrigin}` : undefined);

  const parsed = envSchema.safeParse({
    SUPABASE_URL: source.SUPABASE_URL,
    SUPABASE_SECRET_KEY: source.SUPABASE_SECRET_KEY ?? source.SUPABASE_SERVICE_ROLE_KEY,
    ADMIN_USERNAME: source.ADMIN_USERNAME,
    ADMIN_PASSWORD_HASH: source.ADMIN_PASSWORD_HASH,
    SESSION_SECRET: source.SESSION_SECRET,
    APP_ORIGIN: configuredOrigin,
    SUPABASE_STORAGE_BUCKET: source.SUPABASE_STORAGE_BUCKET,
    MAX_PDF_SIZE_MB: source.MAX_PDF_SIZE_MB,
    SIGNED_PDF_URL_TTL_SECONDS: source.SIGNED_PDF_URL_TTL_SECONDS,
  });

  if (!parsed.success) {
    throw new ApiError(503, 'server_configuration_error', 'The server is not configured.');
  }

  if (/^(?:REPLACE_WITH_|YOUR_)/i.test(parsed.data.SUPABASE_SECRET_KEY)) {
    throw new ApiError(503, 'server_configuration_error', 'The server is not configured.');
  }

  const appOrigin = new URL(parsed.data.APP_ORIGIN);
  const supabaseUrl = new URL(parsed.data.SUPABASE_URL);
  const isLocalOrigin = ['localhost', '127.0.0.1', '[::1]'].includes(appOrigin.hostname);
  const isProduction = source.NODE_ENV === 'production' || !isLocalOrigin;
  if (
    (appOrigin.protocol !== 'https:' && appOrigin.protocol !== 'http:') ||
    (supabaseUrl.protocol !== 'https:' && supabaseUrl.protocol !== 'http:') ||
    appOrigin.origin !== parsed.data.APP_ORIGIN ||
    parsed.data.SUPABASE_STORAGE_BUCKET !== 'media-pdfs' ||
    (isProduction &&
      (appOrigin.protocol !== 'https:' || supabaseUrl.protocol !== 'https:'))
  ) {
    throw new ApiError(503, 'server_configuration_error', 'The server is not configured.');
  }

  const sessionSecret = Buffer.from(parsed.data.SESSION_SECRET, 'utf8');
  if (sessionSecret.byteLength < 32) {
    throw new ApiError(503, 'server_configuration_error', 'The server is not configured.');
  }

  const hashMatch = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$[A-Za-z0-9+/]+={0,2}\$[A-Za-z0-9+/]+={0,2}$/.exec(
    parsed.data.ADMIN_PASSWORD_HASH,
  );
  if (
    !hashMatch ||
    Number(hashMatch[1]) < 19_456 ||
    Number(hashMatch[2]) < 2 ||
    Number(hashMatch[3]) < 1
  ) {
    throw new ApiError(503, 'server_configuration_error', 'The server is not configured.');
  }

  return {
    supabaseUrl: supabaseUrl.origin,
    supabaseSecretKey: parsed.data.SUPABASE_SECRET_KEY,
    adminUsername: parsed.data.ADMIN_USERNAME,
    adminPasswordHash: parsed.data.ADMIN_PASSWORD_HASH,
    sessionSecret: parsed.data.SESSION_SECRET,
    appOrigin: appOrigin.origin,
    storageBucket: parsed.data.SUPABASE_STORAGE_BUCKET,
    maxPdfSizeBytes: parsed.data.MAX_PDF_SIZE_MB * 1024 * 1024,
    signedPdfUrlTtlSeconds: parsed.data.SIGNED_PDF_URL_TTL_SECONDS,
    isProduction,
  };
}
