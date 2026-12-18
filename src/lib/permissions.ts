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
        ...((userOrPermissions as { permissions_json?: Record<string, boolean> }).permissions_json ||
          (userOrPermissions as { permissions?: Record<string, boolean> }).permissions ||
          {}),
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

  if (user.role === 'admin') {
    const raw = (user.permissions_json || user.permissions || {}) as Record<string, boolean>;
    const aliases = PERMISSION_ALIASES[canonical] || [canonical];
    const explicitlyDisabled = aliases.some((a) => raw[a] === false);
    if (explicitlyDisabled) return false;
    return true;
  }

  return Boolean(normalized[canonical]);
}

export function canAccessTab(
  user: PermissionSubject | null | undefined,
  tabId: string
): boolean {
  if (!user || !tabId) return false;
  const normalizedTab = String(tabId).trim().toLowerCase() as SeasonalTabId;

  if (normalizedTab === 'user_access') {
    return canPerform(user, 'manage_user_access');
  }

  if (user.role === 'admin') {
    if (Array.isArray(user.allowed_tabs) && user.allowed_tabs.length > 0) {
      return user.allowed_tabs.includes(normalizedTab);
    }
    return true;
  }

  const allowedTabs =
    Array.isArray(user.allowed_tabs) && user.allowed_tabs.length > 0
      ? user.allowed_tabs
      : DEFAULT_ROLE_TABS[user.role || 'viewer'] || DEFAULT_ROLE_TABS.viewer;

  return allowedTabs.includes(normalizedTab);
}

export function hasUserAccessPrivilege(user: PermissionSubject | null | undefined): boolean {
  if (!user) return false;
  return canPerform(user, 'manage_user_access');
}
