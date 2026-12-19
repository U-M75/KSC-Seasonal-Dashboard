const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const out = process.env.KSC_TEST_LIB_DIR;
if (!out) throw new Error('KSC_TEST_LIB_DIR is required; use scripts/run-lib-tests.mjs.');
const load = (name) => require(path.join(out, `${name}.js`));
const permissions = load('permissions');
const timezone = load('timezone');
const campaigns = load('campaign-utils');
const rules = load('season-rules');
const slack = load('slackAuth');
const integrations = load('integrations');
const shopifyAdmin = load('shopifyAdmin');
const envStatus = load('env-status');
const seedData = load('seed-data');

const admin = (scope = 'KSC', extra = {}) => ({
  role: 'admin',
  store_scope: scope,
  allowed_tabs: ['past', 'forward', 'claude', 'teams', 'user_access'],
  permissions: { ...permissions.DEFAULT_ROLE_PERMISSIONS.admin },
  ...extra,
});

test('website scope helpers never treat the admin role as ALL scope', () => {
  assert.deepEqual(permissions.getAccessibleWebsiteScopes(admin('KSC')), ['KSC']);
  assert.deepEqual(permissions.getAccessibleWebsiteScopes(admin('ALL')), ['KSC', 'Jellyland', 'TKC']);
  assert.deepEqual(permissions.getAccessibleWebsiteScopes(admin('TKC')), ['TKC']);
  assert.deepEqual(permissions.getAccessibleWebsiteScopes({ store_scope: 'INVALID' }), []);
});

test('website scope is never bypassed by admin role', () => {
  assert.equal(permissions.canAccessStoreScope(admin('KSC'), 'KSC'), true);
  assert.equal(permissions.canAccessStoreScope(admin('KSC'), 'Jellyland'), false);
  assert.equal(permissions.canAccessStoreScope(admin('KSC'), 'ALL'), false);
  assert.equal(permissions.canAccessStoreScope(admin('ALL'), 'TKC'), true);
  assert.equal(permissions.canAccessStoreScope(admin('ALL'), 'ALL'), true);
});

test('permission denials, unknown keys and removed tabs fail closed', () => {
  const denied = admin('KSC', {
    permissions: { ...permissions.DEFAULT_ROLE_PERMISSIONS.admin, manage_user_access: false },
  });
  assert.equal(permissions.canPerform(denied, 'manage_user_access'), false);
  assert.equal(permissions.canPerform(denied, 'unknown_permission'), false);
  assert.equal(permissions.hasUserAccessPrivilege(denied), false);
  const noTab = admin('KSC', { allowed_tabs: ['past'] });
  assert.equal(permissions.canAccessTab(noTab, 'user_access'), false);
  assert.equal(permissions.hasUserAccessPrivilege(noTab), false);
  const normalized = permissions.normalizePermissions({
    role: 'admin',
    permissions_json: { manage_user_access: true },
    permissions: { manage_user_access: false },
  }, 'admin');
  assert.equal(normalized.manage_user_access, false);
});

test('PT local conversion is host-timezone independent and handles DST safely', () => {
  assert.equal(timezone.lasVegasLocalToUtcIso('2026-11-29T23:59'), '2026-11-30T07:59:00.000Z');
  assert.equal(timezone.lasVegasLocalToUtcIso('2026-07-01T12:00'), '2026-07-01T19:00:00.000Z');
  assert.throws(() => timezone.lasVegasLocalToUtcIso(''), /valid local date/);
  assert.throws(() => timezone.lasVegasLocalToUtcIso('2026-02-30T12:00'), /invalid/);
  assert.throws(() => timezone.lasVegasLocalToUtcIso('2026-03-08T02:30'), /does not exist/);
  assert.throws(() => timezone.lasVegasLocalToUtcIso('2026-11-01T01:30'), /occurs twice/);
});

test('inclusive legacy final minute and final second have the same exclusive bound', () => {
  const legacy = timezone.getSeasonWindowEndExclusiveMs('2026-11-30T07:59:00Z');
  const finalSecond = timezone.getSeasonWindowEndExclusiveMs('2026-11-30T07:59:59Z');
  assert.equal(new Date(legacy).toISOString(), '2026-11-30T08:00:00.000Z');
  assert.equal(legacy, finalSecond);
  assert.equal(timezone.getSeasonWindowEndExclusiveMs('2026-11-30T08:00:00Z'), Date.parse('2026-11-30T08:00:00Z'));
  const start = '2026-11-27T08:00:00Z';
  const end = '2026-11-30T07:59:59Z';
  assert.equal(timezone.isWithinSeasonWindow(start, start, end), true);
  assert.equal(timezone.isWithinSeasonWindow('2026-11-30T07:59:59.999Z', start, end), true);
  assert.equal(timezone.isWithinSeasonWindow('2026-11-30T08:00:00Z', start, end), false);
  assert.match(timezone.formatLasVegasPT(end), /11:59 PM \(23:59\) PT/);
});

test('sync year parser rejects missing, empty, zero and fractional values', () => {
  for (const value of [undefined, null, '', ' ', 0, '0', 2026.5, '2026.5', 'year', {}, []]) {
    assert.equal(rules.parseSeasonYear(value), null, JSON.stringify(value));
  }
  assert.equal(rules.parseSeasonYear(2026), 2026);
  assert.equal(rules.parseSeasonYear(' 2026 '), 2026);
});

const season = (slug, year, scope, start, end, status = 'completed') => ({
  id: `${scope}-${slug}-${year}`,
  name: slug,
  slug,
  year,
  store_scope: scope,
  start_at_pt: start,
  end_at_pt: end,
  status,
  notes: '',
});
const pink = season('pink-friday', 2026, 'KSC', '2026-11-27T08:00:00Z', '2026-12-01T07:59:59Z');
const cyber = season('cyber-monday', 2026, 'KSC', '2026-11-30T08:00:00Z', '2026-12-01T07:59:59Z');

test('campaign classification uses explicit names and shortest exact-scope window', () => {
  const explicit = campaigns.classifyCampaignSeason({
    title: 'Cyber Monday launch', subject: 'CYBER2026', externalId: 'pf-cyber',
    sentAt: '2026-11-27T09:00:00Z', seasons: [pink, cyber], storeScope: 'KSC',
  });
  assert.deepEqual(explicit, { slug: 'cyber-monday', year: 2026 });
  const byDate = campaigns.classifyCampaignSeason({
    title: 'Final hours', subject: 'Sale ends tonight', externalId: 'plain-id',
    sentAt: '2026-11-30T09:00:00Z', seasons: [pink, cyber], storeScope: 'KSC',
  });
  assert.deepEqual(byDate, { slug: 'cyber-monday', year: 2026 });
  const wrongScope = campaigns.classifyCampaignSeason({
    title: 'Final hours', subject: 'Sale', externalId: 'plain-id',
    sentAt: '2026-11-30T09:00:00Z', seasons: [pink, cyber], storeScope: 'TKC',
  });
  assert.equal(wrongScope, null);
  assert.equal(campaigns.getPtYear('not-a-date'), Number.NaN);
});

test('live campaign view excludes seed/draft/resend/future rows and deduplicates per year', () => {
  const base = {
    id: '1', season_slug: 'pink-friday', year: 2026, store_scope: 'KSC', channel: 'email',
    external_campaign_id: 'live-1', title: 'Pink Friday Launch', subject_line_or_copy: 'Same subject',
    sent_at_pt: '2026-11-27T08:00:00Z', data_source: 'live', campaign_status: 'sent',
    campaign_type: 'regular', total_clicks: null, conversion_rate: null,
    revenue_generated: null, audience_size: null, sms_cost_estimate: 0,
  };
  const rows = [
    base,
    { ...base, id: '2', external_campaign_id: 'live-2', title: 'Duplicate subject' },
    { ...base, id: '3', external_campaign_id: 'live-3', subject_line_or_copy: 'Unique', data_source: 'seed' },
    { ...base, id: '4', external_campaign_id: 'live-4', subject_line_or_copy: 'Resend', title: 'Non-clickers resend' },
    { ...base, id: '5', external_campaign_id: 'live-5', subject_line_or_copy: 'Future', sent_at_pt: '2027-01-01T00:00:00Z' },
  ];
  const now = Date.parse('2026-11-28T00:00:00Z');
  const result = campaigns.prepareEmailCampaignsForView(rows, 'pink-friday', 3, now);
  assert.deepEqual(result.map((row) => row.id), ['1']);
  assert.equal(result[0].audience_size, null);
  assert.equal(campaigns.isResendTestOrDraftCampaign({ title: 'Internal test email' }), true);
  assert.equal(campaigns.isResendTestOrDraftCampaign({ campaign_status: 'draft' }), true);
});

test('only draft Lunar planner is guarded; confirmed Lunar and other drafts are distinct', () => {
  assert.equal(rules.isProposedLunarSeason({ slug: 'lunar-year', status: 'draft' }), true);
  assert.equal(rules.isProposedLunarSeason({ slug: 'lunar-year', status: 'in_progress' }), false);
  assert.equal(rules.isProposedLunarSeason({ slug: 'winter', status: 'draft' }), false);
});


test('user-access elevation evaluates aliases and the resolved after-state', () => {
  const viewer = {
    role: 'viewer',
    allowed_tabs: ['past', 'forward'],
    permissions_json: permissions.normalizePermissions({ role: 'viewer', permissions_json: { ...permissions.DEFAULT_ROLE_PERMISSIONS.viewer } }, 'viewer'),
  };
  assert.equal(permissions.hasUserAccessPrivilege(viewer), false);
  assert.equal(permissions.requiresUserAccessElevation(viewer, { full_name: 'Changed' }), false);
  assert.equal(permissions.requiresUserAccessElevation(null, { role: 'admin' }), true);

  const aliasGrant = {
    allowed_tabs: ['past', 'forward', 'user_access'],
    permissions: { can_manage_users: true },
  };
  assert.equal(permissions.requiresUserAccessElevation(viewer, aliasGrant), true);
  const canonicalGrant = {
    allowed_tabs: ['past', 'forward', 'user_access'],
    permissions: { manage_user_access: true },
  };
  assert.equal(permissions.requiresUserAccessElevation(viewer, canonicalGrant), true);
  const conflictingGrant = permissions.resolveUserAccessPolicy(viewer, {
    allowed_tabs: ['past', 'forward', 'user_access'],
    permissions: { manage_user_access: true, manage_users: false },
  });
  assert.equal(conflictingGrant.permissions_json.manage_user_access, false);
  assert.equal(permissions.canPerform({ permissions: conflictingGrant.permissions_json }, 'unknown_permission'), false);
  const resolvedAlias = permissions.resolveUserAccessPolicy(viewer, aliasGrant);
  assert.equal(permissions.hasUserAccessPrivilege({
    role: resolvedAlias.role,
    allowed_tabs: resolvedAlias.allowed_tabs,
    permissions: resolvedAlias.permissions_json,
  }), true);

  const permissionFirst = permissions.resolveUserAccessPolicy(viewer, {
    permissions: { manage_user_access: true },
  });
  const dormant = {
    role: permissionFirst.role,
    allowed_tabs: permissionFirst.allowed_tabs,
    permissions_json: permissionFirst.permissions_json,
  };
  assert.equal(permissions.hasUserAccessPrivilege(dormant), false);
  assert.equal(permissions.requiresUserAccessElevation(dormant, {
    allowed_tabs: ['past', 'forward', 'user_access'],
  }), true);

  const privileged = {
    role: 'marketing_lead',
    allowed_tabs: ['past', 'forward', 'user_access'],
    permissions_json: { manage_user_access: true },
  };
  assert.equal(permissions.requiresUserAccessElevation(privileged, {
    allowed_tabs: ['past', 'forward'],
  }), true);
});

test('scoped Slack directory filtering matches only explicit app-user identities', () => {
  const members = [
    { slack_user_id: 'U-KSC', full_name: 'KSC User', email: 'ksc@example.com', avatar_url: null, title: '', display_name: '', is_guest: false },
    { slack_user_id: 'U-TKC', full_name: 'TKC User', email: 'tkc@example.com', avatar_url: null, title: '', display_name: '', is_guest: false },
    { slack_user_id: 'U-NEW', full_name: 'New User', email: 'new@example.com', avatar_url: null, title: '', display_name: '', is_guest: false },
  ];
  const result = slack.limitSlackDirectoryToAppUsers(members, [
    { email: 'KSC@example.com', slack_user_id: null },
  ]);
  assert.deepEqual(result.map((member) => member.slack_user_id), ['U-KSC']);
  assert.deepEqual(slack.limitSlackDirectoryToAppUsers(members, []), []);
});


test('dashboard payload filtering enforces tabs without mutating the source', () => {
  const payload = {
    source: 'supabase', activeScope: 'KSC', seasons: [{ id: 'season' }],
    snapshots: [{ id: 'snapshot' }], campaigns: [{ id: 'campaign' }],
    assets: [{ id: 'asset' }], guardrails: [{ id: 'guard' }],
    claudeSuggestions: [{ id: 'suggestion' }], checklists: [{ id: 'check' }],
    discountCodes: [{ id: 'discount' }], integrations: [{ key: 'SESSION_SECRET' }],
  };
  const forward = permissions.filterDashboardPayloadByTabs(payload, ['forward']);
  assert.equal(forward.seasons, payload.seasons);
  assert.equal(forward.assets, payload.assets);
  assert.equal(forward.guardrails, payload.guardrails);
  assert.equal(forward.discountCodes, payload.discountCodes);
  assert.deepEqual(forward.snapshots, []);
  assert.deepEqual(forward.campaigns, []);
  assert.deepEqual(forward.claudeSuggestions, []);
  assert.deepEqual(forward.checklists, []);
  assert.equal(payload.snapshots.length, 1);
  const past = permissions.filterDashboardPayloadByTabs(payload, ['past']);
  assert.equal(past.snapshots, payload.snapshots);
  assert.equal(past.campaigns, payload.campaigns);
  assert.deepEqual(past.assets, []);
});

test('integration metadata is limited to the authorized website and masks secrets', () => {
  const keys = ['SHOPIFY_STORE_DOMAIN_KSC', 'SHOPIFY_STORE_DOMAIN_TKC', 'SHOPIFY_ADMIN_TOKEN_KSC'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.SHOPIFY_STORE_DOMAIN_KSC = 'ksc-example.myshopify.com';
    process.env.SHOPIFY_STORE_DOMAIN_TKC = 'tkc-example.myshopify.com';
    process.env.SHOPIFY_ADMIN_TOKEN_KSC = 'do-not-expose';
    const ksc = envStatus.getIntegrationsStatus('KSC');
    assert.ok(ksc.some((row) => row.key === 'SHOPIFY_STORE_DOMAIN_KSC'));
    assert.ok(!ksc.some((row) => row.key === 'SHOPIFY_STORE_DOMAIN_TKC'));
    assert.ok(ksc.some((row) => row.key === 'SESSION_SECRET'));
    assert.ok(ksc.some((row) => row.key === 'SLACK_BOT_TOKEN'));
    assert.notEqual(ksc.find((row) => row.key === 'SHOPIFY_ADMIN_TOKEN_KSC').preview, 'do-not-expose');
    const all = envStatus.getIntegrationsStatus('ALL');
    assert.ok(all.some((row) => row.key === 'SHOPIFY_STORE_DOMAIN_TKC'));
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});


test('Slack saved-record notifications reject stale, invalid and future timestamps', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  assert.equal(slack.isRecentSavedRecordTimestamp('2026-12-18T11:56:00Z', now), true);
  assert.equal(slack.isRecentSavedRecordTimestamp('2026-12-18T11:54:59Z', now), false);
  assert.equal(slack.isRecentSavedRecordTimestamp('2026-12-18T12:00:31Z', now), false);
  assert.equal(slack.isRecentSavedRecordTimestamp('not-a-date', now), false);
  assert.equal(slack.isRecentSavedRecordTimestamp(null, now), false);
});


test('mobile guardrail requires approved desktop/mobile artwork, not merely a non-pending status', () => {
  const valid = {
    mobile_verified: true,
    approval_status: 'approved',
    asset_file_url: 'https://example.com/desktop.png',
    mobile_asset_file_url: 'https://example.com/mobile.png',
  };
  assert.equal(rules.mobileArtworkNeedsReview(valid), false);
  assert.equal(rules.mobileArtworkNeedsReview({ ...valid, approval_status: 'changes_requested' }), true);
  assert.equal(rules.mobileArtworkNeedsReview({ ...valid, approval_status: 'uploaded' }), true);
  assert.equal(rules.mobileArtworkNeedsReview({ ...valid, mobile_asset_file_url: '' }), true);
  assert.equal(rules.mobileArtworkNeedsReview({ ...valid, mobile_verified: false }), true);
});

test('direct and generated local Claude seeds are unapproved, unadopted demo placeholders', () => {
  const payload = seedData.createInitialSeedPayload();
  const collections = [seedData.SEED_CLAUDE_SUGGESTIONS, payload.claudeSuggestions];
  for (const suggestions of collections) {
    assert.ok(suggestions.length > 0);
    for (const suggestion of suggestions) {
      assert.equal(suggestion.prompt_approved_by_roxy, false);
      assert.equal(suggestion.prompt_approved_by, null);
      assert.equal(suggestion.prompt_approval_sha256, null);
      assert.equal(suggestion.adopted, false);
      assert.equal(suggestion.generation_mode, 'curated');
      assert.match(suggestion.suggestion_text, /^DEMO \/ CURATED PLANNING PLACEHOLDER/);
      assert.doesNotMatch(suggestion.suggestion_text, /DEMO \/ CURATED PLANNING PLACEHOLDER.*DEMO \/ CURATED PLANNING PLACEHOLDER/);
      assert.match(suggestion.rationale, /Demo seed only/);
      assert.doesNotMatch(JSON.stringify(suggestion), /Generated \$|attributed lift|measured result is recorded for this demo placeholder\.?$/i);
    }
  }
});

test('Teams reminder evidence uses only exact saved open season/scope/team rows', () => {
  const rows = [
    { id: 'match', season_id: 'season', store_scope: 'KSC', team: 'inventory', completed: false },
    { id: 'done', season_id: 'season', store_scope: 'KSC', team: 'inventory', completed: true },
    { id: 'other-season', season_id: 'other', store_scope: 'KSC', team: 'inventory', completed: false },
    { id: 'other-scope', season_id: 'season', store_scope: 'TKC', team: 'inventory', completed: false },
    { id: 'other-team', season_id: 'season', store_scope: 'KSC', team: 'web', completed: false },
    { id: 'unknown', season_id: 'season', team: 'inventory', completed: false },
  ];
  assert.deepEqual(
    slack.getOpenTeamChecklistItems(rows, 'season', 'KSC', 'inventory').map((row) => row.id),
    ['match']
  );
  assert.deepEqual(slack.getOpenTeamChecklistItems(rows, 'missing', 'KSC', 'inventory'), []);
});

test('Forward View excludes expired/completed seasons and keeps genuine future drafts', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  assert.equal(rules.isSeasonOpenForForwardView({
    end_at_pt: '2026-12-01T07:59:59Z', status: 'completed',
  }, now), false);
  assert.equal(rules.isSeasonOpenForForwardView({
    end_at_pt: '2026-12-26T07:59:59Z', status: 'in_progress',
  }, now), true);
  assert.equal(rules.isSeasonOpenForForwardView({
    end_at_pt: '2027-11-30T07:59:59Z', status: 'draft',
  }, now), true);
  assert.equal(rules.isSeasonOpenForForwardView({
    end_at_pt: '2027-11-30T07:59:59Z', status: 'completed',
  }, now), false);
  assert.equal(rules.isSeasonOpenForForwardView({
    end_at_pt: 'not-a-date', status: 'draft',
  }, now), false);
});

test('only the untouched legacy Lunar placeholder is normalized; real tasks are preserved', () => {
  const draft = { id: 'lunar', slug: 'lunar-year', status: 'draft' };
  const legacy = {
    season_id: 'lunar',
    item_label: 'Confirm Lunar Year dates, scope and year-round Active SKU list',
    sku_or_target: 'MANUAL-SKU-REQUIRED',
    comments: 'Proposed planner only. Select real Shopify variants and confirm stock; do not draft seasonal products.',
    completed: false,
  };
  const normalized = rules.normalizeLunarDraftChecklist(legacy, draft);
  assert.equal(normalized.item_label, rules.LUNAR_DRAFT_TASK_TITLE);
  assert.equal(normalized.sku_or_target, '');
  assert.equal(normalized.comments, rules.LUNAR_DRAFT_TASK_COMMENTS);
  assert.equal(normalized.completed, false);
  assert.equal(legacy.sku_or_target, 'MANUAL-SKU-REQUIRED', 'input must not be mutated');

  const realTask = { ...legacy, item_label: 'My actual manual task' };
  assert.equal(rules.normalizeLunarDraftChecklist(realTask, draft), realTask);
  assert.equal(rules.normalizeLunarDraftChecklist(legacy, { ...draft, status: 'approved' }), legacy);
  assert.equal(rules.normalizeLunarDraftChecklist(legacy, { ...draft, id: 'other' }), legacy);
});

test('Slack OTP update preserves the DM and replaces only the consumed PIN', async () => {
  const originalFetch = global.fetch;
  const originalToken = process.env.SLACK_BOT_TOKEN;
  const calls = [];
  try {
    process.env.SLACK_BOT_TOKEN = 'dummy-local-slack-token';
    global.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const initial = slack.buildSlackOtpMessage({ code: '123456', purpose: 'signin' });
    assert.match(initial, /123 456/);
    const result = await slack.markSlackOtpMessageUsed({
      slackChannel: 'D-LOCAL',
      slackMessageTs: '123.456',
      purpose: 'signin',
      email: 'person@example.com',
    });
    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://slack.com/api/chat.update');
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.channel, 'D-LOCAL');
    assert.equal(body.ts, '123.456');
    assert.match(body.text, /Your Seasonal Operations Hub sign-in code:/);
    assert.match(body.text, /This PIN has been used\./);
    assert.doesNotMatch(body.text, /123 456/);
    assert.doesNotMatch(body.text, /\b\d{6}\b/);

    const elevation = slack.buildUsedSlackOtpMessage({
      purpose: 'elevation', email: 'target@example.com',
    });
    assert.match(elevation, /target@example\.com/);
    assert.match(elevation, /This PIN has been used\./);
    assert.throws(() => slack.buildSlackOtpMessage({ code: '12' }), /6-digit/);
  } finally {
    global.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.SLACK_BOT_TOKEN;
    else process.env.SLACK_BOT_TOKEN = originalToken;
  }
});

test('read-only Shopify queries retry one retired-version fall-forward; mutations do not', async () => {
  const originalFetch = global.fetch;
  const originalVersion = process.env.SHOPIFY_API_VERSION;
  const calls = [];
  const config = {
    storeScope: 'KSC',
    domain: 'example.myshopify.com',
    directToken: 'dummy-local-token',
    apiVersion: '2025-10',
  };
  const payload = JSON.stringify({ data: { products: { nodes: [] } } });
  try {
    global.fetch = async (url) => {
      calls.push(String(url));
      const servedVersion = calls.length === 1 ? '2026-01' : '2026-01';
      return new Response(payload, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-API-Version': servedVersion,
        },
      });
    };
    const result = await shopifyAdmin.runShopifyGraphql(
      config,
      'query ReadProducts { products(first: 1) { nodes { id } } }',
      {},
      { allowVersionFallback: true }
    );
    assert.equal(result.ok, true);
    assert.equal(calls.length, 2);
    assert.match(calls[0], /\/admin\/api\/2025-10\/graphql\.json$/);
    assert.match(calls[1], /\/admin\/api\/2026-01\/graphql\.json$/);
    assert.equal(result.apiVersion, '2026-01');
    assert.equal(result.requestedApiVersion, '2025-10');
    assert.match(result.versionWarning, /2026-10/);

    calls.length = 0;
    const noRetry = await shopifyAdmin.runShopifyGraphql(
      config,
      'mutation ShouldNotRetry { __typename }',
      {},
      { allowVersionFallback: true }
    );
    assert.equal(noRetry.ok, false);
    assert.equal(calls.length, 1);
    assert.match(noRetry.error, /responded with API version 2026-01/);

    process.env.SHOPIFY_API_VERSION = '   ';
    assert.equal(integrations.resolveShopifyConfig('KSC').apiVersion, '2026-10');
    process.env.SHOPIFY_API_VERSION = '2025-10';
    assert.equal(integrations.resolveShopifyConfig('KSC').apiVersion, '2025-10');
  } finally {
    global.fetch = originalFetch;
    if (originalVersion === undefined) delete process.env.SHOPIFY_API_VERSION;
    else process.env.SHOPIFY_API_VERSION = originalVersion;
  }
});
