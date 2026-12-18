/**
 * Seasonal Operations Hub - 100% DB-Driven Allowlist & RBAC backed by Supabase public.seasonal_app_users
 * Zero hardcoded email lists in application code.
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServerClient } from './supabase';
import {
  AuthenticatedSeasonalUser,
  canPerform,
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_ROLE_TABS,
  normalizePermissions,
  SeasonalRole,
  SeasonalStoreScope,
  SeasonalTabId,
} from './permissions';

export interface SeasonalAppUserRow {
  id: string;
  email: string;
  full_name: string;
  slack_user_id: string | null;
  avatar_url: string | null;
  role: SeasonalRole;
  store_scope: SeasonalStoreScope;
  allowed_tabs: SeasonalTabId[];
  permissions_json: Record<string, boolean>;
  permissions?: Record<string, boolean>;
  is_active: boolean;
  created_by?: string | null;
  updated_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

function getDb(supabase?: SupabaseClient | null): SupabaseClient | null {
  return supabase || getSupabaseServerClient();
}

export async function isAllowedUser(
  email: string,
  supabase?: SupabaseClient | null
): Promise<boolean> {
  const normalized = String(email || '').replace(/["']/g, '').trim().toLowerCase();
  if (!normalized) return false;

  const db = getDb(supabase);
  if (!db) return false;

  try {
    const { data, error } = await db
      .from('seasonal_app_users')
      .select('id, email, is_active')
      .ilike('email', normalized)
      .maybeSingle();

    if (error || !data) return false;
    return data.is_active === true;
  } catch {
    return false;
  }
}

export async function getActiveSuperUserCount(supabase?: SupabaseClient | null): Promise<number> {
  const db = getDb(supabase);
  if (!db) return 0;

  try {
    const { data, error } = await db
      .from('seasonal_app_users')
      .select('id, email, role, permissions_json, is_active')
      .eq('is_active', true);

    if (!error && Array.isArray(data)) {
      return data.filter(
        (u) => u.role === 'admin' || canPerform(u as Partial<AuthenticatedSeasonalUser>, 'manage_user_access')
      ).length;
    }
  } catch {
    // ignore
  }
  return 0;
}

export async function getAppUsersWithStatus(
  supabase?: SupabaseClient | null
): Promise<{ tableExists: boolean; users: SeasonalAppUserRow[] }> {
  const db = getDb(supabase);
  if (!db) {
    return { tableExists: false, users: [] };
  }

  try {
    const { data, error } = await db
      .from('seasonal_app_users')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      const missing =
        error.code === '42P01' ||
        error.code === 'PGRST205' ||
        error.message?.includes('does not exist') ||
        error.message?.includes('relation') ||
        error.message?.includes('Could not find the table') ||
        error.message?.includes('schema cache');
      return { tableExists: !missing, users: [] };
    }

    return {
      tableExists: true,
      users: (data || []).map((u) => ({
        ...(u as SeasonalAppUserRow),
        email: String(u.email || '').trim().toLowerCase(),
        permissions: (u.permissions_json || {}) as Record<string, boolean>,
      })),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    const missing = msg.includes('does not exist') || msg.includes('relation');
    return { tableExists: !missing, users: [] };
  }
}

export async function getAppUserByEmail(
  email: string,
  supabase?: SupabaseClient | null
): Promise<SeasonalAppUserRow | null> {
  const normalized = String(email || '').replace(/["']/g, '').trim().toLowerCase();
  if (!normalized) return null;

  const db = getDb(supabase);
  if (!db) return null;

  try {
    const { data, error } = await db
      .from('seasonal_app_users')
      .select('*')
      .ilike('email', normalized)
      .maybeSingle();

    if (!error && data) {
      return {
        ...(data as SeasonalAppUserRow),
        email: String(data.email || normalized).trim().toLowerCase(),
        permissions: (data.permissions_json || {}) as Record<string, boolean>,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function resolveAppUserAccess(
  email: string,
  supabase?: SupabaseClient | null
): Promise<AuthenticatedSeasonalUser> {
  const normalized = String(email || '').replace(/["']/g, '').trim().toLowerCase();
  const deniedDefault: AuthenticatedSeasonalUser = {
    email: normalized || null,
    name: 'Unauthorized',
    role: 'viewer',
    store_scope: 'KSC',
    allowed_tabs: [],
    permissions: { ...DEFAULT_ROLE_PERMISSIONS.viewer, manage_user_access: false },
    permissions_json: { ...DEFAULT_ROLE_PERMISSIONS.viewer, manage_user_access: false },
    is_active: false,
  };

  if (!normalized) return deniedDefault;

  const user = await getAppUserByEmail(normalized, supabase);
  if (!user) return deniedDefault;

  const role: SeasonalRole = user.role || 'viewer';
  const allowed_tabs = Array.isArray(user.allowed_tabs)
    ? user.allowed_tabs
    : DEFAULT_ROLE_TABS[role] || DEFAULT_ROLE_TABS.viewer;
  const permissions = normalizePermissions(user, role);

  return {
    id: user.id,
    email: String(user.email || normalized).trim().toLowerCase(),
    name: user.full_name || normalized.split('@')[0],
    full_name: user.full_name || '',
    role,
    store_scope: (user.store_scope || 'ALL') as SeasonalStoreScope,
    allowed_tabs,
    permissions,
    permissions_json: permissions,
    is_active: user.is_active === true,
    avatar: user.avatar_url || null,
  };
}

export async function upsertAppUser(
  userData: Partial<SeasonalAppUserRow> & { email: string; permissions?: Record<string, boolean> },
  supabase?: SupabaseClient | null,
  actorEmail = 'system'
): Promise<SeasonalAppUserRow> {
  const normalizedEmail = String(userData.email || '').replace(/["']/g, '').trim().toLowerCase();
  const normalizedActor = String(actorEmail || '').replace(/["']/g, '').trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('User email is required.');
  }

  const db = getDb(supabase);
  if (!db) {
    throw new Error('Supabase service connection is required to create or modify users.');
  }

  const existing = await getAppUserByEmail(normalizedEmail, db);
  const role: SeasonalRole = userData.role || existing?.role || 'viewer';
  const allowed_tabs = Array.isArray(userData.allowed_tabs)
    ? userData.allowed_tabs
    : DEFAULT_ROLE_TABS[role] || DEFAULT_ROLE_TABS.viewer;
  const permissions_json = normalizePermissions(userData, role);

  if (
    !existing &&
    role !== 'admin' &&
    userData.permissions_json?.manage_user_access !== true &&
    userData.permissions?.manage_user_access !== true
  ) {
    permissions_json.manage_user_access = false;
    permissions_json.manage_users = false;
    permissions_json.can_manage_users = false;
    permissions_json.can_manage_user_access = false;
  }

  const nextActive =
    userData.is_active !== undefined
      ? Boolean(userData.is_active)
      : existing
      ? existing.is_active === true
      : true;

  const wasActiveAdmin =
    existing &&
    existing.is_active === true &&
    (existing.role === 'admin' || canPerform(existing, 'manage_user_access'));

  const willStillBeActiveAdmin =
    nextActive &&
    (role === 'admin' || canPerform({ role, permissions_json }, 'manage_user_access'));

  // Self-lockout guard
  if (normalizedActor && normalizedActor === normalizedEmail && wasActiveAdmin && !willStillBeActiveAdmin) {
    throw new Error(
      'Self-Lockout Error: You cannot suspend yourself or revoke your own User Access admin privilege.'
    );
  }

  // Last remaining active User Access admin guard
  if (wasActiveAdmin && !willStillBeActiveAdmin) {
    const activeCount = await getActiveSuperUserCount(db);
    if (activeCount <= 1) {
      throw new Error(
        'Protection Error: Cannot demote or suspend the last remaining active User Access admin.'
      );
    }
  }

  const payload = {
    email: normalizedEmail,
    full_name: userData.full_name || existing?.full_name || normalizedEmail.split('@')[0],
    slack_user_id: userData.slack_user_id ?? existing?.slack_user_id ?? null,
    avatar_url: userData.avatar_url ?? existing?.avatar_url ?? null,
    role,
    store_scope: userData.store_scope || existing?.store_scope || 'ALL',
    allowed_tabs,
    permissions_json,
    is_active: nextActive,
    updated_by: actorEmail,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await db
    .from('seasonal_app_users')
    .upsert(payload, { onConflict: 'email' })
    .select()
    .single();

  if (error || !data) {
    throw new Error(`Failed to save user in Supabase: ${error?.message || 'Unknown database error'}`);
  }

  return {
    ...(data as SeasonalAppUserRow),
    email: String(data.email || normalizedEmail).trim().toLowerCase(),
    permissions: (data.permissions_json || {}) as Record<string, boolean>,
  };
}

export async function deleteAppUser(
  userIdOrEmail: string,
  supabase?: SupabaseClient | null,
  actorEmail = 'system'
): Promise<{ ok: boolean; deleted: string }> {
  const db = getDb(supabase);
  if (!db) {
    throw new Error('Supabase service connection is required to delete users.');
  }

  const rawTarget = String(userIdOrEmail || '').replace(/["']/g, '').trim();
  if (!rawTarget) {
    throw new Error('User ID or email is required.');
  }

  let existing: SeasonalAppUserRow | null = null;
  if (rawTarget.includes('@')) {
    existing = await getAppUserByEmail(rawTarget.toLowerCase(), db);
  } else {
    const { data } = await db
      .from('seasonal_app_users')
      .select('*')
      .eq('id', rawTarget)
      .maybeSingle();
    if (data) {
      existing = {
        ...(data as SeasonalAppUserRow),
        email: String(data.email || '').trim().toLowerCase(),
        permissions: (data.permissions_json || {}) as Record<string, boolean>,
      };
    }
  }

  const targetEmail = existing?.email || (rawTarget.includes('@') ? rawTarget.toLowerCase() : null);
  const normalizedActor = String(actorEmail || '').replace(/["']/g, '').trim().toLowerCase();

  if (normalizedActor && targetEmail && normalizedActor === targetEmail) {
    throw new Error('Self-Lockout Error: You cannot delete your own active dashboard account.');
  }

  if (
    existing &&
    existing.is_active === true &&
    (existing.role === 'admin' || canPerform(existing, 'manage_user_access'))
  ) {
    const activeCount = await getActiveSuperUserCount(db);
    if (activeCount <= 1) {
      throw new Error('Protection Error: Cannot delete the last remaining active User Access admin.');
    }
  }

  if (targetEmail) {
    const { error } = await db.from('seasonal_app_users').delete().ilike('email', targetEmail);
    if (error) throw new Error(`Failed to delete user: ${error.message}`);
  } else {
    const { error } = await db.from('seasonal_app_users').delete().eq('id', rawTarget);
    if (error) throw new Error(`Failed to delete user: ${error.message}`);
  }

  return { ok: true, deleted: targetEmail || rawTarget };
}
