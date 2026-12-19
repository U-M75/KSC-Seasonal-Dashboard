import { isValidShopifyDomain, ShopifyStoreConfig } from './integrations';

export interface ShopifyGraphqlResult {
  ok: boolean;
  status: number;
  data?: Record<string, unknown>;
  errors?: Array<{ message?: string; extensions?: { code?: string } }>;
  accessDenied?: boolean;
  error?: string;
  apiVersion?: string;
  requestedApiVersion?: string;
  versionWarning?: string;
}

interface ShopifyRequestOptions {
  /** Only enable for read-only queries. Never automatically retry a mutation. */
  allowVersionFallback?: boolean;
}

const SHOPIFY_VERSION_PATTERN = /^\d{4}-(01|04|07|10)$/;

/** Server-only Shopify Admin GraphQL client. Never accepts browser credentials. */
export async function runShopifyGraphql(
  config: ShopifyStoreConfig,
  query: string,
  variables: Record<string, unknown> = {},
  options: ShopifyRequestOptions = {}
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
  if (!SHOPIFY_VERSION_PATTERN.test(config.apiVersion)) {
    return {
      ok: false,
      status: 400,
      error: 'SHOPIFY_API_VERSION must use a quarterly format such as 2026-10.',
    };
  }

  let attemptVersion = config.apiVersion;
  const isMutation = /^\s*mutation\b/i.test(query);
  // A retired version can make Shopify fall forward and identify the version that
  // actually served the request. Retry that read once on the reported version.
  // Mutation detection is enforced here as well as at the call sites.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const endpoint = `https://${config.domain}/admin/api/${encodeURIComponent(
      attemptVersion
    )}/graphql.json`;
    let res: Response;
    try {
      res = await fetch(endpoint, {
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
    } catch (error) {
      return {
        ok: false,
        status: 502,
        error: `Shopify request failed: ${error instanceof Error ? error.message : 'network error'}`,
      };
    }

    if (!res.ok) {
      const text = await res.text();
      return {
        ok: false,
        status: res.status,
        error: `Shopify API returned ${res.status}: ${text.slice(0, 300)}`,
      };
    }

    const responseApiVersion = res.headers.get('X-Shopify-API-Version')?.trim() || '';
    if (responseApiVersion && responseApiVersion !== attemptVersion) {
      if (
        attempt === 0 &&
        options.allowVersionFallback &&
        !isMutation &&
        SHOPIFY_VERSION_PATTERN.test(responseApiVersion)
      ) {
        if (res.body) await res.body.cancel().catch(() => undefined);
        attemptVersion = responseApiVersion;
        continue;
      }
      return {
        ok: false,
        status: 502,
        error: `Shopify responded with API version ${responseApiVersion}, expected ${attemptVersion}. Update the existing SHOPIFY_API_VERSION to a supported stable version and retry.`,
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
    const actualVersion = responseApiVersion || attemptVersion;
    const versionWarning = actualVersion !== config.apiVersion
      ? `Shopify API ${config.apiVersion} was unavailable; the read was retried with ${actualVersion}. Update the existing SHOPIFY_API_VERSION to a supported stable version (currently 2026-10).`
      : undefined;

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
      apiVersion: actualVersion,
      requestedApiVersion: config.apiVersion,
      versionWarning,
    };
  }

  return { ok: false, status: 502, error: 'Shopify API version retry did not complete.' };
}
