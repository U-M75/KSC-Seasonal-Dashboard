export type StoreScope = 'KSC' | 'Jellyland' | 'TKC';

export type SeasonStatus = 'draft' | 'in_progress' | 'approved' | 'live' | 'completed';

export type SeasonName =
  | 'Pink Friday'
  | 'Cyber Monday'
  | 'Thanksgiving'
  | 'Christmas'
  | 'Winter'
  | 'Lunar Year'
  | 'Fall'
  | "Valentine's"
  | 'Easter';

export interface Season {
  id: string;
  name: SeasonName;
  slug: string;
  year: number;
  store_scope: StoreScope;
  start_at_pt: string; // UTC ISO
  end_at_pt: string;   // UTC ISO
  status: SeasonStatus;
  notes: string;
}

export interface SeasonPastSnapshot {
  id: string;
  season_slug: string;
  year: number;
  store_scope?: StoreScope;
  window_start_pt: string;
  window_end_pt: string;
  total_sales: number;
  prior_year_diff_pct: number;
  prior_year_diff_amt: number;
  best_year_diff_pct: number;
  best_year_diff_amt: number;
  is_best_year: boolean;
  top_discount_code: string;
  post_season_retrospective: string;
  updated_at?: string;
  data_source?: 'live' | 'seed';
  sales_basis?: string;
  currency_code?: string;
  prior_year_comparison_available?: boolean;
  best_year_comparison_available?: boolean;
}

export type CampaignChannel = 'email' | 'sms' | 'social';

export interface SeasonCampaign {
  id: string;
  season_slug: string;
  year: number;
  store_scope?: StoreScope;
  channel: CampaignChannel;
  external_campaign_id: string;
  title: string;
  subject_line_or_copy: string;
  preview_image_url: string;
  campaign_url: string;
  sent_at_pt: string;
  total_clicks: number | null;
  /** Click-through rate (unique clicks / sent). Kept for backwards compatibility. */
  conversion_rate: number | null;
  revenue_generated: number | null;
  audience_size: number | null;
  sms_cost_estimate: number;
  /** Only rows explicitly synced from Omnisend may appear in the live archive. */
  data_source?: 'live' | 'seed';
  campaign_status?: 'sent' | 'started' | 'paused' | 'draft' | 'scheduled' | 'canceled' | string;
  campaign_type?: 'regular' | 'abTest' | 'booster' | string;
  sent_count?: number | null;
  delivered_count?: number | null;
  /** Delivery failures include bounces, invalid addresses and other failures. */
  delivery_failed_count?: number | null;
  delivery_failure_rate?: number | null;
  /** @deprecated Use delivery_failed_count; Omnisend has no pure-bounce Reports metric. */
  bounced_count?: number | null;
  /** @deprecated Use delivery_failure_rate. */
  bounce_rate?: number | null;
  opened_count?: number | null;
  opened_total_count?: number | null;
  open_rate?: number | null;
  spam_complaint_count?: number | null;
  spam_complaint_rate?: number | null;
  unique_clicks?: number | null;
  attributed_orders?: number | null;
  attributed_order_rate?: number | null;
  unsubscribed_count?: number | null;
  unsubscribe_rate?: number | null;
  metrics_updated_at?: string | null;
}

export type AssetType =
  | 'desktop_banner'
  | 'mobile_banner'
  | 'teaser_banner'
  | 'exit_popup'
  | 'email'
  | 'sms_static'
  | 'social_post'
  | 'discount_code'
  | 'discount_creation'
  | 'email_marketing'
  | 'reporting'
  | 'collection_setup';

export type ApprovalStatus = 'pending' | 'uploaded' | 'approved' | 'changes_requested';

export interface SeasonAssetTask {
  id: string;
  season_id: string;
  asset_type: AssetType;
  title: string;
  owner_name: string;
  due_at_pt: string;
  go_live_at_pt: string;
  takedown_at_pt: string;
  subject_or_copy: string;
  asset_file_url: string;
  mobile_asset_file_url?: string;
  version?: number;
  mobile_verified: boolean;
  approval_status: ApprovalStatus;
  approved_by: string | null;
  approved_at: string | null;
  live_verified_by: string | null;
  live_verified_at: string | null;
  live_verified_version?: number | null;
}

export type GuardrailCheckType =
  | 'discount_end_time'
  | 'discount_exclusions'
  | 'sms_credit_balance'
  | 'mobile_banner_wiring'
  | 'sku_active_not_draft'
  | 'collection_sort_order';

export type GuardrailStatus = 'pass' | 'warning' | 'fail';

export interface SeasonGuardrailCheck {
  id: string;
  season_id: string;
  check_type: GuardrailCheckType;
  status: GuardrailStatus;
  details: string;
  verified_at: string | null;
}

export type SuggestionType = 'send_time' | 'subject_line' | 'art_direction' | 'offer_structure';

export interface ClaudeSuggestion {
  id: string;
  season_id: string;
  suggestion_type: SuggestionType;
  prompt_version: string;
  system_prompt_text: string;
  prompt_approved_by_roxy: boolean;
  prompt_approved_by?: string | null;
  prompt_approved_at?: string | null;
  prompt_approval_sha256?: string | null;
  suggestion_text: string;
  rationale: string;
  adopted: boolean;
  next_year_actual_result: string;
  generation_mode?: 'curated' | 'live';
  created_at?: string;
}

export type TeamType = 'inventory' | 'web' | 'operations';

export interface SeasonTeamChecklist {
  id: string;
  season_id: string;
  team: TeamType;
  item_label: string;
  sku_or_target: string;
  stock_level: number | null;
  sku_health: string;
  sellout_risk_date: string | null;
  go_live_at_pt: string | null;
  takedown_at_pt: string | null;
  completed: boolean;
  verified_by: string | null;
  store_scope?: StoreScope;
  product_id?: string | null;
  variant_id?: string | null;
  product_title?: string | null;
  variant_title?: string | null;
  target_status?: 'active' | 'no_change' | 'draft' | null;
  current_price?: number | null;
  requested_price?: number | null;
  comments?: string | null;
  task_type?: 'sku_status' | 'price_change' | 'web_task' | 'operations_task' | string | null;
}

export interface SeasonDiscountCode {
  id: string;
  season_id: string;
  code: string;
  store_scope: StoreScope;
  discount_type: string;
  value_label: string;
  starts_at_pt: string;
  ends_at_pt: string;
  shopify_ends_at_pt: string | null;
  usage_count: number;
  sales_generated: number;
  excludes_lucky_bags: boolean;
  excludes_subscription_box: boolean;
  excludes_gift_cards: boolean;
  uses_store_free_shipping: boolean;
  notes: string;
}


export interface IntegrationEnvironmentStatus {
  key: string;
  label: string;
  group: 'Security' | 'Supabase' | 'Shopify' | 'Omnisend' | 'Slack' | 'Anthropic';
  configured: boolean;
  preview: string;
  description: string;
}

export interface DashboardPayload {
  integrations?: IntegrationEnvironmentStatus[];
  source: 'supabase' | 'local-fallback';
  activeScope?: StoreScope;
  seasons: Season[];
  snapshots: SeasonPastSnapshot[];
  campaigns: SeasonCampaign[];
  assets: SeasonAssetTask[];
  guardrails: SeasonGuardrailCheck[];
  claudeSuggestions: ClaudeSuggestion[];
  checklists: SeasonTeamChecklist[];
  discountCodes: SeasonDiscountCode[];
}
