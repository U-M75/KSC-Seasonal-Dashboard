'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AuthenticatedSeasonalUser,
  canAccessTab,
  canPerform,
  SeasonalTabId,
} from '@/lib/permissions';
import { DashboardPayload, SeasonName, SeasonPastSnapshot, StoreScope } from '@/lib/types';
import Sidebar from './Sidebar';
import LoginScreen from './LoginScreen';
import PastView from './PastView';
import ForwardView from './ForwardView';
import ClaudeTab from './ClaudeTab';
import TeamsTab from './TeamsTab';
import UserAccessTab from './UserAccessTab';

interface InitialAuthState {
  authenticated: boolean;
  bypassMode: boolean;
  user: AuthenticatedSeasonalUser | null;
}

interface DashboardShellProps {
  initialAuth: InitialAuthState;
  initialBrands: Record<string, DashboardPayload> | null;
}

const SEASON_ORDER: SeasonName[] = [
  'Pink Friday',
  'Cyber Monday',
  'Thanksgiving',
  'Christmas',
  'Winter',
  'Fall',
  "Valentine's",
  'Easter',
];

const TAB_TITLES: Record<SeasonalTabId, { title: string; subtitle: string }> = {
  past: {
    title: 'Past View — Visual + Analytics Archive',
    subtitle:
      'Shopify window sales (Fri–Mon EOD for Pink Friday), YoY & Best Year variance, and Omnisend campaign previews.',
  },
  forward: {
    title: 'Forward View & Launch Guardrails',
    subtitle:
      'Single source of truth in Las Vegas PT (AM/PM + 24h), desktop/mobile mockup approvals & automated checks.',
  },
  claude: {
    title: 'Claude AI Optimization Layer',
    subtitle:
      'Roxy-governed prompt drafts, AI recommendations, and next-year actuals learning loop.',
  },
  teams: {
    title: 'Inventory, Web & Operations Teams',
    subtitle:
      'Active-not-Draft SKU readiness, sell-out risk dates, banner go-live timings & Flow tag timers.',
  },
  user_access: {
    title: 'User Roles & Access Control',
    subtitle:
      'Manage Slack workspace members, brand scopes, and granular tab access permissions.',
  },
};

// Auto-sync throttle: each store+season is pulled at most once per 30 min per browser tab session,
// so every login/refresh keeps data current without hammering Shopify/Omnisend.
const AUTO_SYNC_TTL_MS = 30 * 60 * 1000;

function autoSyncKey(scope: StoreScope, slug: string): string {
  return `ksc-autosync:${scope}:${slug}`;
}

function wasRecentlyAutoSynced(scope: StoreScope, slug: string): boolean {
  try {
    const raw = window.sessionStorage.getItem(autoSyncKey(scope, slug));
    return Boolean(raw) && Date.now() - Number(raw) < AUTO_SYNC_TTL_MS;
  } catch {
    return false;
  }
}

function markAutoSynced(scope: StoreScope, slug: string): void {
  try {
    window.sessionStorage.setItem(autoSyncKey(scope, slug), String(Date.now()));
  } catch {
    // Storage blocked: the in-memory in-flight guard still prevents duplicate runs
  }
}

function getAllowedScopesForUser(user: AuthenticatedSeasonalUser | null): StoreScope[] {
  if (!user) return ['KSC'];
  if (user.store_scope === 'ALL' || user.role === 'admin') {
    return ['KSC', 'Jellyland', 'TKC'];
  }
  if (user.store_scope === 'Jellyland' || user.store_scope === 'TKC') {
    return [user.store_scope];
  }
  return ['KSC'];
}

export default function DashboardShell({ initialAuth, initialBrands }: DashboardShellProps) {
  const [auth, setAuth] = useState<InitialAuthState>(initialAuth);
  const [brandDataMap, setBrandDataMap] = useState<Record<string, DashboardPayload>>(
    () => initialBrands || {}
  );
  const [storeScope, setStoreScope] = useState<StoreScope>(() => {
    const uScope = initialAuth.user?.store_scope;
    if (uScope === 'Jellyland' || uScope === 'TKC') return uScope;
    return 'KSC';
  });
  const [selectedSeasonName, setSelectedSeasonName] = useState<SeasonName>('Pink Friday');
  const [selectedSeasonId, setSelectedSeasonId] = useState<string>(() => {
    const initScope =
      initialAuth.user?.store_scope === 'Jellyland' || initialAuth.user?.store_scope === 'TKC'
        ? initialAuth.user.store_scope
        : 'KSC';
    const initData = initialBrands?.[initScope];
    const pf26 = initData?.seasons.find((s) => s.slug === 'pink-friday' && s.year === 2026);
    return pf26?.id || initData?.seasons[0]?.id || '';
  });
  const [activeTab, setActiveTab] = useState<SeasonalTabId>(() => {
    const u = initialAuth.user;
    if (!u) return 'past';
    const order: SeasonalTabId[] = ['past', 'forward', 'claude', 'teams', 'user_access'];
    return order.find((t) => canAccessTab(u, t)) || 'past';
  });

  const [refreshingAll, setRefreshingAll] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [autoSyncingScopes, setAutoSyncingScopes] = useState<Set<StoreScope>>(new Set());
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const activeScopeRef = useRef<StoreScope>(storeScope);
  activeScopeRef.current = storeScope;
  const inFlightAutoSyncRef = useRef<Set<string>>(new Set());
  const syncedSnapshotsByScopeRef = useRef<Map<StoreScope, SeasonPastSnapshot[]>>(new Map());

  const mergeSyncedSnapshots = useCallback(
    (payload: DashboardPayload, scope: StoreScope): DashboardPayload => {
      const cached = syncedSnapshotsByScopeRef.current.get(scope);
      if (!cached || cached.length === 0) return payload;
      const mergedSnapshots = [...payload.snapshots];
      for (const snap of cached) {
        const exists = mergedSnapshots.some(
          (s) =>
            s.season_slug === snap.season_slug &&
            s.year === snap.year &&
            (s.store_scope || 'KSC') === scope
        );
        if (!exists) mergedSnapshots.unshift(snap);
      }
      return { ...payload, snapshots: mergedSnapshots };
    },
    []
  );

  // Auto-sync EVERY allowed store for EVERY 2026 season (Shopify + Omnisend), the same way KSC works.
  const syncEmptyBrandsInParallel = useCallback(
    async (
      brandsMap: Record<string, DashboardPayload>,
      scopes: StoreScope[],
      userObj: AuthenticatedSeasonalUser | null
    ) => {
      if (!canPerform(userObj, 'sync_integrations')) return;

      const jobsByScope = new Map<StoreScope, string[]>();
      for (const scope of scopes) {
        const seasonSlugs = Array.from(
          new Set(
            (brandsMap[scope]?.seasons || [])
              .filter((season) => season.year === 2026)
              .map((season) => season.slug)
          )
        );
        if (seasonSlugs.length === 0) seasonSlugs.push('pink-friday');

        const pending = seasonSlugs.filter((slug) => {
          const key = `${scope}:${slug}`;
          if (inFlightAutoSyncRef.current.has(key)) return false;
          if (wasRecentlyAutoSynced(scope, slug)) return false;
          inFlightAutoSyncRef.current.add(key);
          return true;
        });
        if (pending.length > 0) jobsByScope.set(scope, pending);
      }

      const busyScopes = Array.from(jobsByScope.keys());
      if (busyScopes.length === 0) return;

      setAutoSyncingScopes((prev) => {
        const next = new Set(prev);
        busyScopes.forEach((sc) => next.add(sc));
        return next;
      });

      await Promise.all(
        busyScopes.map(async (targetScope) => {
          const slugs = jobsByScope.get(targetScope) || [];
          try {
            // Seasons run one after another per store to stay within API rate limits;
            // stores run in parallel.
            for (const slug of slugs) {
              try {
                const [shopResult, omniResult] = await Promise.allSettled([
                  fetch(`/api/shopify/sync?brand=${encodeURIComponent(targetScope)}&_t=${Date.now()}`, {
                    method: 'POST',
                    cache: 'no-store',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ seasonSlug: slug, storeScope: targetScope, brand: targetScope }),
                  }),
                  fetch(`/api/omnisend/sync?brand=${encodeURIComponent(targetScope)}&_t=${Date.now()}`, {
                    method: 'POST',
                    cache: 'no-store',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ seasonSlug: slug, storeScope: targetScope, brand: targetScope }),
                  }),
                ]);

                let anySucceeded = false;
                if (shopResult.status === 'fulfilled' && shopResult.value.ok) {
                  anySucceeded = true;
                  const shopJson = await shopResult.value.json().catch(() => null);
                  if (shopJson?.snapshot) {
                    const existing = syncedSnapshotsByScopeRef.current.get(targetScope) || [];
                    syncedSnapshotsByScopeRef.current.set(targetScope, [...existing, shopJson.snapshot]);
                  }
                }
                if (omniResult.status === 'fulfilled' && omniResult.value.ok) {
                  anySucceeded = true;
                }
                if (anySucceeded) markAutoSynced(targetScope, slug);
              } finally {
                inFlightAutoSyncRef.current.delete(`${targetScope}:${slug}`);
              }
            }

            const freshRes = await fetch(
              `/api/dashboard?brand=${encodeURIComponent(targetScope)}&storeScope=${encodeURIComponent(targetScope)}&_t=${Date.now()}`,
              { cache: 'no-store' }
            );
            if (freshRes.ok) {
              const freshJson: DashboardPayload = await freshRes.json();
              setBrandDataMap((prev) => ({
                ...prev,
                [targetScope]: mergeSyncedSnapshots(freshJson, targetScope),
              }));
            } else if (syncedSnapshotsByScopeRef.current.has(targetScope)) {
              setBrandDataMap((prev) => {
                const existing = prev[targetScope];
                if (!existing) return prev;
                return { ...prev, [targetScope]: mergeSyncedSnapshots(existing, targetScope) };
              });
            }
          } catch {
            // Non-blocking: manual Sync buttons remain available
          } finally {
            slugs.forEach((slug) => inFlightAutoSyncRef.current.delete(`${targetScope}:${slug}`));
            setAutoSyncingScopes((prev) => {
              const next = new Set(prev);
              next.delete(targetScope);
              return next;
            });
          }
        })
      );
    },
    [mergeSyncedSnapshots]
  );

  // Refresh a single active store in place (e.g., after manual Sync / asset edit / checklist toggle)
  const refreshActiveStore = useCallback(
    async (opts?: { snapshot?: SeasonPastSnapshot; scope?: StoreScope }) => {
      const targetScope = opts?.scope || activeScopeRef.current;
      if (opts?.snapshot) {
        syncedSnapshotsByScopeRef.current.set(targetScope, [opts.snapshot]);
      }
      try {
        const res = await fetch(
          `/api/dashboard?brand=${encodeURIComponent(targetScope)}&storeScope=${encodeURIComponent(targetScope)}&_t=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (res.status === 401) {
          setAuth({ authenticated: false, bypassMode: false, user: null });
          setBrandDataMap({});
          return;
        }
        if (res.ok) {
          const rawJson: DashboardPayload = await res.json();
          setBrandDataMap((prev) => ({
            ...prev,
            [targetScope]: mergeSyncedSnapshots(rawJson, targetScope),
          }));
        }
      } catch {
        // Ignore transient background refresh failures
      }
    },
    [mergeSyncedSnapshots]
  );

  // Preload or refresh ALL allowed stores together in a single parallel request
  const refreshAllStores = useCallback(
    async (userOverride?: AuthenticatedSeasonalUser | null) => {
      const targetUser = userOverride !== undefined ? userOverride : auth.user;
      const scopes = getAllowedScopesForUser(targetUser);
      setFetchError(null);
      setRefreshingAll(true);

      try {
        const res = await fetch(`/api/dashboard?all=true&_t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (res.status === 401) {
          setAuth({ authenticated: false, bypassMode: false, user: null });
          setBrandDataMap({});
          return;
        }
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          setFetchError(errJson.error || `Failed to load stores (HTTP ${res.status}).`);
          return;
        }

        const json = (await res.json()) as {
          brands?: Record<string, DashboardPayload>;
        };
        const rawBrands = json.brands || {};
        const mergedMap: Record<string, DashboardPayload> = {};
        for (const sc of Object.keys(rawBrands)) {
          mergedMap[sc] = mergeSyncedSnapshots(rawBrands[sc], sc as StoreScope);
        }

        setBrandDataMap(mergedMap);
        void syncEmptyBrandsInParallel(mergedMap, scopes, targetUser);
      } catch (err) {
        setFetchError(err instanceof Error ? err.message : 'Unable to load store workspaces.');
      } finally {
        setRefreshingAll(false);
      }
    },
    [auth.user, mergeSyncedSnapshots, syncEmptyBrandsInParallel]
  );

  // On initial authenticated mount, background-sync any empty preloaded stores (Jellyland / TKC)
  useEffect(() => {
    if (!auth.authenticated || !auth.user) return;
    const scopes = getAllowedScopesForUser(auth.user);
    if (Object.keys(brandDataMap).length === 0) {
      void refreshAllStores(auth.user);
    } else {
      void syncEmptyBrandsInParallel(brandDataMap, scopes, auth.user);
    }
    // Run once on initial authenticated mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleLoginSuccess(user: AuthenticatedSeasonalUser) {
    setAuth({ authenticated: true, bypassMode: false, user });
    const order: SeasonalTabId[] = ['past', 'forward', 'claude', 'teams', 'user_access'];
    const firstAllowed = order.find((t) => canAccessTab(user, t)) || 'past';
    setActiveTab(firstAllowed);
    const nextScope: StoreScope =
      user.store_scope === 'Jellyland' || user.store_scope === 'TKC' ? user.store_scope : 'KSC';
    setStoreScope(nextScope);
    await refreshAllStores(user);
  }

  async function handleLogout() {
    await fetch('/api/auth/session', { method: 'DELETE' });
    setAuth({ authenticated: false, bypassMode: false, user: null });
    setBrandDataMap({});
  }

  // Purely synchronous client-side lookup on brand switch (zero network requests)
  const data = brandDataMap[storeScope] || null;

  const matchingSeasons = useMemo(() => {
    const allForName = (data?.seasons || []).filter((s) => s.name === selectedSeasonName);
    const scopeSpecific = allForName.filter((s) => s.store_scope === storeScope);
    const list = scopeSpecific.length > 0 ? scopeSpecific : allForName;
    return [...list].sort((a, b) => {
      if (selectedSeasonName === 'Pink Friday') {
        if (a.year === 2026) return -1;
        if (b.year === 2026) return 1;
      }
      return b.year - a.year;
    });
  }, [data?.seasons, selectedSeasonName, storeScope]);

  const activeSeason = useMemo(() => {
    if (!data?.seasons) return null;
    const inMatching = matchingSeasons.find((s) => s.id === selectedSeasonId);
    return inMatching || matchingSeasons[0] || data.seasons[0] || null;
  }, [data?.seasons, selectedSeasonId, matchingSeasons]);

  function handleSelectSeasonName(name: SeasonName) {
    setSelectedSeasonName(name);
    const allForName = (data?.seasons || []).filter((s) => s.name === name);
    const scopeSpecific = allForName.filter((s) => s.store_scope === storeScope);
    const pool = scopeSpecific.length > 0 ? scopeSpecific : allForName;
    const candidates = [...pool].sort((a, b) => {
      if (name === 'Pink Friday') {
        if (a.year === 2026) return -1;
        if (b.year === 2026) return 1;
      }
      return b.year - a.year;
    });
    if (candidates[0]) {
      setSelectedSeasonId(candidates[0].id);
    }
  }

  const alertsList = useMemo(() => {
    const guards = (data?.guardrails || []).filter((g) => g.status !== 'pass');
    return guards.slice(0, 6).map((g) => ({
      id: g.id,
      title: g.check_type.replace(/_/g, ' '),
      detail: g.details || g.status,
      time: g.verified_at || '',
    }));
  }, [data?.guardrails]);

  if (!auth.authenticated || !auth.user) {
    return <LoginScreen onLoginSuccess={handleLoginSuccess} />;
  }

  const effectiveTab = canAccessTab(auth.user, activeTab) ? activeTab : 'past';
  const currentTabMeta = TAB_TITLES[effectiveTab] || TAB_TITLES.past;
  const allowedScopes = getAllowedScopesForUser(auth.user);
  const allStoresLoaded = allowedScopes.every((sc) => Boolean(brandDataMap[sc]));

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={effectiveTab}
        onSelectTab={(t) => setActiveTab(t)}
        onLogout={handleLogout}
        onOpenProfile={() => setProfileOpen(true)}
        user={auth.user}
      />

      <main className="main-content">
        {/* Shared KSC Top Page Header */}
        <header
          className="relative mb-5 flex flex-wrap items-center justify-between gap-3 py-1"
          style={{ minWidth: 0 }}
        >
          <div className="min-w-0 flex-1">
            <span
              className="block text-[10px] font-extrabold uppercase tracking-[0.08em]"
              style={{ color: '#F48FB1' }}
            >
              KSC OPERATIONS
            </span>
            <h1
              className="m-0 text-[22px] font-extrabold leading-tight"
              style={{ color: '#4A3525' }}
            >
              {currentTabMeta.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Instant Multi-Brand Scope Selector (zero network calls on click) */}
            <div
              className="inline-flex rounded-[10px] border bg-white p-0.5 text-[11px] font-extrabold"
              style={{ borderColor: '#F3E8EC' }}
              role="group"
              aria-label="Brand Scope Selector"
            >
              {allowedScopes.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => {
                    // Show the cached workspace instantly, then re-fetch this store in the
                    // background so the dashboard never stays stale after switching.
                    setStoreScope(sc);
                    void refreshActiveStore({ scope: sc });
                  }}
                  className="rounded-[8px] px-2.5 py-1 transition"
                  style={{
                    background: storeScope === sc ? '#F48FB1' : 'transparent',
                    color: storeScope === sc ? '#FFFFFF' : '#6B625D',
                  }}
                >
                  {sc}
                </button>
              ))}
            </div>

            {allStoresLoaded && allowedScopes.length > 1 && (
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-extrabold"
                style={{
                  background: '#ebfbf3',
                  borderColor: '#bdebd0',
                  color: '#227547',
                }}
              >
                ✓ All {allowedScopes.length} Stores Loaded
              </span>
            )}

            {/* Notification Bell w/ Pink Badge */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                aria-label="Notifications"
                className="relative grid h-9 w-9 place-items-center rounded-[10px] border bg-white text-sm shadow-sm transition hover:bg-[#FDEEF4]"
                style={{ borderColor: '#F3E8EC', color: '#4A3525' }}
              >
                <span>🔔</span>
                {alertsList.length > 0 && (
                  <span
                    className="absolute -right-1.5 -top-1.5 grid min-w-[17px] h-[17px] place-items-center rounded-full px-1 text-[10px] font-extrabold text-white"
                    style={{ background: '#F48FB1' }}
                  >
                    {alertsList.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div
                  className="absolute right-0 top-11 z-30 w-80 rounded-2xl border bg-white p-3.5 shadow-xl"
                  style={{ borderColor: '#F3E8EC' }}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <strong className="text-xs font-extrabold" style={{ color: '#4A3525' }}>
                      Readiness Alerts ({alertsList.length})
                    </strong>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="border-0 bg-transparent text-[11px] font-bold"
                      style={{ color: '#7E6B60' }}
                    >
                      Close
                    </button>
                  </div>
                  {alertsList.length === 0 ? (
                    <p className="m-0 py-3 text-center text-xs" style={{ color: '#7E6B60' }}>
                      No pending readiness alerts.
                    </p>
                  ) : (
                    <div className="divide-y" style={{ borderColor: '#F3E8EC' }}>
                      {alertsList.map((al) => (
                        <div key={al.id} className="py-2 text-xs">
                          <div className="font-bold" style={{ color: '#4A3525' }}>
                            {al.title}
                          </div>
                          {al.detail && (
                            <div className="text-[11px]" style={{ color: '#7E6B60' }}>
                              {al.detail}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void refreshAllStores()}
              disabled={refreshingAll}
              className="inline-flex items-center gap-1.5 rounded-[10px] border bg-white px-3.5 py-2 text-xs font-bold shadow-sm transition hover:bg-[#FDEEF4] disabled:opacity-60"
              style={{ borderColor: '#F3E8EC', color: '#4A3525' }}
            >
              <span>{refreshingAll ? '⏳' : '↻'}</span>
              <span>{refreshingAll ? 'Refreshing...' : 'Refresh All Stores'}</span>
            </button>
          </div>
        </header>

        {/* Season Switcher Bar */}
        {effectiveTab !== 'user_access' && (
          <div className="ksc-panel mb-5 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {SEASON_ORDER.map((name) => {
                const isSelected = selectedSeasonName === name;
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => handleSelectSeasonName(name)}
                    className="rounded-full px-3.5 py-1.5 text-xs font-extrabold transition"
                    style={{
                      background: isSelected ? '#F48FB1' : '#FDEEF4',
                      color: isSelected ? '#ffffff' : '#4A3525',
                      boxShadow: isSelected ? '0 4px 12px rgba(244, 143, 177, 0.28)' : 'none',
                    }}
                  >
                    {name}
                  </button>
                );
              })}
            </div>

            {matchingSeasons.length > 1 && (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="font-bold" style={{ color: 'var(--brown-soft)' }}>
                  Planner Year:
                </span>
                {matchingSeasons.map((ms) => (
                  <button
                    key={ms.id}
                    type="button"
                    onClick={() => setSelectedSeasonId(ms.id)}
                    className="rounded-lg px-2.5 py-1 text-xs font-extrabold transition"
                    style={{
                      background: activeSeason?.id === ms.id ? '#F48FB1' : '#FFFFFF',
                      color: activeSeason?.id === ms.id ? '#FFFFFF' : '#4A3525',
                      border: `1px solid ${activeSeason?.id === ms.id ? '#F48FB1' : '#F3E8EC'}`,
                    }}
                  >
                    {ms.year}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Single Priority Warm Cocoa Readiness / Guardrail Banner (Main Overview Only) */}
        {effectiveTab === 'past' && data && (
          <section className="ksc-priority-banner mb-5" aria-label="Seasonal Readiness Priority Banner">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="m-0 text-[15.5px] font-extrabold text-white">
                  Launch Readiness &amp; Guardrail Priority
                  {alertsList.length > 0
                    ? ` · ${alertsList.length} item${alertsList.length === 1 ? '' : 's'}`
                    : ''}
                </h2>
                <p className="m-0 mt-0.5 text-xs font-medium" style={{ color: '#F3E5D8' }}>
                  {activeSeason
                    ? `${activeSeason.name} ${activeSeason.year} (${storeScope}) guardrail verification & readiness checks.`
                    : 'Connect Supabase or sync Shopify / Omnisend to inspect live seasonal readiness guardrails.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('forward')}
                className="rounded-full bg-white px-3.5 py-1.5 text-xs font-extrabold transition hover:opacity-90"
                style={{ color: '#4A3525' }}
              >
                Open Guardrails →
              </button>
            </div>

            {alertsList.length > 0 && (
              <div className="mt-3 space-y-2">
                {alertsList.slice(0, 3).map((item) => (
                  <div key={item.id} className="ksc-priority-row text-xs">
                    <div className="min-w-0">
                      <span className="font-bold capitalize text-white">{item.title}</span>
                      {item.detail && (
                        <span className="ml-2 text-[11.5px]" style={{ color: '#F3E5D8' }}>
                          {item.detail}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('forward')}
                      className="shrink-0 rounded-full bg-white px-3 py-1 text-[11px] font-extrabold"
                      style={{ color: '#4A3525' }}
                    >
                      Review
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Error Recovery State */}
        {fetchError && effectiveTab !== 'user_access' && (
          <div
            role="alert"
            className="ksc-panel mb-5 flex flex-wrap items-center justify-between gap-3 border-[#f0cbd2] bg-[#fff0f2] p-5"
          >
            <div>
              <p className="m-0 text-sm font-extrabold" style={{ color: '#4A3525' }}>
                Could not load store workspaces
              </p>
              <p className="m-0 mt-0.5 text-xs font-semibold" style={{ color: '#C24156' }}>
                {fetchError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshAllStores()}
              className="ksc-btn-pink inline-flex items-center gap-1.5 text-xs"
            >
              ↻ Retry All Stores
            </button>
          </div>
        )}

        {/* Initial One-Time Loading Skeleton (never shown on instant brand switches once loaded) */}
        {!data && !fetchError && effectiveTab !== 'user_access' ? (
          <div className="space-y-5" aria-busy="true" aria-label="Loading KSC, Jellyland & TKC workspaces">
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-extrabold"
              style={{
                background: '#FDEEF4',
                borderColor: '#F2B8C6',
                color: '#4A3525',
              }}
            >
              <span className="inline-block animate-spin">↻</span>
              <span>Loading KSC, Jellyland &amp; TKC workspaces...</span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="ksc-stat-card space-y-2.5">
                  <div className="ksc-skeleton h-3 w-28" />
                  <div className="ksc-skeleton h-7 w-32" />
                  <div className="ksc-skeleton h-3 w-40" />
                </div>
              ))}
            </div>
            <div className="ksc-panel space-y-3 p-5">
              <div className="ksc-skeleton h-4 w-56" />
              <div className="ksc-skeleton h-52 w-full" />
            </div>
          </div>
        ) : (
          <>
            {effectiveTab === 'past' && activeSeason && data && (
              <PastView
                key={storeScope}
                user={auth.user}
                storeScope={storeScope}
                isAutoSyncing={autoSyncingScopes.has(storeScope)}
                seasonSlug={activeSeason.slug}
                seasonName={activeSeason.name}
                snapshots={data.snapshots}
                campaigns={data.campaigns}
                onRefreshData={refreshActiveStore}
              />
            )}

            {effectiveTab === 'forward' && activeSeason && data && (
              <ForwardView
                key={storeScope}
                season={activeSeason}
                assets={data.assets}
                guardrails={data.guardrails}
                discountCodes={data.discountCodes}
                onRefreshData={refreshActiveStore}
              />
            )}

            {effectiveTab === 'claude' && activeSeason && data && (
              <ClaudeTab
                key={storeScope}
                season={activeSeason}
                storeScope={storeScope}
                suggestions={data.claudeSuggestions}
                onRefreshData={refreshActiveStore}
              />
            )}

            {effectiveTab === 'teams' && activeSeason && data && (
              <TeamsTab
                key={storeScope}
                season={activeSeason}
                checklists={data.checklists}
                onRefreshData={refreshActiveStore}
              />
            )}

            {effectiveTab !== 'user_access' && !activeSeason && data && (
              <div className="ksc-panel p-8 text-center">
                <p className="m-0 text-sm font-extrabold" style={{ color: '#4A3525' }}>
                  No records available
                </p>
                <p className="m-0 mt-1 text-xs" style={{ color: '#7E6B60' }}>
                  Connect Supabase and sync live Shopify / Omnisend data to populate seasonal records.
                </p>
              </div>
            )}

            {effectiveTab === 'user_access' && <UserAccessTab currentUser={auth.user} />}
          </>
        )}

        {profileOpen && auth.user && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="User Profile"
            onClick={() => setProfileOpen(false)}
            className="fixed inset-0 z-50 grid place-items-center bg-[#4A3525]/35 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[420px] rounded-[18px] border bg-white p-6 shadow-xl"
              style={{ borderColor: '#F3E8EC', color: '#4A3525' }}
            >
              <div className="mb-4 flex items-center gap-3">
                <div
                  className="grid h-11 w-11 place-items-center rounded-full text-base font-black text-white"
                  style={{ background: '#38BDF8' }}
                >
                  {auth.user.avatar ? (
                    <img
                      src={auth.user.avatar}
                      alt={auth.user.name}
                      className="h-full w-full rounded-full object-cover"
                    />
                  ) : (
                    (auth.user.name || 'U').charAt(0).toUpperCase()
                  )}
                </div>
                <div>
                  <div className="text-base font-extrabold">{auth.user.name}</div>
                  <div className="text-xs" style={{ color: '#7E6B60' }}>
                    {auth.user.email}
                  </div>
                </div>
              </div>
              <div
                className="space-y-1.5 border-t pt-3 text-xs"
                style={{ borderColor: '#F3E8EC' }}
              >
                <div>
                  <strong>Role:</strong> {auth.user.role}
                </div>
                <div>
                  <strong>Brand Scope:</strong> {auth.user.store_scope || storeScope}
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="rounded-[10px] border bg-white px-4 py-2 text-xs font-bold"
                  style={{ borderColor: '#F3E8EC', color: '#4A3525' }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
