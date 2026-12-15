import { NextRequest, NextResponse } from 'next/server';
import {
  getConfiguredShopifyBrands,
  normalizeStoreScope,
  resolveShopifyConfig,
  ShopifyStoreConfig,
} from '@/lib/integrations';
import { requireApiAuth } from '@/lib/routeAuth';
import { loadDashboardData, upsertDiscountCodes, upsertSnapshot } from '@/lib/store';
import { StoreScope } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

async function resolveToken(cfg: ShopifyStoreConfig): Promise<string | null> {
  if (cfg.directToken) return cfg.directToken;
  if (!cfg.domain || !cfg.clientId || !cfg.clientSecret) return null;
  const res = await fetch(`https://${cfg.domain}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      grant_type: 'client_credentials',
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.access_token) {
    throw new Error(json?.error_description || json?.error || `Shopify OAuth HTTP ${res.status}`);
  }
  return String(json.access_token);
}

async function runShopifyGraphql(
  endpoint: string,
  token: string,
  query: string
): Promise<{ ok: boolean; data?: Record<string, unknown>; accessDenied?: boolean; error?: string }> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': token,
    },
    body: JSON.stringify({ query }),
  });

  if (!res.ok) {
    const errText = await res.text();
    return {
      ok: false,
      error: `Shopify API returned ${res.status}: ${errText.slice(0, 200)}`,
    };
  }

  const json = (await res.json().catch(() => ({}))) as {
    data?: Record<string, unknown>;
    errors?: Array<{ message?: string; extensions?: { code?: string } }>;
  };

  if (Array.isArray(json.errors) && json.errors.length > 0) {
    const isDenied = json.errors.some((e) => e.extensions?.code === 'ACCESS_DENIED');
    return {
      ok: false,
      accessDenied: isDenied,
      error: json.errors.map((e) => e.message).join('; '),
    };
  }

  return { ok: true, data: json.data };
}

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth(req);
  if (!auth.ok) return auth.response;

  const storeScope = normalizeStoreScope(req.nextUrl.searchParams.get('storeScope'));
  const scopedAuth = await requireApiAuth(req, { storeScope });
  if (!scopedAuth.ok) return scopedAuth.response;
  const cfg = resolveShopifyConfig(storeScope);
  const configured = Boolean(
    cfg.domain && (cfg.directToken || (cfg.clientId && cfg.clientSecret))
  );
  const data = await loadDashboardData(storeScope);

  return NextResponse.json({
    ok: true,
    connector: 'shopify',
    storeScope,
    configured,
    brandsConfigured: getConfiguredShopifyBrands(),
    mode: configured ? 'live' : 'seeded-fallback',
    storeDomain: cfg.domain || null,
    snapshotsCount: data.snapshots.length,
    discountCodesCount: data.discountCodes.length,
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const requestedScope: StoreScope = normalizeStoreScope(
      body.brand || body.storeScope || request.nextUrl.searchParams.get('brand')
    );
    const auth = await requireApiAuth(request, {
      permission: 'sync_integrations',
      storeScope: requestedScope,
    });
    if (!auth.ok) return auth.response;
    const cfg = resolveShopifyConfig(requestedScope);
    const domain = String(body.domain || cfg.domain || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');
    const seasonSlug = String(body.seasonSlug || 'pink-friday').trim() || 'pink-friday';

    const token =
      String(body.token || '').trim() ||
      (await resolveToken({ ...cfg, domain }));

    const data = await loadDashboardData(requestedScope);

    if (!domain || !token) {
      return NextResponse.json({
        ok: true,
        mode: 'seeded-fallback',
        storeScope: requestedScope,
        message: `Loaded archived ${requestedScope} Shopify snapshots while live store credentials are pending.`,
        snapshotsSynced: data.snapshots.filter((s) => s.season_slug === seasonSlug).length,
        discountCodesAudited: [],
        draftSeasonalSkusFound: 0,
      });
    }

    const endpoint = `https://${domain}/admin/api/${cfg.apiVersion}/graphql.json`;

    // 1. Core sales & draft product queries (verified supported across KSC, JL, TKC)
    const coreQuery = `
      query CoreSalesAndDrafts {
        shop {
          name
          ianaTimezone
          currencyCode
        }
        orders(first: 50, reverse: true) {
          edges {
            node {
              id
              name
              createdAt
              discountCodes
              totalPriceSet {
                shopMoney {
                  amount
                  currencyCode
                }
              }
            }
          }
        }
        draftProducts: products(first: 25, query: "status:draft") {
          edges {
            node {
              id
              title
              status
              tags
              totalInventory
            }
          }
        }
      }
    `;

    const coreRes = await runShopifyGraphql(endpoint, token, coreQuery);
    if (!coreRes.ok || !coreRes.data) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'live-error',
          storeScope: requestedScope,
          error: coreRes.error || `Failed to query Shopify (${domain}).`,
        },
        { status: 502 }
      );
    }

    // 2. Optional Theme Audit + Discount Code Audit (gracefully skip if scope unavailable)
    const [themesRes, discountsRes] = await Promise.all([
      runShopifyGraphql(
        endpoint,
        token,
        '{ themes(first: 5) { edges { node { id name role } } } }'
      ),
      runShopifyGraphql(
        endpoint,
        token,
        `{
          codeDiscountNodes(first: 25, reverse: true) {
            edges {
              node {
                id
                codeDiscount {
                  ... on DiscountCodeBasic {
                    title
                    startsAt
                    endsAt
                    asyncUsageCount
                    codes(first: 3) { edges { node { code } } }
                  }
                }
              }
            }
          }
        }`
      ),
    ]);

    const shop = coreRes.data.shop as { name?: string; ianaTimezone?: string } | undefined;
    const orderEdges = ((coreRes.data.orders as { edges?: unknown[] })?.edges || []) as Array<{
      node: {
        name: string;
        createdAt: string;
        discountCodes?: string[];
        totalPriceSet?: { shopMoney?: { amount?: string } };
      };
    }>;

    const totalOrdersSales = orderEdges.reduce(
      (sum, e) => sum + Number(e.node?.totalPriceSet?.shopMoney?.amount || 0),
      0
    );

    const draftEdges = ((coreRes.data.draftProducts as { edges?: unknown[] })?.edges || []) as Array<{
      node: { id: string; title: string; tags: string[]; totalInventory: number };
    }>;
    const seasonalDraftSkus = draftEdges
      .map((e) => e.node)
      .filter((p) => p.totalInventory > 0);

    const themeEdges =
      themesRes.ok && themesRes.data
        ? (((themesRes.data.themes as { edges?: unknown[] })?.edges || []) as Array<{
            node: { id: string; name: string; role: string };
          }>)
        : [];
    const themeAuditSkipped = !themesRes.ok;

    const activeSeason =
      data.seasons.find(
        (s) => s.slug === seasonSlug && s.store_scope === requestedScope && s.year === 2026
      ) ||
      data.seasons.find((s) => s.slug === seasonSlug && s.year === 2026) ||
      data.seasons[0];

    const syncedCodes = [];
    let discountsAuditSkipped = false;

    if (discountsRes.ok && discountsRes.data && activeSeason) {
      const discountEdges = ((discountsRes.data.codeDiscountNodes as { edges?: unknown[] })?.edges ||
        []) as Array<{
        node?: {
          codeDiscount?: {
            title?: string;
            startsAt?: string;
            endsAt?: string;
            asyncUsageCount?: number;
            codes?: { edges?: Array<{ node?: { code?: string } }> };
          };
        };
      }>;
      for (const edge of discountEdges) {
        const d = edge.node?.codeDiscount;
        const codeStr = d?.codes?.edges?.[0]?.node?.code;
        if (codeStr) {
          syncedCodes.push({
            season_id: activeSeason.id,
            code: codeStr,
            store_scope: requestedScope,
            discount_type: 'percentage',
            value_label: d?.title || codeStr,
            starts_at_pt: d?.startsAt || activeSeason.start_at_pt,
            ends_at_pt: activeSeason.end_at_pt,
            shopify_ends_at_pt: d?.endsAt || null,
            usage_count: d?.asyncUsageCount || 0,
            sales_generated: 0,
            excludes_lucky_bags: true,
            excludes_subscription_box: true,
            excludes_gift_cards: true,
            uses_store_free_shipping: true,
            notes: `Synced from Shopify (${shop?.name || domain})`,
          });
        }
      }
    } else {
      discountsAuditSkipped = true;
      // Fallback: extract discount codes actually observed on recent orders
      if (activeSeason) {
        const seen = new Map<string, { count: number; sales: number }>();
        for (const e of orderEdges) {
          const amt = Number(e.node?.totalPriceSet?.shopMoney?.amount || 0);
          for (const code of e.node?.discountCodes || []) {
            const cur = seen.get(code) || { count: 0, sales: 0 };
            seen.set(code, { count: cur.count + 1, sales: cur.sales + amt });
          }
        }
        seen.forEach((stats, codeStr) => {
          syncedCodes.push({
            season_id: activeSeason.id,
            code: codeStr,
            store_scope: requestedScope,
            discount_type: 'order_observed',
            value_label: `${codeStr} (Observed on Orders)`,
            starts_at_pt: activeSeason.start_at_pt,
            ends_at_pt: activeSeason.end_at_pt,
            shopify_ends_at_pt: null,
            usage_count: stats.count,
            sales_generated: Number(stats.sales.toFixed(2)),
            excludes_lucky_bags: true,
            excludes_subscription_box: true,
            excludes_gift_cards: true,
            uses_store_free_shipping: true,
            notes: `Derived from recent Shopify orders (${shop?.name || domain}).`,
          });
        });
      }
    }

    if (syncedCodes.length > 0) {
      await upsertDiscountCodes(syncedCodes);
    }

    let liveSnapshot = null;
    if (activeSeason) {
      const snapshotPayload = {
        season_slug: seasonSlug,
        year: activeSeason.year,
        store_scope: requestedScope,
        window_start_pt: activeSeason.start_at_pt,
        window_end_pt: activeSeason.end_at_pt,
        total_sales: Number(totalOrdersSales.toFixed(2)),
        prior_year_diff_pct: 0,
        prior_year_diff_amt: 0,
        best_year_diff_pct: 0,
        best_year_diff_amt: 0,
        is_best_year: true,
        top_discount_code: syncedCodes[0]?.code || '',
        post_season_retrospective: `Live Shopify sync (${shop?.name || domain} • ${requestedScope}): ${orderEdges.length} recent orders totaling $${totalOrdersSales.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`,
      };
      await upsertSnapshot(snapshotPayload);
      liveSnapshot = {
        id: `snap-${requestedScope.toLowerCase()}-${seasonSlug}-${activeSeason.year}`,
        ...snapshotPayload,
      };
    }

    const skipNotes: string[] = [];
    if (themeAuditSkipped) skipNotes.push('theme audit skipped (read_themes scope unavailable)');
    if (discountsAuditSkipped) skipNotes.push('discount admin node audit skipped (read_discounts scope unavailable)');

    const topOrders = orderEdges.slice(0, 3).map((e) => ({
      name: e.node.name,
      amount: Number(Number(e.node?.totalPriceSet?.shopMoney?.amount || 0).toFixed(2)),
      discountCodes: e.node.discountCodes || [],
      createdAt: e.node.createdAt,
    }));

    return NextResponse.json({
      ok: true,
      mode: 'live',
      storeScope: requestedScope,
      shopName: shop?.name || domain,
      shopDomain: domain,
      shopTimezone: shop?.ianaTimezone || 'America/Los_Angeles',
      ordersCount: orderEdges.length,
      totalOrdersSales: Number(totalOrdersSales.toFixed(2)),
      snapshot: liveSnapshot,
      topOrders,
      observedDiscountCodes: syncedCodes.map((c) => c.code),
      discountCodesSynced: syncedCodes.length,
      draftSeasonalSkusFound: seasonalDraftSkus.length,
      draftSeasonalSkus: seasonalDraftSkus,
      themesCount: themeEdges.length,
      themeAuditSkipped,
      discountsAuditSkipped,
      message: `Connected to ${shop?.name || domain} (${requestedScope}): ${orderEdges.length} recent orders ($${totalOrdersSales.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}), ${seasonalDraftSkus.length} draft SKUs with stock, ${themeEdges.length} themes checked${skipNotes.length ? ` (${skipNotes.join('; ')})` : ''}.`,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Shopify sync failed' },
      { status: 500 }
    );
  }
}
