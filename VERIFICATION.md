# Verification Record

**Date:** 2026-12-18  
**Application runtime:** Node.js 22.14.0, Next.js 15.5.31, ESLint 9.39.5  
**Scope:** final local source, optimized production server, local capturing Supabase fixture, embedded PostgreSQL 17.12, and Chromium. No hosted Supabase project or live provider account was used.

## Final result summary

| Check | Final result |
| --- | --- |
| Library boundary/regression tests | **21/21 passed** |
| TypeScript | `npx tsc --noEmit --incremental false --pretty false`: **exit 0** |
| ESLint | **0 errors, 16 warnings** |
| Dependency audit | `npm audit --audit-level=high`: **0 vulnerabilities** |
| Optimized production build | **Passed**, including lint and type validation |
| Signed production HTTP authorization/routes | **45/45 passed** |
| Signed optimized-production Chromium | **12/12 checks passed**, `PAGE_CONSOLE_ERRORS []` |
| Combined SQL regeneration | **Byte-identical** before/after `npm run build:sql` |
| Embedded PostgreSQL rehearsals | **Passed** for combined/repeat/preservation, behavior, campaign RPC/rollback, legacy, Lunar cleanup, and campaign-row audit |
| Final combined SQL SHA-256 | `eaa45096b5b759451a934f6edc5fb714c2c58de4102cb025135f3bf4c535096f` |

The 16 lint warnings are two React hook-dependency warnings and fourteen `<img>` optimization warnings. They are not lint failures. The build used a 768 MB Node heap in the validation sandbox; that flag is not an application requirement.

An earlier clean dependency install passed with 407 packages. The final correction batch changed source, tests, SQL documentation, and verification fixtures, not the dependency set; the final audit and build used the installed Node 22 toolchain.

## Correction-specific evidence

- **Used sign-in/elevation PIN:** `slackAuth.ts` builds a replacement DM containing exactly **“This PIN has been used.”** in the PIN’s place. Sign-in and elevation routes call `markSlackOtpMessageUsed` before creating a session/applying a change. The mocked library test confirmed one `chat.update` call, preserved the heading, removed the raw six-digit PIN, and did not call `chat.delete` on the successful path. Unused-message `chat.delete` remains only for challenge-setup failure cleanup. No real Slack message was sent.
- **Data provenance:** UI copy distinguishes provider-live rows, seed/demo rows, and saved manual instructions. Shopify lookup metadata does not relabel a manually saved checklist task as a live sync. Blank credentials produce an unconfigured/archived-response label rather than live evidence.
- **Forward View:** the fixture contains expired Pink Friday 2026 and future draft Lunar Year 2027. Chromium confirmed that Pink Friday has no visible Forward season button while Lunar remains available. The selection/filter paths use a valid future exclusive end and exclude `completed` seasons; historical archive rows are not deleted.
- **Proposed Lunar Year:** Chromium confirmed concise draft messaging and disabled/absent live-sync controls in Past View. Live sync, AI, approvals, and live verification remain guarded. The exact legacy checklist placeholder is normalized in the fixture/display and SQL cleanup; a real manual task was preserved in the PostgreSQL rehearsal.
- **Inventory/Web tasks:** Chromium confirmed 40 px search-input padding, product loading, variant loading, manual `sku:MANUAL-999` lookup, and a manual task payload with `sku_or_target: MANUAL-999`, null product/variant identity, KSC scope, and the Active plan. Shopify responses and the checklist POST were mocked for this browser check; this is not proof of live Shopify or hosted persistence.
- **Sidebar:** at a 1440×700 desktop viewport and a 390×700 mobile viewport, Profile was fully within the viewport without scrolling the navigation area. Log Out is in the same fixed bottom section. The mobile drawer was measured after its slide transition completed.
- **Shopify API version:** the mocked client test started with existing `SHOPIFY_API_VERSION=2025-10`, received `X-Shopify-API-Version: 2026-01`, and confirmed one read-only retry to `2026-01` with a warning. A mutation with the fallback option explicitly enabled still made only one request and returned the mismatch error. The source default is `2026-10`; the deployment’s existing variable must be checked and updated if retired. No authorized live Shopify request was made.

Shopify versioning reference: <https://shopify.dev/docs/api/usage/versioning>. Documentation and mocks do not prove the hosted account’s supported version, token scopes, or production behavior.

## Existing-environment compatibility

- **No newly named Vercel variable or new Supabase project is required.** The app continues to use the existing Supabase URL/key names and existing `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID`, scoped `SHOPIFY_*`/`OMNISEND_*`, `ANTHROPIC_API_KEY`, `SHOPIFY_API_VERSION`, `SESSION_SECRET`, `OTP_SECRET`, and `STAGING_MODE` names.
- The rejected names `SEASONAL_SLACK_BOT_TOKEN`, `ANTHROPIC_MODEL`, `OMNISEND_API_VERSION`, `OMNISEND_MAX_EMAILS_PER_SEASON`, and `OMNISEND_REPORT_CACHE_TTL_MINUTES` are not used by the application.
- The existing database must run `supabase/migrations/20261218000000_seasonal_qc.sql` once after backup/review. Do not run the fresh `combined_setup.sql` over an existing production database. Hosted migration state has not been independently verified.

## Final commands and outcomes

```text
npm run test:lib                              21 tests, 21 pass, 0 fail
npx tsc --noEmit --incremental false          exit 0
npm run lint                                  0 errors, 16 warnings
npm run build:sql                             regenerated successfully
sha256 before/after build:sql                 identical
npm audit --audit-level=high                  found 0 vulnerabilities
NODE_OPTIONS=--max-old-space-size=768 npm run build
                                                   exit 0
node tests/auth-route-smoke.mjs               45 OK checks, exit 0
node tests/production-browser-smoke.mjs       12 OK checks, exit 0
```

The HTTP and Chromium suites ran against `next start` on the final optimized build with `tests/mock-supabase.mjs` as a local-only capturing PostgREST fixture. The server used real HMAC-signed session cookies and dummy local-only configuration; production demo bypass was disabled. Never point these suites at hosted Supabase or production.

### Signed HTTP coverage

The 45 checks covered anonymous/inactive/bad-signature rejection, current database role/scope/tabs winning over forged claims, KSC/TKC/global isolation, tab-filtered payloads, scoped user administration and elevation requirements, read-only mutation denial, Claude field-level permissions and approval binding, Shopify/Omnisend permission enforcement, Teams reminder evidence, and scoped Slack directory/status behavior.

The fixture does not persist or forward data. These checks prove application authorization behavior against that fixture, not hosted Supabase RLS/persistence or Slack delivery.

### Chromium coverage

The 12 checks covered:

1. Signed global-admin HTML and KSC/TKC fixture isolation.
2. Forward View hiding expired Pink Friday and showing the future Lunar draft.
3. Proposed Lunar Past View locking live sync.
4. Teams navigation, website isolation, and safe legacy Lunar placeholder display.
5. Shopify search padding, product/variant loading, manual SKU lookup, and manual task payload.
6. Claude navigation and website isolation.
7. Global User Access rendering and workspace directory.
8. Global KSC/TKC brand switching.
9. Desktop Profile visibility at 700 px height.
10. Mobile Profile visibility at 390×700 after the drawer transition.
11. Mobile navigation with `document.scrollWidth === window.innerWidth === 390`.
12. Scoped-admin brand controls and user-list isolation.

No page or console errors were recorded. Rendered Forward View, Teams, and sidebar screenshots were also inspected during the run.

## PostgreSQL verification

Final embedded-postgreSQL runs passed:

- fresh combined setup and repeated setup with preservation assertions;
- nullable metrics, actor-bound OTP, replay blocking, attempt cap, approval fingerprint, and privileges;
- campaign atomic replacement, collision/validation rollback, and nullable audience handling;
- standalone legacy migration/seed path;
- exact Lunar cleanup, repeat-run idempotence, and preservation of a real manual task (`new_lunar_rows: 1`, `old_lunar_rows: 0`, `preserved_real_rows: 1`, `lunar_sku: ''`);
- fresh/upgraded campaign-row audit: 25 fresh rows and 26 upgraded-legacy rows, all exact-scope/archive matched, with no duplicate keys or proposed Lunar campaign history.

These are disposable local PostgreSQL results, not a hosted Supabase migration certification.

## Earlier evidence — not a final rerun

The credential-stripped local-demo HTTP suite previously passed **41/41** on Next 15.5.31 using the explicit local demo identity and in-memory store. It was not rerun after the latest correction batch. Production intentionally disables that demo bypass, so the final signed production suites above are the current release evidence.

## Delivery audit

- `git diff --check` passed; conflict-marker and credential-pattern scans returned no matches. No local `.env`, `.env.local`, or `.env.production` file was present.
- `next-env.d.ts`, `tsconfig.tsbuildinfo`, `.next/`, `node_modules/`, logs, local environment files, and existing ZIP archives are excluded from the upload archive.
- The delivered archive is integrity-tested and accompanied by an external SHA-256 file. Existing older ZIPs are stale and are not the final deliverable.

## Explicit limitations / required go-live verification

The following have **not** been verified and must not be inferred from the local passes:

- hosted Supabase migration, RLS behavior, persistence, Lunar cleanup, or hosted production authorization;
- real Slack OTP delivery, used-PIN `chat.update`, elevation OTP, workspace directory, or channel notification delivery;
- live Anthropic/Claude API responses or provider-side prompt behavior;
- live Shopify product/order synchronization, scope sufficiency, totals, or API-version compatibility;
- live Omnisend campaign/analytics synchronization, classification, replacement, rate limits, or API-version compatibility;
- hosted rendering, hosting-environment secrets, or a hosted production browser session.

Use the README go-live checklist in a controlled staging environment with real credentials and reconciled test data before production rollout.
