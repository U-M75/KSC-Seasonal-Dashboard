import { NextRequest, NextResponse } from 'next/server';
import { loadDashboardData, updateGuardrailCheck } from '@/lib/store';
import { formatLasVegasPT } from '@/lib/timezone';
import { requireApiAuth } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, { tab: 'forward' });
  if (!auth.ok) return auth.response;

  const seasonId = request.nextUrl.searchParams.get('seasonId');
  const data = await loadDashboardData();
  const guardrails = seasonId
    ? data.guardrails.filter((g) => g.season_id === seasonId)
    : data.guardrails;
  return NextResponse.json({ source: data.source, guardrails });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth(request, { tab: 'forward', permission: 'edit_guardrails' });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const { seasonId } = body;
    const data = await loadDashboardData();

    const targetSeason =
      data.seasons.find((s) => s.id === seasonId) ||
      data.seasons.find((s) => s.slug === 'pink-friday' && s.year === 2026) ||
      data.seasons[0];

    if (!targetSeason) {
      return NextResponse.json({ error: 'Season not found' }, { status: 404 });
    }

    const seasonCodes = data.discountCodes.filter((d) => d.season_id === targetSeason.id);
    const seasonAssets = data.assets.filter((a) => a.season_id === targetSeason.id);
    const seasonGuardrails = data.guardrails.filter((g) => g.season_id === targetSeason.id);
    const nowIso = new Date().toISOString();

    // 1. Validate discount end times against season / code intended end times
    const mismatched = seasonCodes.filter(
      (c) => c.shopify_ends_at_pt && c.shopify_ends_at_pt !== c.ends_at_pt
    );
    const endTimeCheck = seasonGuardrails.find((g) => g.check_type === 'discount_end_time');
    if (endTimeCheck) {
      await updateGuardrailCheck(endTimeCheck.id, {
        status: mismatched.length > 0 ? 'fail' : 'pass',
        details:
          mismatched.length > 0
            ? mismatched
                .map(
                  (m) =>
                    `${m.code} Shopify endsAt (${formatLasVegasPT(m.shopify_ends_at_pt)}) ≠ Intended (${formatLasVegasPT(m.ends_at_pt)})`
                )
                .join(' | ')
            : `All ${seasonCodes.length} discount code end timestamps match Las Vegas PT season records.`,
        verified_at: nowIso,
      });
    }

    // 2. Validate exclusions
    const missingExclusions = seasonCodes.filter(
      (c) =>
        !c.excludes_lucky_bags ||
        !c.excludes_subscription_box ||
        !c.excludes_gift_cards ||
        !c.uses_store_free_shipping
    );
    const exclusionCheck = seasonGuardrails.find((g) => g.check_type === 'discount_exclusions');
    if (exclusionCheck) {
      await updateGuardrailCheck(exclusionCheck.id, {
        status: missingExclusions.length > 0 ? 'fail' : 'pass',
        details:
          missingExclusions.length > 0
            ? `Missing exclusions or duplicate shipping rule on: ${missingExclusions.map((c) => c.code).join(', ')}`
            : 'Lucky Bags, Subscription Box, Gift Cards excluded; uses store-level $59+ free shipping.',
        verified_at: nowIso,
      });
    }

    // 3. Validate mobile banner wiring
    const banners = seasonAssets.filter(
      (a) => a.asset_type === 'desktop_banner' || a.asset_type === 'mobile_banner'
    );
    const unverifiedMobile = banners.filter((b) => !b.mobile_verified || b.approval_status === 'pending');
    const mobileCheck = seasonGuardrails.find((g) => g.check_type === 'mobile_banner_wiring');
    if (mobileCheck) {
      await updateGuardrailCheck(mobileCheck.id, {
        status: unverifiedMobile.length > 0 ? 'warning' : 'pass',
        details:
          unverifiedMobile.length > 0
            ? `${unverifiedMobile.length} banner asset(s) need mobile crop verification/approval before go-live.`
            : 'All desktop & mobile banner slots verified and wired.',
        verified_at: nowIso,
      });
    }

    const updated = await loadDashboardData();
    return NextResponse.json({
      ok: true,
      seasonId: targetSeason.id,
      guardrails: updated.guardrails.filter((g) => g.season_id === targetSeason.id),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Guardrail verification failed' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireApiAuth(request, { tab: 'forward', permission: 'edit_guardrails' });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const { id, status, details } = body;
    if (!id) {
      return NextResponse.json({ error: 'Guardrail id is required' }, { status: 400 });
    }
    const res = await updateGuardrailCheck(id, {
      status,
      details,
      verified_at: new Date().toISOString(),
    });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update guardrail' },
      { status: 500 }
    );
  }
}
