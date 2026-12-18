import type { IntegrationEnvironmentStatus, StoreScope } from './types';

export type EnvKeyStatus = IntegrationEnvironmentStatus;

function maskSecret(val?: string): string {
  return val?.trim() ? 'Configured • server-only (hidden)' : 'Not configured';
}

export function getIntegrationsStatus(storeScope?: StoreScope | 'ALL'): EnvKeyStatus[] {
  const statuses: EnvKeyStatus[] = [
    {
      key: 'SESSION_SECRET',
      label: 'Session Signing Secret',
      group: 'Security',
      configured: Boolean(process.env.SESSION_SECRET?.trim()),
      preview: maskSecret(process.env.SESSION_SECRET),
      description: 'Required in production. Use a unique random value of at least 32 characters.',
    },
    {
      key: 'OTP_SECRET',
      label: 'OTP Signing Secret',
      group: 'Security',
      configured: Boolean(process.env.OTP_SECRET?.trim() || process.env.SESSION_SECRET?.trim()),
      preview: process.env.OTP_SECRET?.trim()
        ? 'Configured • server-only (hidden)'
        : process.env.SESSION_SECRET?.trim()
        ? 'Provided by SESSION_SECRET (hidden)'
        : 'Not configured',
      description: 'Recommended separate random secret; SESSION_SECRET is used as a fallback.',
    },
    {
      key: 'NEXT_PUBLIC_SUPABASE_URL',
      label: 'Supabase Project URL',
      group: 'Supabase',
      configured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()),
      preview: process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || 'Not configured',
      description: 'Required for shared Postgres persistence across the team.',
    },
    {
      key: 'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      label: 'Supabase Anon Key',
      group: 'Supabase',
      configured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()),
      preview: maskSecret(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
      description: 'Optional legacy public key; this app uses only the server service-role client.',
    },
    {
      key: 'SUPABASE_SERVICE_ROLE_KEY',
      label: 'Supabase Service Role Key',
      group: 'Supabase',
      configured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()),
      preview: maskSecret(process.env.SUPABASE_SERVICE_ROLE_KEY),
      description: 'Server-only elevated key for API sync upserts. Never expose it to the browser.',
    },
    {
      key: 'SEASONAL_SLACK_BOT_TOKEN',
      label: 'Seasonal Dashboard Slack Bot Token',
      group: 'Slack',
      configured: Boolean(process.env.SEASONAL_SLACK_BOT_TOKEN?.trim()),
      preview: maskSecret(process.env.SEASONAL_SLACK_BOT_TOKEN),
      description: 'New Seasonal Dashboard app xoxb token. Old KSC Tickets tokens are not used.',
    },
    {
      key: 'SLACK_CHANNEL_ID',
      label: 'Slack Notification Channel ID',
      group: 'Slack',
      configured: Boolean(process.env.SLACK_CHANNEL_ID?.trim()),
      preview: process.env.SLACK_CHANNEL_ID?.trim() || 'Not configured',
      description: 'Channel for operational alerts; invite the new Seasonal Dashboard bot to it.',
    },
    {
      key: 'ANTHROPIC_API_KEY',
      label: 'Anthropic Claude API Key (Optional)',
      group: 'Anthropic',
      configured: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
      preview: maskSecret(process.env.ANTHROPIC_API_KEY),
      description: 'Optional live AI recommendations. Leave blank for curated playbook/hold mode.',
    },
  ];

  for (const scope of ['KSC', 'JELLYLAND', 'TKC'] as const) {
    statuses.push(
      {
        key: `SHOPIFY_STORE_DOMAIN_${scope}`,
        label: `Shopify Domain — ${scope}`,
        group: 'Shopify',
        configured: Boolean(process.env[`SHOPIFY_STORE_DOMAIN_${scope}`]?.trim()),
        preview: process.env[`SHOPIFY_STORE_DOMAIN_${scope}`]?.trim() || 'Not configured',
        description: 'Example: your-store.myshopify.com (without https://).',
      },
      {
        key: `SHOPIFY_ADMIN_TOKEN_${scope}`,
        label: `Shopify Admin Token — ${scope}`,
        group: 'Shopify',
        configured: Boolean(process.env[`SHOPIFY_ADMIN_TOKEN_${scope}`]?.trim()),
        preview: maskSecret(process.env[`SHOPIFY_ADMIN_TOKEN_${scope}`]),
        description: 'Server-only Admin API token with products, orders and discounts read access.',
      },
      {
        key: `OMNISEND_API_KEY_${scope}`,
        label: `Omnisend API Key — ${scope}`,
        group: 'Omnisend',
        configured: Boolean(process.env[`OMNISEND_API_KEY_${scope}`]?.trim()),
        preview: maskSecret(process.env[`OMNISEND_API_KEY_${scope}`]),
        description: 'Requires campaigns.read and analytics.read for live emails and metrics.',
      }
    );
  }

  statuses.push({
    key: 'OMNISEND_MAX_EMAILS_PER_SEASON',
    label: 'Omnisend Email Cap Per Season',
    group: 'Omnisend',
    configured: true,
    preview: process.env.OMNISEND_MAX_EMAILS_PER_SEASON?.trim() || '3 (default)',
    description: 'Maximum primary live email cards per website/season/year; drafts and resends are excluded.',
  });

  if (!storeScope || storeScope === 'ALL') return statuses;
  const ownSuffix = storeScope === 'Jellyland' ? 'JELLYLAND' : storeScope;
  return statuses.filter((status) => {
    const match = status.key.match(/_(KSC|JELLYLAND|TKC)$/);
    return !match || match[1] === ownSuffix;
  });
}
