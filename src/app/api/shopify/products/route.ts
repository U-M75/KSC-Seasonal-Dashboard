import { NextRequest, NextResponse } from 'next/server';
import {
  isValidShopifyDomain,
  normalizeStoreScope,
  resolveShopifyConfig,
} from '@/lib/integrations';
import { runShopifyGraphql } from '@/lib/shopifyAdmin';
import type { ShopifyGraphqlResult } from '@/lib/shopifyAdmin';
import { requireApiAuth } from '@/lib/routeAuth';
import { loadDashboardData } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface ShopifyProductOption {
  id: string;
  productId: string;
  productTitle: string;
  variantTitle: string;
  sku: string;
  price: number | null;
  inventoryQuantity: number | null;
  status: string;
}

interface ProductListItem {
  id: string;
  title: string;
  status: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nodes(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.map((item) => asRecord(item)).filter((item) => Object.keys(item).length > 0)
    : [];
}

function pageInfo(value: unknown): { hasNextPage: boolean; endCursor: string | null; valid: boolean } {
  const row = asRecord(value);
  return {
    hasNextPage: Boolean(row.hasNextPage),
    endCursor: typeof row.endCursor === 'string' ? row.endCursor : null,
    valid: typeof row.hasNextPage === 'boolean',
  };
}

export async function GET(request: NextRequest) {
  const storeScope = normalizeStoreScope(request.nextUrl.searchParams.get('storeScope'));
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const auth = await requireApiAuth(request, { tab: 'teams', storeScope });
  if (!auth.ok) return auth.response;

  const seasonId = String(request.nextUrl.searchParams.get('seasonId') || '');
  const productId = String(request.nextUrl.searchParams.get('productId') || '').trim();
  const search = String(request.nextUrl.searchParams.get('search') || '')
    .trim()
    .slice(0, 100);
  let config = resolveShopifyConfig(storeScope);
  const scopeSuffix = storeScope.toUpperCase();
  let versionWarning: string | null = null;
  const trackApiVersion = (result: ShopifyGraphqlResult) => {
    if (result.versionWarning) versionWarning = result.versionWarning;
    if (result.apiVersion && result.apiVersion !== config.apiVersion) {
      config = { ...config, apiVersion: result.apiVersion };
    }
  };

  try {
    const data = await loadDashboardData(storeScope);
    if (
      seasonId &&
      !data.seasons.some((season) => season.id === seasonId && season.store_scope === storeScope)
    ) {
      return NextResponse.json({ ok: false, error: 'Season not found for this website.' }, { status: 404 });
    }

    const hasDomain = Boolean(config.domain);
    const hasToken = Boolean(config.directToken);
    if (!hasDomain && !hasToken) {
      // Local/archive fallback is explicitly labeled and never called live.
      const entries: ShopifyProductOption[] = data.checklists
        .filter(
          (item) =>
            (!seasonId || item.season_id === seasonId) &&
            (item.team === 'inventory' || item.team === 'web') &&
            Boolean(item.sku_or_target || item.product_title)
        )
        .map((item, index) => {
          const fallbackKey = item.product_id || item.variant_id || `fallback-${index}`;
          return {
            id: item.variant_id || `fallback-variant-${index}`,
            productId: item.product_id || fallbackKey,
            productTitle: item.product_title || item.item_label,
            variantTitle: item.variant_title || 'Default',
            sku: item.sku_or_target || '',
            price: item.current_price ?? null,
            inventoryQuantity: item.stock_level,
            status: 'archived-unverified',
          };
        });

      if (productId) {
        const variants = Array.from(
          new Map(
            entries
              .filter((entry) => entry.productId === productId)
              .map((entry) => [entry.id, entry])
          ).values()
        );
        const first = variants[0];
        return NextResponse.json({
          ok: true,
          mode: 'seeded-fallback',
          configured: false,
          view: 'variants',
          storeScope,
          product: first
            ? { id: first.productId, title: first.productTitle, status: first.status }
            : null,
          variants,
          products: variants,
          totalVariants: variants.length,
          message: 'Archived SKUs only — not live Shopify data. Manual SKU entry is available.',
        });
      }

      const productMap = new Map<string, ProductListItem>();
      for (const entry of entries) {
        if (!productMap.has(entry.productId)) {
          productMap.set(entry.productId, {
            id: entry.productId,
            title: entry.productTitle,
            status: entry.status,
          });
        }
      }
      const normalizedSearch = search.toLowerCase().replace(/^sku:\s*/i, '');
      const productOptions = Array.from(productMap.values()).filter((product) => {
        const searchable = [
          product.title,
          ...entries
            .filter((entry) => entry.productId === product.id)
            .map((entry) => entry.sku),
        ].join(' ').toLowerCase();
        return searchable.includes(normalizedSearch);
      });
      return NextResponse.json({
        ok: true,
        mode: 'seeded-fallback',
        configured: false,
        view: 'products',
        storeScope,
        productOptions,
        totalProducts: productOptions.length,
        message: 'Live Shopify is not configured. Archived products are shown for reference only; manual SKU entry is available.',
      });
    }

    if (!hasDomain || !isValidShopifyDomain(config.domain)) {
      return NextResponse.json(
        {
          ok: false,
          error: `SHOPIFY_STORE_DOMAIN_${scopeSuffix} must be a valid *.myshopify.com hostname.`,
        },
        { status: 400 }
      );
    }
    if (!hasToken) {
      return NextResponse.json(
        {
          ok: false,
          error: `SHOPIFY_ADMIN_TOKEN_${scopeSuffix} is required. Client credentials and browser-supplied tokens are not accepted.`,
        },
        { status: 400 }
      );
    }

    if (!productId) {
      const productOptions: ProductListItem[] = [];
      let after: string | null = null;
      let truncated = false;

      for (let page = 0; page < 20; page += 1) {
        const result = await runShopifyGraphql(
          config,
          `query SeasonalProductList($after: String, $search: String) {
            products(first: 250, after: $after, query: $search, sortKey: UPDATED_AT, reverse: true) {
              pageInfo { hasNextPage endCursor }
              nodes { id title status }
            }
          }`,
          { after, search: search || null },
          { allowVersionFallback: true }
        );
        trackApiVersion(result);
        if (!result.ok || !result.data) {
          return NextResponse.json(
            {
              ok: false,
              error: `Shopify product query failed (${result.status}): ${result.error || 'Check read_products scope and API version.'}`.slice(0, 600),
            },
            { status: 502 }
          );
        }

        const connection = asRecord(result.data.products);
        for (const node of nodes(connection.nodes)) {
          const id = String(node.id || '');
          if (!id) continue;
          productOptions.push({
            id,
            title: String(node.title || 'Shopify Product'),
            status: ['active', 'draft', 'archived'].includes(String(node.status || '').toLowerCase())
            ? String(node.status).toLowerCase()
            : 'unknown',
          });
        }
        const paging = pageInfo(connection.pageInfo);
        if (!paging.valid || !Array.isArray(connection.nodes)) {
          return NextResponse.json({ ok: false, error: 'Shopify returned malformed product pagination.' }, { status: 502 });
        }
        if (!paging.hasNextPage) break;
        if (!paging.endCursor || paging.endCursor === after) {
          return NextResponse.json({ ok: false, error: 'Shopify returned an incomplete or repeating product cursor.' }, { status: 502 });
        }
        if (page === 19) {
          truncated = true;
          break;
        }
        after = paging.endCursor;
      }

      // Trust Shopify's search syntax (for example sku:ABC123); do not
      // discard a valid SKU result just because the product title differs.
      const filtered = Array.from(
        new Map(productOptions.map((product) => [product.id, product])).values()
      );
      return NextResponse.json({
        ok: true,
        mode: truncated ? 'live-partial' : 'live',
        configured: true,
        view: 'products',
        storeScope,
        storeDomain: config.domain,
        apiVersion: config.apiVersion,
        versionWarning,
        productOptions: filtered,
        totalProducts: filtered.length,
        paginationWarning: truncated
          ? 'More than 5,000 products matched. Refine the product search; only the first 5,000 were loaded.'
          : null,
      });
    }

    if (!/^gid:\/\/shopify\/Product\/\d+$/.test(productId)) {
      return NextResponse.json({ ok: false, error: 'Invalid Shopify product ID.' }, { status: 400 });
    }

    const variants: ShopifyProductOption[] = [];
    let product: ProductListItem | null = null;
    let after: string | null = null;
    let includeInventory = true;
    let inventoryWarning: string | null = null;
    let truncated = false;

    for (let page = 0; page < 20; page += 1) {
      const makeQuery = (withInventory: boolean) => `query SeasonalVariantList($id: ID!, $after: String) {
        product(id: $id) {
          id title status
          variants(first: 250, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { id sku title price ${withInventory ? 'inventoryQuantity' : ''} }
          }
        }
      }`;

      let result = await runShopifyGraphql(config, makeQuery(includeInventory), {
        id: productId,
        after,
      }, { allowVersionFallback: true });
      trackApiVersion(result);
      if (!result.ok && result.accessDenied && includeInventory) {
        includeInventory = false;
        for (const variant of variants) variant.inventoryQuantity = null;
        inventoryWarning =
          'Inventory quantities unavailable; add read_inventory scope. SKU and price selection still work.';
        result = await runShopifyGraphql(config, makeQuery(false), { id: productId, after }, { allowVersionFallback: true });
        trackApiVersion(result);
      }
      if (!result.ok || !result.data) {
        return NextResponse.json(
          {
            ok: false,
            error: `Shopify variant query failed (${result.status}): ${result.error || 'Check read_products scope.'}`.slice(0, 600),
          },
          { status: 502 }
        );
      }

      const productRow = asRecord(result.data.product);
      if (!productRow.id) {
        return NextResponse.json(
          { ok: false, error: 'Product not found in this Shopify website.' },
          { status: 404 }
        );
      }
      if (String(productRow.id) !== productId) {
        return NextResponse.json({ ok: false, error: 'Shopify returned a different product ID.' }, { status: 502 });
      }
      product = {
        id: String(productRow.id),
        title: String(productRow.title || 'Shopify Product'),
        status: ['active', 'draft', 'archived'].includes(String(productRow.status || '').toLowerCase())
          ? String(productRow.status).toLowerCase()
          : 'unknown',
      };
      const connection = asRecord(productRow.variants);
      for (const node of nodes(connection.nodes)) {
        const variantId = String(node.id || '');
        if (!variantId) continue;
        const rawPrice = node.price;
        const price = rawPrice === null || rawPrice === undefined || rawPrice === ''
          ? null
          : Number(rawPrice);
        const hasInventory = node.inventoryQuantity !== null && node.inventoryQuantity !== undefined;
        const inventory = hasInventory ? Number(node.inventoryQuantity) : null;
        variants.push({
          id: variantId,
          productId,
          productTitle: product.title,
          variantTitle: String(node.title || 'Default'),
          sku: String(node.sku || '').trim(),
          price: price !== null && Number.isFinite(price) ? price : null,
          inventoryQuantity:
            includeInventory && inventory !== null && Number.isFinite(inventory) ? inventory : null,
          status: product.status,
        });
      }
      const paging = pageInfo(connection.pageInfo);
      if (!paging.valid || !Array.isArray(connection.nodes)) {
        return NextResponse.json({ ok: false, error: 'Shopify returned malformed variant pagination.' }, { status: 502 });
      }
      if (!paging.hasNextPage) break;
      if (!paging.endCursor || paging.endCursor === after) {
        return NextResponse.json({ ok: false, error: 'Shopify returned an incomplete or repeating variant cursor.' }, { status: 502 });
      }
      if (page === 19) {
        truncated = true;
        break;
      }
      after = paging.endCursor;
    }

    const uniqueVariants = Array.from(
      new Map(variants.map((variant) => [variant.id, variant])).values()
    );
    return NextResponse.json({
      ok: true,
      mode: truncated ? 'live-partial' : 'live',
      configured: true,
      view: 'variants',
      storeScope,
      storeDomain: config.domain,
      apiVersion: config.apiVersion,
      versionWarning,
      product,
      variants: uniqueVariants,
      products: uniqueVariants,
      totalVariants: uniqueVariants.length,
      inventoryWarning,
      paginationWarning: truncated
        ? 'More than 5,000 variants were found for this product. Only the first 5,000 were loaded.'
        : null,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Shopify product fetch failed.' },
      { status: 500 }
    );
  }
}
