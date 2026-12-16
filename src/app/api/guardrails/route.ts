import { NextRequest, NextResponse } from 'next/server';
import { loadDashboardData, updateGuardrailCheck } from '@/lib/store';
import { describeEndMismatch } from '@/lib/timezone';
import { requireApiAuth } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

// Short, readable summary for the end-time guardrail (full per-code detail lives in Discount Code Validator).
function buildEndTimeSummary(
  mismatched: { code: string; ends_at_pt: string; shopify_ends_at_pt: string | null }[],
  totalCodes: number
): string {
  if (mismatched.length === 0) {
    return `All ${totalCodes} discount code end timestamps match Las Vegas PT season records.`;
  }
  const kinds = mismatched.map((m) => describeEndMismatch(m.ends_at_pt, m.shopify_ends_at_pt).kind);
  const ampm = kinds.filter((k) => k === 'ampm').length;
  const wrongDate = kinds.filter((k) => k === 'date').length;
  const shown = mismatched.slice(0, 6).map((m) => m.code);
  const more = mismatched.length - shown.length;
  return (
    `${mismatched.length} of ${totalCodes} codes end at a different time than the season record: ` +
    `${ampm} AM/PM mismatch (up to 13h), ${wrongDate} wrong end date. ` +
    `Codes: ${shown.join(', ')}${more > 0 ? ` +${more} more` : ''}. ` +
    `See Discount Code Validator for each end time.`
  );
}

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
        details: buildEndTimeSummary(mismatched, seasonCodes.length),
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
