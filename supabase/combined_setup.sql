-- KSC Seasonal Dashboard App - Initial Schema Migration
-- All timestamps are stored as TIMESTAMPTZ (UTC) and rendered in America/Los_Angeles (Las Vegas PT)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper trigger for updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Seasons (Single Source of Truth calendar)
CREATE TABLE IF NOT EXISTS public.seasons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (name IN (
    'Pink Friday',
    'Cyber Monday',
    'Thanksgiving',
    'Christmas',
    'Winter',
    'Fall',
    'Valentine''s',
    'Easter'
  )),
  slug TEXT NOT NULL,
  year INTEGER NOT NULL CHECK (year >= 2018 AND year <= 2035),
  store_scope TEXT NOT NULL DEFAULT 'KSC' CHECK (store_scope IN ('KSC', 'Jellyland', 'TKC')),
  start_at_pt TIMESTAMPTZ NOT NULL,
  end_at_pt TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_progress', 'approved', 'live', 'completed')),
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT seasons_slug_year_scope_unique UNIQUE (slug, year, store_scope)
);

-- 2. Season Past Snapshots (2018-2026 YoY Shopify comparison)
CREATE TABLE IF NOT EXISTS public.season_past_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_slug TEXT NOT NULL,
  year INTEGER NOT NULL CHECK (year >= 2018 AND year <= 2035),
  window_start_pt TIMESTAMPTZ NOT NULL,
  window_end_pt TIMESTAMPTZ NOT NULL,
  total_sales NUMERIC(12, 2) NOT NULL DEFAULT 0,
  prior_year_diff_pct NUMERIC(6, 2) DEFAULT 0,
  prior_year_diff_amt NUMERIC(12, 2) DEFAULT 0,
  best_year_diff_pct NUMERIC(6, 2) DEFAULT 0,
  best_year_diff_amt NUMERIC(12, 2) DEFAULT 0,
  is_best_year BOOLEAN NOT NULL DEFAULT FALSE,
  top_discount_code TEXT DEFAULT '',
  post_season_retrospective TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT season_past_snapshots_slug_year_unique UNIQUE (season_slug, year)
);

-- 3. Season Campaigns (Omnisend Email, SMS & Social Visual Archive)
CREATE TABLE IF NOT EXISTS public.season_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_slug TEXT NOT NULL,
  year INTEGER NOT NULL CHECK (year >= 2018 AND year <= 2035),
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms', 'social')),
  external_campaign_id TEXT NOT NULL,
  title TEXT NOT NULL,
  subject_line_or_copy TEXT NOT NULL DEFAULT '',
  preview_image_url TEXT NOT NULL DEFAULT '',
  campaign_url TEXT NOT NULL DEFAULT '',
  sent_at_pt TIMESTAMPTZ NOT NULL,
  total_clicks INTEGER NOT NULL DEFAULT 0,
  conversion_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
  revenue_generated NUMERIC(12, 2) NOT NULL DEFAULT 0,
  audience_size INTEGER NOT NULL DEFAULT 0,
  sms_cost_estimate NUMERIC(10, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT season_campaigns_ext_unique UNIQUE (season_slug, year, external_campaign_id)
);

-- 4. Season Assets & Tasks (Forward View, Mockup Approval & Live Verification)
CREATE TABLE IF NOT EXISTS public.season_assets_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  asset_type TEXT NOT NULL CHECK (asset_type IN (
    'desktop_banner',
    'mobile_banner',
    'teaser_banner',
    'exit_popup',
    'email',
    'sms_static',
    'social_post',
    'discount_code',
    'collection_setup'
  )),
  title TEXT NOT NULL,
  owner_name TEXT NOT NULL DEFAULT 'Unassigned',
  due_at_pt TIMESTAMPTZ NOT NULL,
  go_live_at_pt TIMESTAMPTZ NOT NULL,
  takedown_at_pt TIMESTAMPTZ NOT NULL,
  subject_or_copy TEXT NOT NULL DEFAULT '',
  asset_file_url TEXT DEFAULT '',
  mobile_asset_file_url TEXT DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  mobile_verified BOOLEAN NOT NULL DEFAULT FALSE,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'uploaded', 'approved', 'changes_requested')),
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  live_verified_by TEXT,
  live_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT season_assets_tasks_unique UNIQUE (season_id, asset_type, title)
);

-- 5. Season Guardrail Checks (Automated Pink Friday & Launch Safeguards)
CREATE TABLE IF NOT EXISTS public.season_guardrail_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  check_type TEXT NOT NULL CHECK (check_type IN (
    'discount_end_time',
    'discount_exclusions',
    'sms_credit_balance',
    'mobile_banner_wiring',
    'sku_active_not_draft',
    'collection_sort_order'
  )),
  status TEXT NOT NULL DEFAULT 'warning' CHECK (status IN ('pass', 'warning', 'fail')),
  details TEXT NOT NULL DEFAULT '',
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT season_guardrail_checks_unique UNIQUE (season_id, check_type)
);

-- 6. Claude Suggestions (Roxy-Governed AI Optimization & Learning Loop)
CREATE TABLE IF NOT EXISTS public.claude_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  suggestion_type TEXT NOT NULL CHECK (suggestion_type IN (
    'send_time',
    'subject_line',
    'art_direction',
    'offer_structure'
  )),
  prompt_version TEXT NOT NULL DEFAULT 'v1.0',
  system_prompt_text TEXT NOT NULL,
  prompt_approved_by_roxy BOOLEAN NOT NULL DEFAULT FALSE,
  suggestion_text TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  adopted BOOLEAN NOT NULL DEFAULT FALSE,
  next_year_actual_result TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT claude_suggestions_unique UNIQUE (season_id, suggestion_type, prompt_version)
);

-- 7. Season Team Checklists (Inventory, Web & Operations Readiness)
CREATE TABLE IF NOT EXISTS public.season_team_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  team TEXT NOT NULL CHECK (team IN ('inventory', 'web', 'operations')),
  item_label TEXT NOT NULL,
  sku_or_target TEXT NOT NULL DEFAULT '',
  stock_level INTEGER DEFAULT 0,
  sku_health TEXT DEFAULT 'healthy',
  sellout_risk_date TIMESTAMPTZ,
  go_live_at_pt TIMESTAMPTZ,
  takedown_at_pt TIMESTAMPTZ,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  verified_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT season_team_checklists_unique UNIQUE (season_id, team, item_label)
);

-- 8. Season Discount Codes (Shopify Sync & End-Time / Exclusion Guardrails)
CREATE TABLE IF NOT EXISTS public.season_discount_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id UUID NOT NULL REFERENCES public.seasons(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  store_scope TEXT NOT NULL DEFAULT 'KSC' CHECK (store_scope IN ('KSC', 'Jellyland', 'TKC')),
  discount_type TEXT NOT NULL DEFAULT 'percentage',
  value_label TEXT NOT NULL DEFAULT '',
  starts_at_pt TIMESTAMPTZ NOT NULL,
  ends_at_pt TIMESTAMPTZ NOT NULL,
  shopify_ends_at_pt TIMESTAMPTZ,
  usage_count INTEGER NOT NULL DEFAULT 0,
  sales_generated NUMERIC(12, 2) NOT NULL DEFAULT 0,
  excludes_lucky_bags BOOLEAN NOT NULL DEFAULT TRUE,
  excludes_subscription_box BOOLEAN NOT NULL DEFAULT TRUE,
  excludes_gift_cards BOOLEAN NOT NULL DEFAULT TRUE,
  uses_store_free_shipping BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT season_discount_codes_unique UNIQUE (season_id, code, store_scope)
);

-- Indexes for fast queries
CREATE INDEX IF NOT EXISTS idx_seasons_slug_year ON public.seasons (slug, year DESC);
CREATE INDEX IF NOT EXISTS idx_past_snapshots_slug_year ON public.season_past_snapshots (season_slug, year DESC);
CREATE INDEX IF NOT EXISTS idx_campaigns_slug_year ON public.season_campaigns (season_slug, year DESC, sent_at_pt DESC);
CREATE INDEX IF NOT EXISTS idx_assets_season_golive ON public.season_assets_tasks (season_id, go_live_at_pt ASC);
CREATE INDEX IF NOT EXISTS idx_guardrails_season ON public.season_guardrail_checks (season_id);
CREATE INDEX IF NOT EXISTS idx_claude_season ON public.claude_suggestions (season_id);
CREATE INDEX IF NOT EXISTS idx_checklists_season_team ON public.season_team_checklists (season_id, team);
CREATE INDEX IF NOT EXISTS idx_discount_codes_season ON public.season_discount_codes (season_id);

-- Updated_at triggers
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'seasons',
    'season_past_snapshots',
    'season_campaigns',
    'season_assets_tasks',
    'season_guardrail_checks',
    'claude_suggestions',
    'season_team_checklists',
    'season_discount_codes'
  ])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()', t, t);
  END LOOP;
END $$;

-- Row Level Security (Internal KSC team dashboard: open for authenticated/anon app read/write; tighten with Auth policies when SSO is added)
ALTER TABLE public.seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_past_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_assets_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_guardrail_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.claude_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_team_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_discount_codes ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'seasons',
    'season_past_snapshots',
    'season_campaigns',
    'season_assets_tasks',
    'season_guardrail_checks',
    'claude_suggestions',
    'season_team_checklists',
    'season_discount_codes'
  ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Allow full access for KSC dashboard" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Allow full access for KSC dashboard" ON public.%I FOR ALL USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;


-- Seasonal Operations Hub - DB-Driven Allowlist & RBAC (seasonal_app_users)
-- Zero hardcoded email lists in application code; all access derives strictly from public.seasonal_app_users.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.seasonal_app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  slack_user_id TEXT,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'marketing_lead', 'web_ops', 'viewer')),
  store_scope TEXT NOT NULL DEFAULT 'ALL' CHECK (store_scope IN ('ALL', 'KSC', 'Jellyland', 'TKC')),
  allowed_tabs TEXT[] NOT NULL DEFAULT ARRAY['past', 'forward']::TEXT[],
  permissions_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT DEFAULT 'system',
  updated_by TEXT DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seasonal_app_users_email ON public.seasonal_app_users (email);
CREATE INDEX IF NOT EXISTS idx_seasonal_app_users_role ON public.seasonal_app_users (role);
CREATE INDEX IF NOT EXISTS idx_seasonal_app_users_active ON public.seasonal_app_users (is_active);
CREATE INDEX IF NOT EXISTS idx_seasonal_app_users_scope ON public.seasonal_app_users (store_scope);

DROP TRIGGER IF EXISTS trg_seasonal_app_users_updated_at ON public.seasonal_app_users;
CREATE TRIGGER trg_seasonal_app_users_updated_at
  BEFORE UPDATE ON public.seasonal_app_users
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.seasonal_app_users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow service role and dashboard access to seasonal_app_users" ON public.seasonal_app_users;
CREATE POLICY "Allow service role and dashboard access to seasonal_app_users"
  ON public.seasonal_app_users
  FOR ALL
  USING (true)
  WITH CHECK (true);

-- Idempotent initial admin seeds: Zunair, Roxy, and Junaid
INSERT INTO public.seasonal_app_users (
  email, full_name, role, store_scope, allowed_tabs, permissions_json, is_active, created_by
)
VALUES
  ('zunair@kawaiislimecompany.com', 'Zunair K.', 'admin', 'ALL',
   ARRAY['past', 'forward', 'claude', 'teams', 'user_access']::TEXT[],
   '{"manage_user_access":true,"approve_assets":true,"approve_claude_prompts":true,"sync_integrations":true,"send_slack_alerts":true,"edit_guardrails":true}'::JSONB,
   TRUE, 'system'),
  ('roxy@kawaiislimecompany.com', 'Roxy Slime', 'admin', 'ALL',
   ARRAY['past', 'forward', 'claude', 'teams', 'user_access']::TEXT[],
   '{"manage_user_access":true,"approve_assets":true,"approve_claude_prompts":true,"sync_integrations":true,"send_slack_alerts":true,"edit_guardrails":true}'::JSONB,
   TRUE, 'system'),
  ('junaid@kawaiislimecompany.com', 'Junaid K.', 'admin', 'ALL',
   ARRAY['past', 'forward', 'claude', 'teams', 'user_access']::TEXT[],
   '{"manage_user_access":true,"approve_assets":true,"approve_claude_prompts":true,"sync_integrations":true,"send_slack_alerts":true,"edit_guardrails":true}'::JSONB,
   TRUE, 'system')
ON CONFLICT (email) DO UPDATE SET
  full_name = EXCLUDED.full_name,
  role = 'admin',
  store_scope = 'ALL',
  allowed_tabs = EXCLUDED.allowed_tabs,
  permissions_json = EXCLUDED.permissions_json,
  is_active = TRUE,
  updated_at = NOW();


-- KSC Seasonal Dashboard App - Idempotent Seed Data
-- Run after 20261203000000_init_seasonal_dashboard.sql

-- 1. Seasons (Single Source of Truth in UTC, rendered in America/Los_Angeles PT)
INSERT INTO public.seasons (name, slug, year, store_scope, start_at_pt, end_at_pt, status, notes)
VALUES
  (
    'Pink Friday',
    'pink-friday',
    2026,
    'KSC',
    '2026-11-27T08:00:00Z', -- Fri Nov 27, 2026 12:00 AM PST
    '2026-12-01T07:59:00Z', -- Mon Nov 30, 2026 11:59 PM PST (includes Cyber Monday EOD window)
    'completed',
    'Pink Friday 2026 (Friâ€“Mon EOD). Lessons logged: 12:01 PM Doorbuster->PF banner swap delayed ~58m, PINKFRIDAY2026 expired 11:59 AM instead of 11:59 PM, KSC/JL SMS credits ran low.'
  ),
  (
    'Pink Friday',
    'pink-friday',
    2027,
    'KSC',
    '2027-11-26T05:00:00Z', -- Thu Nov 25, 2027 9:00 PM PST (Roxy rule: start 9pm PST next year)
    '2027-11-30T07:59:00Z', -- Mon Nov 29, 2027 11:59 PM PST
    'draft',
    'Pink Friday 2027 Planner: Starting at 9:00 PM PST Thursday per Roxy rule. All banners require verified mobile versions.'
  ),
  (
    'Cyber Monday',
    'cyber-monday',
    2026,
    'KSC',
    '2026-11-30T08:00:00Z', -- Mon Nov 30, 2026 12:00 AM PST
    '2026-12-01T07:59:00Z', -- Mon Nov 30, 2026 11:59 PM PST
    'completed',
    'Cyber Monday 2026: Confirmed 11:59 PM PT end time (resolved 11:29pm vs 11:59pm recap mismatch). IT Geeks standby manual swap ready.'
  ),
  (
    'Thanksgiving',
    'thanksgiving',
    2026,
    'KSC',
    '2026-11-26T20:00:00Z', -- Thu Nov 26, 2026 12:00 PM PST (Teaser window)
    '2026-11-27T07:59:00Z', -- Thu Nov 26, 2026 11:59 PM PST
    'completed',
    'Teaser banner only: Roxy rule states no sale banner before exact sale start.'
  ),
  (
    'Christmas',
    'christmas',
    2026,
    'KSC',
    '2026-12-10T08:00:00Z', -- Thu Dec 10, 2026 12:00 AM PST
    '2026-12-26T07:59:00Z', -- Fri Dec 25, 2026 11:59 PM PST
    'in_progress',
    'Priority Q4 Launch: Christmas 2026 storefront, gift guide, and Flow sale-tag timers. Shop All sorted with Christmas on top.'
  ),
  (
    'Winter',
    'winter',
    2027,
    'KSC',
    '2027-01-05T08:00:00Z', -- Tue Jan 5, 2027 12:00 AM PST
    '2027-01-25T07:59:00Z', -- Sun Jan 24, 2027 11:59 PM PST
    'draft',
    'Winter 2027 clearance & cozy slime collection drop.'
  ),
  (
    'Valentine''s',
    'valentines',
    2027,
    'KSC',
    '2027-02-01T08:00:00Z', -- Mon Feb 1, 2027 12:00 AM PST
    '2027-02-15T07:59:00Z', -- Sun Feb 14, 2027 11:59 PM PST
    'draft',
    'Valentine''s 2027 fixed-month schedule.'
  ),
  (
    'Easter',
    'easter',
    2027,
    'KSC',
    '2027-03-15T07:00:00Z', -- Mon Mar 15, 2027 12:00 AM PDT
    '2027-03-29T06:59:00Z', -- Sun Mar 28, 2027 11:59 PM PDT (Easter 2027 = Mar 28)
    'draft',
    'Moving-date holiday tied to real Easter date: Sun Mar 28, 2027 (Apr 16 in 2028).'
  ),
  (
    'Fall',
    'fall',
    2026,
    'KSC',
    '2026-09-15T07:00:00Z', -- Tue Sep 15, 2026 12:00 AM PDT
    '2026-11-01T06:59:00Z', -- Sat Oct 31, 2026 11:59 PM PDT
    'completed',
    'Fall & Halloween 2026 collection. Keep SKUs controlled by inventory, never Draft.'
  )
ON CONFLICT (slug, year, store_scope) DO UPDATE SET
  name = EXCLUDED.name,
  start_at_pt = EXCLUDED.start_at_pt,
  end_at_pt = EXCLUDED.end_at_pt,
  status = EXCLUDED.status,
  notes = EXCLUDED.notes;

-- 2. Past Snapshots (Pink Friday 2018-2026, Best Year = 2025)
INSERT INTO public.season_past_snapshots (
  season_slug, year, window_start_pt, window_end_pt, total_sales,
  prior_year_diff_pct, prior_year_diff_amt, best_year_diff_pct, best_year_diff_amt,
  is_best_year, top_discount_code, post_season_retrospective
)
VALUES
  ('pink-friday', 2026, '2026-11-27T08:00:00Z', '2026-12-01T07:59:59Z', 289640.00, -9.05, -28810.00, -9.05, -28810.00, FALSE, 'PINKFRIDAY2026',
   'Day 1 opened +2% YoY and KSC SMS lifted +8%, but Doorbuster banner lingered ~58m past 12:00 PM PT, PINKFRIDAY2026 expired at 11:59 AM instead of 11:59 PM Sun, and KSC/JL SMS credits ran out before Doorbuster.'),
  ('pink-friday', 2025, '2025-11-28T08:00:00Z', '2025-12-02T07:59:59Z', 318450.00, 30.00, 73490.00, 0.00, 0.00, TRUE, 'PINKFRIDAY25',
   'ALL-TIME BEST YEAR (+30.0% YoY). Clean midnight launch, timely SMS follow-up, and high-converting Lucky Bag bundle tiers drove peak Fridayâ€“Monday conversion.'),
  ('pink-friday', 2024, '2024-11-29T08:00:00Z', '2024-12-03T07:59:59Z', 244960.00, 9.06, 20360.00, -23.08, -73490.00, FALSE, 'PINK24',
   'Steady +9.06% lift; strong Cyber Monday recovery email offset softer Saturday afternoon.'),
  ('pink-friday', 2023, '2023-11-24T08:00:00Z', '2023-11-28T07:59:59Z', 224600.00, 11.55, 23250.00, -29.47, -93850.00, FALSE, 'PINKFRI23',
   'Expanded VIP early-access list and added static SMS preview card; mobile checkout conversion climbed to 4.1%.'),
  ('pink-friday', 2022, '2022-11-25T08:00:00Z', '2022-11-29T07:59:59Z', 201350.00, 12.55, 22450.00, -36.77, -117100.00, FALSE, 'KSCBF22',
   'First year crossing $200k over the 4-day Friâ€“Mon EOD window; Doorbuster Mystery Box sold out in 4 hours.'),
  ('pink-friday', 2021, '2021-11-26T08:00:00Z', '2021-11-30T07:59:59Z', 178900.00, 25.28, 36100.00, -43.82, -139550.00, FALSE, 'PINK2021',
   'Omnisend SMS introduced alongside email sequence; strong TikTok organic traffic spike.'),
  ('pink-friday', 2020, '2020-11-27T08:00:00Z', '2020-12-01T07:59:59Z', 142800.00, 36.98, 38550.00, -55.16, -175650.00, FALSE, 'PINKFRI20',
   'Pandemic e-commerce surge (+36.98% YoY); flat 25% sitewide code outperformed tiered cart thresholds.'),
  ('pink-friday', 2019, '2019-11-29T08:00:00Z', '2019-12-03T07:59:59Z', 104250.00, 32.97, 25850.00, -67.26, -214200.00, FALSE, 'SLIMEFRIDAY19',
   'First $100k+ Pink Friday weekend; introduced pastel Pink Friday branding over standard Black Friday.'),
  ('pink-friday', 2018, '2018-11-23T08:00:00Z', '2018-11-27T07:59:59Z', 78400.00, 0.00, 0.00, -75.38, -240050.00, FALSE, 'KSCBF18',
   'Baseline Omnisend archive year. Single Friday launch blast + Monday last-chance reminder.')
ON CONFLICT (season_slug, year) DO UPDATE SET
  window_start_pt = EXCLUDED.window_start_pt,
  window_end_pt = EXCLUDED.window_end_pt,
  total_sales = EXCLUDED.total_sales,
  prior_year_diff_pct = EXCLUDED.prior_year_diff_pct,
  prior_year_diff_amt = EXCLUDED.prior_year_diff_amt,
  best_year_diff_pct = EXCLUDED.best_year_diff_pct,
  best_year_diff_amt = EXCLUDED.best_year_diff_amt,
  is_best_year = EXCLUDED.is_best_year,
  top_discount_code = EXCLUDED.top_discount_code,
  post_season_retrospective = EXCLUDED.post_season_retrospective;

-- Also seed Christmas & Cyber Monday past snapshots for season switcher
INSERT INTO public.season_past_snapshots (
  season_slug, year, window_start_pt, window_end_pt, total_sales,
  prior_year_diff_pct, prior_year_diff_amt, best_year_diff_pct, best_year_diff_amt,
  is_best_year, top_discount_code, post_season_retrospective
)
VALUES
  ('christmas', 2025, '2025-12-10T08:00:00Z', '2025-12-26T07:59:59Z', 196400.00, 18.20, 30240.00, 0.00, 0.00, TRUE, 'MERRYKSC25',
   'Best Christmas season to date. Holiday Gift Guide collection shortcut drove 34% higher AOV.'),
  ('christmas', 2024, '2024-12-10T08:00:00Z', '2024-12-26T07:59:59Z', 166160.00, 11.40, 17000.00, -15.40, -30240.00, FALSE, 'HOLIDAY24',
   'Strong shipping cutoff urgency emails on Dec 16 & Dec 18.'),
  ('cyber-monday', 2026, '2026-11-30T08:00:00Z', '2026-12-01T07:59:59Z', 84200.00, -6.10, -5470.00, -6.10, -5470.00, FALSE, 'CYBER2026',
   'Manual standby swap prevented banner overlap; 15k non-clicker segment recovered late-day orders.'),
  ('cyber-monday', 2025, '2025-12-01T08:00:00Z', '2025-12-02T07:59:59Z', 89670.00, 22.50, 16470.00, 0.00, 0.00, TRUE, 'CYBER25',
   'Best Cyber Monday single-day volume.')
ON CONFLICT (season_slug, year) DO UPDATE SET
  total_sales = EXCLUDED.total_sales,
  is_best_year = EXCLUDED.is_best_year,
  post_season_retrospective = EXCLUDED.post_season_retrospective;

-- 3. Season Campaigns (Omnisend Email, SMS & Social 2018-2026)
INSERT INTO public.season_campaigns (
  season_slug, year, channel, external_campaign_id, title, subject_line_or_copy,
  preview_image_url, campaign_url, sent_at_pt, total_clicks, conversion_rate,
  revenue_generated, audience_size, sms_cost_estimate
)
VALUES
  -- 2026 Pink Friday
  ('pink-friday', 2026, 'email', 'omni-pf26-doorbuster', 'Doorbuster Launch Email', 'IT''S HERE! 30% OFF Doorbusters until Noon PT (Code: DOORBUSTER2026)',
   '/campaigns/pf-2026-email-doorbuster.svg', 'https://app.omnisend.com/campaigns/pf26-doorbuster', '2026-11-27T08:05:00Z', 6420, 4.85, 58400.00, 42500, 0.00),
  ('pink-friday', 2026, 'sms', 'omni-pf26-sms-main', 'Pink Friday 25% OFF SMS (Delayed Top-Up)', 'KSC PINK FRIDAY: 25% OFF sitewide with code PINKFRIDAY2026! Free shipping at $59+. Shop now!',
   '/campaigns/pf-2026-sms.svg', 'https://app.omnisend.com/campaigns/pf26-sms-main', '2026-11-27T23:15:00Z', 5180, 6.10, 46900.00, 37100, 944.00),
  ('pink-friday', 2026, 'email', 'omni-pf26-sat', 'Saturday Morning Pink Friday Drop', 'Pink Friday is LIVE: 25% OFF your favorite slimes + new Holiday drops',
   '/campaigns/pf-2026-email-sat.svg', 'https://app.omnisend.com/campaigns/pf26-sat', '2026-11-28T18:00:00Z', 4890, 3.92, 41200.00, 42100, 0.00),
  ('pink-friday', 2026, 'email', 'omni-pf26-sun-am', 'Sunday Morning Reminder', 'Don''t wait â€” Pink Friday 25% OFF ends TONIGHT at 11:59 PM PT!',
   '/campaigns/pf-2026-email-sun.svg', 'https://app.omnisend.com/campaigns/pf26-sun-am', '2026-11-29T17:00:00Z', 3610, 2.84, 29800.00, 41800, 0.00),
  ('pink-friday', 2026, 'email', 'omni-pf26-nonclickers', 'Sunday 15k Non-Clickers Resend', 'We fixed the code! Take 25% OFF with PINKFRIDAY2026 before midnight PT',
   '/campaigns/pf-2026-email-resend.svg', 'https://app.omnisend.com/campaigns/pf26-nonclickers', '2026-11-30T02:00:00Z', 2940, 3.75, 29140.00, 15100, 0.00),
  ('pink-friday', 2026, 'email', 'omni-pf26-cyber', 'Cyber Monday 12 AM Launch', 'CYBER MONDAY IS LIVE: Final hours for 25% OFF (CYBER2026)',
   '/campaigns/pf-2026-cyber.svg', 'https://app.omnisend.com/campaigns/pf26-cyber', '2026-11-30T08:00:00Z', 7150, 5.12, 84200.00, 42600, 0.00),

  -- 2025 Pink Friday (BEST YEAR)
  ('pink-friday', 2025, 'email', 'omni-pf25-launch', '2025 Pink Friday Midnight Blast', 'PINK FRIDAY STARTS NOW: 30% OFF + Mystery Slime Gift!',
   '/campaigns/pf-2025-email.svg', 'https://app.omnisend.com/campaigns/pf25-launch', '2025-11-28T08:00:00Z', 9420, 6.40, 118500.00, 39800, 0.00),
  ('pink-friday', 2025, 'sms', 'omni-pf25-sms', '2025 Doorbuster SMS', 'KSC: Doorbusters are LIVE! 30% OFF til noon PT only. Tap to shop!',
   '/campaigns/pf-2025-sms.svg', 'https://app.omnisend.com/campaigns/pf25-sms', '2025-11-28T16:30:00Z', 6840, 7.25, 74200.00, 35400, 890.00),
  ('pink-friday', 2025, 'social', 'social-pf25-reel', 'IG/TikTok Pink Friday Launch Reel', 'Pink Friday is officially LIVE at Kawaii Slime Company! 30% OFF all slimes + Lucky Bags!',
   '/campaigns/pf-2025-social.svg', 'https://instagram.com/kawaiislimecompany', '2025-11-28T17:00:00Z', 4120, 3.40, 36080.00, 92000, 0.00),
  ('pink-friday', 2025, 'email', 'omni-pf25-cyber', '2025 Cyber Monday Finale', 'CYBER MONDAY: Last chance for our biggest sale of 2025!',
   '/campaigns/pf-2025-cyber.svg', 'https://app.omnisend.com/campaigns/pf25-cyber', '2025-12-01T08:00:00Z', 7890, 5.65, 89670.00, 40100, 0.00),

  -- 2024 Pink Friday
  ('pink-friday', 2024, 'email', 'omni-pf24-launch', '2024 Pink Friday Main Campaign', 'PINK FRIDAY 2024: Up to 30% OFF Best-Selling Slimes!',
   '/campaigns/pf-2024-email.svg', 'https://app.omnisend.com/campaigns/pf24-launch', '2024-11-29T08:00:00Z', 7100, 5.10, 92400.00, 36000, 0.00),
  ('pink-friday', 2024, 'sms', 'omni-pf24-sms', '2024 Pink Friday SMS Alert', 'KSC Pink Friday is LIVE! Use PINK24 for 25% OFF today only!',
   '/campaigns/pf-2024-sms.svg', 'https://app.omnisend.com/campaigns/pf24-sms', '2024-11-29T18:00:00Z', 4950, 5.80, 54160.00, 31200, 780.00),

  -- 2023 Pink Friday
  ('pink-friday', 2023, 'email', 'omni-pf23-launch', '2023 Pink Friday VIP & Main', 'VIPs Go First: 25% OFF Pink Friday Slimes (PINKFRI23)',
   '/campaigns/pf-2023-email.svg', 'https://app.omnisend.com/campaigns/pf23-launch', '2023-11-24T08:00:00Z', 6250, 4.70, 81200.00, 33000, 0.00),
  ('pink-friday', 2023, 'sms', 'omni-pf23-sms', '2023 Static Card SMS', 'Pink Friday has landed at KSC! Shop limited holiday textures now.',
   '/campaigns/pf-2023-sms.svg', 'https://app.omnisend.com/campaigns/pf23-sms', '2023-11-24T17:30:00Z', 4100, 5.20, 44900.00, 27500, 680.00),

  -- 2022 Pink Friday
  ('pink-friday', 2022, 'email', 'omni-pf22-launch', '2022 Pink Friday Doorbuster', 'The Pinkest Friday Ever: 25% OFF + Doorbuster Mystery Boxes',
   '/campaigns/pf-2022-email.svg', 'https://app.omnisend.com/campaigns/pf22-launch', '2022-11-25T08:00:00Z', 5600, 4.45, 76500.00, 29400, 0.00),

  -- 2021 Pink Friday
  ('pink-friday', 2021, 'email', 'omni-pf21-launch', '2021 Pink Friday Weekend', 'Pink Friday Starts Now! Code PINK2021 for 25% OFF',
   '/campaigns/pf-2021-email.svg', 'https://app.omnisend.com/campaigns/pf21-launch', '2021-11-26T08:00:00Z', 4980, 4.20, 68200.00, 25000, 0.00),

  -- 2020 Pink Friday
  ('pink-friday', 2020, 'email', 'omni-pf20-launch', '2020 Pink Friday Launch', '25% OFF Everything! Kawaii Slime Pink Friday Sale',
   '/campaigns/pf-2020-email.svg', 'https://app.omnisend.com/campaigns/pf20-launch', '2020-11-27T08:00:00Z', 4420, 4.65, 61900.00, 21500, 0.00),

  -- 2019 Pink Friday
  ('pink-friday', 2019, 'email', 'omni-pf19-launch', '2019 Slime Friday Email', 'It''s Slime Friday! Save 20% Sitewide at KSC',
   '/campaigns/pf-2019-email.svg', 'https://app.omnisend.com/campaigns/pf19-launch', '2019-11-29T08:00:00Z', 3350, 3.85, 45200.00, 17800, 0.00),

  -- 2018 Pink Friday
  ('pink-friday', 2018, 'email', 'omni-pf18-launch', '2018 Archive Launch Email', 'Black Friday Slime Sale â€” 20% OFF All Weekend',
   '/campaigns/pf-2018-email.svg', 'https://app.omnisend.com/campaigns/pf18-launch', '2018-11-23T08:00:00Z', 2480, 3.40, 34900.00, 13200, 0.00),

  -- Christmas 2025 Archive
  ('christmas', 2025, 'email', 'omni-xmas25-giftguide', '2025 Holiday Gift Guide Email', 'Unwrap the Sweetest Holiday Slimes â€” Order by Dec 18 for Christmas!',
   '/campaigns/pf-2025-email.svg', 'https://app.omnisend.com/campaigns/xmas25-giftguide', '2025-12-12T18:00:00Z', 6120, 4.95, 72300.00, 39500, 0.00)
ON CONFLICT (season_slug, year, external_campaign_id) DO UPDATE SET
  title = EXCLUDED.title,
  subject_line_or_copy = EXCLUDED.subject_line_or_copy,
  preview_image_url = EXCLUDED.preview_image_url,
  total_clicks = EXCLUDED.total_clicks,
  conversion_rate = EXCLUDED.conversion_rate,
  revenue_generated = EXCLUDED.revenue_generated;

-- 4. Season Assets & Tasks (Forward View) for Pink Friday 2026 & Christmas 2026
DO $$
DECLARE
  pf26_id UUID;
  pf27_id UUID;
  xmas26_id UUID;
BEGIN
  SELECT id INTO pf26_id FROM public.seasons WHERE slug = 'pink-friday' AND year = 2026 AND store_scope = 'KSC';
  SELECT id INTO pf27_id FROM public.seasons WHERE slug = 'pink-friday' AND year = 2027 AND store_scope = 'KSC';
  SELECT id INTO xmas26_id FROM public.seasons WHERE slug = 'christmas' AND year = 2026 AND store_scope = 'KSC';

  -- Pink Friday 2026 Assets (Exact timestamps from Brief Section 7.1)
  INSERT INTO public.season_assets_tasks (
    season_id, asset_type, title, owner_name, due_at_pt, go_live_at_pt, takedown_at_pt,
    subject_or_copy, asset_file_url, mobile_asset_file_url, version, mobile_verified,
    approval_status, approved_by, approved_at, live_verified_by, live_verified_at
  )
  VALUES
    (pf26_id, 'teaser_banner', 'Pink Friday Teaser / Coming Soon Banner', 'Design Team',
     '2026-11-25T20:00:00Z', '2026-11-26T20:00:00Z', '2026-11-27T07:59:00Z',
     'PINK FRIDAY STARTS TONIGHT AT MIDNIGHT PT â€” Preview our Doorbusters & Save 25%!',
     '/campaigns/pf-2026-email-doorbuster.svg', '/campaigns/pf-2026-sms.svg', 1, TRUE,
     'approved', 'Roxy', '2026-11-25T23:30:00Z', 'IT Geeks', '2026-11-26T20:05:00Z'),

    (pf26_id, 'desktop_banner', 'Doorbuster Desktop Hero Banner', 'Design Team',
     '2026-11-25T20:00:00Z', '2026-11-27T08:00:00Z', '2026-11-27T20:00:00Z',
     'DOORBUSTER: 30% OFF Select Slimes until 12:00 PM (12:00) PT â€¢ Code: DOORBUSTER2026',
     '/campaigns/pf-2026-email-doorbuster.svg', '/campaigns/pf-2026-sms.svg', 2, TRUE,
     'approved', 'Roxy', '2026-11-26T01:00:00Z', 'Roxy (manual swap at 12:59 PM PT)', '2026-11-27T20:59:00Z'),

    (pf26_id, 'mobile_banner', 'Pink Friday Main Mobile Banner (Wired Spec)', 'Design Team',
     '2026-11-26T22:00:00Z', '2026-11-27T20:01:00Z', '2026-11-30T07:59:00Z',
     'PINK FRIDAY 25% OFF SITEWIDE â€¢ Code: PINKFRIDAY2026 â€¢ Ends Sun 11:59 PM (23:59) PT',
     '/campaigns/pf-2026-email-sat.svg', '/campaigns/pf-2026-sms.svg', 2, TRUE,
     'uploaded', NULL, NULL, NULL, NULL),

    (pf26_id, 'exit_popup', 'High-Contrast Exit-Intent Popup (Omnisend)', 'IT Geeks',
     '2026-11-26T20:00:00Z', '2026-11-27T08:00:00Z', '2026-12-01T07:59:00Z',
     'Wait! Take 25% OFF your order with code PINKFRIDAY2026 (High-contrast dark magenta on cream)',
     '/campaigns/pf-2026-email-sun.svg', '/campaigns/pf-2026-sms.svg', 2, TRUE,
     'changes_requested', 'Roxy', '2026-11-28T19:00:00Z', 'IT Geeks', '2026-11-27T08:15:00Z'),

    (pf26_id, 'sms_static', 'KSC Static Image SMS Blast (37k Contacts)', 'April & Junaid',
     '2026-11-26T22:00:00Z', '2026-11-27T23:15:00Z', '2026-11-30T07:59:00Z',
     'KSC PINK FRIDAY: 25% OFF with code PINKFRIDAY2026! Static PNG (not GIF). Exclude unverified AU.',
     '/campaigns/pf-2026-sms.svg', '/campaigns/pf-2026-sms.svg', 1, TRUE,
     'approved', 'Roxy', '2026-11-27T22:45:00Z', 'Junaid', '2026-11-27T23:20:00Z'),

    (pf26_id, 'email', 'Saturday 10 AM Email Campaign', 'Marketing Team',
     '2026-11-27T22:00:00Z', '2026-11-28T18:00:00Z', '2026-11-29T07:59:00Z',
     'Pink Friday is LIVE: 25% OFF your favorite slimes + new Holiday drops',
     '/campaigns/pf-2026-email-sat.svg', '/campaigns/pf-2026-sms.svg', 1, TRUE,
     'approved', 'Roxy', '2026-11-28T02:00:00Z', 'Roxy', '2026-11-28T18:05:00Z'),

    (pf26_id, 'discount_code', 'PINKFRIDAY2026 Code Window & Exclusions', 'Web Team',
     '2026-11-25T18:00:00Z', '2026-11-27T20:01:00Z', '2026-11-30T07:59:00Z',
     '25% OFF excluding Lucky Bags, Subscription Box, Gift Cards. Uses store-level $59+ free shipping.',
     '/campaigns/pf-2026-email-resend.svg', '/campaigns/pf-2026-sms.svg', 2, TRUE,
     'approved', 'Roxy', '2026-11-29T20:10:00Z', 'Roxy', '2026-11-29T20:15:00Z'),

    (pf26_id, 'collection_setup', 'Pink Friday Collection Sort & Shortcuts', 'Web Team',
     '2026-11-25T18:00:00Z', '2026-11-27T08:00:00Z', '2026-12-01T07:59:00Z',
     'Sort holiday/Pink Friday top; add mandatory collection description & Shop All sub-category shortcuts.',
     '/campaigns/pf-2026-cyber.svg', '/campaigns/pf-2026-sms.svg', 1, TRUE,
     'approved', 'Roxy', '2026-11-26T04:00:00Z', 'IT Geeks', '2026-11-27T08:10:00Z'),

    (pf26_id, 'social_post', 'Cyber Monday Final Hours Reel & Story', 'Social Team',
     '2026-11-29T20:00:00Z', '2026-11-30T17:00:00Z', '2026-12-01T07:59:00Z',
     'Final hours for CYBER2026! Shop before 11:59 PM (23:59) PT tonight!',
     '/campaigns/pf-2025-social.svg', '/campaigns/pf-2025-social.svg', 1, TRUE,
     'approved', 'Roxy', '2026-11-30T03:00:00Z', 'Social Team', '2026-11-30T17:05:00Z')
  ON CONFLICT (season_id, asset_type, title) DO NOTHING;

  -- Christmas 2026 Forward Planner Assets (Upcoming Launch!)
  INSERT INTO public.season_assets_tasks (
    season_id, asset_type, title, owner_name, due_at_pt, go_live_at_pt, takedown_at_pt,
    subject_or_copy, asset_file_url, mobile_asset_file_url, version, mobile_verified,
    approval_status
  )
  VALUES
    (xmas26_id, 'teaser_banner', 'Christmas Gift Guide Coming Soon Teaser', 'Design Team',
     '2026-12-07T20:00:00Z', '2026-12-08T20:00:00Z', '2026-12-10T07:59:00Z',
     'Holiday Slimes Arrive Dec 10 at 12:00 AM (00:00) PT â€” Sneak Peek Inside!',
     '/campaigns/pf-2025-email.svg', '/campaigns/pf-2025-sms.svg', 1, TRUE, 'approved'),
    (xmas26_id, 'desktop_banner', 'Christmas 2026 Desktop Homepage Hero', 'Design Team',
     '2026-12-08T22:00:00Z', '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z',
     'MERRY SLIME-MAS: Holiday Slimes & Stocking Stuffers â€¢ Free Shipping $59+',
     '/campaigns/pf-2025-email.svg', '/campaigns/pf-2025-sms.svg', 1, FALSE, 'uploaded'),
    (xmas26_id, 'mobile_banner', 'Christmas 2026 Mobile Homepage Banner', 'Design Team',
     '2026-12-08T22:00:00Z', '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z',
     'Mobile crop 1080x1350 with high-contrast badge â€” pending Roxy mobile check',
     '/campaigns/pf-2025-sms.svg', '/campaigns/pf-2025-sms.svg', 1, FALSE, 'pending'),
    (xmas26_id, 'sms_static', 'Christmas Shipping Cutoff Static SMS', 'April',
     '2026-12-15T20:00:00Z', '2026-12-16T18:00:00Z', '2026-12-19T07:59:00Z',
     'Order by Dec 18 11:59 PM (23:59) PT for Christmas delivery! Static image verified.',
     '/campaigns/pf-2026-sms.svg', '/campaigns/pf-2026-sms.svg', 1, TRUE, 'pending')
  ON CONFLICT (season_id, asset_type, title) DO NOTHING;

  -- Pink Friday 2027 Early Planner
  INSERT INTO public.season_assets_tasks (
    season_id, asset_type, title, owner_name, due_at_pt, go_live_at_pt, takedown_at_pt,
    subject_or_copy, asset_file_url, mobile_verified, approval_status
  )
  VALUES
    (pf27_id, 'desktop_banner', 'Pink Friday 2027 Early Launch Banner (9 PM PST)', 'Design Team',
     '2027-11-18T20:00:00Z', '2027-11-26T05:00:00Z', '2027-11-30T07:59:00Z',
     '2027 Early Start at Thu 9:00 PM (21:00) PT per Roxy post-mortem rule.',
     '/campaigns/pf-2026-email-sat.svg', FALSE, 'pending')
  ON CONFLICT (season_id, asset_type, title) DO NOTHING;

  -- 5. Discount Codes
  INSERT INTO public.season_discount_codes (
    season_id, code, store_scope, discount_type, value_label,
    starts_at_pt, ends_at_pt, shopify_ends_at_pt,
    usage_count, sales_generated,
    excludes_lucky_bags, excludes_subscription_box, excludes_gift_cards, uses_store_free_shipping, notes
  )
  VALUES
    (pf26_id, 'DOORBUSTER2026', 'KSC', 'percentage', '30% OFF Doorbusters',
     '2026-11-27T08:00:00Z', '2026-11-27T20:00:00Z', '2026-11-27T20:00:00Z',
     1420, 58400.00, TRUE, TRUE, TRUE, TRUE,
     'Ran Fri Nov 27 12:00 AM (00:00) PT to 12:00 PM (12:00) PT.'),
    (pf26_id, 'PINKFRIDAY2026', 'KSC', 'percentage', '25% OFF Sitewide',
     '2026-11-27T20:01:00Z', '2026-11-30T07:59:00Z', '2026-11-29T19:59:00Z',
     3810, 147040.00, TRUE, TRUE, TRUE, TRUE,
     'ALERT DETECTED: Shopify ended at Sun Nov 29 11:59 AM (11:59) PT instead of intended 11:59 PM (23:59) PT before manual re-enable.'),
    (pf26_id, 'CYBER2026', 'KSC', 'percentage', '25% OFF Cyber Monday',
     '2026-11-30T08:00:00Z', '2026-12-01T07:59:00Z', '2026-12-01T07:59:00Z',
     2190, 84200.00, TRUE, TRUE, TRUE, TRUE,
     'Confirmed Mon Nov 30 11:59 PM (23:59) PT expiration.'),
    (xmas26_id, 'MERRYKSC2026', 'KSC', 'percentage', '15% OFF Holiday Bundles',
     '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z', '2026-12-26T07:59:00Z',
     0, 0.00, TRUE, TRUE, TRUE, TRUE,
     'Pre-scheduled for Christmas 2026 window with full exclusions.')
  ON CONFLICT (season_id, code, store_scope) DO UPDATE SET
    shopify_ends_at_pt = EXCLUDED.shopify_ends_at_pt,
    usage_count = EXCLUDED.usage_count,
    sales_generated = EXCLUDED.sales_generated,
    notes = EXCLUDED.notes;

  -- 6. Guardrail Checks
  INSERT INTO public.season_guardrail_checks (season_id, check_type, status, details, verified_at)
  VALUES
    (pf26_id, 'discount_end_time', 'fail',
     'PINKFRIDAY2026 Shopify endsAt (Sun Nov 29 11:59 AM / 11:59 PT) mismatched Season Record (Sun Nov 29 11:59 PM / 23:59 PT) â€” caused 12-hour early cutoff.',
     '2026-11-29T20:15:00Z'),
    (pf26_id, 'discount_exclusions', 'pass',
     'Lucky Bags, Subscription Box, and Gift Cards excluded. Duplicate free-shipping rules removed in favor of store-level $59+ rule.',
     '2026-11-26T02:00:00Z'),
    (pf26_id, 'sms_credit_balance', 'warning',
     'KSC required $944 (only $49 pre-loaded) and Jellyland required $700 ($239 pre-loaded). Topped up late Fri afternoon PT; AU excluded until verified.',
     '2026-11-27T22:30:00Z'),
    (pf26_id, 'mobile_banner_wiring', 'warning',
     'Theme editor mobile slots were unwired at launch; temporary mobile images live while final crops are pending approval.',
     '2026-11-28T03:00:00Z'),
    (pf26_id, 'sku_active_not_draft', 'pass',
     'Seasonal SKUs switched from DRAFT back to ACTIVE controlled by inventory (dummy component SKU active for out-of-season slimes).',
     '2026-11-28T01:15:00Z'),
    (pf26_id, 'collection_sort_order', 'pass',
     'Shop All re-sorted with Christmas & Holiday on top; sub-category Shop All shortcuts queued.',
     '2026-11-28T04:00:00Z'),

    (xmas26_id, 'discount_end_time', 'pass',
     'MERRYKSC2026 matches Christmas 2026 end timestamp (Fri Dec 25, 2026 â€¢ 11:59 PM (23:59) PT).',
     '2026-12-02T18:00:00Z'),
    (xmas26_id, 'discount_exclusions', 'pass',
     'Lucky Bags, Subscription Box, Gift Cards & 12-month Bold prepaid check verified.',
     '2026-12-02T18:00:00Z'),
    (xmas26_id, 'sms_credit_balance', 'warning',
     'Pre-check: Ensure $1,100+ Omnisend SMS credits loaded 48h prior to Dec 16 Shipping Cutoff send.',
     NULL),
    (xmas26_id, 'mobile_banner_wiring', 'fail',
     'Christmas mobile banner still pending upload and theme wiring check before Dec 10 launch.',
     NULL),
    (xmas26_id, 'sku_active_not_draft', 'pass',
     'All 14 Christmas SKUs verified ACTIVE (inventory-managed, zero drafted SKUs).',
     '2026-12-02T19:00:00Z'),
    (xmas26_id, 'collection_sort_order', 'pass',
     'Christmas & Holiday Gift Guide pinned to #1 in Shop All.',
     '2026-12-02T19:00:00Z')
  ON CONFLICT (season_id, check_type) DO UPDATE SET
    status = EXCLUDED.status,
    details = EXCLUDED.details,
    verified_at = EXCLUDED.verified_at;

  -- 7. Claude Suggestions (Roxy Governance Gate)
  INSERT INTO public.claude_suggestions (
    season_id, suggestion_type, prompt_version, system_prompt_text,
    prompt_approved_by_roxy, suggestion_text, rationale, adopted, next_year_actual_result
  )
  VALUES
    (pf26_id, 'send_time', 'v1.0-pf',
     'You are KSC''s Seasonal Campaign Analyst. Analyze 2018-2026 Omnisend & Shopify Pink Friday performance in America/Los_Angeles PT. Recommend optimal email/SMS send windows, subject lines, and creative contrast rules while respecting store-level $59+ shipping.',
     TRUE,
     'Shift Pink Friday main launch from 12:00 AM PT to 9:00 PM PT Thursday night, and pre-schedule the 15k non-clicker resend segment for Sunday 6:00 PM PT.',
     '2025 Best Year early VIP capture + 2026 Sunday 15k non-clicker segment ($29,140 recovered) proved evening PT engagement outperforms midnight fatigue.',
     TRUE,
     'Queued for Pink Friday 2027 tracking (baseline 2026 Friâ€“Mon EOD: $289,640 vs Best Year $318,450).'),

    (pf26_id, 'art_direction', 'v1.1-pf',
     'Review KSC seasonal banner & popup assets for mobile legibility (1080x1350 crop), code visibility, and brand contrast (avoid soft-pink-on-soft-pink).',
     FALSE,
     'Use high-contrast berry-magenta badges (#BE185D) on cream (#FFFDF9) for exit-intent popups and place promo codes at >=28px bold font in the upper-third safe zone on mobile banners.',
     'Resolves 2026 Incident #4 (mobile code cut-off) and Incident #5 (low-contrast exit popup).',
     FALSE,
     'Awaiting Roxy prompt approval before generating Christmas 2026 & PF 2027 variations.'),

    (pf26_id, 'subject_line', 'v1.1-pf',
     'Generate 3 high-urgency Omnisend subject lines under 48 characters with explicit PT end-time clarity (AM/PM + 24h).',
     FALSE,
     'Test: "25% OFF Pink Friday Ends TONIGHT 11:59 PM PT ðŸŽ€" vs "Final Hours: Your 25% OFF Slime Cart Expires Soon".',
     'Eliminates customer ambiguity around noon vs midnight cutoff and lifts Sunday click-through rate.',
     FALSE,
     'Pending Roxy prompt approval.'),

    (xmas26_id, 'offer_structure', 'v1.0-xmas',
     'Evaluate KSC Christmas 2026 bundle tiers and shipping cutoff messaging against 2024â€“2025 Shopify AOV data.',
     FALSE,
     'Highlight the $59+ free shipping threshold dynamically in the Gift Guide hero and pair 15% OFF bundles (MERRYKSC2026) with Dec 18 shipping countdown.',
     'Avoids duplicate free-shipping discount codes while boosting AOV above $59.',
     FALSE,
     'Pending Roxy prompt approval.')
  ON CONFLICT (season_id, suggestion_type, prompt_version) DO NOTHING;

  -- 8. Team Checklists (Inventory, Web, Operations)
  INSERT INTO public.season_team_checklists (
    season_id, team, item_label, sku_or_target, stock_level, sku_health,
    sellout_risk_date, go_live_at_pt, takedown_at_pt, completed, verified_by
  )
  VALUES
    -- Pink Friday 2026 checklists
    (pf26_id, 'inventory', 'Verify Seasonal SKUs remain ACTIVE (never Draft)', 'KSC-PF-BUNDLE-01', 420, 'healthy',
     '2026-11-30T06:00:00Z', '2026-11-27T08:00:00Z', '2026-12-01T07:59:00Z', TRUE, 'Inventory Team'),
    (pf26_id, 'inventory', 'Dummy Component SKU for Out-of-Season Slimes', 'KSC-COMP-DUMMY', 9999, 'healthy',
     NULL, '2026-11-28T01:00:00Z', NULL, TRUE, 'Inventory Team'),
    (pf26_id, 'inventory', 'Audit 12-Month Prepaid Bold Subscription Variant', 'BOLD-PREPAID-12M', 0, 'action_needed',
     NULL, NULL, NULL, FALSE, NULL),
    (pf26_id, 'web', 'Doorbuster Banner Go-Live & Takedown Swap', 'Homepage Hero (Desktop + Mobile)', NULL, 'healthy',
     NULL, '2026-11-27T08:00:00Z', '2026-11-27T20:00:00Z', TRUE, 'Roxy (manual swap)'),
    (pf26_id, 'web', 'Shopify Flow: Add & Remove Sale Tags on Timer', 'Flow: KSC-PF-2026-Tags', NULL, 'healthy',
     NULL, '2026-11-27T20:01:00Z', '2026-11-30T07:59:00Z', TRUE, 'Junaid'),
    (pf26_id, 'operations', 'Pre-load Omnisend SMS Credits ($1,000 KSC / $700 JL)', 'Omnisend Billing', NULL, 'warning',
     NULL, '2026-11-26T20:00:00Z', NULL, TRUE, 'Roxy'),

    -- Christmas 2026 checklists
    (xmas26_id, 'inventory', 'Peppermint Bark Cloud Slime (Top Seller)', 'KSC-XMAS-PEP-01', 185, 'low_stock',
     '2026-12-16T08:00:00Z', '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z', TRUE, 'Inventory Team'),
    (xmas26_id, 'inventory', 'Gingerbread Cookie Butter Slime', 'KSC-XMAS-GIN-02', 640, 'healthy',
     '2026-12-22T08:00:00Z', '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z', TRUE, 'Inventory Team'),
    (xmas26_id, 'inventory', 'Hot Cocoa Marshmallow Floam (Missing Photo Check)', 'KSC-XMAS-COC-03', 310, 'missing_media',
     '2026-12-19T08:00:00Z', '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z', FALSE, NULL),
    (xmas26_id, 'inventory', 'North Pole Lucky Bag 2026 (Exclude from Discount)', 'KSC-LUCKY-XMAS', 500, 'healthy',
     '2026-12-21T08:00:00Z', '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z', TRUE, 'Inventory Team'),
    (xmas26_id, 'web', 'Wire Mobile Hero Banner Slot in Theme Customizer', 'Theme: sections/hero-mobile', NULL, 'action_needed',
     NULL, '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z', FALSE, NULL),
    (xmas26_id, 'web', 'Activate Shopify Flow Christmas Sale-Tag Timer', 'Flow: KSC-XMAS-2026-Tags', NULL, 'healthy',
     NULL, '2026-12-10T08:00:00Z', '2026-12-26T07:59:00Z', FALSE, NULL),
    (xmas26_id, 'operations', 'Post-Go-Live Incognito Desktop & Mobile Audit (2 AM PT)', 'kawaiislimecompany.com', NULL, 'healthy',
     NULL, '2026-12-10T10:00:00Z', NULL, FALSE, NULL)
  ON CONFLICT (season_id, team, item_label) DO NOTHING;
END $$;

-- 9. Initial Seasonal Operations Hub Admins (100% DB-driven RBAC allowlist)
INSERT INTO public.seasonal_app_users (
  email, full_name, role, store_scope, allowed_tabs, permissions_json, is_active, created_by
)
VALUES
  (
    'zunair@kawaiislimecompany.com',
    'Zunair K.',
    'admin',
    'ALL',
    ARRAY['past', 'forward', 'claude', 'teams', 'user_access']::TEXT[],
    '{"manage_user_access":true,"approve_assets":true,"approve_claude_prompts":true,"sync_integrations":true,"send_slack_alerts":true,"edit_guardrails":true}'::JSONB,
    TRUE,
    'system'
  ),
  (
    'roxy@kawaiislimecompany.com',
    'Roxy Slime',
    'admin',
    'ALL',
    ARRAY['past', 'forward', 'claude', 'teams', 'user_access']::TEXT[],
    '{"manage_user_access":true,"approve_assets":true,"approve_claude_prompts":true,"sync_integrations":true,"send_slack_alerts":true,"edit_guardrails":true}'::JSONB,
    TRUE,
    'system'
  ),
  (
    'junaid@kawaiislimecompany.com',
    'Junaid K.',
    'admin',
    'ALL',
    ARRAY['past', 'forward', 'claude', 'teams', 'user_access']::TEXT[],
    '{"manage_user_access":true,"approve_assets":true,"approve_claude_prompts":true,"sync_integrations":true,"send_slack_alerts":true,"edit_guardrails":true}'::JSONB,
    TRUE,
    'system'
  )
ON CONFLICT (email) DO UPDATE SET
  full_name = EXCLUDED.full_name,
  role = 'admin',
  store_scope = 'ALL',
  allowed_tabs = EXCLUDED.allowed_tabs,
  permissions_json = EXCLUDED.permissions_json,
  is_active = TRUE,
  updated_at = NOW();

-- 10. Multi-Brand (Jellyland & TKC) Seasons + Complete 8-Season Coverage (Zero Blank Screens)
INSERT INTO public.seasons (name, slug, year, store_scope, start_at_pt, end_at_pt, status, notes)
SELECT
  s.name,
  s.slug,
  s.year,
  b.scope,
  s.start_at_pt,
  s.end_at_pt,
  s.status,
  CASE
    WHEN b.scope = 'Jellyland' THEN s.name || ' â€” Jellyland Las Vegas retail + jellylandusa.com synchronized launch.'
    ELSE s.name || ' â€” TKC B2B wholesale pre-order & restock schedule.'
  END
FROM public.seasons s
CROSS JOIN (VALUES ('Jellyland'), ('TKC')) AS b(scope)
WHERE s.store_scope = 'KSC'
ON CONFLICT (slug, year, store_scope) DO NOTHING;

-- Fill snapshots for Cyber Monday, Thanksgiving, Winter, Fall, Valentine's, Easter
INSERT INTO public.season_past_snapshots (
  season_slug, year, window_start_pt, window_end_pt, total_sales,
  prior_year_diff_pct, prior_year_diff_amt, best_year_diff_pct, best_year_diff_amt,
  is_best_year, top_discount_code, post_season_retrospective
)
VALUES
  ('cyber-monday', 2026, '2026-11-30T08:00:00Z', '2026-12-01T07:59:59Z', 96420, 8.35, 7430, 0, 0, TRUE, 'CYBER2026', 'Cyber Monday 24h vault drop lifted final-evening recovery orders.'),
  ('thanksgiving', 2026, '2026-11-26T20:00:00Z', '2026-11-27T07:59:59Z', 41850, 11.10, 4180, 0, 0, TRUE, 'GRATEFULVIP', 'Thanksgiving teaser warmup built VIP cart readiness without early sale banners.'),
  ('winter', 2026, '2026-01-05T08:00:00Z', '2026-01-25T07:59:59Z', 78900, 6.20, 4600, 0, 0, TRUE, 'SNOWYSLIME26', 'Winter clearance + cozy cloud textures cleared Q4 overstock cleanly.'),
  ('fall', 2026, '2026-09-15T07:00:00Z', '2026-11-01T06:59:59Z', 138400, 14.50, 17520, 0, 0, TRUE, 'SPOOKYSLIME26', 'Halloween pumpkin & boba charm restocks drove peak October weekend volume.'),
  ('valentines', 2026, '2026-02-01T08:00:00Z', '2026-02-15T07:59:59Z', 112600, 9.80, 10050, 0, 0, TRUE, 'SWEETSLIME26', 'Valentine Crush Bundle & 2-pack gift tins exceeded forecast by 9.8%.'),
  ('easter', 2026, '2026-03-22T07:00:00Z', '2026-04-06T06:59:59Z', 94200, 7.40, 6490, 0, 0, TRUE, 'BUNNYSLIME26', 'Pastel Easter Egg bundle + spring charms maintained steady basket size.')
ON CONFLICT (season_slug, year) DO NOTHING;

-- Fill baseline campaigns, assets, guardrails, Claude playbooks & checklists for any season missing them
INSERT INTO public.season_campaigns (
  season_slug, year, channel, external_campaign_id, title, subject_line_or_copy,
  preview_image_url, campaign_url, sent_at_pt, total_clicks, conversion_rate, revenue_generated, audience_size, sms_cost_estimate
)
SELECT
  s.slug,
  2026,
  'email',
  'seed-' || s.slug || '-email-26',
  s.name || ' 2026 Launch Email',
  'âœ¨ ' || s.name || ' Collection Is Live â€” Shop Now Before 11:59 PM (23:59) PT',
  '/campaigns/pf-2026-email-sat.svg',
  'https://app.omnisend.com/campaigns',
  s.start_at_pt,
  3420,
  3.95,
  44200,
  91000,
  0
FROM public.seasons s
WHERE s.store_scope = 'KSC'
  AND NOT EXISTS (SELECT 1 FROM public.season_campaigns c WHERE c.season_slug = s.slug)
ON CONFLICT (season_slug, year, external_campaign_id) DO NOTHING;

INSERT INTO public.season_assets_tasks (
  season_id, asset_type, title, owner_name, due_at_pt, go_live_at_pt, takedown_at_pt,
  subject_or_copy, asset_file_url, mobile_asset_file_url, mobile_verified, approval_status
)
SELECT
  s.id,
  'desktop_banner',
  '[' || s.store_scope || '] ' || s.name || ' ' || s.year || ' Hero Banner (Desktop + Mobile)',
  'Design Team',
  s.start_at_pt,
  s.start_at_pt,
  s.end_at_pt,
  s.name || ' (' || s.store_scope || ') Homepage Hero & Mobile Frame',
  '/campaigns/pf-2026-email-sat.svg',
  '/campaigns/pf-2026-sms.svg',
  TRUE,
  CASE WHEN s.status = 'completed' THEN 'approved' ELSE 'uploaded' END
FROM public.seasons s
WHERE NOT EXISTS (SELECT 1 FROM public.season_assets_tasks a WHERE a.season_id = s.id)
ON CONFLICT (season_id, asset_type, title) DO NOTHING;

INSERT INTO public.season_guardrail_checks (season_id, check_type, status, details, verified_at)
SELECT s.id, chk.check_type, chk.status, '[' || s.store_scope || '] ' || chk.details, s.start_at_pt
FROM public.seasons s
CROSS JOIN (
  VALUES
    ('discount_end_time', 'pass', 'Discount expiration aligned to 11:59 PM (23:59) PT.'),
    ('discount_exclusions', 'pass', 'Lucky Bags, Subscription Box & Gift Cards excluded; $59+ free shipping active.'),
    ('sms_credit_balance', 'pass', 'Static PNG SMS creative ready with healthy Omnisend credit balance.'),
    ('mobile_banner_wiring', 'pass', 'Desktop (1920x700) & Mobile (1080x1350) theme sections verified.'),
    ('sku_active_not_draft', 'warning', 'Confirm seasonal SKUs remain Active (inventory-gated, never Draft).'),
    ('collection_sort_order', 'pass', 'Shop All top 12 slots highlight current seasonal drops.')
) AS chk(check_type, status, details)
WHERE NOT EXISTS (SELECT 1 FROM public.season_guardrail_checks g WHERE g.season_id = s.id AND g.check_type = chk.check_type)
ON CONFLICT (season_id, check_type) DO NOTHING;

INSERT INTO public.claude_suggestions (
  season_id, suggestion_type, prompt_version, system_prompt_text,
  prompt_approved_by_roxy, suggestion_text, rationale, adopted, next_year_actual_result
)
SELECT
  s.id,
  'send_time',
  'playbook-v1',
  'Analyze ' || s.name || ' ' || s.year || ' (' || s.store_scope || ') Shopify & Omnisend performance in America/Los_Angeles (PT).',
  TRUE,
  'Open VIP early access at 7:00 PM (19:00) PT, trigger main hero + static PNG SMS at 9:00 PM (21:00) PT, and schedule non-clicker resend 18h before 11:59 PM (23:59) PT close.',
  'Curated Seasonal Playbook: Maximizes evening PT engagement and prevents early promo shutoff.',
  (s.status = 'completed'),
  'Baseline logged for next-year YoY comparison.'
FROM public.seasons s
WHERE NOT EXISTS (SELECT 1 FROM public.claude_suggestions c WHERE c.season_id = s.id)
ON CONFLICT (season_id, suggestion_type, prompt_version) DO NOTHING;

INSERT INTO public.season_team_checklists (
  season_id, team, item_label, sku_or_target, stock_level, sku_health, go_live_at_pt, takedown_at_pt, completed
)
SELECT
  s.id,
  t.team,
  '[' || s.store_scope || '] ' || s.name || ' ' || t.label,
  t.target,
  t.stock,
  t.health,
  s.start_at_pt,
  s.end_at_pt,
  (s.status = 'completed')
FROM public.seasons s
CROSS JOIN (
  VALUES
    ('inventory', 'Hero Signature Slime Batch Active (Zero Draft)', 'SEASON-HERO-SKU', 640, 'healthy'),
    ('web', 'Wire Desktop + Mobile Banners & Collection Sort Order', '/collections/seasonal', NULL::INTEGER, 'healthy'),
    ('operations', 'Confirm 11:59 PM (23:59) PT Promo End Time & Exclusions', 'PROMO-GUARDRAIL', NULL::INTEGER, 'healthy')
) AS t(team, label, target, stock, health)
WHERE NOT EXISTS (SELECT 1 FROM public.season_team_checklists c WHERE c.season_id = s.id AND c.team = t.team)
ON CONFLICT (season_id, team, item_label) DO NOTHING;

