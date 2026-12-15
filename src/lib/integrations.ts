import { StoreScope } from './types';

export interface ShopifyStoreConfig {
  storeScope: StoreScope;
  domain: string;
  directToken: string;
  clientId: string;
  clientSecret: string;
  apiVersion: string;
}

const VALID_SCOPES: StoreScope[] = ['KSC', 'Jellyland', 'TKC'];

export function normalizeStoreScope(raw?: unknown): StoreScope {
  const val = String(raw || '').trim();
  if (val === 'Jellyland' || val === 'JL') return 'Jellyland';
  if (val === 'TKC') return 'TKC';
  if (VALID_SCOPES.includes(val as StoreScope)) return val as StoreScope;
  return 'KSC';
}

export function resolveOmnisendKey(storeScope?: unknown): {
  storeScope: StoreScope;
  apiKey: string;
} {
  const scope = normalizeStoreScope(storeScope);
  const envMap: Record<StoreScope, string | undefined> = {
    KSC: process.env.OMNISEND_API_KEY_KSC,
    Jellyland: process.env.OMNISEND_API_KEY_JELLYLAND,
    TKC: process.env.OMNISEND_API_KEY_TKC,
  };
  return {
    storeScope: scope,
    apiKey: String(envMap[scope] || '').trim(),
  };
}

export function getConfiguredOmnisendBrands(): Record<StoreScope, boolean> {
  return {
    KSC: Boolean(process.env.OMNISEND_API_KEY_KSC?.trim()),
    Jellyland: Boolean(process.env.OMNISEND_API_KEY_JELLYLAND?.trim()),
    TKC: Boolean(process.env.OMNISEND_API_KEY_TKC?.trim()),
  };
}

function cleanShopifyDomain(raw?: string): string {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

export function resolveShopifyConfig(storeScope?: unknown): ShopifyStoreConfig {
  const scope = normalizeStoreScope(storeScope);
  const apiVersion = String(process.env.SHOPIFY_API_VERSION || '2025-10').trim();
  const clientId = String(process.env.SHOPIFY_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.SHOPIFY_CLIENT_SECRET || '').trim();

  const domainMap: Record<StoreScope, string | undefined> = {
    KSC: process.env.SHOPIFY_STORE_DOMAIN_KSC,
    Jellyland: process.env.SHOPIFY_STORE_DOMAIN_JELLYLAND,
    TKC: process.env.SHOPIFY_STORE_DOMAIN_TKC,
  };

  const tokenMap: Record<StoreScope, string | undefined> = {
    KSC: process.env.SHOPIFY_ADMIN_TOKEN_KSC,
    Jellyland: process.env.SHOPIFY_ADMIN_TOKEN_JELLYLAND,
    TKC: process.env.SHOPIFY_ADMIN_TOKEN_TKC,
  };

  return {
    storeScope: scope,
    domain: cleanShopifyDomain(domainMap[scope]),
    directToken: String(tokenMap[scope] || '').trim(),
    clientId,
    clientSecret,
    apiVersion,
  };
}

export function getConfiguredShopifyBrands(): Record<StoreScope, boolean> {
  return {
    KSC: Boolean(resolveShopifyConfig('KSC').domain && resolveShopifyConfig('KSC').directToken),
    Jellyland: Boolean(
      resolveShopifyConfig('Jellyland').domain && resolveShopifyConfig('Jellyland').directToken
    ),
    TKC: Boolean(resolveShopifyConfig('TKC').domain && resolveShopifyConfig('TKC').directToken),
  };
}
