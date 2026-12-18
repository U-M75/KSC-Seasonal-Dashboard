'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AuthenticatedSeasonalUser,
  canonicalPermissionValues,
  hasUserAccessPrivilege,
  requiresUserAccessElevation,
  resolveUserAccessPolicy,
  SeasonalRole,
  SeasonalStoreScope,
  SeasonalTabId,
} from '@/lib/permissions';
import { SeasonalAppUserRow } from '@/lib/appUsers';
import { SlackDirectoryMember } from '@/lib/slackAuth';

const TAB_GROUPS: Array<{
  category: string;
  tabs: Array<{ id: SeasonalTabId; icon: string; label: string; adminOnly?: boolean }>;
}> = [
  {
    category: 'Seasonal Analytics & Planning',
    tabs: [
      { id: 'past', icon: '📈', label: 'Past View (2018–2026)' },
      { id: 'forward', icon: '📅', label: 'Forward View & Guardrails' },
    ],
  },
  {
    category: 'AI Optimization & Teams',
    tabs: [
      { id: 'claude', icon: '✨', label: 'Claude AI Layer' },
      { id: 'teams', icon: '📦', label: 'Inventory & Web Teams' },
    ],
  },
  {
    category: 'Administration',
    tabs: [
      { id: 'user_access', icon: '🛡️', label: 'User Access Control', adminOnly: true },
    ],
  },
];

const ROLE_PRESETS: Record<
  SeasonalRole,
  {
    label: string;
    description: string;
    requiresDoubleVerification?: boolean;
    tabs: SeasonalTabId[];
    permissions: Record<string, boolean>;
  }
> = {
  viewer: {
    label: 'Team Viewer',
    description: 'Read-only access to Past View & Forward View schedules.',
    tabs: ['past', 'forward'],
    permissions: {
      approve_assets: false,
      approve_claude_prompts: false,
      sync_integrations: false,
      send_slack_alerts: false,
      edit_guardrails: false,
      manage_user_access: false,
    },
  },
  web_ops: {
    label: 'Web & Ops Team',
    description: 'Past View, Forward View, Guardrails, and Inventory/Web readiness checklists.',
    tabs: ['past', 'forward', 'teams'],
    permissions: {
      approve_assets: false,
      approve_claude_prompts: false,
      sync_integrations: false,
      send_slack_alerts: true,
      edit_guardrails: true,
      manage_user_access: false,
    },
  },
  marketing_lead: {
    label: 'Marketing Lead',
    description: 'Full campaign analytics, asset approvals, Claude viewing, and team checklists.',
    tabs: ['past', 'forward', 'claude', 'teams'],
    permissions: {
      approve_assets: true,
      approve_claude_prompts: false,
      sync_integrations: true,
      send_slack_alerts: true,
      edit_guardrails: true,
      manage_user_access: false,
    },
  },
  admin: {
    label: 'Super User (Admin)',
    description: 'Full access to assigned tabs and website scope, Claude prompt approval & team access control.',
    requiresDoubleVerification: true,
    tabs: ['past', 'forward', 'claude', 'teams', 'user_access'],
    permissions: {
      approve_assets: true,
      approve_claude_prompts: true,
      sync_integrations: true,
      send_slack_alerts: true,
      edit_guardrails: true,
      manage_user_access: true,
    },
  },
};

const STORE_SCOPES: Array<{ value: SeasonalStoreScope; label: string }> = [
  { value: 'ALL', label: 'All Brands (KSC, JL & TKC)' },
  { value: 'KSC', label: 'Kawaii Slime Co. (KSC)' },
  { value: 'Jellyland', label: 'Jellyland' },
  { value: 'TKC', label: 'The Kawaii Co. (TKC)' },
];

const PERMISSION_CONFIGS = [
  {
    key: 'approve_assets',
    label: 'Approve Artwork & Mockups',
    desc: 'In-app Desktop/Mobile banner approval & changes requested.',
  },
  {
    key: 'approve_claude_prompts',
    label: 'Approve Claude AI Prompts (Verified Gate)',
    desc: 'Unlocks live AI calls for optimization suggestions.',
  },
  {
    key: 'edit_guardrails',
    label: 'Edit Season Plans & Launch Guardrails',
    desc: 'Create/update planning tasks and checklists; run saved-record audits. No external verification is implied.',
  },
  {
    key: 'sync_integrations',
    label: 'Sync Shopify & Omnisend Data',
    desc: 'Trigger live Shopify & Omnisend data refreshes in Past View.',
  },
  {
    key: 'send_slack_alerts',
    label: 'Dispatch Slack Verification Alerts',
    desc: 'Send live-site check confirmations & late-asset reminders.',
  },
  {
    key: 'manage_user_access',
    label: 'Manage App Users & RBAC (Super User)',
    desc: 'Grant or revoke tab access and invite Slack workspace members.',
  },
];

interface UserAccessTabProps {
  currentUser: AuthenticatedSeasonalUser | null;
}

export default function UserAccessTab({ currentUser }: UserAccessTabProps) {
  const [users, setUsers] = useState<SeasonalAppUserRow[]>([]);
  const [slackDirectory, setSlackDirectory] = useState<SlackDirectoryMember[]>([]);
  const [tableExists, setTableExists] = useState(true);
  const [bypassMode, setBypassMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncingSlack, setSyncingSlack] = useState(false);
  const [savingUser, setSavingUser] = useState(false);
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(
    null
  );

  const [activeSubtab, setActiveSubtab] = useState<'managed' | 'assign'>('managed');
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [scopeFilter, setScopeFilter] = useState('ALL');
  const [slackSearch, setSlackSearch] = useState('');
  const [slackEmailFilter, setSlackEmailFilter] = useState<'ALL' | 'WITH_EMAIL' | 'GUESTS'>('ALL');
  const editorRef = useRef<HTMLDivElement | null>(null);

  const [formData, setFormData] = useState({
    id: '' as string | null,
    email: '',
    full_name: '',
    slack_user_id: '',
    avatar_url: '',
    role: 'viewer' as SeasonalRole,
    store_scope: (currentUser?.store_scope === 'ALL' ? 'KSC' : currentUser?.store_scope || 'KSC') as SeasonalStoreScope,
    allowed_tabs: [...ROLE_PRESETS.viewer.tabs],
    permissions: { ...ROLE_PRESETS.viewer.permissions },
    is_active: true,
  });

  // 2FA Double Verification Modal
  const [isVerificationModalOpen, setIsVerificationModalOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    type: 'save' | 'delete' | 'toggle';
    payload: Record<string, unknown>;
    targetEmail: string;
    title: string;
  } | null>(null);
  const [verificationChallengeId, setVerificationChallengeId] = useState<string | null>(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [emailConfirmationInput, setEmailConfirmationInput] = useState('');
  const [requestingOtp, setRequestingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);

  const canManageUsers = hasUserAccessPrivilege(currentUser);

  useEffect(() => {
    if (!isVerificationModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsVerificationModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVerificationModalOpen]);

  function showMsg(text: string, type: 'success' | 'error' | 'info' = 'info') {
    setToast({ text, type });
    setTimeout(() => setToast(null), 5000);
  }

  async function loadData(forceSlack = false) {
    setLoading(true);
    try {
      const [usersRes, slackRes] = await Promise.all([
        fetch('/api/users', { cache: 'no-store' }).then((r) => r.json()),
        fetch(`/api/users/slack-directory${forceSlack ? '?refresh=true' : ''}`, {
          cache: 'no-store',
        }).then((r) => r.json()),
      ]);

      if (usersRes.ok && Array.isArray(usersRes.data)) {
        setUsers(usersRes.data);
        setTableExists(usersRes.tableExists !== false);
        setBypassMode(Boolean(usersRes.bypassMode));
      } else if (usersRes.error) {
        showMsg(usersRes.error, 'error');
      }

      if (slackRes.ok && Array.isArray(slackRes.data)) {
        setSlackDirectory(slackRes.data);
      }
    } catch (err) {
      showMsg(err instanceof Error ? err.message : 'Failed to load user access data.', 'error');
    } finally {
      setLoading(false);
      setSyncingSlack(false);
    }
  }

  useEffect(() => {
    if (canManageUsers) {
      loadData();
    } else {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageUsers]);

  const hasActiveFilters = Boolean(searchTerm.trim() || roleFilter !== 'ALL' || scopeFilter !== 'ALL');

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const matchesSearch =
        !searchTerm ||
        u.full_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        u.email?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        u.slack_user_id?.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesRole = roleFilter === 'ALL' || u.role === roleFilter;
      const matchesScope = scopeFilter === 'ALL' || u.store_scope === scopeFilter;
      return matchesSearch && matchesRole && matchesScope;
    });
  }, [users, searchTerm, roleFilter, scopeFilter]);

  const filteredSlackMembers = useMemo(() => {
    return slackDirectory.filter((m) => {
      const matchesSearch =
        !slackSearch.trim() ||
        m.full_name?.toLowerCase().includes(slackSearch.toLowerCase()) ||
        m.email?.toLowerCase().includes(slackSearch.toLowerCase()) ||
        m.title?.toLowerCase().includes(slackSearch.toLowerCase());
      if (!matchesSearch) return false;
      if (slackEmailFilter === 'WITH_EMAIL') return Boolean(m.email && !m.is_guest);
      if (slackEmailFilter === 'GUESTS') return Boolean(m.is_guest || !m.email);
      return true;
    });
  }, [slackDirectory, slackSearch, slackEmailFilter]);

  function resetFilters() {
    setSearchTerm('');
    setRoleFilter('ALL');
    setScopeFilter('ALL');
  }

  function handleOpenEditorForUser(user: SeasonalAppUserRow) {
    const role = user.role || 'viewer';
    const preset = ROLE_PRESETS[role] || ROLE_PRESETS.viewer;
    setFormData({
      id: user.id || null,
      email: user.email || '',
      full_name: user.full_name || '',
      slack_user_id: user.slack_user_id || '',
      avatar_url: user.avatar_url || '',
      role,
      store_scope: user.store_scope || 'KSC',
      allowed_tabs: Array.isArray(user.allowed_tabs) ? [...user.allowed_tabs] : [...preset.tabs],
      permissions: canonicalPermissionValues(user),
      is_active: user.is_active !== false,
    });
    setActiveSubtab('assign');
    setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  function handleSelectSlackMember(member: SlackDirectoryMember) {
    const existing = users.find(
      (u) =>
        (member.email && u.email?.toLowerCase() === member.email.toLowerCase()) ||
        (member.slack_user_id && u.slack_user_id === member.slack_user_id)
    );
    if (existing) {
      handleOpenEditorForUser(existing);
      return;
    }

    const preset = ROLE_PRESETS.viewer;
    setFormData({
      id: null,
      email: member.email || '',
      full_name: member.full_name || '',
      slack_user_id: member.slack_user_id || '',
      avatar_url: member.avatar_url || '',
      role: 'viewer',
      store_scope: currentUser?.store_scope === 'ALL' ? 'KSC' : currentUser?.store_scope || 'KSC',
      allowed_tabs: [...preset.tabs],
      permissions: { ...preset.permissions },
      is_active: true,
    });
    setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  function handleClearEditor() {
    setFormData({
      id: null,
      email: '',
      full_name: '',
      slack_user_id: '',
      avatar_url: '',
      role: 'viewer',
      store_scope: currentUser?.store_scope === 'ALL' ? 'KSC' : currentUser?.store_scope || 'KSC',
      allowed_tabs: [...ROLE_PRESETS.viewer.tabs],
      permissions: { ...ROLE_PRESETS.viewer.permissions },
      is_active: true,
    });
  }

  function handleRoleChange(newRole: SeasonalRole) {
    const preset = ROLE_PRESETS[newRole] || ROLE_PRESETS.viewer;
    setFormData((prev) => ({
      ...prev,
      role: newRole,
      allowed_tabs: [...preset.tabs],
      permissions: { ...preset.permissions },
    }));
  }

  function handleToggleTab(tabId: SeasonalTabId) {
    setFormData((prev) => {
      const exists = prev.allowed_tabs.includes(tabId);
      return {
        ...prev,
        allowed_tabs: exists
          ? prev.allowed_tabs.filter((t) => t !== tabId)
          : [...prev.allowed_tabs, tabId],
      };
    });
  }

  function handleTogglePermission(key: string) {
    setFormData((prev) => ({
      ...prev,
      permissions: { ...prev.permissions, [key]: !prev.permissions[key] },
    }));
  }

  async function requestDoubleVerificationOtp(targetEmail: string, targetScope?: SeasonalStoreScope) {
    setRequestingOtp(true);
    try {
      const res = await fetch('/api/users/request-superuser-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_email: targetEmail, target_scope: targetScope }),
      });
      const json = await res.json();
      if (res.ok && json.challenge_id) {
        setVerificationChallengeId(json.challenge_id);
        showMsg(json.message || 'Verification code sent to your Slack DM.', 'info');
      } else {
        showMsg(json.error || 'Failed to request verification OTP.', 'error');
      }
    } finally {
      setRequestingOtp(false);
    }
  }

  async function triggerDoubleVerification(
    type: 'save' | 'delete' | 'toggle',
    payload: Record<string, unknown>,
    targetEmail: string,
    title: string
  ) {
    setPendingAction({ type, payload, targetEmail, title });
    setVerificationChallengeId(null);
    setVerificationCode('');
    setEmailConfirmationInput('');
    setIsVerificationModalOpen(true);
    await requestDoubleVerificationOtp(
      targetEmail,
      typeof payload.store_scope === 'string' ? payload.store_scope as SeasonalStoreScope : undefined
    );
  }

  async function handleConfirmDoubleVerification(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingAction || !verificationChallengeId) return;
    if (emailConfirmationInput.trim().toLowerCase() !== pendingAction.targetEmail.toLowerCase()) {
      showMsg(`Please type exactly "${pendingAction.targetEmail}".`, 'error');
      return;
    }

    setVerifyingOtp(true);
    try {
      const verificationPayload = {
        challenge_id: verificationChallengeId,
        elevation_otp: verificationCode.trim(),
        target_email_confirmation: emailConfirmationInput.trim().toLowerCase(),
      };

      const method = pendingAction.type === 'delete' ? 'DELETE' : 'POST';
      const res = await fetch('/api/users', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...pendingAction.payload, ...verificationPayload }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        showMsg('Super User access updated with 2FA verification.', 'success');
        setIsVerificationModalOpen(false);
        await loadData();
        setActiveSubtab('managed');
      } else {
        showMsg(json.error || '2FA verification failed.', 'error');
      }
    } finally {
      setVerifyingOtp(false);
    }
  }

  async function handleSaveUser(e: React.FormEvent) {
    e.preventDefault();
    if (!formData.email) {
      showMsg('Email address is required.', 'error');
      return;
    }

    const targetEmail = formData.email.trim().toLowerCase();
    const currentEmail = String(currentUser?.email || '').trim().toLowerCase();
    const existingTarget = users.find((u) => u.email?.trim().toLowerCase() === targetEmail);
    const activeAdmins = users.filter(
      (u) => u.is_active !== false && hasUserAccessPrivilege(u)
    );
    const nextPolicy = resolveUserAccessPolicy(existingTarget, formData);
    const willBeActiveAdmin =
      formData.is_active !== false &&
      hasUserAccessPrivilege({
        role: nextPolicy.role,
        allowed_tabs: nextPolicy.allowed_tabs,
        permissions: nextPolicy.permissions_json,
        permissions_json: nextPolicy.permissions_json,
      });

    if (currentEmail && currentEmail === targetEmail && !willBeActiveAdmin) {
      showMsg(
        'Self-Lockout Blocked: You cannot suspend yourself or revoke your own User Access privilege.',
        'error'
      );
      return;
    }
    if (
      existingTarget &&
      existingTarget.is_active !== false &&
      hasUserAccessPrivilege(existingTarget) &&
      !willBeActiveAdmin &&
      currentUser?.store_scope === 'ALL' &&
      activeAdmins.length <= 1
    ) {
      showMsg(
        'Protection Error: Cannot suspend or demote the last remaining active User Access admin.',
        'error'
      );
      return;
    }

    const payload = {
      ...formData,
      email: targetEmail,
      permissions_json: formData.permissions,
    };

    if (requiresUserAccessElevation(existingTarget, payload)) {
      await triggerDoubleVerification('save', payload, targetEmail, 'Confirm Super User Changes');
      return;
    }

    setSavingUser(true);
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        showMsg(`User ${formData.full_name || targetEmail} saved successfully!`, 'success');
        await loadData();
        setActiveSubtab('managed');
      } else if (json.requires_double_verification) {
        await triggerDoubleVerification('save', payload, targetEmail, 'Confirm Super User Changes');
      } else {
        showMsg(json.error || 'Failed to save user.', 'error');
      }
    } finally {
      setSavingUser(false);
    }
  }

  async function handleToggleActive(user: SeasonalAppUserRow) {
    const nextActive = !user.is_active;
    const targetEmail = String(user.email || '').trim().toLowerCase();
    const currentEmail = String(currentUser?.email || '').trim().toLowerCase();
    const activeAdmins = users.filter(
      (u) => u.is_active !== false && hasUserAccessPrivilege(u)
    );

    if (!nextActive && currentEmail && currentEmail === targetEmail) {
      showMsg('Self-Lockout Blocked: You cannot suspend your own active account.', 'error');
      return;
    }
    if (!nextActive && currentUser?.store_scope === 'ALL' && hasUserAccessPrivilege(user) && activeAdmins.length <= 1) {
      showMsg(
        'Protection Error: Cannot suspend the last remaining active User Access admin.',
        'error'
      );
      return;
    }

    const payload = {
      ...user,
      email: targetEmail,
      is_active: nextActive,
      permissions_json: user.permissions_json || user.permissions || {},
    };

    if (requiresUserAccessElevation(user, payload)) {
      await triggerDoubleVerification(
        'toggle',
        payload,
        targetEmail,
        'Confirm Super User Status Change'
      );
      return;
    }

    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      showMsg(`User ${user.full_name || targetEmail} updated.`, 'success');
      await loadData();
    } else {
      showMsg(json.error || 'Failed to update status.', 'error');
    }
  }

  async function handleDeleteUser(user: SeasonalAppUserRow) {
    const targetEmail = String(user.email || '').trim().toLowerCase();
    const currentEmail = String(currentUser?.email || '').trim().toLowerCase();
    const activeAdmins = users.filter(
      (u) => u.is_active !== false && hasUserAccessPrivilege(u)
    );

    if (currentEmail && currentEmail === targetEmail) {
      showMsg('Self-Lockout Blocked: You cannot delete your own active account.', 'error');
      return;
    }
    if (user.is_active !== false && currentUser?.store_scope === 'ALL' && hasUserAccessPrivilege(user) && activeAdmins.length <= 1) {
      showMsg(
        'Protection Error: Cannot remove the last remaining active User Access admin.',
        'error'
      );
      return;
    }

    if (requiresUserAccessElevation(user, {})) {
      await triggerDoubleVerification(
        'delete',
        { email: targetEmail },
        targetEmail,
        'Confirm Super User Deletion'
      );
      return;
    }

    if (!window.confirm(`Remove ${user.full_name || targetEmail} from Seasonal Operations Hub?`)) {
      return;
    }

    const res = await fetch('/api/users', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: targetEmail }),
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      showMsg(`User ${targetEmail} removed.`, 'success');
      await loadData();
    } else {
      showMsg(json.error || 'Failed to delete user.', 'error');
    }
  }

  function renderRoleBadge(role: SeasonalRole) {
    switch (role) {
      case 'admin':
        return <span className="ua-role-pill-badge admin">👑 Super User (Admin)</span>;
      case 'marketing_lead':
        return <span className="ua-role-pill-badge marketing_lead">📣 Marketing Lead</span>;
      case 'web_ops':
        return <span className="ua-role-pill-badge web_ops">⚙️ Web &amp; Ops Team</span>;
      default:
        return <span className="ua-role-pill-badge viewer">👁️ Team Viewer</span>;
    }
  }

  if (!canManageUsers) {
    return (
      <div className="ua-container">
        <div className="ua-header-card">
          <div className="ua-header-left">
            <div className="ua-header-title-row">
              <span className="text-2xl">🔒</span>
              <h2 className="ua-header-title">Access Restricted</h2>
              <span className="ua-badge-superuser">Super User Only</span>
            </div>
            <p className="ua-header-desc">
              User &amp; Access Control is restricted to authorized administrators. Contact your
              Operations Hub lead to request permission updates.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ua-container">
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          className="rounded-xl border px-4 py-2.5 text-xs font-bold"
          style={{
            background:
              toast.type === 'error' ? '#feecee' : toast.type === 'success' ? '#ebfbf3' : '#ebf6fd',
            borderColor:
              toast.type === 'error' ? '#f8d0d6' : toast.type === 'success' ? '#bdebd0' : '#c5e4f9',
            color:
              toast.type === 'error' ? '#b05260' : toast.type === 'success' ? '#227547' : '#2b6cb0',
          }}
        >
          {toast.text}
        </div>
      )}

      {!tableExists && (
        <div
          className="rounded-xl border px-4 py-3 text-xs font-semibold"
          style={{ background: '#FFFDF5', borderColor: '#F6D8E0', color: '#8A5D3B' }}
        >
          <strong>Team Directory Unavailable:</strong> The live team access roster has not been
          initialized yet. Contact your administrator to complete workspace onboarding.
        </div>
      )}

      {/* Header Card */}
      <div className="ua-header-card">
        <div className="ua-header-left">
          <div className="ua-header-title-row">
            <span className="text-2xl">🛡️</span>
            <h2 className="ua-header-title">User Roles &amp; Access Control</h2>
            <span className="ua-badge-superuser">Super User Only</span>
          </div>
          <p className="ua-header-desc">
            Manage authorized KSC team members, brand scopes, and dashboard tab permissions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setSyncingSlack(true);
            loadData(true);
          }}
          disabled={syncingSlack}
          className="ua-btn-sync"
        >
          <span>{syncingSlack ? '⏳' : '🔄'}</span>
          <span>{syncingSlack ? 'Syncing...' : 'Sync Slack Directory'}</span>
        </button>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="ua-kpi-grid">
        <div className="ua-kpi-card kpi-total">
          <span className="ua-kpi-label">Total Users</span>
          <span className="ua-kpi-value">{users.length}</span>
        </div>
        <div className="ua-kpi-card kpi-active">
          <span className="ua-kpi-label">Active Access</span>
          <span className="ua-kpi-value">
            {users.filter((u) => u.is_active !== false).length}
          </span>
        </div>
        <div className="ua-kpi-card kpi-super">
          <span className="ua-kpi-label">Super Users</span>
          <span className="ua-kpi-value">
            {users.filter((u) => u.role === 'admin').length}
          </span>
        </div>
        <div className="ua-kpi-card kpi-slack">
          <span className="ua-kpi-label">Slack Directory</span>
          <span className="ua-kpi-value">{slackDirectory.length}</span>
        </div>
      </div>

      {/* Subtabs */}
      <div className="ua-subtabs">
        <button
          type="button"
          onClick={() => setActiveSubtab('managed')}
          className={`ua-subtab-btn ${activeSubtab === 'managed' ? 'active' : ''}`}
        >
          <span>👥 Managed Team Access</span>
          <span className="ua-subtab-badge">{users.length}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubtab('assign')}
          className={`ua-subtab-btn ${activeSubtab === 'assign' ? 'active' : ''}`}
        >
          <span>➕ Slack Directory &amp; Assign Access</span>
          <span className="ua-subtab-badge">{slackDirectory.length}</span>
        </button>
      </div>

      {/* Subtab 1: Managed Team Table */}
      {activeSubtab === 'managed' && (
        <div className="ua-table-card">
          <div className="ua-table-filter-bar">
            <div className="ua-search-input-wrap">
              <span className="ua-search-input-icon">🔍</span>
              <input
                type="text"
                aria-label="Search team members"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by name, email, or Slack ID..."
                className="ua-search-input"
              />
            </div>

            <div className="ua-filters-group">
              <select
                aria-label="Filter by role"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="ua-select-filter"
              >
                <option value="ALL">All Roles</option>
                <option value="admin">Super User (Admin)</option>
                <option value="marketing_lead">Marketing Lead</option>
                <option value="web_ops">Web &amp; Ops Team</option>
                <option value="viewer">Team Viewer</option>
              </select>

              <select
                aria-label="Filter by brand scope"
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="ua-select-filter"
              >
                <option value="ALL">All Brands</option>
                <option value="KSC">KSC</option>
                <option value="Jellyland">Jellyland</option>
                <option value="TKC">TKC</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  handleClearEditor();
                  setActiveSubtab('assign');
                }}
                className="ua-btn-assign"
              >
                <span>➕ Assign New User</span>
              </button>
            </div>
          </div>

          <div className="table-scroll-wrap">
            <table className="ua-data-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Role</th>
                  <th>Brand Scope</th>
                  <th>Allowed Tabs</th>
                  <th style={{ textAlign: 'center' }}>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  [0, 1, 2].map((idx) => (
                    <tr key={idx}>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <div className="ksc-skeleton h-8 w-8 rounded-full" />
                          <div className="space-y-1.5">
                            <div className="ksc-skeleton h-3 w-28" />
                            <div className="ksc-skeleton h-2.5 w-36" />
                          </div>
                        </div>
                      </td>
                      <td><div className="ksc-skeleton h-5 w-24 rounded-full" /></td>
                      <td><div className="ksc-skeleton h-5 w-14 rounded-lg" /></td>
                      <td><div className="ksc-skeleton h-5 w-16 rounded-full" /></td>
                      <td><div className="ksc-skeleton mx-auto h-5 w-16 rounded-full" /></td>
                      <td><div className="ksc-skeleton ml-auto h-7 w-20 rounded-lg" /></td>
                    </tr>
                  ))
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center">
                      <div className="flex flex-col items-center gap-2.5">
                        <p className="m-0 text-xs font-bold" style={{ color: 'var(--brown-soft)' }}>
                          {hasActiveFilters
                            ? 'No team members match the active search or filter criteria.'
                            : 'No authorized team members added yet. Click "Assign New User" to grant access.'}
                        </p>
                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="ua-btn-sync text-xs"
                          >
                            Reset Filters
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const isSuperAdmin = hasUserAccessPrivilege(u);
                    const tabCount = Array.isArray(u.allowed_tabs) ? u.allowed_tabs.length : 0;
                    return (
                      <tr key={u.id || u.email} style={{ opacity: u.is_active === false ? 0.6 : 1 }}>
                        <td>
                          <div className="ua-member-cell">
                            {u.avatar_url ? (
                              <img src={u.avatar_url} alt={u.full_name} className="ua-avatar-32" />
                            ) : (
                              <div className="ua-avatar-32">
                                {(u.full_name || u.email || 'U').charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div className="ua-member-info-col">
                              <div className="ua-member-name">
                                <span>{u.full_name}</span>
                                {isSuperAdmin && (
                                  <span className="rounded bg-[#f4ebfd] px-1.5 py-0.5 text-[10px] font-extrabold text-[#6e3ea7]">
                                    🛡️ User Admin
                                  </span>
                                )}
                              </div>
                              <span className="ua-member-email">{u.email}</span>
                            </div>
                          </div>
                        </td>
                        <td>{renderRoleBadge(u.role)}</td>
                        <td>
                          <span className="ua-scope-pill-badge">{u.store_scope || 'UNASSIGNED'}</span>
                        </td>
                        <td>
                          <span className="ua-tabs-count-badge">{tabCount} / 5 tabs</span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(u)}
                            className={`ua-status-pill ${u.is_active !== false ? 'active' : 'suspended'}`}
                          >
                            {u.is_active !== false ? '● Active' : '○ Suspended'}
                          </button>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="ua-action-btns-row">
                            <button
                              type="button"
                              onClick={() => handleOpenEditorForUser(u)}
                              className="ua-action-btn-edit"
                            >
                              ✏️ Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u)}
                              className="ua-action-btn-remove"
                              aria-label={`Delete ${u.full_name || u.email}`}
                            >
                              🗑️
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Subtab 2: Slack Directory & Editor */}
      {activeSubtab === 'assign' && (
        <div className="ua-assign-split">
          <div className="ua-slack-browser">
            <div className="ua-slack-search-wrap">
              <input
                type="text"
                aria-label="Search Slack workspace members"
                value={slackSearch}
                onChange={(e) => setSlackSearch(e.target.value)}
                placeholder="Search Slack workspace members..."
                className="ua-search-input"
                style={{ paddingLeft: '12px' }}
              />
              <div className="ua-filter-pills">
                <button
                  type="button"
                  onClick={() => setSlackEmailFilter('ALL')}
                  className={`ua-filter-pill-btn ${slackEmailFilter === 'ALL' ? 'active' : ''}`}
                >
                  All ({slackDirectory.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSlackEmailFilter('WITH_EMAIL')}
                  className={`ua-filter-pill-btn ${
                    slackEmailFilter === 'WITH_EMAIL' ? 'active' : ''
                  }`}
                >
                  With Email
                </button>
                <button
                  type="button"
                  onClick={() => setSlackEmailFilter('GUESTS')}
                  className={`ua-filter-pill-btn ${slackEmailFilter === 'GUESTS' ? 'active' : ''}`}
                >
                  Guests
                </button>
              </div>
            </div>

            {currentUser?.store_scope !== 'ALL' && (
              <p className="px-3 pt-3 text-[11px] font-semibold leading-relaxed" style={{ color: 'var(--brown-soft)' }}>
                Website-scoped administrators only see Slack members already linked to users in this website.
                Enter a new team member&apos;s email directly in the editor.
              </p>
            )}

            <div className="ua-slack-list">
              {filteredSlackMembers.length === 0 ? (
                <div className="py-6 text-center text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                  {slackDirectory.length === 0
                    ? 'No Slack workspace directory entries loaded yet. Enter a team member email directly on the right.'
                    : 'No Slack members matching filters.'}
                </div>
              ) : (
                filteredSlackMembers.map((m) => (
                  <div key={m.slack_user_id} className="ua-slack-member-row">
                    {m.avatar_url ? (
                      <img src={m.avatar_url} alt={m.full_name} className="ua-avatar-36" />
                    ) : (
                      <div className="ua-avatar-36">{m.full_name.charAt(0)}</div>
                    )}
                    <div className="ua-slack-info">
                      <div className="ua-slack-name">{m.full_name}</div>
                      <div className="ua-slack-meta">{m.email || 'No public email'}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectSlackMember(m)}
                      className="ua-btn-assign"
                    >
                      Assign
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div ref={editorRef} className="ua-editor-panel">
            <div className="ua-editor-header">
              <h3 className="ua-editor-title">
                {formData.id
                  ? `Edit Access: ${formData.full_name || formData.email}`
                  : 'Assign Member Roles & Permissions'}
              </h3>
              {formData.id && (
                <button type="button" onClick={handleClearEditor} className="ua-btn-sync">
                  Clear &amp; New
                </button>
              )}
            </div>

            <form onSubmit={handleSaveUser} className="flex flex-col gap-4">
              <div className="ua-form-row-2">
                <div className="ua-field-group">
                  <label htmlFor="ua-full-name" className="ua-field-label">
                    Full Name
                  </label>
                  <input
                    id="ua-full-name"
                    type="text"
                    value={formData.full_name}
                    onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                    placeholder="e.g. April G."
                    className="ua-text-input"
                  />
                </div>
                <div className="ua-field-group">
                  <label htmlFor="ua-login-email" className="ua-field-label">
                    Login Email Address *
                  </label>
                  <input
                    id="ua-login-email"
                    type="email"
                    required
                    disabled={Boolean(formData.id)}
                    value={formData.email}
                    onChange={(e) =>
                      setFormData({ ...formData, email: e.target.value.toLowerCase() })
                    }
                    placeholder="member@kawaiislimecompany.com"
                    className="ua-text-input"
                  />
                </div>
              </div>

              {/* Semantic <button> Role Preset Cards */}
              <div className="ua-field-group">
                <span className="ua-field-label">Role Preset</span>
                <div className="ua-role-grid">
                  {(Object.keys(ROLE_PRESETS) as SeasonalRole[]).map((roleKey) => {
                    const preset = ROLE_PRESETS[roleKey];
                    const isSelected = formData.role === roleKey;
                    return (
                      <button
                        key={roleKey}
                        type="button"
                        onClick={() => handleRoleChange(roleKey)}
                        aria-pressed={isSelected}
                        className={`ua-role-card ${isSelected ? 'active' : ''}`}
                      >
                        <div className="ua-role-card-head">
                          <span className="ua-role-card-title">{preset.label}</span>
                          {preset.requiresDoubleVerification && (
                            <span className="rounded bg-[#f4ebfd] px-1.5 py-0.5 text-[10px] font-extrabold text-[#6e3ea7]">
                              🔒 2FA
                            </span>
                          )}
                        </div>
                        <span className="ua-role-card-desc">{preset.description}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ua-field-group">
                <span className="ua-field-label">Brand Scope</span>
                <div className="ua-scope-strip">
                  {STORE_SCOPES.map((sc) => (
                    <button
                      key={sc.value}
                      type="button"
                      onClick={() => setFormData({ ...formData, store_scope: sc.value })}
                      disabled={Boolean(currentUser && currentUser.store_scope !== 'ALL' && currentUser.store_scope !== sc.value)}
                      aria-pressed={formData.store_scope === sc.value}
                      className={`ua-scope-pill ${
                        formData.store_scope === sc.value ? 'active' : ''
                      }`}
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ua-field-group">
                <span className="ua-field-label">
                  Allowed Dashboard Tabs ({formData.allowed_tabs.length} enabled)
                </span>
                <div className="flex flex-col gap-3">
                  {TAB_GROUPS.map((group) => (
                    <div key={group.category}>
                      <div className="mb-1 text-[10.5px] font-extrabold uppercase opacity-60">
                        {group.category}
                      </div>
                      <div className="ua-toggle-grid">
                        {group.tabs.map((tab) => {
                          const isAllowed = formData.allowed_tabs.includes(tab.id);
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => handleToggleTab(tab.id)}
                              aria-pressed={isAllowed}
                              className={`ua-toggle-btn ${isAllowed ? 'active' : ''}`}
                            >
                              <span>{tab.icon}</span>
                              <span className="toggle-text">{tab.label}</span>
                              <span>{isAllowed ? '✓' : '—'}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Semantic <button> Operational Permission Toggles */}
              <div className="ua-field-group">
                <span className="ua-field-label">Operational Permissions</span>
                <div className="ua-toggle-grid">
                  {PERMISSION_CONFIGS.map((perm) => {
                    const isGranted = Boolean(formData.permissions[perm.key]);
                    return (
                      <button
                        key={perm.key}
                        type="button"
                        onClick={() => handleTogglePermission(perm.key)}
                        aria-pressed={isGranted}
                        className={`ua-toggle-btn flex-col items-start gap-0.5 ${
                          isGranted ? 'active' : ''
                        }`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="text-xs font-extrabold">{perm.label}</span>
                          <span>{isGranted ? '✓' : '—'}</span>
                        </div>
                        <span className="text-[10.5px] font-medium opacity-70">{perm.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ua-field-group">
                <span className="ua-field-label">Account Status</span>
                <div className="ua-status-toggle-row">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, is_active: true })}
                    aria-pressed={formData.is_active !== false}
                    className={`ua-status-choice ${formData.is_active !== false ? 'active' : ''}`}
                  >
                    ● Active — Authorized for Slack DM Login
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, is_active: false })}
                    aria-pressed={formData.is_active === false}
                    className={`ua-status-choice ${
                      formData.is_active === false ? 'suspended' : ''
                    }`}
                  >
                    ○ Suspended — Access Blocked
                  </button>
                </div>
              </div>

              <div className="ua-editor-footer">
                <button
                  type="button"
                  onClick={() => setActiveSubtab('managed')}
                  className="ua-btn-sync"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleRoleChange(formData.role)}
                  className="ua-btn-sync"
                >
                  🔄 Reset to Role Defaults
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="ua-btn-assign ua-btn-save"
                >
                  {savingUser ? 'Saving...' : 'Save & Apply Permissions'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 2FA Super User Verification Modal */}
      {isVerificationModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ua-2fa-modal-title"
          className="ua-modal-backdrop"
          onClick={() => setIsVerificationModalOpen(false)}
        >
          <div className="ua-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="ua-modal-header">
              <h3 id="ua-2fa-modal-title" className="ua-modal-title">
                <span>🔒</span>
                <span>{pendingAction?.title || 'Super User Security Verification'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsVerificationModalOpen(false)}
                aria-label="Close security verification modal"
                className="ua-modal-close"
              >
                ✕
              </button>
            </div>

            <div className="ua-modal-notice">
              Modifying Super User privileges for <strong>{pendingAction?.targetEmail}</strong>{' '}
              requires 2FA. Enter the 6-digit code sent to your Slack DM.
            </div>

            <form onSubmit={handleConfirmDoubleVerification} className="flex flex-col gap-3.5">
              <div className="ua-field-group">
                <label htmlFor="ua-confirm-email" className="ua-field-label">
                  1. Confirm Target Email
                </label>
                <input
                  id="ua-confirm-email"
                  type="text"
                  required
                  value={emailConfirmationInput}
                  onChange={(e) => setEmailConfirmationInput(e.target.value)}
                  placeholder={pendingAction?.targetEmail}
                  className="ua-text-input"
                />
              </div>

              <div className="ua-field-group">
                <div className="flex items-center justify-between">
                  <label htmlFor="ua-confirm-otp" className="ua-field-label">
                    2. Enter 6-Digit Slack OTP
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      pendingAction && requestDoubleVerificationOtp(
                        pendingAction.targetEmail,
                        typeof pendingAction.payload.store_scope === 'string'
                          ? pendingAction.payload.store_scope as SeasonalStoreScope
                          : undefined
                      )
                    }
                    disabled={requestingOtp}
                    className="text-xs font-bold text-[#6e3ea7] underline"
                  >
                    {requestingOtp ? 'Sending...' : '🔄 Resend Code'}
                  </button>
                </div>
                <input
                  id="ua-confirm-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  value={verificationCode}
                  onChange={(e) =>
                    // No maxLength here: Slack shows the code as "123 456", and a native
                    // maxLength would cut a pasted code short. Strip non-digits, then cap at 6.
                    setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="123 456"
                  className="ua-modal-otp-input"
                  autoFocus
                />
              </div>

              <div className="ua-modal-actions">
                <button
                  type="button"
                  onClick={() => setIsVerificationModalOpen(false)}
                  className="ua-btn-modal-cancel"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={verifyingOtp}
                  className="ua-btn-modal-confirm"
                >
                  {verifyingOtp ? 'Verifying...' : 'Confirm & Apply'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
