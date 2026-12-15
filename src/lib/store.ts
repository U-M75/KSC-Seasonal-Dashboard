import { createInitialSeedPayload } from './seed-data';
import { getSupabaseServerClient } from './supabase';
import {
  ClaudeSuggestion,
  DashboardPayload,
  Season,
  SeasonAssetTask,
  SeasonCampaign,
  SeasonDiscountCode,
  SeasonGuardrailCheck,
  SeasonPastSnapshot,
  SeasonTeamChecklist,
  StoreScope,
} from './types';

// Runtime singleton fallback when Supabase tables are not yet initialized or empty
const globalForStore = globalThis as unknown as {
  __kscFallbackStore?: DashboardPayload;
};

function getFallbackStore(): DashboardPayload {
  if (!globalForStore.__kscFallbackStore) {
    globalForStore.__kscFallbackStore = createInitialSeedPayload();
  }
  return globalForStore.__kscFallbackStore;
}

export function resolveCampaignScope(c: Pick<SeasonCampaign, 'store_scope' | 'external_campaign_id'>): StoreScope {
  if (c.store_scope === 'KSC' || c.store_scope === 'Jellyland' || c.store_scope === 'TKC') {
    return c.store_scope;
  }
  const ext = String(c.external_campaign_id || '').toLowerCase();
  if (ext.startsWith('jellyland-')) return 'Jellyland';
  if (ext.startsWith('tkc-')) return 'TKC';
  return 'KSC';
}

export function filterPayloadByScope(
  payload: DashboardPayload,
  scope: StoreScope
): DashboardPayload {
  const scopedSeasons = payload.seasons.filter((s) => s.store_scope === scope);
  const scopedSeasonIds = new Set(scopedSeasons.map((s) => s.id));

  return {
    source: payload.source,
    activeScope: scope,
    seasons: scopedSeasons,
    snapshots: payload.snapshots.filter((s) => (s.store_scope || 'KSC') === scope),
    campaigns: payload.campaigns.filter((c) => resolveCampaignScope(c) === scope),
    assets: payload.assets.filter((a) => scopedSeasonIds.has(a.season_id)),
    guardrails: payload.guardrails.filter((g) => scopedSeasonIds.has(g.season_id)),
    claudeSuggestions: payload.claudeSuggestions.filter((c) => scopedSeasonIds.has(c.season_id)),
    checklists: payload.checklists.filter((c) => scopedSeasonIds.has(c.season_id)),
    discountCodes: payload.discountCodes.filter((d) => d.store_scope === scope),
  };
}

export async function loadDashboardData(storeScope: StoreScope = 'KSC'): Promise<DashboardPayload> {
  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return filterPayloadByScope(getFallbackStore(), storeScope);
  }

  try {
    const [
      seasonsRes,
      snapshotsRes,
      campaignsRes,
      assetsRes,
      guardrailsRes,
      claudeRes,
      checklistsRes,
      discountsRes,
    ] = await Promise.all([
      supabase
        .from('seasons')
        .select('*')
        .eq('store_scope', storeScope)
        .order('year', { ascending: false }),
      supabase.from('season_past_snapshots').select('*').order('year', { ascending: false }),
      supabase.from('season_campaigns').select('*').order('sent_at_pt', { ascending: false }),
      supabase.from('season_assets_tasks').select('*').order('go_live_at_pt', { ascending: true }),
      supabase.from('season_guardrail_checks').select('*'),
      supabase.from('claude_suggestions').select('*').order('created_at', { ascending: false }),
      supabase.from('season_team_checklists').select('*').order('team', { ascending: true }),
      supabase
        .from('season_discount_codes')
        .select('*')
        .eq('store_scope', storeScope)
        .order('starts_at_pt', { ascending: true }),
    ]);

    if (
      seasonsRes.error ||
      snapshotsRes.error ||
      campaignsRes.error ||
      assetsRes.error ||
      guardrailsRes.error ||
      claudeRes.error ||
      checklistsRes.error
    ) {
      return filterPayloadByScope(getFallbackStore(), storeScope);
    }

    // If tables exist but haven't been seeded yet for any scope, check total seasons
    if (!seasonsRes.data || seasonsRes.data.length === 0) {
      return filterPayloadByScope(getFallbackStore(), storeScope);
    }

    const fallback = getFallbackStore();
    const dbSeasons = seasonsRes.data as Season[];
    const dbSnapshots = (snapshotsRes.data || []) as SeasonPastSnapshot[];
    const dbCampaigns = (campaignsRes.data || []) as SeasonCampaign[];
    const dbAssets = (assetsRes.data || []) as SeasonAssetTask[];
    const dbGuardrails = (guardrailsRes.data || []) as SeasonGuardrailCheck[];
    const dbClaude = (claudeRes.data || []) as ClaudeSuggestion[];
    const dbChecklists = (checklistsRes.data || []) as SeasonTeamChecklist[];
    const dbDiscounts = (discountsRes.data || []) as SeasonDiscountCode[];

    // Strictly isolate snapshots & campaigns by storeScope so KSC numbers never leak into Jellyland/TKC
    const scopedFallbackSnapshots = fallback.snapshots.filter(
      (s) => (s.store_scope || 'KSC') === storeScope
    );
    const scopedDbSnapshots = dbSnapshots.filter(
      (s) => (s.store_scope || 'KSC') === storeScope
    );

    const scopedDbCampaigns = dbCampaigns.filter((c) => resolveCampaignScope(c) === storeScope);
    const scopedFallbackCampaigns = fallback.campaigns.filter(
      (c) => resolveCampaignScope(c) === storeScope
    );

    const rawMerged: DashboardPayload = {
      source: 'supabase',
      activeScope: storeScope,
      seasons: dbSeasons,
      snapshots: scopedDbSnapshots.length > 0 ? scopedDbSnapshots : scopedFallbackSnapshots,
      campaigns: scopedDbCampaigns.length > 0 ? scopedDbCampaigns : scopedFallbackCampaigns,
      assets: dbAssets,
      guardrails: dbGuardrails,
      claudeSuggestions: dbClaude,
      checklists: dbChecklists,
      discountCodes: dbDiscounts,
    };

    return filterPayloadByScope(rawMerged, storeScope);
  } catch {
    return filterPayloadByScope(getFallbackStore(), storeScope);
  }
}

export async function loadAllBrandsDashboardData(
  scopes: StoreScope[] = ['KSC', 'Jellyland', 'TKC']
): Promise<Record<string, DashboardPayload>> {
  const uniqueScopes = Array.from(new Set(scopes));
  const results = await Promise.all(
    uniqueScopes.map(async (scope) => [scope, await loadDashboardData(scope)] as const)
  );
  return Object.fromEntries(results);
}

export async function updateAssetTask(
  id: string,
  patch: Partial<SeasonAssetTask>
): Promise<{ ok: boolean; asset?: SeasonAssetTask; source: 'supabase' | 'local-fallback' }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('season_assets_tasks')
      .update(patch)
      .eq('id', id)
      .select()
      .single();
    if (!error && data) {
      return { ok: true, asset: data as SeasonAssetTask, source: 'supabase' };
    }
  }

  const store = getFallbackStore();
  const idx = store.assets.findIndex((a) => a.id === id);
  if (idx === -1) return { ok: false, source: 'local-fallback' };
  store.assets[idx] = { ...store.assets[idx], ...patch };
  return { ok: true, asset: store.assets[idx], source: 'local-fallback' };
}

export async function createAssetTask(
  input: Omit<SeasonAssetTask, 'id'>
): Promise<{ ok: boolean; asset?: SeasonAssetTask; source: 'supabase' | 'local-fallback' }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('season_assets_tasks')
      .insert(input)
      .select()
      .single();
    if (!error && data) {
      return { ok: true, asset: data as SeasonAssetTask, source: 'supabase' };
    }
  }

  const store = getFallbackStore();
  const created: SeasonAssetTask = {
    ...input,
    id: `asset-${Date.now()}`,
  };
  store.assets.push(created);
  return { ok: true, asset: created, source: 'local-fallback' };
}

export async function updateChecklistItem(
  id: string,
  patch: Partial<SeasonTeamChecklist>
): Promise<{ ok: boolean; item?: SeasonTeamChecklist; source: 'supabase' | 'local-fallback' }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('season_team_checklists')
      .update(patch)
      .eq('id', id)
      .select()
      .single();
    if (!error && data) {
      return { ok: true, item: data as SeasonTeamChecklist, source: 'supabase' };
    }
  }

  const store = getFallbackStore();
  const idx = store.checklists.findIndex((c) => c.id === id);
  if (idx === -1) return { ok: false, source: 'local-fallback' };
  store.checklists[idx] = { ...store.checklists[idx], ...patch };
  return { ok: true, item: store.checklists[idx], source: 'local-fallback' };
}

export async function updateGuardrailCheck(
  id: string,
  patch: Partial<SeasonGuardrailCheck>
): Promise<{ ok: boolean; guardrail?: SeasonGuardrailCheck; source: 'supabase' | 'local-fallback' }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('season_guardrail_checks')
      .update(patch)
      .eq('id', id)
      .select()
      .single();
    if (!error && data) {
      return { ok: true, guardrail: data as SeasonGuardrailCheck, source: 'supabase' };
    }
  }

  const store = getFallbackStore();
  const idx = store.guardrails.findIndex((g) => g.id === id);
  if (idx === -1) return { ok: false, source: 'local-fallback' };
  store.guardrails[idx] = { ...store.guardrails[idx], ...patch };
  return { ok: true, guardrail: store.guardrails[idx], source: 'local-fallback' };
}

export async function updateClaudeSuggestion(
  id: string,
  patch: Partial<ClaudeSuggestion>
): Promise<{ ok: boolean; suggestion?: ClaudeSuggestion; source: 'supabase' | 'local-fallback' }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('claude_suggestions')
      .update(patch)
      .eq('id', id)
      .select()
      .single();
    if (!error && data) {
      return { ok: true, suggestion: data as ClaudeSuggestion, source: 'supabase' };
    }
  }

  const store = getFallbackStore();
  const idx = store.claudeSuggestions.findIndex((s) => s.id === id);
  if (idx === -1) return { ok: false, source: 'local-fallback' };
  store.claudeSuggestions[idx] = { ...store.claudeSuggestions[idx], ...patch };
  return { ok: true, suggestion: store.claudeSuggestions[idx], source: 'local-fallback' };
}

export async function createClaudeSuggestion(
  input: Omit<ClaudeSuggestion, 'id'>
): Promise<{ ok: boolean; suggestion?: ClaudeSuggestion; source: 'supabase' | 'local-fallback' }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('claude_suggestions')
      .upsert(input, { onConflict: 'season_id,suggestion_type,prompt_version' })
      .select()
      .single();
    if (!error && data) {
      return { ok: true, suggestion: data as ClaudeSuggestion, source: 'supabase' };
    }
  }

  const store = getFallbackStore();
  const created: ClaudeSuggestion = { ...input, id: `claude-${Date.now()}` };
  store.claudeSuggestions.unshift(created);
  return { ok: true, suggestion: created, source: 'local-fallback' };
}

export async function upsertCampaigns(
  campaigns: Omit<SeasonCampaign, 'id'>[]
): Promise<{ count: number; source: 'supabase' | 'local-fallback' }> {
  const supabase = getSupabaseServerClient();
  if (supabase && campaigns.length > 0) {
    // Strip client-only store_scope property so Supabase schema (which scopes via external_campaign_id prefix) stays clean
    const dbRows = campaigns.map(({ store_scope: _omit, ...rest }) => {
      void _omit;
      return rest;
    });
    const { error } = await supabase
      .from('season_campaigns')
      .upsert(dbRows, { onConflict: 'season_slug,year,external_campaign_id' });
    if (!error) {
      return { count: campaigns.length, source: 'supabase' };
    }
  }

  const store = getFallbackStore();
  for (const camp of campaigns) {
    const idx = store.campaigns.findIndex(
      (c) =>
        c.season_slug === camp.season_slug &&
        c.year === camp.year &&
        c.external_campaign_id === camp.external_campaign_id
    );
    if (idx >= 0) {
      store.campaigns[idx] = { ...store.campaigns[idx], ...camp };
    } else {
      store.campaigns.unshift({
        ...camp,
        id: `camp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      });
    }
  }
  return { count: campaigns.length, source: 'local-fallback' };
}

export async function upsertDiscountCodes(
  codes: Omit<SeasonDiscountCode, 'id'>[]
): Promise<{ count: number; source: 'supabase' | 'local-fallback' }> {
  const supabase = getSupabaseServerClient();
  if (supabase && codes.length > 0) {
    const { error } = await supabase
      .from('season_discount_codes')
      .upsert(codes, { onConflict: 'season_id,code,store_scope' });
    if (!error) {
      return { count: codes.length, source: 'supabase' };
    }
  }

  const store = getFallbackStore();
  for (const dc of codes) {
    const idx = store.discountCodes.findIndex(
      (d) =>
        d.season_id === dc.season_id &&
        d.code === dc.code &&
        d.store_scope === dc.store_scope
    );
    if (idx >= 0) {
      store.discountCodes[idx] = { ...store.discountCodes[idx], ...dc };
    } else {
      store.discountCodes.push({
        ...dc,
        id: `disc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      });
    }
  }
  return { count: codes.length, source: 'local-fallback' };
}

export async function upsertSnapshot(
  snapshot: Omit<SeasonPastSnapshot, 'id'>
): Promise<{ ok: boolean; source: 'supabase' | 'local-fallback' }> {
  const scope = snapshot.store_scope || 'KSC';
  const store = getFallbackStore();
  const idx = store.snapshots.findIndex(
    (s) =>
      s.season_slug === snapshot.season_slug &&
      s.year === snapshot.year &&
      (s.store_scope || 'KSC') === scope
  );
  if (idx >= 0) {
    store.snapshots[idx] = { ...store.snapshots[idx], ...snapshot, store_scope: scope };
  } else {
    store.snapshots.unshift({
      ...snapshot,
      store_scope: scope,
      id: `snap-${scope.toLowerCase()}-${snapshot.season_slug}-${snapshot.year}`,
    });
  }
  return { ok: true, source: 'local-fallback' };
}
