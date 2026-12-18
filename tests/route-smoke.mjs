import assert from 'node:assert/strict';

const base = process.env.KSC_TEST_BASE_URL || 'http://127.0.0.1:3000';
const suffix = `${Date.now()}`;
const request = async (path, { method = 'GET', body, headers = {} } = {}) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(60_000),
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, json };
};
const expect = (actual, status, label) => {
  assert.equal(actual.status, status, `${label}: ${JSON.stringify(actual.json)}`);
  console.log(`OK ${label} [${status}]`);
  return actual.json;
};

const all = expect(await request('/api/dashboard?all=true'), 200, 'dashboard all scopes');
assert.deepEqual(Object.keys(all.brands).sort(), ['Jellyland', 'TKC', 'KSC'].sort());
assert.ok(Array.isArray(all.integrations) && all.integrations.length > 0);
const single = expect(await request('/api/dashboard?storeScope=KSC'), 200, 'dashboard single scope metadata');
assert.ok(Array.isArray(single.integrations) && single.integrations.length > 0);
assert.equal(single.activeScope, 'KSC');
assert.ok(single.seasons.every((row) => row.store_scope === 'KSC'));
assert.ok(single.campaigns.every((row) => row.store_scope === 'KSC'));
const season = single.seasons.find((row) => row.slug === 'pink-friday' && row.year === 2026);
assert.ok(season, 'Pink Friday 2026 fixture is required');

const unauthorized = await request('/api/dashboard?all=true', {
  headers: { Authorization: 'Bearer local-route-test-session-secret' },
});
expect(unauthorized, 401, 'session secret is not a bearer admin backdoor');

for (const connector of ['shopify', 'omnisend']) {
  expect(await request(`/api/${connector}/sync?storeScope=KSC`), 200, `${connector} status storeScope key`);
  expect(await request(`/api/${connector}/sync?brand=KSC`), 400, `${connector} rejects legacy status key`);
  for (const year of [undefined, null, '', 0, 2026.5]) {
    const body = { storeScope: 'KSC', seasonSlug: 'pink-friday' };
    if (year !== undefined) body.year = year;
    const result = await request(`/api/${connector}/sync`, { method: 'POST', body });
    expect(result, 400, `${connector} rejects ${String(year)} year`);
    assert.match(result.json.error, /integer year/);
  }
}

const manual = expect(await request('/api/checklists', {
  method: 'POST',
  body: {
    season_id: season.id, store_scope: 'KSC', team: 'inventory',
    item_label: `Route manual ${suffix}`, sku_or_target: 'MANUAL-ROUTE-TEST',
    target_status: 'no_change', current_price: null, requested_price: null, stock_level: null,
    product_id: 'stale-product', variant_id: null,
    product_title: 'Stale product', variant_title: 'Stale variant',
  },
}), 201, 'checklist accepts nullable prices and clears manual associations');
assert.equal(manual.item.current_price, null);
assert.equal(manual.item.requested_price, null);
assert.equal(manual.item.product_id, null);
assert.equal(manual.item.product_title, null);

const linked = expect(await request('/api/checklists', {
  method: 'POST',
  body: {
    season_id: season.id, store_scope: 'KSC', team: 'inventory',
    item_label: `Route linked ${suffix}`, sku_or_target: 'SHOPIFY-SKU',
    product_id: 'product-1', variant_id: 'variant-1',
    product_title: 'Product', variant_title: 'Variant',
  },
}), 201, 'checklist saves complete variant association');
assert.equal(linked.item.variant_id, 'variant-1');
const cleared = expect(await request('/api/checklists', {
  method: 'PATCH',
  body: { id: linked.item.id, store_scope: 'KSC', sku_or_target: 'MANUAL-CHANGED' },
}), 200, 'manual SKU edit atomically clears variant association');
assert.equal(cleared.item.variant_id, null);
assert.equal(cleared.item.product_id, null);
assert.equal(cleared.item.product_title, null);
const completed = expect(await request('/api/checklists', {
  method: 'PATCH', body: { id: manual.item.id, store_scope: 'KSC', completed: true },
}), 200, 'checklist completion uses session identity');
assert.equal(completed.item.verified_by, 'Local Demo Preview');
expect(await request('/api/checklists', {
  method: 'POST',
  body: {
    season_id: season.id, store_scope: 'KSC', team: 'inventory',
    item_label: `Bad price ${suffix}`, sku_or_target: 'BAD-PRICE', current_price: 'not-a-number',
  },
}), 400, 'checklist rejects invalid price');

const asset = expect(await request('/api/assets', {
  method: 'POST',
  body: {
    season_id: season.id, storeScope: 'KSC', asset_type: 'desktop_banner',
    title: `Route artwork ${suffix}`,
  },
}), 201, 'asset planning task creation');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZrXsAAAAASUVORK5CYII=';
expect(await request('/api/assets', {
  method: 'PATCH',
  body: {
    id: asset.asset.id, storeScope: 'KSC', action: 'upload',
    asset_file_url: 'data:image/png;base64,SGVsbG8=', mobile_asset_file_url: 'data:image/png;base64,SGVsbG8=',
    mobile_verified: true, version: 1,
  },
}), 400, 'artwork rejects bytes that do not match PNG signature');
expect(await request('/api/assets', {
  method: 'PATCH',
  body: {
    id: asset.asset.id, storeScope: 'KSC', action: 'upload',
    asset_file_url: png, mobile_asset_file_url: png, mobile_verified: false, version: 1,
  },
}), 400, 'artwork requires fresh mobile attestation');
const uploaded = expect(await request('/api/assets', {
  method: 'PATCH',
  body: {
    id: asset.asset.id, storeScope: 'KSC', action: 'upload',
    asset_file_url: png, mobile_asset_file_url: png, mobile_verified: true, version: 2,
  },
}), 200, 'valid artwork and attestation upload');
assert.equal(uploaded.asset.mobile_verified, true);
expect(await request('/api/assets', {
  method: 'PATCH',
  body: {
    id: asset.asset.id, storeScope: 'KSC', action: 'upload',
    asset_file_url: png, mobile_asset_file_url: png, mobile_verified: true, version: 2,
  },
}), 409, 'artwork rejects reused version after a successful upload');
const approved = expect(await request('/api/assets', {
  method: 'PATCH', body: { id: asset.asset.id, storeScope: 'KSC', action: 'approve' },
}), 200, 'artwork approval after mobile attestation');
assert.equal(approved.asset.approved_by, 'Local Demo Preview');
expect(await request('/api/assets', {
  method: 'PATCH', body: { id: asset.asset.id, storeScope: 'KSC', action: 'verify_live' },
}), 400, 'live verification requires explicit attestation');
const verified = expect(await request('/api/assets', {
  method: 'PATCH',
  body: {
    id: asset.asset.id, storeScope: 'KSC', action: 'verify_live',
    live_attestation: 'confirmed-incognito-desktop-mobile',
  },
}), 200, 'version-bound live attestation');
assert.equal(verified.asset.live_verified_version, 2);

// Unconfigured Slack is expected only after saved-record validation succeeds.
expect(await request('/api/slack/notify', {
  method: 'POST',
  body: {
    eventType: 'verify_live', seasonId: season.id, assetId: asset.asset.id, storeScope: 'KSC',
    timestamp: '2000-01-01T00:00:00Z', details: 'client forgery attempt',
  },
}), 400, 'Slack saved-attestation validation precedes unconfigured response');
expect(await request('/api/slack/notify', {
  method: 'POST',
  body: { eventType: 'approve', seasonId: season.id, assetId: asset.asset.id, storeScope: 'KSC' },
}), 400, 'Slack saved-approval validation precedes unconfigured response');
expect(await request('/api/slack/notify', {
  method: 'POST',
  body: {
    eventType: 'team_checklist_reminder', seasonId: season.id, storeScope: 'KSC',
    team: 'inventory', openCount: 999, details: 'Client-forged evidence',
  },
}), 400, 'Teams reminder uses saved evidence before unconfigured response');

const lunar = single.seasons.find((row) => row.slug === 'lunar-year' && row.status === 'draft');
assert.ok(lunar, 'draft Lunar fixture is required');
const lunarAsset = expect(await request('/api/assets', {
  method: 'POST',
  body: {
    season_id: lunar.id, storeScope: 'KSC', asset_type: 'desktop_banner',
    title: `Proposed Lunar route ${suffix}`,
  },
}), 201, 'proposed Lunar manual planning remains available');
expect(await request('/api/assets', {
  method: 'PATCH', body: { id: lunarAsset.asset.id, storeScope: 'KSC', action: 'approve' },
}), 409, 'proposed Lunar approval guard');
expect(await request('/api/slack/notify', {
  method: 'POST',
  body: {
    eventType: 'approve', seasonId: lunar.id, assetId: lunarAsset.asset.id, storeScope: 'KSC',
  },
}), 409, 'proposed Lunar Slack approval guard');
expect(await request('/api/guardrails', {
  method: 'POST', body: { seasonId: lunar.id, storeScope: 'KSC' },
}), 409, 'proposed Lunar guardrail mutation guard');

const prompt = `Route governance prompt ${suffix}: use only verified live data.`;
const curated = expect(await request('/api/claude/suggest', {
  method: 'POST',
  body: {
    seasonId: season.id, storeScope: 'KSC', suggestionType: 'send_time',
    systemPromptText: prompt, promptApprovedByRoxy: true,
  },
}), 200, 'local curated generation records verified preview identity');
assert.equal(curated.mode, 'curated-hold-playbook');
assert.equal(curated.suggestion.prompt_approved_by, 'local-demo-preview');
const adoptedSuggestion = expect(await request('/api/claude/suggest', {
  method: 'PATCH',
  body: { id: curated.suggestion.id, storeScope: 'KSC', adopted: true },
}), 200, 'authorized Claude adoption patch');
assert.equal(adoptedSuggestion.suggestion.adopted, true);
const versionedSuggestion = expect(await request('/api/claude/suggest', {
  method: 'PATCH',
  body: { id: curated.suggestion.id, storeScope: 'KSC', prompt_version: `route-${suffix}` },
}), 200, 'authorized Claude prompt-version patch');
assert.equal(versionedSuggestion.suggestion.prompt_approved_by_roxy, false);
assert.equal(versionedSuggestion.suggestion.prompt_approved_by, null);
expect(await request('/api/claude/suggest', {
  method: 'POST',
  body: {
    suggestionId: curated.suggestion.id, seasonId: season.id, storeScope: 'KSC',
    suggestionType: 'send_time', systemPromptText: `${prompt} Changed without approval.`,
  },
}), 403, 'changed Claude prompt requires fresh approval');
expect(await request('/api/claude/suggest', {
  method: 'POST',
  body: {
    seasonId: lunar.id, storeScope: 'KSC', suggestionType: 'send_time',
    systemPromptText: prompt, promptApprovedByRoxy: true,
  },
}), 409, 'proposed Lunar Claude generation guard');

console.log('ALL HTTP ROUTE SMOKE ASSERTIONS PASSED');
