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
  assert.match(await body(page), /No saved records match this website\/season/);
  console.log('OK signed Forward View navigation and expired-fixture empty state');

  await visibleButton(page, 'Inventory & Web Teams').click({ noWaitAfter: true });
  await page.getByText('Inventory, Web & Operations Teams', { exact: false }).first().waitFor();
  assert.doesNotMatch(await body(page), /TKC-ONLY-SEASON-FIXTURE/);
  console.log('OK signed Teams navigation and website isolation');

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

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Navigation Menu' }).waitFor();
  await page.getByRole('button', { name: 'Open Navigation Menu' }).click();
  await page.getByRole('button', { name: 'Close Navigation Menu' }).waitFor();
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
