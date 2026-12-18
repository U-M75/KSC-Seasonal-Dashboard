export interface EnvKeyStatus {
  key: string;
  label: string;
  group: 'Supabase' | 'Shopify' | 'Omnisend' | 'Slack' | 'Anthropic';
  configured: boolean;
  preview: string;
  description: string;
}

function maskSecret(val?: string): string {
  const trimmed = val?.trim() || '';
  if (!trimmed) return 'Not configured';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function getIntegrationsStatus(): EnvKeyStatus[] {
  return [
    {
      key: 'NEXT_PUBLIC_SUPABASE_URL',
      label: 'Supabase Project URL',
      group: 'Supabase',
      configured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()),
      preview: process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || 'Not configured',
      description: 'Required for shared Postgres persistence across KSC team.',
    },
    {
      key: 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      label: 'Supabase Anon Key',
      group: 'Supabase',
      configured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()),
      preview: maskSecret(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
      description: 'Client/anon public key from Supabase API settings.',
    },
    {
      key: 'SUPABASE_SERVICE_ROLE_KEY',
      label: 'Supabase Service Role Key',
      group: 'Supabase',
      configured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()),
      preview: maskSecret(process.env.SUPABASE_SERVICE_ROLE_KEY),
      description: 'Server-side elevated key for API sync upserts.',
    },
    {
      key: 'SHOPIFY_STORE_DOMAIN',
      label: 'Shopify Store Domain',
      group: 'Shopify',
      configured: Boolean(process.env.SHOPIFY_STORE_DOMAIN?.trim()),
      preview: process.env.SHOPIFY_STORE_DOMAIN?.trim() || 'Not configured',
      description: 'e.g., kawaii-slime-company.myshopify.com',
    },
    {
      key: 'SHOPIFY_ADMIN_TOKEN',
      label: 'Shopify Admin API Token',
      group: 'Shopify',
      configured: Boolean(process.env.SHOPIFY_ADMIN_TOKEN?.trim()),
      preview: maskSecret(process.env.SHOPIFY_ADMIN_TOKEN),
      description: 'Admin GraphQL/REST token for orders, discounts & SKU status.',
    },
    {
      key: 'OMNISEND_API_KEY',
      label: 'Omnisend API Key',
      group: 'Omnisend',
      configured: Boolean(process.env.OMNISEND_API_KEY?.trim()),
      preview: maskSecret(process.env.OMNISEND_API_KEY),
      description: 'Pulls email/SMS campaigns, send times, clicks, revenue & thumbnails.',
    },
    {
      key: 'SLACK_BOT_TOKEN',
      label: 'Slack Bot Token',
      group: 'Slack',
      configured: Boolean(process.env.SLACK_BOT_TOKEN?.trim()),
      preview: maskSecret(process.env.SLACK_BOT_TOKEN),
      description: 'Posts approval alerts, late-asset reminders & live verification logs.',
    },
    {
      key: 'SLACK_CHANNEL_ID',
      label: 'Slack Channel ID',
      group: 'Slack',
      configured: Boolean(process.env.SLACK_CHANNEL_ID?.trim()),
      preview: process.env.SLACK_CHANNEL_ID?.trim() || 'Not configured',
      description: 'Target channel (e.g. #dev-pinkfriday or #aj-tech-requests).',
    },
    {
      key: 'ANTHROPIC_API_KEY',
      label: 'Anthropic Claude API Key',
      group: 'Anthropic',
      configured: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
      preview: maskSecret(process.env.ANTHROPIC_API_KEY),
      description: 'Powers AI Optimization Engine (strictly gated by Roxy approval).',
    },
  ];
}
