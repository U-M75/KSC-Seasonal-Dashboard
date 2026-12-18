import { createClient, SupabaseClient } from '@supabase/supabase-js';

let cachedServiceClient: SupabaseClient | null = null;
let cachedAnonClient: SupabaseClient | null = null;

export function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  const isConfigured = Boolean(url && (serviceRoleKey || anonKey));
  return { url, anonKey, serviceRoleKey, isConfigured };
}

export function getSupabaseServerClient(): SupabaseClient | null {
  const { url, serviceRoleKey } = getSupabaseConfig();
  // Browser anon keys are never sufficient for these server-only routes. RLS
  // migration revokes anon/authenticated table access; only service_role may
  // read/write dashboard and OTP tables after the server checks session/scope.
  if (!url || !serviceRoleKey) return null;
  if (!cachedServiceClient) {
    cachedServiceClient = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedServiceClient;
}
