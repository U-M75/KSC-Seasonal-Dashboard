import { NextRequest, NextResponse } from 'next/server';
import { loadDashboardData, updateGuardrailCheck } from '@/lib/store';
import { requireApiAuth } from '@/lib/routeAuth';
import { normalizeStoreScope } from '@/lib/integrations';
import { isProposedLunarSeason, mobileArtworkNeedsReview, PROPOSED_LUNAR_MESSAGE } from '@/lib/season-rules';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const storeScope = normalizeStoreScope(request.nextUrl.searchParams.get('storeScope'));
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const auth = await requireApiAuth(request, { tab: 'forward', storeScope });
  if (!auth.ok) return auth.response;

  try {
    const seasonId = request.nextUrl.searchParams.get('seasonId');
    const data = await loadDashboardData(storeScope);
    const guardrails = seasonId
      ? data.guardrails.filter((guardrail) => guardrail.season_id === seasonId)
      : data.guardrails;
    return NextResponse.json({ source: data.source, guardrails });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load guardrails' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  if (!body.storeScope) {
    return NextResponse.json({ error: 'storeScope is required.' }, { status: 400 });
  }
  const storeScope = normalizeStoreScope(body.storeScope);
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const auth = await requireApiAuth(request, {
    tab: 'forward',
    permission: 'edit_guardrails',
    storeScope,
  });
  if (!auth.ok) return auth.response;

  try {
    const data = await loadDashboardData(storeScope);
    const targetSeason = data.seasons.find((season) => season.id === body.seasonId);
    if (!targetSeason) {
      return NextResponse.json({ error: 'Season not found for this website.' }, { status: 404 });
    }
    if (isProposedLunarSeason(targetSeason)) {
      return NextResponse.json({ error: PROPOSED_LUNAR_MESSAGE }, { status: 409 });
    }

    const seasonCodes = data.discountCodes.filter(
      (discount) => discount.season_id === targetSeason.id
    );
    const seasonAssets = data.assets.filter((asset) => asset.season_id === targetSeason.id);
    const seasonGuardrails = data.guardrails.filter(
      (guardrail) => guardrail.season_id === targetSeason.id
    );
    const seasonChecklists = data.checklists.filter(
      (item) => item.season_id === targetSeason.id && item.team === 'inventory'
    );
    const nowIso = new Date().toISOString();

    const missingExclusions = seasonCodes.filter(
      (discount) =>
        !discount.excludes_lucky_bags ||
        !discount.excludes_subscription_box ||
        !discount.excludes_gift_cards ||
        !discount.uses_store_free_shipping
    );
    const exclusionCheck = seasonGuardrails.find(
      (guardrail) => guardrail.check_type === 'discount_exclusions'
    );
    if (exclusionCheck) {
      const result = await updateGuardrailCheck(exclusionCheck.id, {
        status: missingExclusions.length > 0 ? 'fail' : 'pass',
        details:
          missingExclusions.length > 0
            ? `Unverified/missing exclusions or shipping rule on: ${missingExclusions.map((discount) => discount.code).join(', ')}`
            : 'Lucky Bags, Subscription Box, Gift Cards excluded; store-level $59+ free shipping verified.',
        verified_at: nowIso,
      }, targetSeason.id);
      if (!result.ok) throw new Error(result.error || 'Could not update exclusion guardrail.');
    }

    const banners = seasonAssets.filter(
      (asset) => asset.asset_type === 'desktop_banner' || asset.asset_type === 'mobile_banner'
    );
    const unverifiedMobile = banners.filter(mobileArtworkNeedsReview);
    const mobileCheck = seasonGuardrails.find(
      (guardrail) => guardrail.check_type === 'mobile_banner_wiring'
    );
    if (mobileCheck) {
      const result = await updateGuardrailCheck(mobileCheck.id, {
        status: unverifiedMobile.length > 0 ? 'warning' : 'pass',
        details:
          unverifiedMobile.length > 0
            ? `${unverifiedMobile.length} banner asset(s) need mobile crop verification/approval before go-live.`
            : 'All desktop & mobile banner slots verified and wired.',
        verified_at: nowIso,
      }, targetSeason.id);
      if (!result.ok) throw new Error(result.error || 'Could not update mobile guardrail.');
    }

    const incompleteSkuPlans = seasonChecklists.filter((item) => !item.completed);
    const skuCheck = seasonGuardrails.find(
      (guardrail) => guardrail.check_type === 'sku_active_not_draft'
    );
    if (skuCheck) {
      const legacyDraftPlans = seasonChecklists.filter(
        (item) => String(item.target_status || '').toLowerCase() === 'draft'
      );
      const result = await updateGuardrailCheck(skuCheck.id, {
        status: legacyDraftPlans.length > 0
          ? 'fail'
          : incompleteSkuPlans.length > 0 || seasonChecklists.length === 0
          ? 'warning'
          : 'pass',
        details:
          legacyDraftPlans.length > 0
            ? `${legacyDraftPlans.length} legacy Draft plan(s) conflict with the year-round Active rule. Review them manually; Shopify was not auto-modified.`
            : seasonChecklists.length === 0
            ? 'No per-SKU year-round Active plans have been created for this website.'
            : `${seasonChecklists.length - incompleteSkuPlans.length}/${seasonChecklists.length} per-SKU plans verified. Year-round Active, price and comment instructions are recorded; Shopify was not auto-modified.`,
        verified_at: nowIso,
      }, targetSeason.id);
      if (!result.ok) throw new Error(result.error || 'Could not update SKU plan guardrail.');
    }

    const updated = await loadDashboardData(storeScope);
    return NextResponse.json({
      ok: true,
      seasonId: targetSeason.id,
      guardrails: updated.guardrails.filter(
        (guardrail) => guardrail.season_id === targetSeason.id
      ),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Guardrail verification failed' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    if (!body.storeScope) {
      return NextResponse.json({ error: 'storeScope is required.' }, { status: 400 });
    }
    const storeScope = normalizeStoreScope(body.storeScope);
    if (!storeScope) {
      return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
    }
    const auth = await requireApiAuth(request, {
      tab: 'forward',
      permission: 'edit_guardrails',
      storeScope,
    });
    if (!auth.ok) return auth.response;

    const id = String(body.id || '').trim();
    if (!id) return NextResponse.json({ error: 'Guardrail id is required.' }, { status: 400 });
    if (!['pass', 'warning', 'fail'].includes(String(body.status))) {
      return NextResponse.json({ error: 'Invalid guardrail status.' }, { status: 400 });
    }

    const data = await loadDashboardData(storeScope);
    const existing = data.guardrails.find(
      (guardrail) =>
        guardrail.id === id && data.seasons.some((season) => season.id === guardrail.season_id)
    );
    if (!existing) {
      return NextResponse.json({ error: 'Guardrail not found for this website.' }, { status: 404 });
    }
    const existingSeason = data.seasons.find((season) => season.id === existing.season_id);
    if (existingSeason && isProposedLunarSeason(existingSeason)) {
      return NextResponse.json({ error: PROPOSED_LUNAR_MESSAGE }, { status: 409 });
    }

    const result = await updateGuardrailCheck(id, {
      status: body.status,
      details: String(body.details || '').slice(0, 4000),
      verified_at: new Date().toISOString(),
    }, existing.season_id);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || 'Failed to update guardrail.' },
        { status: 500 }
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update guardrail' },
      { status: 500 }
    );
  }
}
