# KSC Seasonal Operations Hub

A multi-website seasonal planning dashboard for **KSC**, **Jellyland**, and **TKC**. It combines Past performance archives, Forward launch guardrails, Teams checklists, controlled Claude suggestions, and scoped User Access administration.

Built with Next.js 15, React 18, TypeScript, Supabase/PostgreSQL, and Slack DM one-time passwords (OTP).

> **Data honesty:** `live` rows are provider-synced records; `seed` rows are planning/demo data, not measured performance; and team checklist tasks are saved manual instructions unless a row is explicitly labeled as a live provider row. A Shopify product lookup helps select a variant, but saving that task does not prove a live sync or change Shopify. Blank integration credentials produce an unconfigured/archived-response label; they never authorize demo data to be presented as live. Production does not substitute the local in-memory demo store.

## Requirements

- Node.js **22 or newer** (verified with 22.14.0)
- npm 10+
- A Supabase project for shared/persistent use
- A dedicated **Seasonal Dashboard** Slack app for sign-in and elevation OTPs
- Optional Shopify, Omnisend, and Anthropic credentials for live integrations

## 1. Install

```bash
npm ci
cp .env.example .env.local
```

Fill in `.env.local`; never commit it. For a credential-free local demo, see [Local demo mode](#local-demo-mode) instead—do not leave placeholder Supabase values in `.env.local`.

## 2. Configure the database

### New, empty database

Review `supabase/combined_setup.sql`, then run it once in the Supabase SQL editor. It is an atomic fresh setup containing the schema, QC/scope migration, and insert-only planning seeds.

The combined file is generated; do not edit it directly:

```bash
npm run build:sql
```

The included seeds are useful for a fresh demonstration. Review them before using a new production project, and replace seed/planning records with approved operational data. Seed values are not live Shopify or Omnisend evidence.

### Existing installation from the original schema

1. Back up the database and review the migration and its backfills.
2. Run `supabase/migrations/20261218000000_seasonal_qc.sql` **once** in the SQL editor.
3. Review `supabase/seed.sql` separately before applying any insert-only seed statements.
4. Do **not** run the fresh `combined_setup.sql` over an existing production database.

The QC migration adds website scoping, deny-by-default table privileges, persistent OTP challenges, metrics fields, version-bound attestations, and one-time backfill markers. Those markers prevent a repeated backfill from overwriting later manual corrections; they are not a substitute for a backup and migration review.

### Initial administrators

The insert-only seeds define these global administrators when the email does not already exist:

- `zunair@kawaiislimecompany.com`
- `roxy@kawaiislimecompany.com`
- `junaid@kawaiislimecompany.com`

`ON CONFLICT DO NOTHING` means the seeds do not overwrite an existing user. Ensure the allowed user's database email exactly matches an active Slack workspace email, then request a Slack DM code. Remove or scope unused seed administrators through a reviewed administrative process. Sensitive User Access changes require a second elevation OTP.

## 3. Environment variables

### Required for production authentication and persistence

| Variable | Purpose |
| --- | --- |
| `SESSION_SECRET` | Required random HMAC secret, at least 32 characters. Signs the seven-day HTTP-only session cookie. |
| `OTP_SECRET` | Recommended separate random secret for OTP challenges. `SESSION_SECRET` is the fallback. |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL used by the server client. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only elevated key used **after** route authorization. Never prefix this with `NEXT_PUBLIC_` or send it to the browser. |
| `SLACK_BOT_TOKEN` | **Existing variable—do not create a replacement.** Update its value to the dedicated Seasonal Dashboard app bot token used for OTP DMs and notifications; do not reuse an old KSC Tickets token. |

Use the **existing Supabase project and existing variable names**. The QC migration updates that existing database; it does not require a new Supabase project.

`NEXT_PUBLIC_SUPABASE_ANON_KEY` is optional legacy configuration; it is not sufficient for server reads/writes. The QC migration revokes direct `anon`/`authenticated` table access and grants the required tables to `service_role`.

For sign-in, configure the Slack app and workspace policy to permit the methods used by the app: `users.lookupByEmail`, `conversations.open`, `chat.postMessage`, and `chat.update`; the usual scopes are `users:read.email`, `im:write`, `chat:write`, and `users:read` for directory lookup. `chat.delete` is used only to clean up an **unused** OTP if challenge setup fails. After a successful sign-in or elevation verification, the original DM remains and its PIN is replaced by exactly **“This PIN has been used.”** Operational channel notifications additionally require `SLACK_CHANNEL_ID` and membership of the bot in that channel. Test these permissions in a non-production Slack workspace before go-live; local mocks do not prove Slack delivery.

OTP challenges expire after 10 minutes, allow at most five verification attempts, and have a 15-second request cooldown. Configured challenges are persisted in Supabase. Sessions use an HTTP-only, SameSite=Lax cookie; Secure is enabled in production.

### Website-scoped integrations

Repeat these variables with the suffix `KSC`, `JELLYLAND`, or `TKC` for each website:

| Suffixed variable | Purpose |
| --- | --- |
| `SHOPIFY_STORE_DOMAIN_…` | Shop hostname such as `your-store.myshopify.com`, without a path. |
| `SHOPIFY_ADMIN_TOKEN_…` | Server-only Shopify Admin token. Product lookup needs product read access; order sync needs order read access. Confirm all scopes required by your shop/app configuration. |
| `OMNISEND_API_KEY_…` | Server-only Omnisend key with campaign and analytics read access. |

Optional existing settings:

| Variable | Default |
| --- | --- |
| `SHOPIFY_API_VERSION` | `2026-10` |
| `ANTHROPIC_API_KEY` | Blank: curated/hold suggestions only |

No additional Vercel variables are required. Advanced integration tuning has safe defaults when unset. Pin currently supported provider API versions for your accounts. `SHOPIFY_API_VERSION` defaults to `2026-10`; if the existing deployment still has a retired value such as `2025-10`, update that existing variable to a supported stable version. For explicit read-only Shopify product/order queries only, the client can retry once using the actual version returned in `X-Shopify-API-Version` and show a warning. Mutations are never retried by this fallback, and a mocked fallback is not proof that the hosted credential/version is fixed. Shopify totals are gross order value for orders created in the exact season window, before refunds—not net sales or profit. Omnisend replacement accepts only exact-scope live email rows and deletes only stale live rows after validation; seed/manual rows are preserved.

## 4. Run

### Configured development

```bash
npm run dev
```

Open `http://localhost:3000`.

### Production build

```bash
npm run build
npm run start
```

Production requires the Supabase and signing configuration above. Local demo authentication and storage are disabled when `NODE_ENV=production` or `VERCEL` is set.

### Local demo mode

For a disposable, credential-free preview only, start `next dev` with no `.env.local` and with these values unset/blank:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SLACK_BOT_TOKEN`

The app then uses its explicit **Local Demo Preview** identity and an in-memory store. Changes disappear on restart and are not shared. Do not use this mode for production, hosted previews, real OTPs, or authorization certification.

## Authorization and operational safeguards

- Current database role, scope, tabs, active status, and permissions are resolved on each request; forged cookie claims do not elevate access.
- Only account scope `ALL` can cross websites. The `admin` role alone does not imply `ALL`.
- Explicit `false` permissions win over conflicting legacy aliases. User saves persist the six canonical permission keys.
- Payloads are filtered by tab as well as website: Past snapshots/campaigns, Forward assets/guardrails/discount codes, Claude suggestions, and Teams checklists are not universally exposed.
- User administration is website-scoped. Sensitive grants/elevation require OTP; scoped admins cannot mutate users outside their website.
- Artwork uploads require valid image signatures, a 2 MB limit, mobile artwork/attestation, and exact version increments. Live attestation is version-bound and records a user's attestation—not automated external verification.
- Slack notifications require recent matching saved evidence. Teams reminders count only incomplete rows matching the exact season, website, and team; zero open rows returns 409 and browser-supplied counts/evidence are ignored.
- Claude prompt approval is bound to approver identity, timestamp, prompt version, and prompt hash. Plan-editing permission does not inherit prompt-governance permission, and denied requests do not reach persistence mutations.
- Proposed Lunar Year planning remains explicitly draft/proposed and cannot acquire borrowed campaign history or approval/live-verification evidence.

## Current correction behavior

- **Forward View:** only seasons with a valid exclusive end in the future and a status other than `completed` are selectable. Expired Pink Friday remains available in Past View/archive; it is not deleted or reclassified as a future season.
- **Proposed Lunar Year:** the displayed 6–21 February 2027 KSC window is still a draft plan. Live sync, AI, approvals, and live verification stay blocked; manual planning and SKU tasks remain available. Only the exact known legacy Lunar placeholder is normalized—real user tasks and confirmed Lunar plans are preserved.
- **Inventory/Web tasks:** product search is website-scoped and loads products before variants, with pagination and explicit live/archived labels. The search icon has non-overlapping input padding. A manual SKU can be entered or looked up with `sku:…`; manual entry clears any previously selected product/variant identity, and submitting saves a task instruction without changing Shopify status, price, or inventory.
- **Sidebar:** navigation, workspace status, and clocks scroll in their own area. Profile and Log Out stay in a fixed bottom section outside that scroll area on desktop and in the mobile drawer.

## Verification

See [`VERIFICATION.md`](./VERIFICATION.md) for the dated results and limitations. The short local checklist is:

```bash
npm run test:lib                 # 21 library boundary tests
npm run lint                     # ESLint CLI; currently 0 errors, 16 warnings
npx tsc --noEmit --incremental false
npm run build:sql                # regenerate; review the resulting diff
npm audit --audit-level=high
npm run build
```

### Signed production-route suite (local fixture only)

Build first. In terminal 1:

```bash
node tests/mock-supabase.mjs
```

In terminal 2:

```bash
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4010 \
NEXT_PUBLIC_SUPABASE_ANON_KEY=local-anon-key \
SUPABASE_SERVICE_ROLE_KEY=local-service-role-key \
SESSION_SECRET=auth-route-test-secret-with-32-characters \
OTP_SECRET=local-route-test-otp-secret-with-32-characters \
SLACK_BOT_TOKEN= \
npm run start -- --hostname 127.0.0.1 --port 3001
```

In terminal 3:

```bash
node tests/auth-route-smoke.mjs       # 45 checks
node tests/production-browser-smoke.mjs  # 12 checks; requires Playwright/Chromium
```

The browser harness imports `playwright` by default. Install Playwright and Chromium separately if desired; `KSC_PLAYWRIGHT_MODULE` may point to an existing Playwright module for an isolated test harness. It expects the same mock and signed server above. Its extended fixture includes an expired Pink Friday row and a future draft Lunar row, and it checks Forward filtering, Lunar lock/text, product/variant loading, manual-SKU payload behavior, and fixed Profile/Log Out visibility. Shopify and checklist responses in that browser test are mocked; it is not a live provider or hosted-database test.

### Credential-stripped demo HTTP suite

Use a clean local checkout with no `.env.local`, and do not run another Next server against the same `.next` directory:

```bash
npm run dev -- --hostname 127.0.0.1 --port 3000
# In another terminal:
node tests/route-smoke.mjs          # 41 checks
```

**Never point these test commands at hosted Supabase or production.** The mock is a capturing local stub, and demo mutations are in memory. Also, running `next dev` replaces the optimized `.next` artifact; run `npm run build` again before `next start`.

## Deployment go-live checklist

- [ ] Back up and rehearse the correct fresh/upgrade SQL path on a disposable PostgreSQL database.
- [ ] Set unique production secrets and server-only Supabase/Slack/integration credentials in the hosting provider.
- [ ] Confirm the initial admin can receive a real Slack OTP and complete elevation OTP; after use, confirm the DM remains and shows exactly “This PIN has been used.” in place of the PIN.
- [ ] Verify scoped users cannot read or mutate another website, including direct API requests.
- [ ] Update the existing `SHOPIFY_API_VERSION` if it is retired, then run one authorized read-only product/order request per website; confirm the response version and warning behavior without retrying mutations.
- [ ] Run one controlled Shopify and Omnisend sync per website; reconcile totals, campaign classification, and preserved manual rows.
- [ ] Send a test Slack notification only from current saved evidence; confirm zero-open Teams reminders return 409.
- [ ] Test approved and changed Claude prompts, curated fallback, adoption, and next-year actual-result notes.
- [ ] Review live versus seed/manual labels, proposed Lunar rows, expired-season Forward filtering, product/manual-SKU tasks, fixed Profile/Log Out controls, mobile layout, and hosting logs before enabling general access.

Local mocks and builds do not prove hosted persistence, provider delivery, or production authorization. Complete the live checklist in a controlled staging environment.
