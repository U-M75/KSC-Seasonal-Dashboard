import { StoreScope } from './types';

export interface ShopifyStoreConfig {
  storeScope: StoreScope;
  domain: string;
  directToken: string;
  apiVersion: string;
}

const VALID_SCOPES: StoreScope[] = ['KSC', 'Jellyland', 'TKC'];

export function normalizeStoreScope(raw?: unknown): StoreScope | null {
  const value = String(raw ?? '').trim();
  if (value === 'Jellyland' || value === 'JL') return 'Jellyland';
  if (value === 'TKC') return 'TKC';
  if (VALID_SCOPES.includes(value as StoreScope)) return value as StoreScope;
  return null;
}

export function requireStoreScope(raw?: unknown): StoreScope {
  const scope = normalizeStoreScope(raw);
  if (!scope) throw new Error('A valid store scope is required: KSC, Jellyland, or TKC.');
  return scope;
}

export function resolveOmnisendKey(storeScope?: unknown): {
  storeScope: StoreScope;
  apiKey: string;
} {
  const scope = requireStoreScope(storeScope);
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
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .replace(/\/+$/, '');
}

/** Admin API calls must stay on the shop's own myshopify.com origin. */
export function isValidShopifyDomain(domain: string): boolean {
  return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+myshopify\.com$/i.test(domain);
}

export function resolveShopifyConfig(storeScope?: unknown): ShopifyStoreConfig {
  const scope = requireStoreScope(storeScope);
  // Shopify's official versioning page listed 2026-10 as latest stable on
  // 2026-12-18. Deployments can pin another currently supported version.
  const configuredApiVersion = String(process.env.SHOPIFY_API_VERSION || '').trim();
  const apiVersion = configuredApiVersion || '2026-10';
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
    apiVersion,
  };
}

export function getConfiguredShopifyBrands(): Record<StoreScope, boolean> {
  return {
    KSC: Boolean(
      resolveShopifyConfig('KSC').domain && resolveShopifyConfig('KSC').directToken
    ),
    Jellyland: Boolean(
      resolveShopifyConfig('Jellyland').domain && resolveShopifyConfig('Jellyland').directToken
    ),
    TKC: Boolean(resolveShopifyConfig('TKC').domain && resolveShopifyConfig('TKC').directToken),
  };
}
