'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AuthenticatedSeasonalUser,
  canAccessTab,
  canPerform,
  filterDashboardPayloadByTabs,
  getAccessibleWebsiteScopes,
  SeasonalTabId,
} from '@/lib/permissions';
import {
  DashboardPayload,
  IntegrationEnvironmentStatus,
  SeasonName,
  SeasonPastSnapshot,
  StoreScope,
} from '@/lib/types';
import { formatLasVegasPT } from '@/lib/timezone';
import {
  isProposedLunarSeason,
  isSeasonOpenForForwardView,
} from '@/lib/season-rules';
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
  'Lunar Year',
  'Fall',
  "Valentine's",
  'Easter',
];

const TAB_TITLES: Record<SeasonalTabId, { title: string; subtitle: string }> = {
  past: {
    title: 'Past View — Visual + Analytics Archive',
    subtitle:
      'Historical Shopify sales and live Omnisend email analytics by website, season and year. Empty archive years use a compact notice.',
  },
  forward: {
    title: 'Forward View & Launch Guardrails',
    subtitle:
      'Current/upcoming launch plan in Las Vegas PT: assets, email marketing, reporting and discount tasks. Expired seasons stay in Past View.',
  },
  claude: {
    title: 'Claude AI Recommendation Layer',
    subtitle:
      'Optional server-key AI suggestions with Roxy approval and manual result tracking; no autonomous Shopify or Omnisend changes.',
  },
  teams: {
    title: 'Inventory, Web & Operations Teams',
    subtitle:
      'Per-website SKU selection, year-round Active inventory plans, price instructions, comments and team task creation.',
  },
  user_access: {
    title: 'User Roles & Access Control',
    subtitle:
      'Manage Slack workspace members, brand scopes, and granular tab access permissions.',
  },
};

function getAllowedScopesForUser(user: AuthenticatedSeasonalUser | null): StoreScope[] {
  return getAccessibleWebsiteScopes(user);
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
    const ownSeasons = (initData?.seasons || []).filter((s) => s.store_scope === initScope);
    const pf26 = ownSeasons.find((s) => s.slug === 'pink-friday' && s.year === 2026);
    return pf26?.id || ownSeasons.find((s) => s.slug === 'pink-friday')?.id || '';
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
  const pushingScopesRef = useRef<Set<StoreScope>>(new Set());
  const [pushNote, setPushNote] = useState<string | null>(null);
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
            s.store_scope === scope
        );
        if (!exists) mergedSnapshots.unshift(snap);
      }
      return { ...payload, snapshots: mergedSnapshots };
    },
    []
  );

  // Refresh a single active store in place (e.g., after manual Sync / asset edit / checklist toggle)
  const lastPushedAt = useMemo(() => {
    let latest: string | null = null;
    for (const snap of brandDataMap[storeScope]?.snapshots || []) {
      if (snap.updated_at && (!latest || snap.updated_at > latest)) latest = snap.updated_at;
    }
    return latest;
  }, [brandDataMap, storeScope]);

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
          const rawJson = filterDashboardPayloadByTabs(
            await res.json() as DashboardPayload,
            auth.user?.allowed_tabs || []
          );
          setBrandDataMap((prev) => ({
            ...prev,
            [targetScope]: mergeSyncedSnapshots(rawJson, targetScope),
          }));
        }
      } catch {
        // Ignore transient background refresh failures
      }
    },
    [mergeSyncedSnapshots, auth.user]
  );

  const canSyncIntegrations = canPerform(auth.user, 'sync_integrations') && canAccessTab(auth.user, 'past');

  // Manual "Refresh" only: pushes fresh Shopify + Omnisend data for ONE store (all its 2026 seasons),
  // then reloads that store. Nothing calls these APIs on page load, login or store switch.
  const pushStoreData = useCallback(
    async (scope: StoreScope) => {
      if (pushingScopesRef.current.has(scope)) return;
      pushingScopesRef.current.add(scope);
      setPushNote(null);
      setAutoSyncingScopes((prev) => new Set(prev).add(scope));

      const seasonsToSync = (brandDataMap[scope]?.seasons || []).filter(
        (season) => season.store_scope === scope && season.year === 2026
      );

      let failures = 0;
      try {
        if (seasonsToSync.length === 0) {
          setPushNote(`No 2026 seasons are saved for ${scope}; nothing was synced.`);
          return;
        }
        if (!canSyncIntegrations) {
          setPushNote('Sync requires the Past tab and sync_integrations permission. No integration call was made.');
          return;
        }
        {
          for (const season of seasonsToSync) {
            const body = JSON.stringify({
              seasonSlug: season.slug,
              year: season.year,
              seasonYear: season.year,
              storeScope: scope,
              brand: scope,
            });
            const [shopResult, omniResult] = await Promise.allSettled([
              fetch(`/api/shopify/sync?storeScope=${encodeURIComponent(scope)}&_t=${Date.now()}`, {
                method: 'POST',
                cache: 'no-store',
                headers: { 'Content-Type': 'application/json' },
                body,
              }),
              fetch(`/api/omnisend/sync?storeScope=${encodeURIComponent(scope)}&_t=${Date.now()}`, {
                method: 'POST',
                cache: 'no-store',
                headers: { 'Content-Type': 'application/json' },
                body,
              }),
            ]);

            if (shopResult.status === 'fulfilled' && shopResult.value.ok) {
              const shopJson = await shopResult.value.json().catch(() => null);
              if (shopJson?.snapshot) {
                const existing = syncedSnapshotsByScopeRef.current.get(scope) || [];
                syncedSnapshotsByScopeRef.current.set(scope, [...existing, shopJson.snapshot]);
              }
            } else {
              failures += 1;
            }
            if (!(omniResult.status === 'fulfilled' && omniResult.value.ok)) failures += 1;
          }
        }

        await refreshActiveStore({ scope });
        setPushNote(
          failures > 0
            ? `${failures} sync call(s) failed. Showing last saved data.`
            : `${scope} data refreshed.`
        );
      } catch {
        setPushNote('Refresh failed. Showing last saved data.');
      } finally {
        pushingScopesRef.current.delete(scope);
        setAutoSyncingScopes((prev) => {
          const next = new Set(prev);
          next.delete(scope);
          return next;
        });
      }
    },
    [brandDataMap, refreshActiveStore, canSyncIntegrations]
  );

  // Preload or refresh ALL allowed stores together in a single parallel request
  const refreshAllStores = useCallback(
    async () => {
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
          integrations?: IntegrationEnvironmentStatus[];
        };
        const rawBrands = json.brands || {};
        const mergedMap: Record<string, DashboardPayload> = {};
        for (const sc of Object.keys(rawBrands)) {
          mergedMap[sc] = {
            ...mergeSyncedSnapshots(rawBrands[sc], sc as StoreScope),
            integrations: json.integrations || [],
          };
        }

        setBrandDataMap(mergedMap);
      } catch (err) {
        setFetchError(err instanceof Error ? err.message : 'Unable to load store workspaces.');
      } finally {
        setRefreshingAll(false);
      }
    },
    [auth.user, mergeSyncedSnapshots]
  );

  // Whenever the store changes (or its data arrives), make sure the selected season belongs to it.
  useEffect(() => {
    const payload = brandDataMap[storeScope];
    if (!payload) return;
    const ownSeasons = (payload.seasons || []).filter((s) => s.store_scope === storeScope);
    const pool = ownSeasons;
    const stillValid = pool.some((s) => s.id === selectedSeasonId);
    if (stillValid) return;
    const pick =
      pool.find((s) => s.name === 'Pink Friday' && s.year === 2026) ||
      pool.find((s) => s.name === 'Pink Friday') ||
      pool[0];
    if (pick) {
      setSelectedSeasonName(pick.name);
      setSelectedSeasonId(pick.id);
    } else {
      setSelectedSeasonId('');
    }
  }, [storeScope, brandDataMap, selectedSeasonId]);

  // On initial authenticated mount, load the saved data once (no external API calls)
  useEffect(() => {
    if (!auth.authenticated || !auth.user) return;
    if (Object.keys(brandDataMap).length === 0) {
      void refreshAllStores();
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
    await refreshAllStores();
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
    return [...scopeSpecific].sort((a, b) => {
      if (selectedSeasonName === 'Pink Friday') {
        if (a.year === 2026) return -1;
        if (b.year === 2026) return 1;
      }
      return b.year - a.year;
    });
  }, [data?.seasons, selectedSeasonName, storeScope]);

  const activeSeason = useMemo(() => {
    const inMatching = matchingSeasons.find((s) => s.id === selectedSeasonId);
    return inMatching || matchingSeasons[0] || null;
  }, [selectedSeasonId, matchingSeasons]);

  // Forward View is for current/upcoming planning only. Past View retains
  // the complete historical archive, including expired Pink Friday years.
  const forwardSeason = useMemo(() => {
    if (!data?.seasons?.length) return null;
    const now = Date.now();
    if (activeSeason && isSeasonOpenForForwardView(activeSeason, now)) return activeSeason;
    const pool = data.seasons.filter(
      (season) =>
        season.store_scope === storeScope && isSeasonOpenForForwardView(season, now)
    );
    return (
      pool.find((season) => new Date(season.start_at_pt).getTime() <= now) ||
      [...pool].sort(
        (a, b) => new Date(a.start_at_pt).getTime() - new Date(b.start_at_pt).getTime()
      )[0] ||
      null
    );
  }, [activeSeason, data?.seasons, storeScope]);

  const displayedSeason = activeTab === 'forward' ? forwardSeason : activeSeason;
  const displayedSeasonName = displayedSeason?.name || selectedSeasonName;
  const displayedMatchingSeasons = useMemo(() => {
    const allForName = (data?.seasons || []).filter(
      (season) => season.name === displayedSeasonName
    );
    const scoped = allForName.filter(
      (season) => season.store_scope === storeScope
    );
    return scoped
      .filter((season) =>
        activeTab === 'forward' ? isSeasonOpenForForwardView(season) : true
      )
      .sort((a, b) => b.year - a.year);
  }, [activeTab, data?.seasons, displayedSeasonName, storeScope]);

  const visibleSeasonNames = useMemo(
    () =>
      SEASON_ORDER.filter((name) => {
        if (activeTab !== 'forward') return true;
        return (data?.seasons || []).some(
          (season) =>
            season.name === name &&
            season.store_scope === storeScope &&
            isSeasonOpenForForwardView(season)
        );
      }),
    [activeTab, data?.seasons, storeScope]
  );

  function handleSelectSeasonName(name: SeasonName) {
    setSelectedSeasonName(name);
    const allForName = (data?.seasons || []).filter((s) => s.name === name);
    const scopeSpecific = allForName.filter((s) => s.store_scope === storeScope);
    const scopedPool = scopeSpecific;
    const pool = activeTab === 'forward'
      ? scopedPool.filter((season) => isSeasonOpenForForwardView(season))
      : scopedPool;
    const candidates = [...pool].sort((a, b) => {
      if (name === 'Pink Friday') {
        if (a.year === 2026) return -1;
        if (b.year === 2026) return 1;
      }
      return b.year - a.year;
    });
    setSelectedSeasonId(candidates[0]?.id || '');
  }

  const alertsList = useMemo(() => {
    const guards = (data?.guardrails || [])
      .filter((g) => g.status !== 'pass' && g.check_type !== 'discount_end_time')
      .slice(0, 6)
      .map((g) => ({
      id: g.id,
      title: g.check_type.replace(/_/g, ' '),
      detail: g.details || g.status,
      time: g.verified_at || '',
    }));

    const discountAlerts = (data?.discountCodes || []).flatMap((dc) => {
      const items: { id: string; title: string; detail: string; time: string }[] = [];
      const missing: string[] = [];
      if (!dc.excludes_lucky_bags) missing.push('Lucky Bags');
      if (!dc.excludes_subscription_box) missing.push('Sub Box');
      if (!dc.excludes_gift_cards) missing.push('Gift Cards');
      if (!dc.uses_store_free_shipping) missing.push('$59+ store shipping rule');
      if (missing.length > 0) {
        items.push({
          id: `disc-excl-${dc.id}`,
          title: `Discount ${dc.code}`,
          detail: `Not excluded from: ${missing.join(', ')}`,
          time: '',
        });
      }
      return items;
    });

    const nowMs = Date.now();
    const campaignAlerts = (data?.campaigns || [])
      .filter(
        (c) =>
          c.data_source === 'live' &&
          Boolean(c.metrics_updated_at) &&
          (c.audience_size ?? 0) > 0 &&
          c.revenue_generated === 0 &&
          new Date(c.sent_at_pt).getTime() <= nowMs
      )
      .slice(0, 4)
      .map((c) => ({
        id: `camp-${c.id}`,
        title: `Campaign: ${c.title}`,
        detail: 'Sent, but 0 revenue recorded. Check the Shopify/Omnisend sync.',
        time: c.sent_at_pt,
      }));

    return [...guards, ...discountAlerts, ...campaignAlerts].slice(0, 12);
  }, [data?.guardrails, data?.discountCodes, data?.campaigns]);

  if (!auth.authenticated || !auth.user) {
    return <LoginScreen onLoginSuccess={handleLoginSuccess} />;
  }

  const firstAllowedTab = (['past', 'forward', 'claude', 'teams', 'user_access'] as SeasonalTabId[])
    .find((tab) => canAccessTab(auth.user, tab));
  if (!firstAllowedTab) {
    return (
      <main className="main-content">
        <section className="ksc-panel p-6" role="alert">
          <h1 className="text-lg font-extrabold">No dashboard tabs are assigned</h1>
          <p className="text-sm">Contact a User Access administrator to assign at least one tab.</p>
        </section>
      </main>
    );
  }
  const effectiveTab = canAccessTab(auth.user, activeTab) ? activeTab : firstAllowedTab;
  const currentTabMeta = TAB_TITLES[effectiveTab] || TAB_TITLES.past;
  const allowedScopes = getAllowedScopesForUser(auth.user);
  const allStoresLoaded = allowedScopes.every((sc) => Boolean(brandDataMap[sc]));
  const hasLiveIntegrationData = Boolean(
    data?.snapshots.some((snapshot) => snapshot.data_source === 'live') ||
    data?.campaigns.some((campaign) => campaign.data_source === 'live')
  );

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={effectiveTab}
        onSelectTab={(t) => setActiveTab(t)}
        onLogout={handleLogout}
        onOpenProfile={() => setProfileOpen(true)}
        user={auth.user}
        storeScope={storeScope}
        dataSource={data?.source || null}
        hasLiveIntegrationData={hasLiveIntegrationData}
        integrations={data?.integrations || []}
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
              {storeScope} WORKSPACE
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
                    setStoreScope(sc);
                    // Store not loaded yet (e.g. a non-admin session or a failed first load):
                    // read it once from the saved data. Never calls Shopify/Omnisend.
                    if (!brandDataMap[sc]) void refreshActiveStore({ scope: sc });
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

            <div className="flex flex-col items-end gap-1">
              <button
                type="button"
                onClick={() => void pushStoreData(storeScope)}
                disabled={autoSyncingScopes.has(storeScope) || !canSyncIntegrations}
                className="inline-flex items-center gap-1.5 rounded-[10px] border bg-white px-3.5 py-2 text-xs font-bold shadow-sm transition hover:bg-[#FDEEF4] disabled:opacity-60"
                style={{ borderColor: '#F3E8EC', color: '#4A3525' }}
              >
                <span>{autoSyncingScopes.has(storeScope) ? '⏳' : '↻'}</span>
                <span>{autoSyncingScopes.has(storeScope) ? 'Refreshing...' : `Refresh ${storeScope}`}</span>
              </button>
              <p className="m-0 text-[11px] font-semibold" style={{ color: '#7E6B60' }}>
                Last snapshot update: {lastPushedAt ? formatLasVegasPT(lastPushedAt) : 'No saved snapshot'}
              </p>
              {pushNote && (
                <p className="m-0 text-[11px] font-semibold" style={{ color: '#7E6B60' }}>
                  {pushNote}
                </p>
              )}
            </div>
          </div>
        </header>

        {data && effectiveTab !== 'user_access' && (
          <div
            role="status"
            className="mb-4 rounded-xl border px-4 py-2.5 text-[11px] font-bold leading-relaxed"
            style={{
              background: data.source === 'local-fallback' ? '#fff8e6' : '#eaf7fa',
              borderColor: data.source === 'local-fallback' ? '#ead59a' : '#bae6fd',
              color: data.source === 'local-fallback' ? '#805c20' : '#27677a',
            }}
          >
            <strong>{storeScope} · </strong>
            {data.source === 'local-fallback'
              ? 'DEMO / LOCAL FALLBACK — NOT LIVE. Metrics, artwork, approvals and verification labels on this screen are demonstration data.'
              : hasLiveIntegrationData
              ? 'SAVED WORKSPACE DATA · Live Shopify/Omnisend rows are labeled individually. Other saved entries and older approvals are not a current connection test.'
              : 'SAVED WORKSPACE DATA · No live-synced Shopify/Omnisend rows are labeled in this view. Saved entries and approvals are not live connection tests.'}
          </div>
        )}

        {/* Season Switcher Bar */}
        {effectiveTab !== 'user_access' && (
          <div className="ksc-panel mb-5 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {visibleSeasonNames.map((name) => {
                const isSelected = displayedSeasonName === name;
                const forwardYear = activeTab === 'forward'
                  ? (data?.seasons || [])
                      .filter((season) =>
                        season.name === name &&
                        season.store_scope === storeScope &&
                        isSeasonOpenForForwardView(season)
                      )
                      .sort((a, b) =>
                        new Date(a.start_at_pt).getTime() - new Date(b.start_at_pt).getTime()
                      )[0]?.year
                  : null;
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
                    {name}{forwardYear ? ` ${forwardYear}` : ''}
                  </button>
                );
              })}
            </div>

            {displayedMatchingSeasons.length > 1 && (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="font-bold" style={{ color: 'var(--brown-soft)' }}>
                  Planner Year:
                </span>
                {displayedMatchingSeasons.map((ms) => (
                  <button
                    key={ms.id}
                    type="button"
                    onClick={() => {
                      setSelectedSeasonId(ms.id);
                      setSelectedSeasonName(ms.name);
                    }}
                    className="rounded-lg px-2.5 py-1 text-xs font-extrabold transition"
                    style={{
                      background: displayedSeason?.id === ms.id ? '#F48FB1' : '#FFFFFF',
                      color: displayedSeason?.id === ms.id ? '#FFFFFF' : '#4A3525',
                      border: `1px solid ${displayedSeason?.id === ms.id ? '#F48FB1' : '#F3E8EC'}`,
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
                  {displayedSeason
                    ? `${displayedSeason.name} ${displayedSeason.year} (${storeScope}) guardrail verification & readiness checks.`
                    : 'Load saved data or run an authorized exact-season sync to inspect readiness guardrails. Demo data is not live verification.'}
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
              disabled={refreshingAll}
              className="ksc-btn-pink inline-flex items-center gap-1.5 text-xs"
            >
              ↻ Retry All Stores
            </button>
          </div>
        )}

        {/* Initial One-Time Loading Skeleton (never shown on instant brand switches once loaded) */}
        {!data && !fetchError && effectiveTab !== 'user_access' ? (
          <div className="space-y-5" aria-busy="true" aria-label={`Loading ${storeScope} workspace`}>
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
              <span>Loading {storeScope} workspace...</span>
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
                key={`${storeScope}-${activeSeason.id}`}
                user={auth.user}
                storeScope={storeScope}
                isAutoSyncing={autoSyncingScopes.has(storeScope)}
                seasonSlug={activeSeason.slug}
                seasonName={activeSeason.name}
                seasonYear={activeSeason.year}
                isProposed={isProposedLunarSeason(activeSeason)}
                snapshots={data.snapshots}
                campaigns={data.campaigns}
                onRefreshData={refreshActiveStore}
              />
            )}

            {effectiveTab === 'forward' && forwardSeason && data && (
              <ForwardView
                key={`${storeScope}-${forwardSeason.id}`}
                season={forwardSeason}
                assets={data.assets}
                guardrails={data.guardrails}
                discountCodes={data.discountCodes}
                storeScope={storeScope}
                user={auth.user}
                onRefreshData={refreshActiveStore}
              />
            )}

            {effectiveTab === 'claude' && activeSeason && data && (
              <ClaudeTab
                key={`${storeScope}-${activeSeason.id}`}
                season={activeSeason}
                storeScope={storeScope}
                suggestions={data.claudeSuggestions}
                user={auth.user}
                onRefreshData={refreshActiveStore}
              />
            )}

            {effectiveTab === 'teams' && activeSeason && data && (
              <TeamsTab
                key={`${storeScope}-${activeSeason.id}`}
                season={activeSeason}
                checklists={data.checklists}
                user={auth.user}
                onRefreshData={refreshActiveStore}
              />
            )}

            {effectiveTab !== 'user_access' && !displayedSeason && data && (
              <div className="ksc-panel p-8 text-center">
                <p className="m-0 text-sm font-extrabold" style={{ color: '#4A3525' }}>
                  No records available
                </p>
                <p className="m-0 mt-1 text-xs" style={{ color: '#7E6B60' }}>
                  No saved records match this website/season. Run the latest migration or an authorized exact-season sync; demo data is never substituted for live results.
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
