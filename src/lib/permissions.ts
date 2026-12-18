import type { DashboardPayload, StoreScope } from './types';

/**
 * Seasonal Operations Hub - Unified Authorization & Permission Standard
 * Single Source of Truth for Tab Access, Brand Scopes, and Operational Privileges.
 */

export type SeasonalRole = 'admin' | 'marketing_lead' | 'web_ops' | 'viewer';
export type SeasonalTabId = 'past' | 'forward' | 'claude' | 'teams' | 'user_access';
export type SeasonalStoreScope = 'ALL' | 'KSC' | 'Jellyland' | 'TKC';

export interface SeasonalPermissions {
  manage_user_access: boolean;
  approve_assets: boolean;
  approve_claude_prompts: boolean;
  sync_integrations: boolean;
  send_slack_alerts: boolean;
  edit_guardrails: boolean;
  [key: string]: boolean;
}

export interface AuthenticatedSeasonalUser {
  id?: string;
  email: string | null;
  name: string;
  full_name?: string;
  avatar?: string | null;
  role: SeasonalRole;
  store_scope: SeasonalStoreScope;
  allowed_tabs: SeasonalTabId[];
  permissions: SeasonalPermissions;
  permissions_json?: SeasonalPermissions;
  is_active: boolean;
  bypassMode?: boolean;
}

export const ALL_SEASONAL_TABS: SeasonalTabId[] = [
  'past',
  'forward',
  'claude',
  'teams',
  'user_access',
];

export function isSeasonalRole(value: unknown): value is SeasonalRole {
  return typeof value === 'string' &&
    ['admin', 'marketing_lead', 'web_ops', 'viewer'].includes(value);
}

export function isSeasonalStoreScope(value: unknown): value is SeasonalStoreScope {
  return typeof value === 'string' && ['ALL', 'KSC', 'Jellyland', 'TKC'].includes(value);
}

export function sanitizeAllowedTabs(
  value: unknown,
  role: SeasonalRole
): SeasonalTabId[] {
  const fallback = DEFAULT_ROLE_TABS[role] || DEFAULT_ROLE_TABS.viewer;
  const source = Array.isArray(value) ? value : fallback;
  return Array.from(new Set(source.filter((tab): tab is SeasonalTabId =>
    typeof tab === 'string' && ALL_SEASONAL_TABS.includes(tab as SeasonalTabId)
  )));
}

export const DEFAULT_ROLE_TABS: Record<SeasonalRole, SeasonalTabId[]> = {
  admin: ['past', 'forward', 'claude', 'teams', 'user_access'],
  marketing_lead: ['past', 'forward', 'claude', 'teams'],
  web_ops: ['past', 'forward', 'teams'],
  viewer: ['past', 'forward'],
};

export const DEFAULT_ROLE_PERMISSIONS: Record<SeasonalRole, SeasonalPermissions> = {
  admin: {
    manage_user_access: true,
    approve_assets: true,
    approve_claude_prompts: true,
    sync_integrations: true,
    send_slack_alerts: true,
    edit_guardrails: true,
  },
  marketing_lead: {
    manage_user_access: false,
    approve_assets: true,
    approve_claude_prompts: false,
    sync_integrations: true,
    send_slack_alerts: true,
    edit_guardrails: true,
  },
  web_ops: {
    manage_user_access: false,
    approve_assets: false,
    approve_claude_prompts: false,
    sync_integrations: false,
    send_slack_alerts: true,
    edit_guardrails: true,
  },
  viewer: {
    manage_user_access: false,
    approve_assets: false,
    approve_claude_prompts: false,
    sync_integrations: false,
    send_slack_alerts: false,
    edit_guardrails: false,
  },
};

export const PERMISSION_ALIASES: Record<string, string[]> = {
  manage_user_access: ['manage_user_access', 'manage_users', 'can_manage_users', 'can_manage_user_access'],
  approve_assets: ['approve_assets', 'can_approve_assets'],
  approve_claude_prompts: ['approve_claude_prompts', 'can_approve_claude_prompts'],
  sync_integrations: ['sync_integrations', 'can_sync_integrations'],
  send_slack_alerts: ['send_slack_alerts', 'dispatch_alerts', 'can_send_slack_alerts'],
  edit_guardrails: ['edit_guardrails', 'can_edit_guardrails'],
};

export function getCanonicalPermissionKey(key: string): string | null {
  if (!key) return null;
  const cleaned = String(key).trim().toLowerCase();
  for (const [canonical, aliases] of Object.entries(PERMISSION_ALIASES)) {
    if (canonical.toLowerCase() === cleaned || aliases.some((a) => a.toLowerCase() === cleaned)) {
      return canonical;
    }
  }
  return cleaned;
}

export function normalizePermissions(
  userOrPermissions:
    | { role?: SeasonalRole; permissions_json?: Record<string, boolean>; permissions?: Record<string, boolean> }
    | Record<string, boolean>
    | null
    | undefined,
  roleOverride: SeasonalRole | null = null
): SeasonalPermissions {
  if (!userOrPermissions) return { ...DEFAULT_ROLE_PERMISSIONS.viewer };

  const isUserObj =
    typeof userOrPermissions === 'object' &&
    ('role' in userOrPermissions || 'permissions_json' in userOrPermissions || 'permissions' in userOrPermissions);

  const role: SeasonalRole =
    roleOverride || ((isUserObj ? (userOrPermissions as { role?: SeasonalRole }).role : null) ?? 'viewer');
  const defaults = DEFAULT_ROLE_PERMISSIONS[role] || DEFAULT_ROLE_PERMISSIONS.viewer;

  const rawPerms: Record<string, boolean> = isUserObj
    ? {
        ...((userOrPermissions as { permissions_json?: Record<string, boolean> }).permissions_json || {}),
        // A verified session's normalized permissions take precedence over its
        // optional raw JSON copy; explicit false values must never be lost.
        ...((userOrPermissions as { permissions?: Record<string, boolean> }).permissions || {}),
      }
    : { ...(userOrPermissions as Record<string, boolean>) };

  const normalized: Record<string, boolean> = {};

  for (const [canonical, aliases] of Object.entries(PERMISSION_ALIASES)) {
    let resolved = defaults[canonical] !== undefined ? defaults[canonical] : false;
    let hasExplicitFalse = false;
    let hasExplicitTrue = false;

    for (const alias of aliases) {
      if (rawPerms[alias] === false) hasExplicitFalse = true;
      else if (rawPerms[alias] === true) hasExplicitTrue = true;
    }

    if (hasExplicitFalse) resolved = false;
    else if (hasExplicitTrue) resolved = true;

    normalized[canonical] = resolved;
    for (const alias of aliases) {
      normalized[alias] = resolved;
    }
  }

  return normalized as SeasonalPermissions;
}

export interface PermissionSubject {
  role?: SeasonalRole;
  permissions?: Record<string, boolean>;
  permissions_json?: Record<string, boolean>;
  allowed_tabs?: SeasonalTabId[];
}

export function canPerform(
  user: PermissionSubject | null | undefined,
  permissionKey: string
): boolean {
  if (!user) return false;
  const canonical = getCanonicalPermissionKey(permissionKey);
  if (!canonical) return false;

  const normalized = normalizePermissions(user);

  // Roles supply defaults only. Unknown permissions and explicit denials fail closed.
  return Boolean(normalized[canonical]);
}

export function canAccessTab(
  user: PermissionSubject | null | undefined,
  tabId: string
): boolean {
  if (!user || !tabId) return false;
  const normalizedTab = String(tabId).trim().toLowerCase() as SeasonalTabId;

  if (!ALL_SEASONAL_TABS.includes(normalizedTab)) return false;
  const allowedTabs = Array.isArray(user.allowed_tabs)
    ? user.allowed_tabs
    : DEFAULT_ROLE_TABS[user.role || 'viewer'] || DEFAULT_ROLE_TABS.viewer;
  if (!allowedTabs.includes(normalizedTab)) return false;

  return normalizedTab === 'user_access'
    ? canPerform(user, 'manage_user_access')
    : true;
}

export function hasUserAccessPrivilege(user: PermissionSubject | null | undefined): boolean {
  if (!user) return false;
  return canPerform(user, 'manage_user_access') && canAccessTab(user, 'user_access');
}

export interface UserAccessPolicyInput {
  role?: SeasonalRole;
  allowed_tabs?: SeasonalTabId[];
  permissions?: Record<string, boolean>;
  permissions_json?: Record<string, boolean>;
}

export interface ResolvedUserAccessPolicy {
  role: SeasonalRole;
  allowed_tabs: SeasonalTabId[];
  permissions_json: SeasonalPermissions;
  roleChanged: boolean;
}

const CANONICAL_PERMISSION_KEYS = Object.keys(PERMISSION_ALIASES);

/** Return only canonical keys for editors and durable storage. */
export function canonicalPermissionValues(
  user: PermissionSubject | null | undefined
): Record<string, boolean> {
  const role = user?.role && isSeasonalRole(user.role) ? user.role : 'viewer';
  const normalized = normalizePermissions(user, role);
  return Object.fromEntries(
    CANONICAL_PERMISSION_KEYS.map((key) => [key, normalized[key] === true])
  );
}

function permissionLayer(
  raw: Record<string, boolean>,
  role: SeasonalRole
): Record<string, boolean> {
  const normalized = normalizePermissions({ role, permissions_json: raw }, role);
  return Object.fromEntries(
    CANONICAL_PERMISSION_KEYS.map((key) => [key, normalized[key] === true])
  );
}

function hasPermissionInput(raw: Record<string, boolean>, canonical: string): boolean {
  return (PERMISSION_ALIASES[canonical] || [canonical]).some(
    (alias) => typeof raw[alias] === 'boolean'
  );
}

/** Resolve the exact role/tab/permission state that an app-user save will store. */
export function resolveUserAccessPolicy(
  existing: UserAccessPolicyInput | null | undefined,
  proposed: UserAccessPolicyInput | null | undefined = {}
): ResolvedUserAccessPolicy {
  const input = proposed || {};
  const role = input.role !== undefined ? input.role : existing?.role || 'viewer';
  if (!isSeasonalRole(role)) throw new Error('Invalid user role.');
  const roleChanged = Boolean(existing && existing.role !== role);
  const rawAllowedTabs = input.allowed_tabs !== undefined
    ? input.allowed_tabs
    : roleChanged
    ? DEFAULT_ROLE_TABS[role]
    : existing?.allowed_tabs;
  const allowed_tabs = sanitizeAllowedTabs(rawAllowedTabs, role);
  const existingRaw = {
    ...(existing?.permissions_json || {}),
    ...(existing?.permissions || {}),
  };
  const inputRaw = {
    ...(input.permissions_json || {}),
    ...(input.permissions || {}),
  };
  const existingValues = permissionLayer(existingRaw, role);
  const inputValues = permissionLayer(inputRaw, role);
  const defaults = DEFAULT_ROLE_PERMISSIONS[role];
  const canonical = Object.fromEntries(
    CANONICAL_PERMISSION_KEYS.map((key) => {
      // A newly supplied permission field replaces its previous value, including
      // stale aliases. Within either layer, normalizePermissions still gives an
      // explicit false precedence over a conflicting true (fail closed).
      const value = hasPermissionInput(inputRaw, key)
        ? inputValues[key]
        : !roleChanged && hasPermissionInput(existingRaw, key)
        ? existingValues[key]
        : defaults[key] === true;
      return [key, value === true];
    })
  ) as SeasonalPermissions;
  return { role, allowed_tabs, permissions_json: canonical, roleChanged };
}

/**
 * OTP is required both when changing an existing privileged/admin account and
 * when a save would create that privilege. Evaluating the resolved after-state
 * closes alias and two-step (permission first, tab later) escalation paths.
 */
export function requiresUserAccessElevation(
  existing: UserAccessPolicyInput | null | undefined,
  proposed: UserAccessPolicyInput | null | undefined = {}
): boolean {
  const next = resolveUserAccessPolicy(existing, proposed);
  return Boolean(
    existing?.role === 'admin' ||
    hasUserAccessPrivilege(existing) ||
    next.role === 'admin' ||
    hasUserAccessPrivilege({
      role: next.role,
      allowed_tabs: next.allowed_tabs,
      permissions: next.permissions_json,
      permissions_json: next.permissions_json,
    })
  );
}

export function getAccessibleWebsiteScopes(
  user: { store_scope?: SeasonalStoreScope } | null | undefined
): StoreScope[] {
  if (user?.store_scope === 'ALL') return ['KSC', 'Jellyland', 'TKC'];
  if (
    user?.store_scope === 'KSC' ||
    user?.store_scope === 'Jellyland' ||
    user?.store_scope === 'TKC'
  ) {
    return [user.store_scope];
  }
  return [];
}

/** Apply tab authorization to the shared dashboard payload, not only to buttons. */
export function filterDashboardPayloadByTabs(
  payload: DashboardPayload,
  allowedTabs: SeasonalTabId[]
): DashboardPayload {
  const tabs = new Set(allowedTabs);
  return {
    ...payload,
    snapshots: tabs.has('past') ? payload.snapshots : [],
    campaigns: tabs.has('past') ? payload.campaigns : [],
    assets: tabs.has('forward') ? payload.assets : [],
    guardrails: tabs.has('forward') ? payload.guardrails : [],
    discountCodes: tabs.has('forward') ? payload.discountCodes : [],
    claudeSuggestions: tabs.has('claude') ? payload.claudeSuggestions : [],
    checklists: tabs.has('teams') ? payload.checklists : [],
  };
}

export function canAccessStoreScope(
  user: { role?: SeasonalRole; store_scope?: SeasonalStoreScope },
  requestedScope: SeasonalStoreScope
): boolean {
  if (requestedScope === 'ALL') return user.store_scope === 'ALL';
  return user.store_scope === 'ALL' || user.store_scope === requestedScope;
}
