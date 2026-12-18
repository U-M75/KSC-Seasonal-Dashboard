/**
 * Seasonal Operations Hub - 100% DB-Driven Allowlist & RBAC backed by Supabase public.seasonal_app_users
 * Zero hardcoded email lists in application code.
 */

import { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServerClient } from './supabase';
import {
  AuthenticatedSeasonalUser,
  canPerform,
  canAccessTab,
  hasUserAccessPrivilege,
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_ROLE_TABS,
  ALL_SEASONAL_TABS,
  normalizePermissions,
  isSeasonalRole,
  isSeasonalStoreScope,
  resolveUserAccessPolicy,
  sanitizeAllowedTabs,
  SeasonalRole,
  SeasonalStoreScope,
  SeasonalTabId,
} from './permissions';

const EMAIL_PATTERN = /^[^\s@\"']+@[^\s@\"']+\.[^\s@\"']+$/;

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
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;

  const db = getDb(supabase);
  if (!db) return false;

  try {
    const { data, error } = await db
      .from('seasonal_app_users')
      .select('id, email, is_active, role, store_scope')
      .eq('email', normalized)
      .maybeSingle();

    if (error || !data) return false;
    return data.is_active === true &&
      isSeasonalRole(data.role) &&
      isSeasonalStoreScope(data.store_scope);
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
      .select('id, email, role, store_scope, allowed_tabs, permissions_json, is_active')
      .eq('is_active', true);

    if (!error && Array.isArray(data)) {
      return data.filter((u) =>
        isSeasonalRole(u.role) &&
        isSeasonalStoreScope(u.store_scope) &&
        hasUserAccessPrivilege(u as Partial<AuthenticatedSeasonalUser>)
      ).length;
    }
  } catch {
    // ignore
  }
  return 0;
}

export async function getAppUsersWithStatus(
  supabase?: SupabaseClient | null,
  storeScope: SeasonalStoreScope = 'ALL'
): Promise<{ tableExists: boolean; users: SeasonalAppUserRow[] }> {
  const db = getDb(supabase);
  if (!db) {
    return { tableExists: false, users: [] };
  }

  try {
    let query = db.from('seasonal_app_users').select('*');
    if (storeScope !== 'ALL') query = query.eq('store_scope', storeScope);
    const { data, error } = await query.order('created_at', { ascending: false });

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
    if (missing) return { tableExists: false, users: [] };
    throw err;
  }
}

export async function getAppUserByEmail(
  email: string,
  supabase?: SupabaseClient | null
): Promise<SeasonalAppUserRow | null> {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;

  const db = getDb(supabase);
  if (!db) return null;

  try {
    const { data, error } = await db
      .from('seasonal_app_users')
      .select('*')
      .eq('email', normalized)
      .maybeSingle();

    if (error) throw new Error(`Could not load application user: ${error.message}`);
    if (data) {
      return {
        ...(data as SeasonalAppUserRow),
        email: String(data.email || normalized).trim().toLowerCase(),
        permissions: (data.permissions_json || {}) as Record<string, boolean>,
      };
    }
    return null;
  } catch (error) {
    throw error;
  }
}

export async function resolveAppUserAccess(
  email: string,
  supabase?: SupabaseClient | null
): Promise<AuthenticatedSeasonalUser> {
  const normalized = String(email || '').trim().toLowerCase();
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

  let user: SeasonalAppUserRow | null;
  try {
    user = await getAppUserByEmail(normalized, supabase);
  } catch {
    return deniedDefault;
  }
  if (!user || !isSeasonalRole(user.role) || !isSeasonalStoreScope(user.store_scope)) {
    return deniedDefault;
  }

  const role: SeasonalRole = user.role;
  const allowed_tabs = sanitizeAllowedTabs(user.allowed_tabs, role);
  const permissions = normalizePermissions(user, role);

  return {
    id: user.id,
    email: String(user.email || normalized).trim().toLowerCase(),
    name: user.full_name || normalized.split('@')[0],
    full_name: user.full_name || '',
    role,
    store_scope: user.store_scope,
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
  const normalizedEmail = String(userData.email || '').trim().toLowerCase();
  const normalizedActor = String(actorEmail || '').trim().toLowerCase();
  if (!normalizedEmail || !EMAIL_PATTERN.test(normalizedEmail)) {
    throw new Error('A valid user email is required.');
  }

  const db = getDb(supabase);
  if (!db) {
    throw new Error('Supabase service connection is required to create or modify users.');
  }

  const existing = await getAppUserByEmail(normalizedEmail, db);
  for (const source of [userData.permissions_json, userData.permissions]) {
    if (source === undefined) continue;
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      throw new Error('Permissions must be an object of boolean values.');
    }
    if (Object.values(source).some((value) => typeof value !== 'boolean')) {
      throw new Error('Every permission value must be boolean.');
    }
  }
  if (
    userData.allowed_tabs !== undefined &&
    (!Array.isArray(userData.allowed_tabs) || userData.allowed_tabs.some((tab) =>
      typeof tab !== 'string' || !ALL_SEASONAL_TABS.includes(tab as SeasonalTabId)
    ))
  ) {
    throw new Error('Allowed tabs contain an invalid tab.');
  }
  const { role, allowed_tabs, permissions_json } = resolveUserAccessPolicy(
    existing,
    userData
  );
  const storeScope = userData.store_scope !== undefined
    ? userData.store_scope
    : existing?.store_scope || 'KSC';
  if (!isSeasonalStoreScope(storeScope)) throw new Error('Invalid website scope.');
  if (userData.is_active !== undefined && typeof userData.is_active !== 'boolean') {
    throw new Error('is_active must be a boolean.');
  }
  if (userData.full_name !== undefined && !String(userData.full_name).trim()) {
    throw new Error('Full name cannot be empty.');
  }

  const nextActive =
    userData.is_active !== undefined
      ? Boolean(userData.is_active)
      : existing
      ? existing.is_active === true
      : true;

  const wasActiveAdmin = Boolean(
    existing && existing.is_active === true && hasUserAccessPrivilege(existing)
  );

  const willStillBeActiveAdmin = Boolean(
    nextActive && hasUserAccessPrivilege({ role, allowed_tabs, permissions_json })
  );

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
    full_name: String(
      userData.full_name || existing?.full_name || normalizedEmail.split('@')[0]
    ).trim().slice(0, 160),
    slack_user_id: userData.slack_user_id ?? existing?.slack_user_id ?? null,
    avatar_url: userData.avatar_url ?? existing?.avatar_url ?? null,
    role,
    store_scope: storeScope,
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

export async function getAppUserById(
  id: string,
  supabase?: SupabaseClient | null
): Promise<SeasonalAppUserRow | null> {
  const normalized = String(id || '').trim();
  if (!normalized) return null;
  const db = getDb(supabase);
  if (!db) return null;
  const { data, error } = await db
    .from('seasonal_app_users')
    .select('*')
    .eq('id', normalized)
    .maybeSingle();
  if (error) throw new Error(`Could not load application user: ${error.message}`);
  if (!data) return null;
  return {
    ...(data as SeasonalAppUserRow),
    email: String(data.email || '').trim().toLowerCase(),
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

  const rawTarget = String(userIdOrEmail || '').trim();
  if (!rawTarget) throw new Error('User ID or email is required.');
  const existing = rawTarget.includes('@')
    ? await getAppUserByEmail(rawTarget.toLowerCase(), db)
    : await getAppUserById(rawTarget, db);
  if (!existing) throw new Error('User not found; no account was deleted.');

  const targetEmail = existing.email;
  const normalizedActor = String(actorEmail || '').trim().toLowerCase();
  if (normalizedActor && normalizedActor === targetEmail) {
    throw new Error('Self-Lockout Error: You cannot delete your own active dashboard account.');
  }

  if (existing.is_active === true && hasUserAccessPrivilege(existing)) {
    const activeCount = await getActiveSuperUserCount(db);
    if (activeCount <= 1) {
      throw new Error('Protection Error: Cannot delete the last remaining active User Access admin.');
    }
  }

  const { error } = await db.from('seasonal_app_users').delete().eq('id', existing.id);
  if (error) throw new Error(`Failed to delete user: ${error.message}`);
  return { ok: true, deleted: targetEmail };
}
