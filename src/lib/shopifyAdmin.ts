import { isValidShopifyDomain, ShopifyStoreConfig } from './integrations';

export interface ShopifyGraphqlResult {
  ok: boolean;
  status: number;
  data?: Record<string, unknown>;
  errors?: Array<{ message?: string; extensions?: { code?: string } }>;
  accessDenied?: boolean;
  error?: string;
}

/** Server-only Shopify Admin GraphQL client. Never accepts browser credentials. */
export async function runShopifyGraphql(
  config: ShopifyStoreConfig,
  query: string,
  variables: Record<string, unknown> = {}
): Promise<ShopifyGraphqlResult> {
  if (!isValidShopifyDomain(config.domain)) {
    return {
      ok: false,
      status: 400,
      error: 'Shopify domain must be a valid *.myshopify.com hostname without a path.',
    };
  }
  if (!config.directToken) {
    return {
      ok: false,
      status: 400,
      error: `Shopify Admin token for ${config.storeScope} is not configured.`,
    };
  }

  const endpoint = `https://${config.domain}/admin/api/${encodeURIComponent(
    config.apiVersion
  )}/graphql.json`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Shopify-Access-Token': config.directToken,
    },
    body: JSON.stringify({ query, variables }),
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  });

  if (!res.ok) {
    const text = await res.text();
    return {
      ok: false,
      status: res.status,
      error: `Shopify API returned ${res.status}: ${text.slice(0, 300)}`,
    };
  }

  const responseApiVersion = res.headers.get('X-Shopify-API-Version')?.trim();
  if (responseApiVersion && responseApiVersion !== config.apiVersion) {
    return {
      ok: false,
      status: 502,
      error: `Shopify responded with API version ${responseApiVersion}, expected ${config.apiVersion}. Pin a supported SHOPIFY_API_VERSION and retry.`,
    };
  }

  const json = (await res.json().catch(() => ({}))) as {
    data?: Record<string, unknown>;
    errors?: Array<{ message?: string; extensions?: { code?: string } }>;
  };
  const errors = Array.isArray(json.errors) ? json.errors : [];
  const accessDenied = errors.some(
    (error) => error.extensions?.code === 'ACCESS_DENIED'
  );

  return {
    ok: errors.length === 0 && Boolean(json.data),
    status: res.status,
    data: json.data,
    errors,
    accessDenied,
    error: errors.length
      ? errors.map((error) => error.message || 'Unknown GraphQL error').join('; ').slice(0, 500)
      : json.data
      ? undefined
      : 'Shopify returned no data.',
  };
}
