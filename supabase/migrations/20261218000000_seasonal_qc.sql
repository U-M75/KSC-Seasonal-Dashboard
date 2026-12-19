-- Seasonal Operations Hub QC, scope, metrics and persistent OTP migration.
-- Safe to run after the original schema/seed files. Review and back up production first.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- One-time markers keep legacy data backfills from overwriting later manual corrections.
CREATE TABLE IF NOT EXISTS public.seasonal_schema_meta (
  key TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION public.seasonal_qc_backfill_once(p_key TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.seasonal_schema_meta (key) VALUES (p_key)
  ON CONFLICT (key) DO NOTHING;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.seasonal_qc_backfill_once(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seasonal_qc_backfill_once(TEXT) TO service_role;

-- Season names and year-round Active inventory rule.
ALTER TABLE public.seasons DROP CONSTRAINT IF EXISTS seasons_name_check;
ALTER TABLE public.seasons ADD CONSTRAINT seasons_name_check CHECK (name IN (
  'Pink Friday', 'Cyber Monday', 'Thanksgiving', 'Christmas', 'Winter',
  'Lunar Year', 'Fall', 'Valentine''s', 'Easter'
));
-- Inclusive season ends: normalize legacy final-minute values once.
DO $$ BEGIN
  IF public.seasonal_qc_backfill_once('season_end_final_second_v1') THEN
    UPDATE public.seasons
    SET end_at_pt = end_at_pt + interval '59 seconds'
    WHERE date_part('minute', end_at_pt) = 59 AND date_part('second', end_at_pt) = 0;
  END IF;
END $$;

-- Past snapshots: website scope, honest source labels and comparison availability.
ALTER TABLE public.season_past_snapshots ADD COLUMN IF NOT EXISTS store_scope TEXT NOT NULL DEFAULT 'KSC';
ALTER TABLE public.season_past_snapshots ADD COLUMN IF NOT EXISTS data_source TEXT NOT NULL DEFAULT 'seed';
ALTER TABLE public.season_past_snapshots ADD COLUMN IF NOT EXISTS sales_basis TEXT NOT NULL DEFAULT 'Unverified historical/dashboard value; not a live Shopify sync.';
ALTER TABLE public.season_past_snapshots ADD COLUMN IF NOT EXISTS currency_code TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE public.season_past_snapshots ADD COLUMN IF NOT EXISTS prior_year_comparison_available BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.season_past_snapshots ADD COLUMN IF NOT EXISTS best_year_comparison_available BOOLEAN NOT NULL DEFAULT TRUE;
DO $$ BEGIN
  IF public.seasonal_qc_backfill_once('snapshot_end_final_second_v1') THEN
    UPDATE public.season_past_snapshots
    SET window_end_pt = window_end_pt + interval '59 seconds'
    WHERE date_part('minute', window_end_pt) = 59 AND date_part('second', window_end_pt) = 0;
  END IF;
END $$;
UPDATE public.season_past_snapshots SET store_scope = 'KSC' WHERE store_scope IS NULL OR store_scope NOT IN ('KSC','Jellyland','TKC');
UPDATE public.season_past_snapshots SET data_source = 'seed' WHERE data_source IS NULL OR data_source NOT IN ('live','seed');
ALTER TABLE public.season_past_snapshots ALTER COLUMN store_scope SET NOT NULL;
ALTER TABLE public.season_past_snapshots ALTER COLUMN data_source SET NOT NULL;
ALTER TABLE public.season_past_snapshots DROP CONSTRAINT IF EXISTS season_past_snapshots_store_scope_check;
ALTER TABLE public.season_past_snapshots ADD CONSTRAINT season_past_snapshots_store_scope_check CHECK (store_scope IN ('KSC','Jellyland','TKC'));
ALTER TABLE public.season_past_snapshots DROP CONSTRAINT IF EXISTS season_past_snapshots_data_source_check;
ALTER TABLE public.season_past_snapshots ADD CONSTRAINT season_past_snapshots_data_source_check CHECK (data_source IN ('live','seed'));
ALTER TABLE public.season_past_snapshots DROP CONSTRAINT IF EXISTS season_past_snapshots_slug_year_unique;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'season_past_snapshots_slug_year_scope_unique') THEN
    ALTER TABLE public.season_past_snapshots ADD CONSTRAINT season_past_snapshots_slug_year_scope_unique UNIQUE (season_slug, year, store_scope);
  END IF;
END $$;

-- Campaign archive: scope plus only the metrics explicitly supplied by Reports.
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS store_scope TEXT NOT NULL DEFAULT 'KSC';
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS data_source TEXT NOT NULL DEFAULT 'seed';
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS campaign_status TEXT;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS campaign_type TEXT;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS sent_count INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS delivered_count INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS delivery_failed_count INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS delivery_failure_rate NUMERIC(7,2);
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS bounced_count INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS bounce_rate NUMERIC(7,2);
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS opened_count INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS opened_total_count INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS open_rate NUMERIC(7,2);
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS spam_complaint_count INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS spam_complaint_rate NUMERIC(7,2);
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS unique_clicks INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS attributed_orders INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS attributed_order_rate NUMERIC(7,2);
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS unsubscribed_count INTEGER;
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS unsubscribe_rate NUMERIC(7,2);
ALTER TABLE public.season_campaigns ADD COLUMN IF NOT EXISTS metrics_updated_at TIMESTAMPTZ;
-- Missing metrics are NULL, not fabricated zeroes. Seed inserts still supply numbers.
ALTER TABLE public.season_campaigns ALTER COLUMN total_clicks DROP NOT NULL;
ALTER TABLE public.season_campaigns ALTER COLUMN conversion_rate DROP NOT NULL;
ALTER TABLE public.season_campaigns ALTER COLUMN revenue_generated DROP NOT NULL;
ALTER TABLE public.season_campaigns ALTER COLUMN audience_size DROP NOT NULL;
DO $$ BEGIN
  IF public.seasonal_qc_backfill_once('campaign_scope_prefix_v1') THEN
    UPDATE public.season_campaigns SET store_scope = 'Jellyland' WHERE lower(external_campaign_id) LIKE 'jellyland-%';
    UPDATE public.season_campaigns SET store_scope = 'TKC' WHERE lower(external_campaign_id) LIKE 'tkc-%';
  END IF;
END $$;
UPDATE public.season_campaigns SET store_scope = 'KSC' WHERE store_scope IS NULL OR store_scope NOT IN ('KSC','Jellyland','TKC');
UPDATE public.season_campaigns SET data_source = 'seed' WHERE data_source IS NULL OR data_source NOT IN ('live','seed');
ALTER TABLE public.season_campaigns ALTER COLUMN store_scope SET NOT NULL;
ALTER TABLE public.season_campaigns ALTER COLUMN data_source SET NOT NULL;
ALTER TABLE public.season_campaigns DROP CONSTRAINT IF EXISTS season_campaigns_store_scope_check;
ALTER TABLE public.season_campaigns ADD CONSTRAINT season_campaigns_store_scope_check CHECK (store_scope IN ('KSC','Jellyland','TKC'));
ALTER TABLE public.season_campaigns DROP CONSTRAINT IF EXISTS season_campaigns_data_source_check;
ALTER TABLE public.season_campaigns ADD CONSTRAINT season_campaigns_data_source_check CHECK (data_source IN ('live','seed'));
ALTER TABLE public.season_campaigns DROP CONSTRAINT IF EXISTS season_campaigns_ext_unique;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'season_campaigns_ext_scope_unique') THEN
    ALTER TABLE public.season_campaigns ADD CONSTRAINT season_campaigns_ext_scope_unique UNIQUE (season_slug, year, external_campaign_id, store_scope);
  END IF;
END $$;

-- Move explicitly identified Cyber Monday email rows out of Pink Friday without
-- overwriting an already-correct target row.
DO $$ BEGIN
  IF public.seasonal_qc_backfill_once('cyber_campaign_backfill_v1') THEN
UPDATE public.season_campaigns AS source
  SET season_slug = 'cyber-monday'
  WHERE source.season_slug = 'pink-friday'
    AND (
      source.external_campaign_id ILIKE '%cyber%'
      OR source.title ILIKE '%cyber monday%'
      OR source.subject_line_or_copy ILIKE '%cyber monday%'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.season_campaigns AS target
      WHERE target.season_slug = 'cyber-monday'
        AND target.year = source.year
        AND target.external_campaign_id = source.external_campaign_id
        AND target.store_scope = source.store_scope
    );
  END IF;
END $$;

-- Forward task categories and version-bound live attestation.
ALTER TABLE public.season_assets_tasks ADD COLUMN IF NOT EXISTS live_verified_version INTEGER;
ALTER TABLE public.season_assets_tasks DROP CONSTRAINT IF EXISTS season_assets_tasks_asset_type_check;
ALTER TABLE public.season_assets_tasks ADD CONSTRAINT season_assets_tasks_asset_type_check CHECK (asset_type IN (
  'desktop_banner','mobile_banner','teaser_banner','exit_popup','email','sms_static',
  'social_post','discount_code','discount_creation','email_marketing','reporting','collection_setup'
));

-- Claude output must be labeled curated or live. Legacy boolean-only approvals
-- are invalidated: live generation requires a verified approver and exact prompt hash.
ALTER TABLE public.claude_suggestions ADD COLUMN IF NOT EXISTS generation_mode TEXT NOT NULL DEFAULT 'curated';
ALTER TABLE public.claude_suggestions ADD COLUMN IF NOT EXISTS prompt_approved_by TEXT;
ALTER TABLE public.claude_suggestions ADD COLUMN IF NOT EXISTS prompt_approved_at TIMESTAMPTZ;
ALTER TABLE public.claude_suggestions ADD COLUMN IF NOT EXISTS prompt_approval_sha256 TEXT;
UPDATE public.claude_suggestions
SET prompt_approved_by_roxy = FALSE,
    prompt_approved_by = NULL,
    prompt_approved_at = NULL,
    prompt_approval_sha256 = NULL
WHERE prompt_approved_by_roxy = TRUE
  AND (
    prompt_approved_by IS NULL
    OR prompt_approved_at IS NULL
    OR prompt_approval_sha256 IS NULL
    OR prompt_approval_sha256 <> encode(digest(system_prompt_text, 'sha256'), 'hex')
  );
UPDATE public.claude_suggestions
SET prompt_approved_by = NULL,
    prompt_approved_at = NULL,
    prompt_approval_sha256 = NULL
WHERE prompt_approved_by_roxy = FALSE;
ALTER TABLE public.claude_suggestions DROP CONSTRAINT IF EXISTS claude_suggestions_verified_approval_check;
ALTER TABLE public.claude_suggestions ADD CONSTRAINT claude_suggestions_verified_approval_check CHECK (
  (
    prompt_approved_by_roxy = FALSE
    AND prompt_approved_by IS NULL
    AND prompt_approved_at IS NULL
    AND prompt_approval_sha256 IS NULL
  )
  OR
  (
    prompt_approved_by_roxy = TRUE
    AND prompt_approved_by IS NOT NULL
    AND prompt_approved_at IS NOT NULL
    AND prompt_approval_sha256 = encode(digest(system_prompt_text, 'sha256'), 'hex')
  )
);
UPDATE public.claude_suggestions SET generation_mode = 'curated' WHERE generation_mode IS NULL OR generation_mode NOT IN ('curated','live');
ALTER TABLE public.claude_suggestions ALTER COLUMN generation_mode SET NOT NULL;
ALTER TABLE public.claude_suggestions DROP CONSTRAINT IF EXISTS claude_suggestions_generation_mode_check;
ALTER TABLE public.claude_suggestions ADD CONSTRAINT claude_suggestions_generation_mode_check CHECK (generation_mode IN ('curated','live'));

-- Per-website, per-variant team planning fields. These are instructions only;
-- the application never changes Shopify price/status automatically.
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS store_scope TEXT NOT NULL DEFAULT 'KSC';
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS product_id TEXT;
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS variant_id TEXT;
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS product_title TEXT;
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS variant_title TEXT;
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS target_status TEXT;
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS current_price NUMERIC(12,2);
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS requested_price NUMERIC(12,2);
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS comments TEXT;
ALTER TABLE public.season_team_checklists ADD COLUMN IF NOT EXISTS task_type TEXT;
DO $$ BEGIN
  IF public.seasonal_qc_backfill_once('checklist_scope_backfill_v1') THEN
    UPDATE public.season_team_checklists AS checklist
    SET store_scope = season.store_scope
    FROM public.seasons AS season
    WHERE season.id = checklist.season_id
      AND (checklist.store_scope IS NULL OR checklist.store_scope = 'KSC')
      AND season.store_scope <> 'KSC';
  END IF;
END $$;
UPDATE public.season_team_checklists SET store_scope = 'KSC' WHERE store_scope IS NULL OR store_scope NOT IN ('KSC','Jellyland','TKC');
ALTER TABLE public.season_team_checklists ALTER COLUMN store_scope SET NOT NULL;
-- Preserve legacy Draft plans for human review. Never silently activate them.
UPDATE public.season_team_checklists
SET comments = concat_ws(E'\n', comments, 'LEGACY DRAFT — REVIEW REQUIRED. Seasonal products must remain Active year-round; no automatic Shopify change was made.')
WHERE lower(target_status) = 'draft'
  AND (comments IS NULL OR comments NOT LIKE '%LEGACY DRAFT — REVIEW REQUIRED%');
ALTER TABLE public.season_team_checklists DROP CONSTRAINT IF EXISTS season_team_checklists_store_scope_check;
ALTER TABLE public.season_team_checklists ADD CONSTRAINT season_team_checklists_store_scope_check CHECK (store_scope IN ('KSC','Jellyland','TKC'));
ALTER TABLE public.season_team_checklists DROP CONSTRAINT IF EXISTS season_team_checklists_target_status_check;
ALTER TABLE public.season_team_checklists ADD CONSTRAINT season_team_checklists_target_status_check CHECK (target_status IS NULL OR target_status IN ('active','no_change','draft'));
ALTER TABLE public.season_team_checklists DROP CONSTRAINT IF EXISTS season_team_checklists_task_type_check;
ALTER TABLE public.season_team_checklists ADD CONSTRAINT season_team_checklists_task_type_check CHECK (task_type IS NULL OR task_type IN ('sku_status','price_change','web_task','operations_task'));

-- Move explicitly Cyber-named discount planning rows to the matching Cyber Monday
-- season, preserving scope/year and avoiding unique conflicts.
DO $$ BEGIN
  IF public.seasonal_qc_backfill_once('cyber_discount_backfill_v1') THEN
UPDATE public.season_discount_codes AS source
  SET season_id = target_season.id
  FROM public.seasons AS source_season, public.seasons AS target_season
  WHERE source.season_id = source_season.id
    AND source_season.slug = 'pink-friday'
    AND target_season.slug = 'cyber-monday'
    AND target_season.year = source_season.year
    AND target_season.store_scope = source.store_scope
    AND source.code ILIKE '%cyber%'
    AND NOT EXISTS (
      SELECT 1 FROM public.season_discount_codes AS target
      WHERE target.season_id = target_season.id
        AND target.code = source.code
        AND target.store_scope = source.store_scope
    );
  END IF;
END $$;

-- Normalize allowlist identities for exact, case-insensitive-by-convention lookup.
UPDATE public.seasonal_app_users SET email = lower(trim(email));

-- New application users default to one website, never ALL. Existing explicit
-- ALL admins are preserved; invalid legacy roles/scopes fail this migration safely.
ALTER TABLE public.seasonal_app_users ALTER COLUMN store_scope SET DEFAULT 'KSC';
ALTER TABLE public.seasonal_app_users DROP CONSTRAINT IF EXISTS seasonal_app_users_store_scope_check;
ALTER TABLE public.seasonal_app_users ADD CONSTRAINT seasonal_app_users_store_scope_check
  CHECK (store_scope IN ('ALL','KSC','Jellyland','TKC'));
ALTER TABLE public.seasonal_app_users DROP CONSTRAINT IF EXISTS seasonal_app_users_role_check;
ALTER TABLE public.seasonal_app_users ADD CONSTRAINT seasonal_app_users_role_check
  CHECK (role IN ('admin','marketing_lead','web_ops','viewer'));
ALTER TABLE public.seasonal_app_users DROP CONSTRAINT IF EXISTS seasonal_app_users_allowed_tabs_check;
ALTER TABLE public.seasonal_app_users ADD CONSTRAINT seasonal_app_users_allowed_tabs_check
  CHECK (allowed_tabs <@ ARRAY['past','forward','claude','teams','user_access']::TEXT[]);

-- Persistent OTP challenges. No plaintext OTP is stored; only its HMAC hash.
CREATE TABLE IF NOT EXISTS public.seasonal_otp_challenges (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL,
  user_id TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT 'signin' CHECK (purpose IN ('signin','elevation')),
  code_hash TEXT NOT NULL,
  slack_channel TEXT,
  slack_message_ts TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5),
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS id UUID DEFAULT gen_random_uuid();
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS purpose TEXT;
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS code_hash TEXT;
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS slack_channel TEXT;
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS slack_message_ts TEXT;
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS used_at TIMESTAMPTZ;
ALTER TABLE public.seasonal_otp_challenges ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.seasonal_otp_challenges ALTER COLUMN purpose SET DEFAULT 'signin';
ALTER TABLE public.seasonal_otp_challenges ALTER COLUMN email SET NOT NULL;
ALTER TABLE public.seasonal_otp_challenges ALTER COLUMN purpose SET NOT NULL;
ALTER TABLE public.seasonal_otp_challenges ALTER COLUMN code_hash SET NOT NULL;
ALTER TABLE public.seasonal_otp_challenges ALTER COLUMN expires_at SET NOT NULL;
ALTER TABLE public.seasonal_otp_challenges DROP CONSTRAINT IF EXISTS seasonal_otp_challenges_purpose_check;
ALTER TABLE public.seasonal_otp_challenges ADD CONSTRAINT seasonal_otp_challenges_purpose_check
  CHECK (purpose IN ('signin','elevation'));
ALTER TABLE public.seasonal_otp_challenges DROP CONSTRAINT IF EXISTS seasonal_otp_challenges_attempts_check;
ALTER TABLE public.seasonal_otp_challenges ADD CONSTRAINT seasonal_otp_challenges_attempts_check
  CHECK (attempts >= 0 AND attempts <= 5);

CREATE INDEX IF NOT EXISTS idx_seasonal_otp_email_purpose_created
  ON public.seasonal_otp_challenges (email, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seasonal_otp_actor_purpose_created
  ON public.seasonal_otp_challenges (user_id, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seasonal_otp_expiry
  ON public.seasonal_otp_challenges (expires_at);

CREATE OR REPLACE FUNCTION public.register_seasonal_otp_failure(
  p_challenge_id UUID,
  p_email TEXT,
  p_purpose TEXT
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempts INTEGER;
BEGIN
  UPDATE public.seasonal_otp_challenges
  SET attempts = attempts + 1
  WHERE id = p_challenge_id
    AND email = lower(p_email)
    AND purpose = p_purpose
    AND used_at IS NULL
    AND expires_at > now()
    AND attempts < 5
  RETURNING attempts INTO v_attempts;
  RETURN v_attempts;
END;
$$;

DROP FUNCTION IF EXISTS public.consume_seasonal_otp_challenge(UUID,TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS public.consume_seasonal_otp_challenge(UUID,TEXT,TEXT,TEXT,TEXT);
CREATE OR REPLACE FUNCTION public.consume_seasonal_otp_challenge(
  p_challenge_id UUID,
  p_email TEXT,
  p_code_hash TEXT,
  p_purpose TEXT,
  p_user_id TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  UPDATE public.seasonal_otp_challenges
  SET used_at = now()
  WHERE id = p_challenge_id
    AND email = lower(p_email)
    AND user_id = p_user_id
    AND purpose = p_purpose
    AND code_hash = p_code_hash
    AND used_at IS NULL
    AND expires_at > now()
    AND attempts < 5
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_seasonal_otp_failure(UUID,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_seasonal_otp_challenge(UUID,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_seasonal_otp_failure(UUID,TEXT,TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_seasonal_otp_challenge(UUID,TEXT,TEXT,TEXT,TEXT) TO service_role;

-- Atomic curated-live campaign replacement. Empty input is a no-op at the app
-- layer and rejected here so an accidental empty sync cannot erase last-known-good.
CREATE OR REPLACE FUNCTION public.replace_seasonal_live_campaigns(
  p_campaigns JSONB,
  p_store_scope TEXT,
  p_season_slug TEXT,
  p_year INTEGER
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row JSONB;
BEGIN
  IF p_campaigns IS NULL
    OR jsonb_typeof(p_campaigns) <> 'array'
    OR jsonb_array_length(p_campaigns) = 0
    OR jsonb_array_length(p_campaigns) > 100 THEN
    RAISE EXCEPTION 'A non-empty campaign array of at most 100 rows is required.';
  END IF;
  IF p_store_scope IS NULL OR p_store_scope NOT IN ('KSC','Jellyland','TKC')
    OR p_season_slug IS NULL OR btrim(p_season_slug) = ''
    OR p_year IS NULL OR p_year < 2018 OR p_year > 2035 THEN
    RAISE EXCEPTION 'Invalid campaign replacement scope or season.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_campaigns) AS c
    WHERE (c.value->>'season_slug') IS DISTINCT FROM p_season_slug
      OR (c.value->>'year')::INTEGER IS DISTINCT FROM p_year
      OR (c.value->>'store_scope') IS DISTINCT FROM p_store_scope
      OR (c.value->>'data_source') IS DISTINCT FROM 'live'
      OR (c.value->>'channel') IS DISTINCT FROM 'email'
      OR nullif(c.value->>'external_campaign_id', '') IS NULL
      OR nullif(c.value->>'title', '') IS NULL
      OR nullif(c.value->>'sent_at_pt', '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Every campaign must match the exact live email season and scope.';
  END IF;
  IF (SELECT count(DISTINCT c.value->>'external_campaign_id')
      FROM jsonb_array_elements(p_campaigns) AS c) <> jsonb_array_length(p_campaigns) THEN
    RAISE EXCEPTION 'Duplicate external campaign IDs are not allowed.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_campaigns) AS c
    JOIN public.season_campaigns AS existing
      ON existing.season_slug = p_season_slug
      AND existing.year = p_year
      AND existing.store_scope = p_store_scope
      AND existing.external_campaign_id = c.value->>'external_campaign_id'
      AND existing.data_source <> 'live'
  ) THEN
    RAISE EXCEPTION 'A live campaign ID collides with a seed/manual row; no rows were changed.';
  END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_campaigns) LOOP
    INSERT INTO public.season_campaigns (
      season_slug, year, channel, external_campaign_id, title, subject_line_or_copy,
      preview_image_url, campaign_url, sent_at_pt, total_clicks, conversion_rate,
      revenue_generated, audience_size, sms_cost_estimate, store_scope, data_source,
      campaign_status, campaign_type, sent_count, delivered_count, delivery_failed_count,
      delivery_failure_rate, bounced_count, bounce_rate, opened_count, opened_total_count,
      open_rate, spam_complaint_count, spam_complaint_rate, unique_clicks,
      attributed_orders, attributed_order_rate, unsubscribed_count, unsubscribe_rate,
      metrics_updated_at
    ) VALUES (
      v_row->>'season_slug', (v_row->>'year')::INTEGER, v_row->>'channel',
      v_row->>'external_campaign_id', v_row->>'title', coalesce(v_row->>'subject_line_or_copy', ''),
      coalesce(v_row->>'preview_image_url', ''), coalesce(v_row->>'campaign_url', ''),
      (v_row->>'sent_at_pt')::TIMESTAMPTZ, (v_row->>'total_clicks')::INTEGER,
      (v_row->>'conversion_rate')::NUMERIC, (v_row->>'revenue_generated')::NUMERIC,
      (v_row->>'audience_size')::INTEGER, coalesce((v_row->>'sms_cost_estimate')::NUMERIC, 0),
      v_row->>'store_scope', v_row->>'data_source', v_row->>'campaign_status', v_row->>'campaign_type',
      (v_row->>'sent_count')::INTEGER, (v_row->>'delivered_count')::INTEGER,
      (v_row->>'delivery_failed_count')::INTEGER, (v_row->>'delivery_failure_rate')::NUMERIC,
      (v_row->>'bounced_count')::INTEGER, (v_row->>'bounce_rate')::NUMERIC,
      (v_row->>'opened_count')::INTEGER, (v_row->>'opened_total_count')::INTEGER,
      (v_row->>'open_rate')::NUMERIC, (v_row->>'spam_complaint_count')::INTEGER,
      (v_row->>'spam_complaint_rate')::NUMERIC, (v_row->>'unique_clicks')::INTEGER,
      (v_row->>'attributed_orders')::INTEGER, (v_row->>'attributed_order_rate')::NUMERIC,
      (v_row->>'unsubscribed_count')::INTEGER, (v_row->>'unsubscribe_rate')::NUMERIC,
      (v_row->>'metrics_updated_at')::TIMESTAMPTZ
    )
    ON CONFLICT (season_slug, year, external_campaign_id, store_scope) DO UPDATE SET
      channel = EXCLUDED.channel, title = EXCLUDED.title,
      subject_line_or_copy = EXCLUDED.subject_line_or_copy,
      preview_image_url = EXCLUDED.preview_image_url, campaign_url = EXCLUDED.campaign_url,
      sent_at_pt = EXCLUDED.sent_at_pt, total_clicks = EXCLUDED.total_clicks,
      conversion_rate = EXCLUDED.conversion_rate, revenue_generated = EXCLUDED.revenue_generated,
      audience_size = EXCLUDED.audience_size, sms_cost_estimate = EXCLUDED.sms_cost_estimate,
      data_source = EXCLUDED.data_source, campaign_status = EXCLUDED.campaign_status,
      campaign_type = EXCLUDED.campaign_type, sent_count = EXCLUDED.sent_count,
      delivered_count = EXCLUDED.delivered_count, delivery_failed_count = EXCLUDED.delivery_failed_count,
      delivery_failure_rate = EXCLUDED.delivery_failure_rate, bounced_count = EXCLUDED.bounced_count,
      bounce_rate = EXCLUDED.bounce_rate, opened_count = EXCLUDED.opened_count,
      opened_total_count = EXCLUDED.opened_total_count, open_rate = EXCLUDED.open_rate,
      spam_complaint_count = EXCLUDED.spam_complaint_count,
      spam_complaint_rate = EXCLUDED.spam_complaint_rate, unique_clicks = EXCLUDED.unique_clicks,
      attributed_orders = EXCLUDED.attributed_orders,
      attributed_order_rate = EXCLUDED.attributed_order_rate,
      unsubscribed_count = EXCLUDED.unsubscribed_count,
      unsubscribe_rate = EXCLUDED.unsubscribe_rate,
      metrics_updated_at = EXCLUDED.metrics_updated_at, updated_at = now();
  END LOOP;

  DELETE FROM public.season_campaigns AS target
  WHERE target.season_slug = p_season_slug
    AND target.year = p_year
    AND target.store_scope = p_store_scope
    AND target.data_source = 'live'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_campaigns) AS c
      WHERE c.value->>'external_campaign_id' = target.external_campaign_id
    );
  RETURN jsonb_array_length(p_campaigns);
END;
$$;
REVOKE ALL ON FUNCTION public.replace_seasonal_live_campaigns(JSONB,TEXT,TEXT,INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_seasonal_live_campaigns(JSONB,TEXT,TEXT,INTEGER) TO service_role;

-- Useful scoped indexes.
CREATE INDEX IF NOT EXISTS idx_past_snapshots_scope_slug_year
  ON public.season_past_snapshots (store_scope, season_slug, year DESC);
CREATE INDEX IF NOT EXISTS idx_campaigns_scope_slug_year
  ON public.season_campaigns (store_scope, season_slug, year DESC, sent_at_pt DESC);
CREATE INDEX IF NOT EXISTS idx_checklists_scope_season_team
  ON public.season_team_checklists (store_scope, season_id, team);

-- Lock down direct client access. API routes authorize the session and scope,
-- then use the service-role server client. No anon/authenticated table policy.
DO $$
DECLARE
  table_name TEXT;
  policy_record RECORD;
BEGIN
  FOR table_name IN SELECT unnest(ARRAY[
    'seasons','season_past_snapshots','season_campaigns','season_assets_tasks',
    'season_guardrail_checks','claude_suggestions','season_team_checklists',
    'season_discount_codes','seasonal_app_users','seasonal_otp_challenges',
    'seasonal_schema_meta'
  ]) LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    FOR policy_record IN
      SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = table_name
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_record.policyname, table_name);
    END LOOP;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', table_name);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', table_name);
  END LOOP;
END $$;

-- Proposed Lunar Year planner only. Dates and KSC-only scope require owner
-- confirmation. No sales history, campaign performance or borrowed artwork.
INSERT INTO public.seasons (
  id, name, slug, year, store_scope, start_at_pt, end_at_pt, status, notes
) VALUES (
  '99999999-9999-4999-8999-000000002027', 'Lunar Year', 'lunar-year', 2027, 'KSC',
  '2027-02-06T08:00:00Z', '2027-02-21T07:59:59Z', 'draft',
  'PROPOSED KSC-only Lunar New Year 2027 window (Feb 6–21 PT). Dates and scope require owner confirmation; no live performance is implied.'
)
ON CONFLICT (slug, year, store_scope) DO NOTHING;

INSERT INTO public.season_assets_tasks (
  season_id, asset_type, title, owner_name, due_at_pt, go_live_at_pt, takedown_at_pt,
  subject_or_copy, asset_file_url, mobile_asset_file_url, approval_status
)
SELECT id, 'desktop_banner', 'Lunar Year 2027 Desktop Artwork — proposed', 'Design Team',
       start_at_pt, start_at_pt, end_at_pt,
       'Planning placeholder only. Confirm dates, scope, offer and official artwork before approval.',
       '/campaigns/placeholder-task.svg', '/campaigns/placeholder-task.svg', 'pending'
FROM public.seasons
WHERE slug = 'lunar-year' AND year = 2027 AND store_scope = 'KSC'
ON CONFLICT (season_id, asset_type, title) DO NOTHING;

-- Clean only the untouched placeholder inserted by the earlier revision. Real
-- user edits are preserved; the application also normalizes this legacy row for display.
UPDATE public.season_team_checklists AS checklist
SET item_label = 'Lunar Year draft — select real SKUs and confirm stock',
    sku_or_target = '',
    comments = 'Draft task only — no Shopify change has been made. Select a real variant or enter a SKU, then confirm stock manually.'
FROM public.seasons AS season
WHERE season.id = checklist.season_id
  AND season.slug = 'lunar-year' AND season.year = 2027 AND season.store_scope = 'KSC'
  AND checklist.team = 'inventory'
  AND checklist.item_label = 'Confirm Lunar Year dates, scope and year-round Active SKU list'
  AND checklist.sku_or_target = 'MANUAL-SKU-REQUIRED'
  AND checklist.comments = 'Proposed planner only. Select real Shopify variants and confirm stock; do not draft seasonal products.'
  AND NOT EXISTS (
    SELECT 1 FROM public.season_team_checklists AS target
    WHERE target.season_id = checklist.season_id AND target.team = checklist.team
      AND target.item_label = 'Lunar Year draft — select real SKUs and confirm stock'
  );

INSERT INTO public.season_team_checklists (
  season_id, team, item_label, sku_or_target, stock_level, sku_health,
  go_live_at_pt, takedown_at_pt, store_scope, target_status, task_type, comments
)
SELECT id, 'inventory', 'Lunar Year draft — select real SKUs and confirm stock', '',
       NULL, 'action_needed', start_at_pt, end_at_pt, 'KSC', 'active', 'sku_status',
       'Draft task only — no Shopify change has been made. Select a real variant or enter a SKU, then confirm stock manually.'
FROM public.seasons
WHERE slug = 'lunar-year' AND year = 2027 AND store_scope = 'KSC'
ON CONFLICT (season_id, team, item_label) DO NOTHING;

COMMIT;
