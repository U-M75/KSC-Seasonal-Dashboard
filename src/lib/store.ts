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

// Runtime-only local preview store. It is used only when Supabase is not configured.
const globalForStore = globalThis as unknown as {
  __kscFallbackStore?: DashboardPayload;
};

type MutationResult = {
  ok: boolean;
  source: 'supabase' | 'local-fallback';
  error?: string;
};

function getFallbackStore(): DashboardPayload {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    throw new Error('Local demo/fallback storage is disabled in production. Configure Supabase; no mutation was applied.');
  }
  if (!globalForStore.__kscFallbackStore) {
    const seeded = createInitialSeedPayload();
    globalForStore.__kscFallbackStore = {
      ...seeded,
      snapshots: seeded.snapshots.map((item) => ({ ...item, data_source: 'seed' })),
      campaigns: seeded.campaigns.map((item) => ({ ...item, data_source: 'seed' })),
      claudeSuggestions: seeded.claudeSuggestions.map((item) => ({
        ...item,
        generation_mode: 'curated',
      })),
    };
  }
  return globalForStore.__kscFallbackStore;
}

function emptyPayload(scope: StoreScope): DashboardPayload {
  return {
    source: 'supabase',
    activeScope: scope,
    seasons: [],
    snapshots: [],
    campaigns: [],
    assets: [],
    guardrails: [],
    claudeSuggestions: [],
    checklists: [],
    discountCodes: [],
  };
}

export function resolveCampaignScope(
  campaign: Pick<SeasonCampaign, 'store_scope' | 'external_campaign_id'>
): StoreScope | null {
  return campaign.store_scope === 'KSC' ||
    campaign.store_scope === 'Jellyland' ||
    campaign.store_scope === 'TKC'
    ? campaign.store_scope
    : null;
}

export function filterPayloadByScope(
  payload: DashboardPayload,
  scope: StoreScope
): DashboardPayload {
  const scopedSeasons = payload.seasons.filter(
    (season) => season.store_scope === scope
  );
  const scopedSeasonIds = new Set(scopedSeasons.map((season) => season.id));

  return {
    source: payload.source,
    activeScope: scope,
    seasons: scopedSeasons,
    snapshots: payload.snapshots.filter(
      (snapshot) => snapshot.store_scope === scope
    ),
    campaigns: payload.campaigns.filter((campaign) => resolveCampaignScope(campaign) === scope),
    assets: payload.assets.filter((asset) => scopedSeasonIds.has(asset.season_id)),
    guardrails: payload.guardrails.filter((guardrail) =>
      scopedSeasonIds.has(guardrail.season_id)
    ),
    claudeSuggestions: payload.claudeSuggestions.filter((suggestion) =>
      scopedSeasonIds.has(suggestion.season_id)
    ),
    checklists: payload.checklists.filter(
      (item) => scopedSeasonIds.has(item.season_id) && item.store_scope === scope
    ),
    discountCodes: payload.discountCodes.filter(
      (discount) => discount.store_scope === scope
    ),
  };
}

export async function loadDashboardData(
  storeScope: StoreScope = 'KSC'
): Promise<DashboardPayload> {
  const supabase = getSupabaseServerClient();
  if (!supabase) {
    if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
      throw new Error(
        'SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL are required in production. Demo data will not be substituted.'
      );
    }
    return filterPayloadByScope(getFallbackStore(), storeScope);
  }

  // Scope at the database query, not after fetching every brand into the server.
  const seasonsRes = await supabase
    .from('seasons')
    .select('*')
    .eq('store_scope', storeScope)
    .order('year', { ascending: false });
  if (seasonsRes.error) {
    throw new Error(
      `Supabase seasons load failed. Run supabase/migrations/20261218000000_seasonal_qc.sql. ${seasonsRes.error.message}`
    );
  }
  const seasons = (seasonsRes.data || []) as Season[];
  if (seasons.length === 0) return emptyPayload(storeScope);
  const seasonIds = seasons.map((season) => season.id);

  const [
    snapshotsRes,
    campaignsRes,
    assetsRes,
    guardrailsRes,
    claudeRes,
    checklistsRes,
    discountsRes,
  ] = await Promise.all([
    supabase
      .from('season_past_snapshots')
      .select('*')
      .eq('store_scope', storeScope)
      .order('year', { ascending: false }),
    supabase
      .from('season_campaigns')
      .select('*')
      .eq('store_scope', storeScope)
      .order('sent_at_pt', { ascending: false }),
    supabase
      .from('season_assets_tasks')
      .select('*')
      .in('season_id', seasonIds)
      .order('go_live_at_pt', { ascending: true }),
    supabase.from('season_guardrail_checks').select('*').in('season_id', seasonIds),
    supabase
      .from('claude_suggestions')
      .select('*')
      .in('season_id', seasonIds)
      .order('created_at', { ascending: false }),
    supabase
      .from('season_team_checklists')
      .select('*')
      .in('season_id', seasonIds)
      .eq('store_scope', storeScope)
      .order('team', { ascending: true }),
    supabase
      .from('season_discount_codes')
      .select('*')
      .in('season_id', seasonIds)
      .eq('store_scope', storeScope)
      .order('starts_at_pt', { ascending: true }),
  ]);

  const failures = [
    ['season_past_snapshots', snapshotsRes.error],
    ['season_campaigns', campaignsRes.error],
    ['season_assets_tasks', assetsRes.error],
    ['season_guardrail_checks', guardrailsRes.error],
    ['claude_suggestions', claudeRes.error],
    ['season_team_checklists', checklistsRes.error],
    ['season_discount_codes', discountsRes.error],
  ].filter((entry) => Boolean(entry[1]));
  if (failures.length > 0) {
    const details = failures
      .map(([table, error]) => `${table}: ${(error as { message?: string })?.message || 'query failed'}`)
      .join('; ');
    throw new Error(
      `Supabase schema/data load failed. Run supabase/migrations/20261218000000_seasonal_qc.sql. ${details}`
    );
  }

  return {
    source: 'supabase',
    activeScope: storeScope,
    seasons,
    snapshots: (snapshotsRes.data || []) as SeasonPastSnapshot[],
    campaigns: (campaignsRes.data || []) as SeasonCampaign[],
    assets: (assetsRes.data || []) as SeasonAssetTask[],
    guardrails: (guardrailsRes.data || []) as SeasonGuardrailCheck[],
    claudeSuggestions: (claudeRes.data || []) as ClaudeSuggestion[],
    checklists: (checklistsRes.data || []) as SeasonTeamChecklist[],
    discountCodes: (discountsRes.data || []) as SeasonDiscountCode[],
  };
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
  patch: Partial<SeasonAssetTask>,
  expectedSeasonId: string
): Promise<MutationResult & { asset?: SeasonAssetTask }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('season_assets_tasks')
      .update(patch)
      .eq('id', id)
      .eq('season_id', expectedSeasonId)
      .select()
      .maybeSingle();
    if (error) return { ok: false, source: 'supabase', error: error.message };
    if (!data) return { ok: false, source: 'supabase', error: 'Asset task not found.' };
    return { ok: true, asset: data as SeasonAssetTask, source: 'supabase' };
  }

  const store = getFallbackStore();
  const index = store.assets.findIndex(
    (asset) => asset.id === id && asset.season_id === expectedSeasonId
  );
  if (index === -1) return { ok: false, source: 'local-fallback', error: 'Asset task not found.' };
  store.assets[index] = { ...store.assets[index], ...patch };
  return { ok: true, asset: store.assets[index], source: 'local-fallback' };
}

export async function createAssetTask(
  input: Omit<SeasonAssetTask, 'id'>
): Promise<MutationResult & { asset?: SeasonAssetTask }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('season_assets_tasks')
      .insert(input)
      .select()
      .single();
    if (error) return { ok: false, source: 'supabase', error: error.message };
    return { ok: true, asset: data as SeasonAssetTask, source: 'supabase' };
  }

  const store = getFallbackStore();
  const created: SeasonAssetTask = { ...input, id: `asset-${Date.now()}` };
  store.assets.push(created);
  return { ok: true, asset: created, source: 'local-fallback' };
}

export async function updateChecklistItem(
  id: string,
  patch: Partial<SeasonTeamChecklist>,
  storeScope: StoreScope,
  expectedSeasonId: string
): Promise<MutationResult & { item?: SeasonTeamChecklist }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const query = supabase
      .from('season_team_checklists')
      .update(patch)
      .eq('id', id)
      .eq('store_scope', storeScope)
      .eq('season_id', expectedSeasonId);
    const { data, error } = await query.select().maybeSingle();
    if (error) return { ok: false, source: 'supabase', error: error.message };
    if (!data) {
      return {
        ok: false,
        source: 'supabase',
        error: 'Checklist item not found for this website.',
      };
    }
    return { ok: true, item: data as SeasonTeamChecklist, source: 'supabase' };
  }

  const store = getFallbackStore();
  const index = store.checklists.findIndex(
    (item) =>
      item.id === id &&
      item.store_scope === storeScope &&
      item.season_id === expectedSeasonId
  );
  if (index === -1) {
    return { ok: false, source: 'local-fallback', error: 'Checklist item not found for this website.' };
  }
  store.checklists[index] = { ...store.checklists[index], ...patch };
  return { ok: true, item: store.checklists[index], source: 'local-fallback' };
}

export async function createChecklistItem(
  input: Omit<SeasonTeamChecklist, 'id'>
): Promise<MutationResult & { item?: SeasonTeamChecklist }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('season_team_checklists')
      .insert(input)
      .select()
      .single();
    if (error) return { ok: false, source: 'supabase', error: error.message };
    return { ok: true, item: data as SeasonTeamChecklist, source: 'supabase' };
  }

  const store = getFallbackStore();
  const created: SeasonTeamChecklist = {
    ...input,
    id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  };
  store.checklists.push(created);
  return { ok: true, item: created, source: 'local-fallback' };
}

export async function updateGuardrailCheck(
  id: string,
  patch: Partial<SeasonGuardrailCheck>,
  expectedSeasonId: string
): Promise<MutationResult & { guardrail?: SeasonGuardrailCheck }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('season_guardrail_checks')
      .update(patch)
      .eq('id', id)
      .eq('season_id', expectedSeasonId)
      .select()
      .maybeSingle();
    if (error) return { ok: false, source: 'supabase', error: error.message };
    if (!data) return { ok: false, source: 'supabase', error: 'Guardrail check not found.' };
    return { ok: true, guardrail: data as SeasonGuardrailCheck, source: 'supabase' };
  }

  const store = getFallbackStore();
  const index = store.guardrails.findIndex(
    (item) => item.id === id && item.season_id === expectedSeasonId
  );
  if (index === -1) return { ok: false, source: 'local-fallback', error: 'Guardrail check not found.' };
  store.guardrails[index] = { ...store.guardrails[index], ...patch };
  return { ok: true, guardrail: store.guardrails[index], source: 'local-fallback' };
}

export async function updateClaudeSuggestion(
  id: string,
  patch: Partial<ClaudeSuggestion>,
  expectedSeasonId: string
): Promise<MutationResult & { suggestion?: ClaudeSuggestion }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('claude_suggestions')
      .update(patch)
      .eq('id', id)
      .eq('season_id', expectedSeasonId)
      .select()
      .maybeSingle();
    if (error) return { ok: false, source: 'supabase', error: error.message };
    if (!data) return { ok: false, source: 'supabase', error: 'Claude suggestion not found.' };
    return { ok: true, suggestion: data as ClaudeSuggestion, source: 'supabase' };
  }

  const store = getFallbackStore();
  const index = store.claudeSuggestions.findIndex(
    (item) => item.id === id && item.season_id === expectedSeasonId
  );
  if (index === -1) {
    return { ok: false, source: 'local-fallback', error: 'Claude suggestion not found.' };
  }
  store.claudeSuggestions[index] = { ...store.claudeSuggestions[index], ...patch };
  return { ok: true, suggestion: store.claudeSuggestions[index], source: 'local-fallback' };
}

export async function createClaudeSuggestion(
  input: Omit<ClaudeSuggestion, 'id'>
): Promise<MutationResult & { suggestion?: ClaudeSuggestion }> {
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('claude_suggestions')
      .upsert(input, { onConflict: 'season_id,suggestion_type,prompt_version' })
      .select()
      .single();
    if (error) return { ok: false, source: 'supabase', error: error.message };
    return { ok: true, suggestion: data as ClaudeSuggestion, source: 'supabase' };
  }

  const store = getFallbackStore();
  const created: ClaudeSuggestion = { ...input, id: `claude-${Date.now()}` };
  store.claudeSuggestions.unshift(created);
  return { ok: true, suggestion: created, source: 'local-fallback' };
}

export async function upsertCampaigns(
  campaigns: Omit<SeasonCampaign, 'id'>[]
): Promise<{ count: number; source: 'supabase' | 'local-fallback'; error?: string }> {
  if (campaigns.some((campaign) => !resolveCampaignScope(campaign))) {
    return { count: 0, source: 'supabase', error: 'Every campaign requires a valid store_scope.' };
  }
  const supabase = getSupabaseServerClient();
  if (supabase && campaigns.length === 0) return { count: 0, source: 'supabase' };
  if (supabase && campaigns.length > 0) {
    const { error } = await supabase.from('season_campaigns').upsert(campaigns, {
      onConflict: 'season_slug,year,external_campaign_id,store_scope',
    });
    if (error) return { count: 0, source: 'supabase', error: error.message };
    return { count: campaigns.length, source: 'supabase' };
  }

  const store = getFallbackStore();
  for (const campaign of campaigns) {
    const index = store.campaigns.findIndex(
      (item) =>
        item.season_slug === campaign.season_slug &&
        item.year === campaign.year &&
        item.external_campaign_id === campaign.external_campaign_id &&
        resolveCampaignScope(item) === resolveCampaignScope(campaign)
    );
    if (index >= 0) store.campaigns[index] = { ...store.campaigns[index], ...campaign };
    else {
      store.campaigns.unshift({
        ...campaign,
        id: `camp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      });
    }
  }
  return { count: campaigns.length, source: 'local-fallback' };
}

/** Replace only the curated live set for one website/season/year; seed rows are untouched. */
export async function replaceLiveCampaignsForSeason(
  campaigns: Omit<SeasonCampaign, 'id'>[],
  storeScope: StoreScope,
  seasonSlug: string,
  year: number
): Promise<{ ok: boolean; count: number; source: 'supabase' | 'local-fallback'; error?: string }> {
  // Empty fetches are never authorization to erase the last-known-good set.
  if (campaigns.length === 0) {
    return { ok: true, count: 0, source: getSupabaseServerClient() ? 'supabase' : 'local-fallback' };
  }
  const keepIds = new Set(campaigns.map((campaign) => campaign.external_campaign_id));
  const valid = campaigns.every((campaign) =>
    campaign.season_slug === seasonSlug &&
    campaign.year === year &&
    campaign.store_scope === storeScope &&
    campaign.data_source === 'live' &&
    campaign.channel === 'email' &&
    Boolean(campaign.external_campaign_id?.trim()) &&
    Boolean(campaign.title?.trim()) &&
    Boolean(campaign.sent_at_pt)
  );
  if (!valid || keepIds.size !== campaigns.length || !['KSC', 'Jellyland', 'TKC'].includes(storeScope)) {
    return {
      ok: false,
      count: 0,
      source: 'supabase',
      error: 'Campaign replacement requires unique, exact-scope live email rows.',
    };
  }

  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data, error } = await supabase.rpc('replace_seasonal_live_campaigns', {
      p_campaigns: campaigns,
      p_store_scope: storeScope,
      p_season_slug: seasonSlug,
      p_year: year,
    });
    if (error) return { ok: false, count: 0, source: 'supabase', error: error.message };
    return {
      ok: true,
      count: typeof data === 'number' ? data : campaigns.length,
      source: 'supabase',
    };
  }

  const store = getFallbackStore();
  const collision = campaigns.some((campaign) => store.campaigns.some((item) =>
    item.season_slug === seasonSlug &&
    item.year === year &&
    item.external_campaign_id === campaign.external_campaign_id &&
    resolveCampaignScope(item) === storeScope &&
    item.data_source !== 'live'
  ));
  if (collision) {
    return {
      ok: false,
      count: 0,
      source: 'local-fallback',
      error: 'A live campaign ID collides with a seed/manual row; no rows were changed.',
    };
  }

  // Build a separate next array so validation/collision failures cannot partially mutate.
  let next = store.campaigns.map((campaign) => ({ ...campaign }));
  for (const campaign of campaigns) {
    const index = next.findIndex((item) =>
      item.season_slug === seasonSlug &&
      item.year === year &&
      item.external_campaign_id === campaign.external_campaign_id &&
      resolveCampaignScope(item) === storeScope
    );
    if (index >= 0) next[index] = { ...next[index], ...campaign };
    else next.unshift({ ...campaign, id: `camp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` });
  }
  next = next.filter((campaign) => {
    const isStaleLive = campaign.season_slug === seasonSlug &&
      campaign.year === year &&
      resolveCampaignScope(campaign) === storeScope &&
      campaign.data_source === 'live' &&
      !keepIds.has(campaign.external_campaign_id);
    return !isStaleLive;
  });
  store.campaigns = next;
  return { ok: true, count: campaigns.length, source: 'local-fallback' };
}

export async function upsertDiscountCodes(
  codes: Omit<SeasonDiscountCode, 'id'>[]
): Promise<{ ok: boolean; count: number; source: 'supabase' | 'local-fallback'; error?: string }> {
  const supabase = getSupabaseServerClient();
  if (supabase && codes.length === 0) return { ok: true, count: 0, source: 'supabase' };
  if (codes.some((code) => !['KSC', 'Jellyland', 'TKC'].includes(code.store_scope))) {
    return { ok: false, count: 0, source: 'supabase', error: 'Every discount code requires a valid store_scope.' };
  }
  if (supabase && codes.length > 0) {
    const { error } = await supabase
      .from('season_discount_codes')
      .upsert(codes, { onConflict: 'season_id,code,store_scope' });
    if (error) return { ok: false, count: 0, source: 'supabase', error: error.message };
    return { ok: true, count: codes.length, source: 'supabase' };
  }

  const store = getFallbackStore();
  for (const discount of codes) {
    const index = store.discountCodes.findIndex(
      (item) =>
        item.season_id === discount.season_id &&
        item.code === discount.code &&
        item.store_scope === discount.store_scope
    );
    if (index >= 0) store.discountCodes[index] = { ...store.discountCodes[index], ...discount };
    else {
      store.discountCodes.push({
        ...discount,
        id: `disc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      });
    }
  }
  return { ok: true, count: codes.length, source: 'local-fallback' };
}

export async function upsertSnapshot(
  snapshot: Omit<SeasonPastSnapshot, 'id'>
): Promise<{ ok: boolean; source: 'supabase' | 'local-fallback'; error?: string }> {
  const scope = snapshot.store_scope;
  if (!scope || !['KSC', 'Jellyland', 'TKC'].includes(scope)) {
    return { ok: false, source: 'supabase', error: 'A valid snapshot store_scope is required.' };
  }
  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { error } = await supabase.from('season_past_snapshots').upsert(
      { ...snapshot, store_scope: scope },
      { onConflict: 'season_slug,year,store_scope' }
    );
    if (error) return { ok: false, source: 'supabase', error: error.message };
    return { ok: true, source: 'supabase' };
  }

  const store = getFallbackStore();
  const index = store.snapshots.findIndex(
    (item) =>
      item.season_slug === snapshot.season_slug &&
      item.year === snapshot.year &&
      item.store_scope === scope
  );
  if (index >= 0) {
    store.snapshots[index] = { ...store.snapshots[index], ...snapshot, store_scope: scope };
  } else {
    store.snapshots.unshift({
      ...snapshot,
      store_scope: scope,
      id: `snap-${scope.toLowerCase()}-${snapshot.season_slug}-${snapshot.year}`,
    });
  }
  return { ok: true, source: 'local-fallback' };
}
