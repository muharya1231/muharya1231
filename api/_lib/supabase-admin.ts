import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readEnv } from './env.js';
import type { Database } from './database.types';

let client: SupabaseClient<Database> | undefined;
let clientConfig: { url: string; key: string } | undefined;

export function getAdminClient(): SupabaseClient<Database> {
  const env = readEnv();
  if (!client || clientConfig?.url !== env.supabaseUrl || clientConfig.key !== env.supabaseSecretKey) {
    client = createClient<Database>(env.supabaseUrl, env.supabaseSecretKey, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    });
    clientConfig = { url: env.supabaseUrl, key: env.supabaseSecretKey };
  }
  return client;
}
