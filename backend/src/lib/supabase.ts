import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnv } from '../config/env';

let adminClient: SupabaseClient | null = null;

/**
 * Privileged service-role Supabase client.
 * MUST ONLY be used server-side after authenticating the caller (except
 * public registration toggle check and controlled registration/login).
 * Never serialize or expose this client or its key to the browser.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (adminClient) return adminClient;
  const env = getEnv();
  adminClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return adminClient;
}

/**
 * Ephemeral anon client used exclusively for password sign-in so that
 * Supabase Auth enforces password verification without mutating the admin client.
 */
export function createSupabaseAuthClient(): SupabaseClient {
  const env = getEnv();
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
