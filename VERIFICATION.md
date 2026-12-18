# Verification Record

**Date:** 2026-12-18  
**Application runtime:** Node.js 22.14.0, Next.js 15.5.31, ESLint 9.39.5  
**Scope:** local source, optimized production server, local capturing Supabase fixture, embedded PostgreSQL, and Chromium. No hosted project or live provider account was used.

## Existing-environment compatibility revision

- **No new Vercel variable or Supabase project is required.** Current direct environment names were compared with original commit `dfd2f71`; there are no additions. The dynamic website-scoped Shopify/Omnisend names were also present originally.
- Slack again reads the original **`SLACK_BOT_TOKEN`** variable. Its value should be updated to the dedicated Seasonal Dashboard app token; no replacement variable is needed.
- Existing Supabase URL/key variables are unchanged. The **existing database** must still run `20261218000000_seasonal_qc.sql` once; current code cannot run against the unmigrated old schema that produced the missing-column error.
- Added advanced environment lookups were removed. Defaults apply without creating additional variables, and the setup template contains only original names.
- Post-revision verification passed: **17/17 library tests**, typecheck, **0 errors/16 warnings**, optimized build, **45/45 signed routes**, and **8/8 Chromium checks**. A safe status GET using only the original Slack variables and dummy local values returned `configured: true`; it made no external Slack request and sent no message.

## Final result summary

| Check | Result |
| --- | --- |
| Clean dependency install | Passed; 407 packages installed with `npm ci` |
| Dependency audit | `npm audit --audit-level=high`: **0 vulnerabilities** |
| Library boundaries | **17/17 passed** |
| TypeScript | `npx tsc --noEmit --incremental false`: **passed** |
| ESLint CLI | **0 errors, 16 warnings** |
| Optimized production build | **Passed**, including lint and type validation |
| Signed production HTTP authorization/routes | **45/45 passed** |
| Credential-stripped local-demo HTTP routes | **41/41 passed earlier** on Next 15.5.31; not rerun after the existing-environment revision |
| Signed optimized-production Chromium | **8/8 checks passed**, no page/console errors |
| Combined SQL regeneration | **Byte-identical** |
| Fresh/upgraded campaign-row audit | **Passed**: 25 fresh rows, 26 upgraded-legacy rows |
| Diff/credential/artifact audit | **Passed**; generated artifacts excluded from delivery |

The 16 lint warnings are the existing two React hook-dependency warnings and fourteen `<img>` optimization warnings. They are not lint failures. The production build was also run with a 512 MB Node heap in the approximately 2 GB, no-swap validation sandbox; that flag is a sandbox accommodation, not an application requirement.

## Dependency and static verification

The final real workspace was installed cleanly on Node 22.14.0. Runtime inspection confirmed:

- `next@15.5.31`
- `eslint@9.39.5`
- `eslint-config-next@15.5.31`
- direct and Next-deduped `postcss@8.5.35`

The scoped npm override applies PostCSS 8.5.35 to Next. `package-lock.json` is included so deployment can use `npm ci`.

Final commands and outcomes:

```text
npm run test:lib                              17 tests, 17 pass, 0 fail
npm run lint                                  0 errors, 16 warnings
npx tsc --noEmit --incremental false          exit 0
npm run build:sql                             regenerated successfully
sha256 before/after build:sql                 identical
npm audit --audit-level=high                  found 0 vulnerabilities
NODE_OPTIONS=--max-old-space-size=512 npm run build
                                                   exit 0
```

Combined SQL SHA-256 after regeneration:

```text
2c490c6e39897de0482da6a0a1d6f270e7fad8f058c5dd8d1756c5e745aea8b4
```

## Signed optimized-production HTTP suite

`tests/auth-route-smoke.mjs` ran against `next start` on the final optimized build, with `tests/mock-supabase.mjs` as a local-only capturing PostgREST fixture. The server used real HMAC-signed session cookies and dummy local-only configuration; production demo bypass was disabled.

**Result: 45 `OK` checks, exit 0.** Coverage included:

- anonymous, inactive-user, bad-signature, and bearer-secret rejection;
- current database role/scope/tabs winning over forged admin cookie claims;
- KSC/TKC/global scope isolation at query time and in server-rendered HTML;
- Past/Forward/Claude/Teams payload boundaries and integration-metadata scoping;
- scoped/global user lists, legacy permission aliases, and elevation-OTP requirements;
- read-only mutation denial and out-of-scope user mutation denial;
- Claude field-level permissions, stored prompt approval, revocation, actor/hash binding, and no persistence mutation on denial;
- Shopify/Omnisend Past-tab and permission enforcement;
- Teams reminder permission denial;
- **zero-open Teams reminder returning 409 even when the browser claimed 999 open items**;
- an open-team control proceeding to the expected local “Slack unconfigured” response, proving the zero-open guard is not a blanket block;
- scoped/global Slack directory behavior and website-scoped Slack status.

The mock does not persist or forward data. These checks prove application authorization behavior against the fixture, not hosted Supabase RLS/persistence or Slack delivery.

## Credential-stripped demo HTTP suite

`tests/route-smoke.mjs` passed **41/41 checks** on Next 15.5.31 using the explicit local demo identity and in-memory store. Coverage included dashboard scope metadata, integration year validation, checklist variant/manual associations, session-owned completion, artwork signatures/attestations/version increments, saved-evidence Slack guards, proposed Lunar mutation guards, and curated Claude generation/adoption/prompt-version behavior.

This run used `next dev`, because production intentionally disables demo bypass. The later existing-environment revision changed Slack variable lookup and removed added advanced environment lookups. The optimized build, signed production routes, and Chromium suites were rerun afterward; this resource-limited dev-only demo suite was **not** rerun after that revision.

## Signed optimized-production Chromium suite

The delivered `tests/production-browser-smoke.mjs` ran against the same final optimized server and local fixture. **All eight checks passed with `PAGE_CONSOLE_ERRORS []`:**

1. Global-admin production HTML with visible KSC snapshot/guardrail fixtures and no visible TKC snapshot fixture.
2. Forward View navigation and the expected empty state for the fixture’s expired season.
3. Teams navigation and website isolation.
4. Claude navigation and website isolation.
5. Global User Access rendering and workspace directory.
6. Global KSC/TKC brand switching.
7. Mobile navigation at 390 px with `document.scrollWidth === window.innerWidth === 390`.
8. Scoped-admin brand controls and user-list isolation.

Earlier Next 15 dev-browser attempts were not counted as full passes: one initial page request took about 303 seconds under memory pressure; another passed initial/Forward/Teams/Claude checks before a roughly 463-second compile stalled User Access. The final optimized production runs avoided dev compilation and completed successfully. Earlier pre-upgrade Chromium coverage also exercised local-demo Forward/Teams/Claude content, User Access, brand switching, and mobile navigation, but it is not represented as final Next 15 evidence.

## PostgreSQL and campaign-row verification

Embedded **PostgreSQL 17.12** rehearsals completed for:

- fresh combined setup;
- repeated combined setup;
- standalone legacy setup;
- legacy upgrade with preservation checks.

Preservation rehearsals retained representative manual values including `Changed Admin`, admin scope `KSC`, Lunar `in_progress` / `OWNER CONFIRMED`, snapshot `123456.00`, manual campaign scope `TKC`, Draft checklist status, `policies: '0'`, and `backfill_markers: '6'`. The standalone legacy baseline contained 28 seasons, 18 snapshots, 26 campaigns, one Draft, and zero policies.

A final row-level audit reran the fresh combined path and the legacy-plus-QC-plus-current-seed path. It verified:

| Path | Campaign rows | Scope/source |
| --- | ---: | --- |
| Fresh combined setup | 25 | 25 KSC / `seed` |
| Upgraded legacy path | 26 | 26 KSC / `seed` |

The intentional **25-versus-26** difference was preserved; the legacy generic Cyber Monday row was not blindly deleted. Every campaign had an exact slug/year/website match in either `seasons` or `season_past_snapshots`—historical archive campaigns do not require a current `seasons` row. The audit also found no duplicate `(season_slug, year, external_campaign_id, store_scope)` keys, no invalid website scope, and no proposed Lunar campaign history.

These are disposable local PostgreSQL results, not a hosted Supabase migration certification.

## Diff and delivery audit

- `git diff --check`: passed.
- Conflict-marker scan across source, scripts, SQL, tests, and documentation: no matches.
- Credential-pattern scan for private keys and common Slack/Anthropic/Shopify/Supabase secret formats: no matches.
- Only `.env.example` was present; no real `.env` or `.env.local` was found.
- Source comparison against the clean validated candidate showed the intended documentation/test/lint changes, formatting-only config differences, and the reviewed existing-environment compatibility revision. A separate original-commit comparison confirmed **no added environment variable names**.
- `next-env.d.ts` and `tsconfig.tsbuildinfo` are generated and excluded from the upload archive, along with `.next/`, `node_modules/`, logs, and existing ZIP files.

## Explicit limitations / required go-live verification

The following have **not** been verified and must not be inferred from the local passes:

- hosted Supabase migration, RLS behavior, persistence, or hosted production authorization;
- real Slack OTP delivery/deletion, elevation OTP, workspace directory, or channel notification delivery;
- live Anthropic/Claude API responses or provider-side prompt behavior;
- live Shopify product/order synchronization, scope sufficiency, totals, or API-version compatibility;
- live Omnisend campaign/analytics synchronization, classification, replacement, rate limits, or API-version compatibility;
- hosted rendering, hosting-environment secrets, or a hosted production browser session.

Use the README go-live checklist in a controlled staging environment with real credentials and reconciled test data before production rollout.
