import http from 'node:http';
import crypto from 'node:crypto';

// Local-only PostgREST stub for route authorization tests. It never persists or
// forwards data and must not be used as a production Supabase replacement.
const port = Number(process.env.KSC_MOCK_SUPABASE_PORT || 4010);
const allTabs = ['past', 'forward', 'claude', 'teams', 'user_access'];
const adminPermissions = {
  manage_user_access: true,
  approve_assets: true,
  approve_claude_prompts: true,
  sync_integrations: true,
  send_slack_alerts: true,
  edit_guardrails: true,
};
const viewerPermissions = {
  manage_user_access: false,
  approve_assets: false,
  approve_claude_prompts: false,
  sync_integrations: false,
  send_slack_alerts: false,
  edit_guardrails: false,
};
let idCounter = 1;
const user = (email, role, scope, tabs, permissions, extra = {}) => ({
  id: `00000000-0000-4000-8000-${String(idCounter++).padStart(12, '0')}`,
  email,
  full_name: email.split('@')[0],
  slack_user_id: null,
  avatar_url: null,
  role,
  store_scope: scope,
  allowed_tabs: tabs,
  permissions_json: permissions,
  is_active: true,
  created_by: 'route-test',
  updated_by: 'route-test',
  created_at: '2026-12-18T00:00:00Z',
  updated_at: '2026-12-18T00:00:00Z',
  ...extra,
});

const legacyAliasPermissions = Object.fromEntries(
  Object.entries(viewerPermissions).filter(([key]) => key !== 'manage_user_access')
);

const users = [
  user('scoped-admin@example.com', 'admin', 'KSC', allTabs, adminPermissions, { slack_user_id: 'U-KSC-ADMIN' }),
  user('global-admin@example.com', 'admin', 'ALL', allTabs, adminPermissions),
  user('page-admin@example.com', 'admin', 'KSC', ['user_access'], adminPermissions),
  user('global-page-admin@example.com', 'admin', 'ALL', ['user_access'], adminPermissions),
  user('tkc-admin@example.com', 'admin', 'TKC', allTabs, adminPermissions),
  user('viewer@example.com', 'viewer', 'KSC', ['past'], viewerPermissions),
  user('forward-viewer@example.com', 'viewer', 'KSC', ['forward'], viewerPermissions),
  user('teams-viewer@example.com', 'viewer', 'KSC', ['teams'], viewerPermissions),
  user('claude-viewer@example.com', 'viewer', 'KSC', ['claude'], viewerPermissions),
  user('claude-editor@example.com', 'viewer', 'KSC', ['claude'], { ...viewerPermissions, edit_guardrails: true }),
  user('claude-approver@example.com', 'viewer', 'KSC', ['claude'], { ...viewerPermissions, approve_claude_prompts: true }),
  user('sync-no-past@example.com', 'viewer', 'KSC', ['forward'], { ...viewerPermissions, sync_integrations: true, edit_guardrails: true }),
  user('no-tabs@example.com', 'viewer', 'KSC', [], viewerPermissions),
  user('inactive@example.com', 'viewer', 'KSC', ['past'], viewerPermissions, { is_active: false }),
  user('tkc-viewer@example.com', 'viewer', 'TKC', ['past'], viewerPermissions),
  user('dormant@example.com', 'viewer', 'KSC', ['past', 'forward'], { ...viewerPermissions, manage_user_access: true }),
  user('alias-admin@example.com', 'marketing_lead', 'KSC', ['user_access'], { ...legacyAliasPermissions, can_manage_users: true }),
];

const scopes = ['KSC', 'Jellyland', 'TKC'];
const seasons = [
  ...scopes.map((scope, index) => ({
    id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name: 'Pink Friday',
    slug: 'pink-friday',
    year: 2026,
    store_scope: scope,
    start_at_pt: '2026-11-27T08:00:00Z',
    end_at_pt: '2026-12-01T07:59:59Z',
    status: 'completed',
    notes: `${scope}-ONLY-SEASON-FIXTURE`,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  })),
  {
    id: '10000000-0000-4000-8000-000000000004',
    name: 'Lunar Year',
    slug: 'lunar-year',
    year: 2027,
    store_scope: 'KSC',
    start_at_pt: '2027-02-06T08:00:00Z',
    end_at_pt: '2027-02-21T07:59:59Z',
    status: 'draft',
    notes: 'KSC-LUNAR-DRAFT-FIXTURE',
    created_at: '2026-12-18T00:00:00Z',
    updated_at: '2026-12-18T00:00:00Z',
  },
];
const rowsFor = (table, scope) => {
  const season = seasons.find((row) => row.store_scope === scope && row.slug === 'pink-friday');
  const lunarSeason = seasons.find((row) => row.store_scope === scope && row.slug === 'lunar-year');
  const base = { id: `${table}-${scope}`, season_id: season.id, store_scope: scope };
  switch (table) {
    case 'season_past_snapshots':
      return [{ ...base, season_slug: 'pink-friday', year: 2026, window_start_pt: season.start_at_pt, window_end_pt: season.end_at_pt, total_sales: 100, data_source: 'live', currency_code: 'USD', post_season_retrospective: `${scope}-ONLY-SNAPSHOT-FIXTURE` }];
    case 'season_campaigns':
      return [{ ...base, season_slug: 'pink-friday', year: 2026, channel: 'email', external_campaign_id: `campaign-${scope}`, title: `${scope} campaign`, data_source: 'live', sent_at_pt: season.start_at_pt }];
    case 'season_assets_tasks':
      return [{ ...base, asset_type: 'desktop_banner', title: `${scope} asset`, approval_status: 'pending', asset_file_url: '', mobile_asset_file_url: '', mobile_verified: false, version: 1 }];
    case 'season_guardrail_checks':
      return [{ ...base, check_type: 'mobile_banner_wiring', status: 'warning', details: `${scope} guardrail`, verified_at: null }];
    case 'claude_suggestions':
      return [{
        ...base,
        suggestion_type: 'send_time',
        prompt_version: 'v1',
        system_prompt_text: 'Local fixture',
        prompt_approved_by_roxy: scope === 'KSC',
        prompt_approved_by: scope === 'KSC' ? 'scoped-admin@example.com' : null,
        prompt_approved_at: scope === 'KSC' ? '2026-12-18T00:00:00Z' : null,
        prompt_approval_sha256: scope === 'KSC'
          ? crypto.createHash('sha256').update('Local fixture', 'utf8').digest('hex')
          : null,
        suggestion_text: `${scope} suggestion`,
        rationale: 'Fixture',
        adopted: false,
        next_year_actual_result: '',
        generation_mode: 'curated',
      }];
    case 'season_team_checklists':
      return [
        { ...base, team: 'inventory', item_label: `${scope} checklist`, sku_or_target: 'LOCAL-FIXTURE', completed: false, verified_by: null },
        ...(lunarSeason ? [{
          ...base,
          id: `season_team_checklists-${scope}-LUNAR`,
          season_id: lunarSeason.id,
          team: 'inventory',
          item_label: 'Confirm Lunar Year dates, scope and year-round Active SKU list',
          sku_or_target: 'MANUAL-SKU-REQUIRED',
          comments: 'Proposed planner only. Select real Shopify variants and confirm stock; do not draft seasonal products.',
          target_status: 'active',
          task_type: 'sku_status',
          completed: false,
          verified_by: null,
        }] : []),
      ];
    case 'season_discount_codes':
      return [{ ...base, code: `CODE-${scope}`, discount_type: 'manual', value_label: 'Fixture', starts_at_pt: season.start_at_pt, ends_at_pt: season.end_at_pt }];
    default:
      return [];
  }
};

let requests = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  if (url.pathname === '/__reset' && req.method === 'POST') {
    requests = [];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }
  if (url.pathname === '/__requests') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(requests));
    return;
  }
  let requestBody = null;
  if (req.method === 'PATCH' || req.method === 'POST' || req.method === 'DELETE') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    try { requestBody = text ? JSON.parse(text) : null; } catch { requestBody = text; }
  }
  const entry = {
    method: req.method,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams.entries()),
    ...(requestBody !== null ? { body: requestBody } : {}),
  };
  requests.push(entry);
  console.log(JSON.stringify(entry));
  res.setHeader('Content-Type', 'application/json');

  if (!url.pathname.startsWith('/rest/v1/')) {
    res.writeHead(404);
    res.end(JSON.stringify({ message: 'Not found' }));
    return;
  }
  const table = url.pathname.slice('/rest/v1/'.length);
  let rows;
  if (table === 'seasonal_app_users') {
    rows = users.filter((row) => {
      for (const field of ['email', 'id', 'store_scope', 'is_active']) {
        const filter = url.searchParams.get(field);
        if (!filter?.startsWith('eq.')) continue;
        const expected = filter.slice(3);
        const actual = field === 'is_active' ? String(row[field]) : String(row[field] ?? '');
        if (actual.toLowerCase() !== expected.toLowerCase()) return false;
      }
      return true;
    });
  } else if (table === 'seasons') {
    const scope = url.searchParams.get('store_scope')?.slice(3);
    rows = seasons.filter((row) => !scope || row.store_scope === scope);
  } else {
    const seasonFilter = url.searchParams.get('season_id') || '';
    const seasonScope = seasons.find((row) => seasonFilter.includes(row.id))?.store_scope;
    const scope = url.searchParams.get('store_scope')?.slice(3) || seasonScope || 'KSC';
    rows = rowsFor(table, scope);
  }
  if (req.method === 'PATCH' || req.method === 'POST') {
    const current = rows[0] || {};
    const representation = {
      ...current,
      ...(requestBody && typeof requestBody === 'object' ? requestBody : {}),
      ...(req.method === 'POST' && !requestBody?.id ? { id: `mutation-${requests.length}` } : {}),
    };
    res.writeHead(req.method === 'POST' ? 201 : 200);
    res.end(JSON.stringify(representation));
    return;
  }
  res.writeHead(200);
  res.end(JSON.stringify(rows));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`LOCAL ONLY mock PostgREST listening on ${port}`);
});
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
