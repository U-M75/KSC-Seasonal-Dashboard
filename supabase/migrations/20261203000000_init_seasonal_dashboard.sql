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
