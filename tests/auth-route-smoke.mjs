import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const base = process.env.KSC_TEST_BASE_URL || 'http://127.0.0.1:3001';
const mockBase = process.env.KSC_MOCK_SUPABASE_URL || 'http://127.0.0.1:4010';
const secret = process.env.KSC_TEST_SESSION_SECRET || 'auth-route-test-secret-with-32-characters';
const allTabs = ['past', 'forward', 'claude', 'teams', 'user_access'];
const kscSeasonId = '10000000-0000-4000-8000-000000000001';

function sessionToken(email, claims = {}) {
  const payload = {
    role: 'viewer',
    name: 'Route Test',
    email,
    avatar: null,
    store_scope: 'KSC',
    allowed_tabs: ['past'],
    permissions: {},
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...claims,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(encoded, 'utf8').digest('base64url');
  return `${encoded}.${signature}`;
}

async function request(path, { email, claims, method = 'GET', body, bearer = false, token } = {}) {
  const session = token || (email ? sessionToken(email, claims) : null);
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(session ? bearer ? { Authorization: `Bearer ${session}` } : { Cookie: `seasonal_session=${session}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: response.status, json, text };
}

function expectStatus(result, status, label) {
  assert.equal(result.status, status, `${label}: ${result.text.slice(0, 1000)}`);
  console.log(`OK ${label} [${status}]`);
  return result;
}

async function resetMock() {
  const response = await fetch(`${mockBase}/__reset`, { method: 'POST' });
  assert.equal(response.status, 200);
}
async function mockRequests() {
  const response = await fetch(`${mockBase}/__requests`, { cache: 'no-store' });
  return response.json();
}

// Authentication is really enabled: the local service-role dummy disables bypass.
expectStatus(await request('/api/dashboard?storeScope=KSC'), 401, 'anonymous request is rejected');
expectStatus(await request('/api/dashboard?storeScope=KSC', { token: secret, bearer: true }), 401, 'session secret is not a bearer token');
expectStatus(await request('/api/dashboard?storeScope=KSC', { email: 'inactive@example.com' }), 401, 'inactive database user is rejected');
expectStatus(await request('/api/dashboard?storeScope=KSC', { email: 'viewer@example.com', token: `${sessionToken('viewer@example.com')}x` }), 401, 'bad session signature is rejected');

// Token claims are deliberately forged as global admin; current DB rows must win.
const forgedAdminClaims = {
  role: 'admin', store_scope: 'ALL', allowed_tabs: allTabs,
  permissions: { manage_user_access: true, sync_integrations: true, edit_guardrails: true },
};
const viewerDashboard = expectStatus(await request('/api/dashboard?storeScope=KSC', {
  email: 'viewer@example.com', claims: forgedAdminClaims, bearer: true,
}), 200, 'signed viewer session resolves current DB role/scope/tabs').json;
assert.equal(viewerDashboard.activeScope, 'KSC');
assert.equal(viewerDashboard.snapshots.length, 1);
assert.equal(viewerDashboard.campaigns.length, 1);
assert.deepEqual(viewerDashboard.assets, []);
assert.deepEqual(viewerDashboard.claudeSuggestions, []);
assert.deepEqual(viewerDashboard.checklists, []);
assert.ok(!viewerDashboard.integrations.some((row) => row.key.endsWith('_TKC')));
const viewerAll = expectStatus(await request('/api/dashboard?all=true', {
  email: 'viewer@example.com', claims: forgedAdminClaims,
}), 200, 'viewer all-brands request remains scoped').json;
assert.deepEqual(Object.keys(viewerAll.brands), ['KSC']);

const forwardDashboard = expectStatus(await request('/api/dashboard?storeScope=KSC', {
  email: 'forward-viewer@example.com', claims: forgedAdminClaims,
}), 200, 'Forward-only payload filtering').json;
assert.equal(forwardDashboard.assets.length, 1);
assert.deepEqual(forwardDashboard.snapshots, []);
assert.deepEqual(forwardDashboard.campaigns, []);
assert.deepEqual(forwardDashboard.checklists, []);

const scopedAll = expectStatus(await request('/api/dashboard?all=true', {
  email: 'scoped-admin@example.com',
}), 200, 'scoped admin all-brands request').json;
assert.deepEqual(Object.keys(scopedAll.brands), ['KSC']);
assert.ok(!scopedAll.integrations.some((row) => row.key.endsWith('_TKC')));
expectStatus(await request('/api/dashboard?storeScope=TKC', {
  email: 'scoped-admin@example.com', claims: forgedAdminClaims,
}), 403, 'scoped admin cannot read TKC even with forged ALL token claims');
expectStatus(await request('/api/dashboard?storeScope=KSC', {
  email: 'tkc-admin@example.com',
}), 403, 'TKC admin cannot read KSC');
const tkcDashboard = expectStatus(await request('/api/dashboard?storeScope=TKC', {
  email: 'tkc-admin@example.com',
}), 200, 'TKC admin reads own scope').json;
assert.equal(tkcDashboard.activeScope, 'TKC');
assert.ok(!tkcDashboard.integrations.some((row) => row.key.endsWith('_KSC')));

// Exercise the actual server-rendered initial page, not just the dashboard API.
await resetMock();
const scopedPage = expectStatus(await request('/', { email: 'page-admin@example.com' }), 200, 'scoped admin initial HTML');
assert.match(scopedPage.text, /KSC-ONLY-SEASON-FIXTURE/);
assert.doesNotMatch(scopedPage.text, /TKC-ONLY-SEASON-FIXTURE/);
assert.doesNotMatch(scopedPage.text, /Jellyland-ONLY-SEASON-FIXTURE/);
const scopedPageRequests = await mockRequests();
const scopedSeasonQueries = scopedPageRequests.filter((row) => row.path === '/rest/v1/seasons');
assert.ok(scopedSeasonQueries.length > 0);
assert.ok(scopedSeasonQueries.every((row) => row.query.store_scope === 'eq.KSC'));
const globalPage = expectStatus(await request('/', { email: 'global-page-admin@example.com' }), 200, 'global admin initial HTML');
assert.match(globalPage.text, /KSC-ONLY-SEASON-FIXTURE/);
assert.match(globalPage.text, /TKC-ONLY-SEASON-FIXTURE/);
assert.match(globalPage.text, /Jellyland-ONLY-SEASON-FIXTURE/);
const noTabsPage = expectStatus(await request('/', { email: 'no-tabs@example.com' }), 200, 'no-tabs session gets an explicit no-access page');
assert.match(noTabsPage.text, /No dashboard tabs are assigned/);

// User administration is scoped at query time and sensitive after-state changes need OTP.
await resetMock();
const scopedUsers = expectStatus(await request('/api/users', {
  email: 'scoped-admin@example.com',
}), 200, 'scoped admin user list').json;
assert.ok(scopedUsers.data.length > 0);
assert.ok(scopedUsers.data.every((row) => row.store_scope === 'KSC'));
const userListRequests = await mockRequests();
assert.ok(userListRequests.some((row) =>
  row.path === '/rest/v1/seasonal_app_users' && row.query.store_scope === 'eq.KSC'
));
const globalUsers = expectStatus(await request('/api/users', {
  email: 'global-admin@example.com',
}), 200, 'global admin user list').json;
assert.ok(globalUsers.data.some((row) => row.store_scope === 'TKC'));
expectStatus(await request('/api/users', { email: 'alias-admin@example.com' }), 200, 'legacy manage permission alias remains readable with User Access tab');

const aliasGrant = expectStatus(await request('/api/users', {
  email: 'scoped-admin@example.com', method: 'POST',
  body: {
    email: 'new-alias@example.com', full_name: 'New Alias', role: 'viewer', store_scope: 'KSC',
    allowed_tabs: ['past', 'user_access'], permissions: { can_manage_users: true },
  },
}), 428, 'alias grant requires elevation OTP');
assert.equal(aliasGrant.json.requires_double_verification, true);
const twoStepGrant = expectStatus(await request('/api/users', {
  email: 'scoped-admin@example.com', method: 'POST',
  body: {
    email: 'dormant@example.com', full_name: 'Dormant', role: 'viewer', store_scope: 'KSC',
    allowed_tabs: ['past', 'forward', 'user_access'],
  },
}), 428, 'adding User Access tab to dormant permission requires elevation OTP');
assert.equal(twoStepGrant.json.requires_double_verification, true);
expectStatus(await request('/api/users', {
  email: 'scoped-admin@example.com', method: 'POST',
  body: {
    email: 'tkc-viewer@example.com', full_name: 'Outside Scope', role: 'viewer', store_scope: 'TKC',
    allowed_tabs: ['past'], permissions: {},
  },
}), 403, 'scoped admin cannot mutate an out-of-scope user');

// Read-only tab access does not authorize mutations, and sync needs Past + permission.
expectStatus(await request('/api/assets', {
  email: 'forward-viewer@example.com', method: 'POST',
  body: { season_id: kscSeasonId, storeScope: 'KSC', asset_type: 'desktop_banner', title: 'Forbidden' },
}), 403, 'read-only Forward user cannot create assets');
expectStatus(await request('/api/checklists', {
  email: 'teams-viewer@example.com', method: 'POST',
  body: {
    season_id: kscSeasonId, store_scope: 'KSC', team: 'inventory',
    item_label: 'Forbidden', sku_or_target: 'FORBIDDEN',
  },
}), 403, 'read-only Teams user cannot create checklists');
expectStatus(await request('/api/claude/suggest', {
  email: 'claude-viewer@example.com', method: 'POST',
  body: {
    seasonId: kscSeasonId, storeScope: 'KSC', suggestionType: 'send_time',
    systemPromptText: 'Forbidden', promptApprovedByRoxy: true,
  },
}), 403, 'read-only Claude user cannot approve/generate');

// Claude field-level authorization: plan editing never inherits prompt governance,
// and a valid stored approval never lends generation permission to another user.
await resetMock();
const claudeSuggestionId = 'claude_suggestions-KSC';
expectStatus(await request('/api/claude/suggest', {
  email: 'claude-editor@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', system_prompt_text: 'Forbidden prompt edit' },
}), 403, 'Claude edit-only user cannot change prompt text');
expectStatus(await request('/api/claude/suggest', {
  email: 'claude-editor@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', prompt_version: 'forged-version' },
}), 403, 'Claude edit-only user cannot change prompt version');
expectStatus(await request('/api/claude/suggest', {
  email: 'claude-editor@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', prompt_approved_by_roxy: true },
}), 403, 'Claude edit-only user cannot grant prompt approval');
expectStatus(await request('/api/claude/suggest', {
  email: 'claude-editor@example.com', method: 'PATCH',
  body: {
    id: claudeSuggestionId, storeScope: 'KSC', adopted: true,
    system_prompt_text: 'Mixed-field escalation',
  },
}), 403, 'Claude mixed-field patch requires both permissions');
expectStatus(await request('/api/claude/suggest', {
  email: 'claude-approver@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', adopted: true },
}), 403, 'Claude approver cannot change adoption without plan permission');
expectStatus(await request('/api/claude/suggest', {
  email: 'claude-approver@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', next_year_actual_result: 'Forbidden' },
}), 403, 'Claude approver cannot change actual results without plan permission');
expectStatus(await request('/api/claude/suggest', {
  email: 'claude-editor@example.com', method: 'POST',
  body: {
    suggestionId: claudeSuggestionId, seasonId: kscSeasonId, storeScope: 'KSC',
    suggestionType: 'send_time',
  },
}), 403, 'valid stored approval does not lend generation permission to edit-only user');
let claudeMutations = (await mockRequests()).filter((row) =>
  row.path === '/rest/v1/claude_suggestions' && row.method !== 'GET'
);
assert.deepEqual(claudeMutations, [], 'forbidden Claude requests must not reach PostgREST mutations');

const adopted = expectStatus(await request('/api/claude/suggest', {
  email: 'claude-editor@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', adopted: true },
}), 200, 'Claude edit-only user can change adoption').json;
assert.equal(adopted.suggestion.adopted, true);
const actualResult = expectStatus(await request('/api/claude/suggest', {
  email: 'claude-editor@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', next_year_actual_result: 'Manually reviewed result' },
}), 200, 'Claude edit-only user can save actual-result notes').json;
assert.equal(actualResult.suggestion.next_year_actual_result, 'Manually reviewed result');
const revoked = expectStatus(await request('/api/claude/suggest', {
  email: 'claude-approver@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', prompt_approved_by_roxy: false },
}), 200, 'Claude approver can revoke prompt approval').json;
assert.equal(revoked.suggestion.prompt_approved_by_roxy, false);
const regenerated = expectStatus(await request('/api/claude/suggest', {
  email: 'scoped-admin@example.com', method: 'POST',
  body: {
    suggestionId: claudeSuggestionId, seasonId: kscSeasonId, storeScope: 'KSC',
    suggestionType: 'send_time',
  },
}), 200, 'authorized approver can use a valid stored prompt approval').json;
assert.equal(regenerated.mode, 'curated-hold-playbook');
assert.equal(regenerated.suggestion.prompt_approved_by, 'scoped-admin@example.com');
expectStatus(await request('/api/claude/suggest', {
  email: 'scoped-admin@example.com', method: 'PATCH',
  body: { id: claudeSuggestionId, storeScope: 'KSC', generation_mode: 'live' },
}), 400, 'Claude rejects unsupported client mutation fields');
claudeMutations = (await mockRequests()).filter((row) =>
  row.path === '/rest/v1/claude_suggestions' && row.method !== 'GET'
);
assert.equal(claudeMutations.length, 4, 'only the four authorized Claude mutations should reach PostgREST');
for (const connector of ['shopify', 'omnisend']) {
  expectStatus(await request(`/api/${connector}/sync`, {
    email: 'sync-no-past@example.com', method: 'POST',
    body: { storeScope: 'KSC', seasonSlug: 'pink-friday', year: 2026 },
  }), 403, `${connector} sync requires Past tab`);
  expectStatus(await request(`/api/${connector}/sync`, {
    email: 'viewer@example.com', claims: forgedAdminClaims, method: 'POST',
    body: { storeScope: 'KSC', seasonSlug: 'pink-friday', year: 2026 },
  }), 403, `${connector} sync ignores forged token permission`);
}

expectStatus(await request('/api/slack/notify', {
  email: 'teams-viewer@example.com', method: 'POST',
  body: {
    eventType: 'team_checklist_reminder', seasonId: kscSeasonId,
    storeScope: 'KSC', team: 'inventory', openCount: 999, details: 'Forged evidence',
  },
}), 403, 'read-only Teams user cannot send checklist reminders');
const zeroOpenReminder = expectStatus(await request('/api/slack/notify', {
  email: 'scoped-admin@example.com', method: 'POST',
  body: {
    eventType: 'team_checklist_reminder', seasonId: kscSeasonId,
    storeScope: 'KSC', team: 'web', openCount: 999, details: 'Forged evidence',
  },
}), 409, 'zero-open Teams reminder rejects forged browser counts');
assert.match(zeroOpenReminder.json.error, /No open saved checklist items match this exact season, website, and team/);
const openReminderControl = expectStatus(await request('/api/slack/notify', {
  email: 'scoped-admin@example.com', method: 'POST',
  body: {
    eventType: 'team_checklist_reminder', seasonId: kscSeasonId,
    storeScope: 'KSC', team: 'inventory', openCount: 0, details: 'Forged evidence',
  },
}), 400, 'open Teams reminder control reaches saved-evidence/configured check');
assert.match(openReminderControl.json.error, /SEASONAL_SLACK_BOT_TOKEN or SLACK_CHANNEL_ID is not configured/);

const scopedDirectory = expectStatus(await request('/api/users/slack-directory', {
  email: 'scoped-admin@example.com',
}), 200, 'scoped Slack directory response').json;
assert.equal(scopedDirectory.directoryScope, 'assigned-users-only');
const globalDirectory = expectStatus(await request('/api/users/slack-directory', {
  email: 'global-admin@example.com',
}), 200, 'global Slack directory response').json;
assert.equal(globalDirectory.directoryScope, 'workspace');
expectStatus(await request('/api/slack/notify?storeScope=TKC', {
  email: 'scoped-admin@example.com',
}), 403, 'Slack status remains website scoped');

console.log('ALL SIGNED-SESSION AUTH/ROUTE ASSERTIONS PASSED');
