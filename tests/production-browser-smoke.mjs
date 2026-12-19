// Local-only signed-production browser checks. Use with tests/mock-supabase.mjs
// and the local Next server documented in README.md; never target production.
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.KSC_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.KSC_TEST_BASE_URL || 'http://127.0.0.1:3001';
const secret = process.env.KSC_TEST_SESSION_SECRET || 'auth-route-test-secret-with-32-characters';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const errors = [];

function token(email) {
  // Deliberately weak/forged claims: current mock DB rows must win on the server.
  const payload = {
    role: 'viewer', name: 'Browser Test', email, avatar: null,
    store_scope: 'KSC', allowed_tabs: ['past'], permissions: {},
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(encoded, 'utf8').digest('base64url');
  return `${encoded}.${signature}`;
}

async function newSession(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{
    name: 'seasonal_session', value: token(email), url: base,
    httpOnly: true, sameSite: 'Lax', expires: Math.floor(Date.now() / 1000) + 3600,
  }]);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (error) => errors.push(`${email} page: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${email} console: ${message.text()}`);
  });
  return { context, page };
}

const visibleButton = (page, text) => page.locator('button:visible', { hasText: text }).first();
const body = (page) => page.locator('body').innerText();

try {
  const global = await newSession('global-admin@example.com');
  const page = global.page;
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByText('KSC WORKSPACE', { exact: false }).first().waitFor();
  const initialText = await body(page);
  assert.match(initialText, /KSC WORKSPACE/);
  assert.match(initialText, /KSC-ONLY-SNAPSHOT-FIXTURE/);
  assert.match(initialText, /KSC guardrail/);
  assert.doesNotMatch(initialText, /TKC-ONLY-SNAPSHOT-FIXTURE/);
  console.log('OK signed global-admin production HTML and scoped Past fixture');

  await visibleButton(page, 'Forward View & Guardrails').click({ noWaitAfter: true });
  await page.getByText('Forward View & Launch Guardrails', { exact: false }).first().waitFor();
  await page.getByText('Lunar Year 2027 Launch Schedule', { exact: false }).first().waitFor();
  const forwardText = await body(page);
  assert.match(forwardText, /Lunar Year 2027 · Draft plan/);
  assert.match(forwardText, /Live sync, AI and approvals unlock after owner confirmation/);
  assert.doesNotMatch(forwardText, /Lunar Year dates and KSC-only scope are still proposed/);
  assert.equal(await page.locator('button:visible', { hasText: /^Pink Friday/ }).count(), 0);
  await page.locator('.desktop-sidebar button[aria-current="page"]', { hasText: 'Forward View & Guardrails' }).waitFor();
  await page.waitForTimeout(250);
  await page.screenshot({ path: '/tmp/ksc-ux-forward.png', fullPage: false });
  console.log('OK Forward View hides expired Pink Friday and shows concise Lunar draft status');

  await visibleButton(page, 'Past View — Archive').click({ noWaitAfter: true });
  await page.locator('button:visible', { hasText: /^Lunar Year/ }).first().click({ noWaitAfter: true });
  await page.getByText('Draft plan ·', { exact: false }).first().waitFor();
  assert.match(await body(page), /Live sync, AI and approvals unlock after owner confirmation/);
  assert.equal(await visibleButton(page, 'Sync Shopify Sales').count(), 0);
  assert.equal(await visibleButton(page, 'Sync Omnisend Live Emails').count(), 0);
  console.log('OK proposed Lunar Past View locks live sync without a click-error');

  await visibleButton(page, 'Inventory & Web Teams').click({ noWaitAfter: true });
  await page.getByText('Inventory, Web & Operations Teams', { exact: false }).first().waitFor();
  await page.getByText('Lunar Year draft — select real SKUs and confirm stock', { exact: false }).first().waitFor();
  const lunarTeamsText = await body(page);
  assert.doesNotMatch(lunarTeamsText, /TKC-ONLY-SEASON-FIXTURE/);
  assert.doesNotMatch(lunarTeamsText, /MANUAL-SKU-REQUIRED/);
  assert.doesNotMatch(lunarTeamsText, /Confirm Lunar Year dates, scope and year-round Active SKU list/);
  assert.match(lunarTeamsText, /Plan: Keep Active/i);
  assert.match(lunarTeamsText, /Draft placeholder · not live/);
  console.log('OK signed Teams navigation, website isolation and safe legacy Lunar placeholder');

  const productRequests = [];
  await page.route('**/api/shopify/products?*', async (route) => {
    const url = new URL(route.request().url());
    productRequests.push(url);
    const productId = url.searchParams.get('productId');
    const payload = productId ? {
      ok: true,
      mode: 'live',
      variants: [{
        id: 'gid://shopify/ProductVariant/1',
        productId: 'gid://shopify/Product/1',
        productTitle: 'Cloud Slime',
        variantTitle: 'Default',
        sku: 'CLOUD-123',
        price: 12.5,
        inventoryQuantity: 7,
        status: 'active',
      }],
    } : {
      ok: true,
      mode: 'live',
      productOptions: [{ id: 'gid://shopify/Product/1', title: 'Cloud Slime', status: 'active' }],
      totalProducts: 1,
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    });
  });
  await visibleButton(page, 'New SKU Task').click({ noWaitAfter: true });
  await page.getByRole('dialog').waitFor();
  const searchInput = page.getByLabel('Search Shopify products');
  await searchInput.waitFor();
  const searchPadding = await searchInput.evaluate((element) => getComputedStyle(element).paddingLeft);
  assert.equal(searchPadding, '40px');
  await page.waitForFunction(() => {
    const select = document.querySelector('#product-picker');
    return select && !select.disabled && select.options.length > 1;
  });
  await page.locator('#product-picker').selectOption('gid://shopify/Product/1');
  await page.waitForFunction(() => {
    const select = document.querySelector('#variant-picker');
    return select && !select.disabled && select.options.length > 1;
  });
  await page.locator('#variant-picker').selectOption('gid://shopify/ProductVariant/1');
  assert.equal(await page.getByLabel('Manual SKU').inputValue(), 'CLOUD-123');

  const manualRequestPromise = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/shopify/products' && url.searchParams.get('search') === 'sku:MANUAL-999';
  });
  await page.getByLabel('Manual SKU').fill('MANUAL-999');
  await page.getByRole('button', { name: 'Find SKU in Shopify' }).click();
  await manualRequestPromise;
  await page.waitForFunction(() => {
    const select = document.querySelector('#product-picker');
    return select && !select.disabled && select.options.length > 1;
  });
  assert.ok(productRequests.some((url) => url.searchParams.get('search') === 'sku:MANUAL-999'));
  await page.screenshot({ path: '/tmp/ksc-ux-teams.png', fullPage: false });
  await page.getByRole('button', { name: 'Close task modal' }).click();

  let manualTaskPayload = null;
  await page.route('**/api/checklists', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    manualTaskPayload = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { id: 'browser-manual-task' } }),
    });
  });
  await visibleButton(page, 'New SKU Task').click({ noWaitAfter: true });
  await page.getByRole('dialog').waitFor();
  await page.getByLabel('Task Title *').fill('Manual SKU browser task');
  await page.getByLabel('Manual SKU').fill('MANUAL-999');
  await page.getByRole('button', { name: 'Create Team Task', exact: true }).click();
  await page.getByText('Task created for KSC.', { exact: false }).waitFor();
  assert.equal(manualTaskPayload.sku_or_target, 'MANUAL-999');
  assert.equal(manualTaskPayload.product_id, null);
  assert.equal(manualTaskPayload.variant_id, null);
  assert.equal(manualTaskPayload.store_scope, 'KSC');
  assert.equal(manualTaskPayload.target_status, 'active');
  await page.unroute('**/api/checklists');
  await page.unroute('**/api/shopify/products?*');
  console.log('OK Shopify search padding, product/variant loading, manual SKU lookup and manual task payload', { searchPadding });

  await visibleButton(page, 'Claude AI Layer').click({ noWaitAfter: true });
  await page.getByText('Claude AI Recommendation Layer', { exact: false }).first().waitFor();
  assert.doesNotMatch(await body(page), /TKC suggestion/);
  console.log('OK signed Claude navigation and website isolation');

  await visibleButton(page, 'User & Access Control').click({ noWaitAfter: true });
  await page.getByRole('button', { name: /Assign New User/ }).waitFor();
  await page.getByText('global-admin@example.com', { exact: true }).waitFor();
  assert.match(await body(page), /scoped-admin@example.com/);
  console.log('OK global User Access rendering and workspace directory');

  await page.locator('button:visible', { hasText: /^TKC$/ }).first().click({ noWaitAfter: true });
  await page.getByText('TKC WORKSPACE', { exact: false }).first().waitFor();
  assert.match(await body(page), /TKC WORKSPACE/);
  await page.locator('button:visible', { hasText: /^KSC$/ }).first().click({ noWaitAfter: true });
  await page.getByText('KSC WORKSPACE', { exact: false }).first().waitFor();
  console.log('OK global brand switching');

  await page.setViewportSize({ width: 1440, height: 700 });
  const desktopProfile = page.locator('.desktop-sidebar').getByRole('button', { name: 'Profile', exact: true });
  await desktopProfile.waitFor({ state: 'visible' });
  const desktopProfileBox = await desktopProfile.boundingBox();
  assert.ok(desktopProfileBox && desktopProfileBox.y >= 0 && desktopProfileBox.y + desktopProfileBox.height <= 700);
  await page.screenshot({ path: '/tmp/ksc-ux-sidebar.png', fullPage: false });
  console.log('OK desktop Profile stays visible without sidebar scrolling', desktopProfileBox);

  await page.setViewportSize({ width: 390, height: 700 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Navigation Menu' }).waitFor();
  await page.getByRole('button', { name: 'Open Navigation Menu' }).click();
  await page.getByRole('button', { name: 'Close Navigation Menu' }).waitFor();
  const mobileProfile = page.locator('aside:visible').getByRole('button', { name: 'Profile', exact: true });
  await mobileProfile.waitFor({ state: 'visible' });
  // The drawer slides in for 300ms; wait for its final on-screen position rather
  // than measuring the first animation frame.
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('aside button')]
      .find((element) => element.textContent?.trim() === 'Profile');
    if (!button) return false;
    const rect = button.getBoundingClientRect();
    const drawer = button.closest('aside');
    return drawer && drawer.getBoundingClientRect().left >= -0.5 &&
      rect.left >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight;
  });
  const mobileProfileBox = await mobileProfile.boundingBox();
  assert.ok(mobileProfileBox && mobileProfileBox.x >= 0 && mobileProfileBox.y >= 0 && mobileProfileBox.y + mobileProfileBox.height <= 700);
  console.log('OK mobile Profile stays visible without drawer scrolling', mobileProfileBox);
  await visibleButton(page, 'Forward View & Guardrails').click({ noWaitAfter: true });
  await page.getByText('Forward View & Launch Guardrails', { exact: false }).first().waitFor();
  const dimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
  }));
  assert.equal(dimensions.document, dimensions.viewport);
  console.log('OK signed mobile navigation', dimensions);
  await global.context.close();

  const scoped = await newSession('scoped-admin@example.com');
  const scopedPage = scoped.page;
  await scopedPage.goto(base, { waitUntil: 'domcontentloaded' });
  await scopedPage.getByText('KSC WORKSPACE', { exact: false }).first().waitFor();
  assert.equal(await scopedPage.locator('button:visible', { hasText: /^TKC$/ }).count(), 0);
  assert.doesNotMatch(await body(scopedPage), /TKC-ONLY-SEASON-FIXTURE/);
  await visibleButton(scopedPage, 'User & Access Control').click({ noWaitAfter: true });
  await scopedPage.getByRole('button', { name: /Assign New User/ }).waitFor();
  await scopedPage.getByText('scoped-admin@example.com', { exact: true }).waitFor();
  assert.doesNotMatch(await body(scopedPage), /global-admin@example.com/);
  assert.doesNotMatch(await body(scopedPage), /tkc-admin@example.com/);
  console.log('OK scoped browser brand controls and user-list isolation');
  await scoped.context.close();

  assert.deepEqual(errors, []);
  console.log('PAGE_CONSOLE_ERRORS', JSON.stringify(errors));
  console.log('ALL SIGNED PRODUCTION CHROMIUM ASSERTIONS PASSED');
} catch (error) {
  console.log('BROWSER_ERRORS', JSON.stringify(errors));
  throw error;
} finally {
  await browser.close();
}
