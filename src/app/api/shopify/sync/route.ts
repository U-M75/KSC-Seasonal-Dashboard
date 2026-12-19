import { NextRequest, NextResponse } from 'next/server';
import {
  getConfiguredShopifyBrands,
  isValidShopifyDomain,
  normalizeStoreScope,
  resolveShopifyConfig,
} from '@/lib/integrations';
import { runShopifyGraphql } from '@/lib/shopifyAdmin';
import type { ShopifyGraphqlResult } from '@/lib/shopifyAdmin';
import { requireApiAuth } from '@/lib/routeAuth';
import { loadDashboardData, upsertDiscountCodes, upsertSnapshot } from '@/lib/store';
import { Season, StoreScope } from '@/lib/types';
import { getSeasonWindowEndExclusiveMs } from '@/lib/timezone';
import { isProposedLunarSeason, parseSeasonYear, PROPOSED_LUNAR_MESSAGE } from '@/lib/season-rules';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nodes(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.map((item) => asRecord(item)) : [];
}

function chooseTargetSeason(
  seasons: Season[],
  scope: StoreScope,
  slug: string,
  year: number
): Season | undefined {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) return undefined;
  return seasons.find(
    (season) =>
      season.slug === slug && season.store_scope === scope && season.year === year
  );
}

function money(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

export async function GET(request: NextRequest) {
  const storeScope = normalizeStoreScope(request.nextUrl.searchParams.get('storeScope'));
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const auth = await requireApiAuth(request, { tab: 'past', storeScope });
  if (!auth.ok) return auth.response;

  try {
    const config = resolveShopifyConfig(storeScope);
    const configured = Boolean(config.domain && config.directToken);
    const data = await loadDashboardData(storeScope);
    return NextResponse.json({
      ok: true,
      connector: 'shopify',
      storeScope,
      configured,
      brandsConfigured: getConfiguredShopifyBrands(),
      mode: configured ? 'live-configured' : 'not-configured',
      storeDomain: config.domain || null,
      apiVersion: config.apiVersion,
      snapshotsCount: data.snapshots.length,
      discountCodesCount: data.discountCodes.length,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Shopify status failed.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const requestedScope = normalizeStoreScope(
      body.storeScope || body.brand || request.nextUrl.searchParams.get('storeScope')
    );
    if (!requestedScope) {
      return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
    }
    const auth = await requireApiAuth(request, {
      tab: 'past',
      permission: 'sync_integrations',
      storeScope: requestedScope,
    });
    if (!auth.ok) return auth.response;

    // Server-owned configuration only. body.domain and body.token are ignored.
    let config = resolveShopifyConfig(requestedScope);
    const scopeSuffix = requestedScope.toUpperCase();
    let versionWarning: string | null = null;
    const trackApiVersion = (result: ShopifyGraphqlResult) => {
      if (result.versionWarning) versionWarning = result.versionWarning;
      if (result.apiVersion && result.apiVersion !== config.apiVersion) {
        config = { ...config, apiVersion: result.apiVersion };
      }
    };
    if (!config.domain || !config.directToken) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'not-configured',
          storeScope: requestedScope,
          error: `Configure SHOPIFY_STORE_DOMAIN_${scopeSuffix} and SHOPIFY_ADMIN_TOKEN_${scopeSuffix}. No archived demo snapshot was labeled live.`,
        },
        { status: 400 }
      );
    }
    if (!isValidShopifyDomain(config.domain)) {
      return NextResponse.json(
        { ok: false, error: `SHOPIFY_STORE_DOMAIN_${scopeSuffix} must be a valid *.myshopify.com hostname.` },
        { status: 400 }
      );
    }

    const seasonSlug = String(body.seasonSlug || '').trim();
    const rawYear = body.year ?? body.seasonYear;
    const requestedYear = parseSeasonYear(rawYear);
    if (!seasonSlug || requestedYear === null) {
      return NextResponse.json(
        { ok: false, error: 'seasonSlug and an integer year are required; no fallback season is selected.' },
        { status: 400 }
      );
    }
    const data = await loadDashboardData(requestedScope);
    const targetSeason = chooseTargetSeason(
      data.seasons,
      requestedScope,
      seasonSlug,
      requestedYear
    );
    if (!targetSeason) {
      return NextResponse.json(
        { ok: false, error: `No ${requestedScope} season found for ${seasonSlug} ${requestedYear || ''}. Run the latest Supabase QC migration.` },
        { status: 404 }
      );
    }

    if (isProposedLunarSeason(targetSeason)) {
      return NextResponse.json({ ok: false, error: PROPOSED_LUNAR_MESSAGE }, { status: 409 });
    }

    const orderWindowEndExclusive = new Date(
      getSeasonWindowEndExclusiveMs(targetSeason.end_at_pt)
    ).toISOString();
    const orderSearch = `created_at:>='${targetSeason.start_at_pt}' created_at:<'${orderWindowEndExclusive}'`;
    const orders = new Map<string, Record<string, unknown>>();
    let shop: Record<string, unknown> = {};
    let after: string | null = null;
    let paginationComplete = false;

    for (let page = 0; page < 40; page += 1) {
      const result = await runShopifyGraphql(
        config,
        `query SeasonalWindowOrders($after: String, $search: String) {
          shop { name ianaTimezone currencyCode }
          orders(first: 250, after: $after, query: $search, sortKey: CREATED_AT, reverse: false) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              name
              createdAt
              discountCodes
              totalPriceSet { shopMoney { amount currencyCode } }
            }
          }
        }`,
        { after, search: orderSearch },
        { allowVersionFallback: true }
      );
      trackApiVersion(result);
      if (!result.ok || !result.data) {
        return NextResponse.json(
          {
            ok: false,
            mode: 'live-error',
            storeScope: requestedScope,
            error: `Shopify order query failed (${result.status}): ${result.error || 'Add read_orders scope and verify the API version.'}`.slice(0, 600),
          },
          { status: 502 }
        );
      }

      shop = asRecord(result.data.shop);
      const connection = asRecord(result.data.orders);
      for (const order of nodes(connection.nodes)) {
        const id = String(order.id || '');
        if (id) orders.set(id, order);
      }
      const pageInfo = asRecord(connection.pageInfo);
      if (!Array.isArray(connection.nodes) || typeof pageInfo.hasNextPage !== 'boolean') {
        return NextResponse.json(
          { ok: false, error: 'Shopify returned malformed pagination. No partial total was saved.' },
          { status: 502 }
        );
      }
      if (!pageInfo.hasNextPage) {
        paginationComplete = true;
        break;
      }
      const next = typeof pageInfo.endCursor === 'string' ? pageInfo.endCursor : null;
      if (!next || next === after) {
        return NextResponse.json(
          { ok: false, error: 'Shopify returned an incomplete or repeating cursor. No partial total was saved.' },
          { status: 502 }
        );
      }
      if (page === 39) {
        return NextResponse.json(
          {
            ok: false,
            error: 'More than 10,000 orders matched this season window. No partial sales total was saved; sync a narrower window.',
          },
          { status: 413 }
        );
      }
      after = next;
    }
    if (!paginationComplete) {
      return NextResponse.json(
        { ok: false, error: 'Shopify pagination did not complete. No partial total was saved.' },
        { status: 502 }
      );
    }

    const orderRows = Array.from(orders.values());
    const windowStartMs = new Date(targetSeason.start_at_pt).getTime();
    const windowEndExclusiveMs = getSeasonWindowEndExclusiveMs(targetSeason.end_at_pt);
    const currency = String(shop.currencyCode || '').toUpperCase();
    if (!Number.isFinite(windowStartMs) || !Number.isFinite(windowEndExclusiveMs) || !/^[A-Z]{3}$/.test(currency)) {
      return NextResponse.json(
        { ok: false, error: 'Shopify returned an invalid shop currency or the season window is invalid. Nothing was saved.' },
        { status: 502 }
      );
    }
    let grossOrderValue = 0;
    const observed = new Map<string, { count: number; gross: number }>();

    for (const order of orderRows) {
      const createdAtMs = new Date(String(order.createdAt || '')).getTime();
      if (!Number.isFinite(createdAtMs) || createdAtMs < windowStartMs || createdAtMs >= windowEndExclusiveMs) {
        return NextResponse.json(
          { ok: false, error: 'Shopify returned an order outside the exact selected-season window. Nothing was saved.' },
          { status: 502 }
        );
      }
      const totalPriceSet = asRecord(order.totalPriceSet);
      const shopMoney = asRecord(totalPriceSet.shopMoney);
      const rawAmount = shopMoney.amount;
      const amount = Number(rawAmount);
      const orderCurrency = String(shopMoney.currencyCode || '').toUpperCase();
      if (rawAmount === null || rawAmount === undefined || rawAmount === '' || !Number.isFinite(amount) || amount < 0) {
        return NextResponse.json(
          { ok: false, error: 'Shopify returned a missing or invalid order total. Nothing was saved.' },
          { status: 502 }
        );
      }
      if (orderCurrency !== currency) {
        return NextResponse.json(
          { ok: false, error: 'Shopify returned mixed or missing order currencies. Nothing was summed.' },
          { status: 502 }
        );
      }
      grossOrderValue += amount;
      const codes = Array.isArray(order.discountCodes)
        ? order.discountCodes.filter((code): code is string => typeof code === 'string' && Boolean(code.trim()))
        : [];
      for (const rawCode of codes) {
        const code = rawCode.trim().toUpperCase();
        const current = observed.get(code) || { count: 0, gross: 0 };
        current.count += 1;
        current.gross += Number.isFinite(amount) ? amount : 0;
        observed.set(code, current);
      }
    }
    grossOrderValue = Number(grossOrderValue.toFixed(2));

    const observedCodes = Array.from(observed.entries())
      .map(([code, stats]) => ({
        season_id: targetSeason.id,
        code,
        store_scope: requestedScope,
        discount_type: 'order_observed',
        value_label: `${code} (observed on ${stats.count} order${stats.count === 1 ? '' : 's'})`,
        starts_at_pt: targetSeason.start_at_pt,
        ends_at_pt: targetSeason.end_at_pt,
        shopify_ends_at_pt: null,
        usage_count: stats.count,
        // Associated order gross is not attributed net revenue; keep this at 0.
        sales_generated: 0,
        excludes_lucky_bags: false,
        excludes_subscription_box: false,
        excludes_gift_cards: false,
        uses_store_free_shipping: false,
        notes: `Observed in the selected Shopify window. Associated gross order value ${money(stats.gross, currency)} is not attributed net sales. Exclusions, end time and shipping rules require manual verification.`,
      }))
      .sort((a, b) => b.usage_count - a.usage_count);

    const existingCodeKeys = new Set(
      data.discountCodes
        .filter((discount) => discount.season_id === targetSeason.id)
        .map((discount) => discount.code.trim().toUpperCase())
    );
    // Order observation must not overwrite manually verified exclusions, end
    // times, shipping rules, notes or attributed-sales fields on existing codes.
    const newObservedCodes = observedCodes.filter(
      (discount) => !existingCodeKeys.has(discount.code.toUpperCase())
    );
    if (newObservedCodes.length > 0) {
      const discountResult = await upsertDiscountCodes(newObservedCodes);
      if (!discountResult.ok) {
        return NextResponse.json(
          { ok: false, error: `Could not save observed discount codes: ${discountResult.error}` },
          { status: 500 }
        );
      }
    }

    const previousLive = data.snapshots.filter(
      (snapshot) =>
        snapshot.season_slug === seasonSlug &&
        snapshot.store_scope === requestedScope &&
        snapshot.data_source === 'live' &&
        snapshot.year < targetSeason.year
    );
    const prior = previousLive.find(
      (snapshot) =>
        snapshot.year === targetSeason.year - 1 &&
        (snapshot.currency_code || 'USD') === currency
    );
    const priorAvailable = Boolean(prior && Number(prior.total_sales) > 0);
    const previousBest = previousLive
      .filter((snapshot) => (snapshot.currency_code || 'USD') === currency)
      .sort((a, b) => Number(b.total_sales) - Number(a.total_sales))[0];
    const bestAvailable = Boolean(previousBest && Number(previousBest.total_sales) > 0);
    const priorDiffAmount = priorAvailable ? grossOrderValue - Number(prior!.total_sales) : 0;
    const priorDiffPct = priorAvailable
      ? (priorDiffAmount / Number(prior!.total_sales)) * 100
      : 0;
    const bestDiffAmount = bestAvailable ? grossOrderValue - Number(previousBest.total_sales) : 0;
    const bestDiffPct = bestAvailable && Number(previousBest.total_sales) > 0
      ? (bestDiffAmount / Number(previousBest.total_sales)) * 100
      : 0;
    const topCode = observedCodes[0]?.code || '';
    const comparisonNote = [
      priorAvailable ? 'prior-year comparison available' : 'prior-year live comparison unavailable',
      bestAvailable ? 'best-year comparison available' : 'best-year live benchmark unavailable',
    ].join('; ');

    const snapshotPayload = {
      season_slug: seasonSlug,
      year: targetSeason.year,
      store_scope: requestedScope,
      data_source: 'live' as const,
      currency_code: currency,
      sales_basis: 'Gross order total for orders created in the exact season window, before refunds; not net sales or profit.',
      prior_year_comparison_available: priorAvailable,
      best_year_comparison_available: bestAvailable,
      window_start_pt: targetSeason.start_at_pt,
      window_end_pt: targetSeason.end_at_pt,
      total_sales: grossOrderValue,
      prior_year_diff_pct: Number(priorDiffPct.toFixed(2)),
      prior_year_diff_amt: Number(priorDiffAmount.toFixed(2)),
      best_year_diff_pct: Number(bestDiffPct.toFixed(2)),
      best_year_diff_amt: Number(bestDiffAmount.toFixed(2)),
      is_best_year: Boolean(
        bestAvailable && previousBest && grossOrderValue > Number(previousBest.total_sales)
      ),
      top_discount_code: topCode,
      post_season_retrospective: `Live Shopify sync (${String(shop.name || config.domain)} • ${requestedScope}): ${orderRows.length} orders in the exact window, ${money(grossOrderValue, currency)} gross order value before refunds. ${comparisonNote}. Discount exclusions and end times require manual verification. Existing code rules were preserved; only newly observed codes were inserted.`,
    };

    const snapshotResult = await upsertSnapshot(snapshotPayload);
    if (!snapshotResult.ok) {
      return NextResponse.json(
        { ok: false, error: `Could not save Shopify snapshot: ${snapshotResult.error}` },
        { status: 500 }
      );
    }

    const topOrders = orderRows.slice(0, 3).map((order) => {
      const shopMoney = asRecord(asRecord(order.totalPriceSet).shopMoney);
      return {
        name: String(order.name || ''),
        amount: Number(shopMoney.amount || 0),
        discountCodes: Array.isArray(order.discountCodes) ? order.discountCodes : [],
        createdAt: String(order.createdAt || ''),
      };
    });

    return NextResponse.json({
      ok: true,
      mode: 'live',
      storeScope: requestedScope,
      seasonSlug,
      year: targetSeason.year,
      shopName: String(shop.name || config.domain),
      shopDomain: config.domain,
      apiVersion: config.apiVersion,
      versionWarning,
      shopTimezone: String(shop.ianaTimezone || 'America/Los_Angeles'),
      currency,
      salesBasis: snapshotPayload.sales_basis,
      ordersCount: orderRows.length,
      grossOrderValue,
      snapshot: {
        id: `snap-${requestedScope.toLowerCase()}-${seasonSlug}-${targetSeason.year}`,
        ...snapshotPayload,
      },
      topOrders,
      observedDiscountCodes: observedCodes.map((discount) => discount.code),
      discountCodesSynced: newObservedCodes.length,
      existingDiscountCodesPreserved: observedCodes.length - newObservedCodes.length,
      priorYearComparisonAvailable: priorAvailable,
      bestYearComparisonAvailable: bestAvailable,
      message: `Synced ${orderRows.length} orders for ${requestedScope} ${seasonSlug} ${targetSeason.year}: ${money(grossOrderValue, currency)} gross order value before refunds (not net sales). ${comparisonNote}. Inserted ${newObservedCodes.length} new observed code(s); preserved ${observedCodes.length - newObservedCodes.length} existing code rule(s).${versionWarning ? ` ${versionWarning}` : ''}`,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Shopify sync failed' },
      { status: 500 }
    );
  }
}
