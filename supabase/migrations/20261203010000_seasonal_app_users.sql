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
