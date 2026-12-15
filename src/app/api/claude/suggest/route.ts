import { NextRequest, NextResponse } from 'next/server';
import { normalizeStoreScope } from '@/lib/integrations';
import { requireApiAuth } from '@/lib/routeAuth';
import { createClaudeSuggestion, loadDashboardData, updateClaudeSuggestion } from '@/lib/store';
import { Season, StoreScope, SuggestionType } from '@/lib/types';

export const dynamic = 'force-dynamic';

function buildCuratedPlaybookSuggestion(
  season: Season,
  suggestionType: SuggestionType,
  storeScope: StoreScope
): { suggestionText: string; rationale: string } {
  const brandLabel =
    storeScope === 'Jellyland' ? 'Jellyland' : storeScope === 'TKC' ? 'TKC Wholesale' : 'KSC';

  switch (suggestionType) {
    case 'subject_line':
      return {
        suggestionText: `A/B Test for ${brandLabel} ${season.name} ${season.year}: Variant A: "✨ Early Access Unlocked: ${season.name} Tiers + Bonus Gift Inside" vs Variant B: "24 Hours Only: ${season.name} Limited Slimes Drop at 9:00 PM (21:00) PT". Target VIP repeat buyers 2 hours prior to general send.`,
        rationale:
          'Curated Seasonal Playbook Suggestions (Live AI on Hold): Benefit-first emojis paired with concrete Pacific Time scarcity drove +14–19% higher open rates across prior Pink Friday and Holiday drops.',
      };
    case 'offer_structure':
      return {
        suggestionText: `Tiered Bundle Ladder for ${brandLabel} ${season.name} ${season.year}: Anchor $59+ free-shipping threshold with a 3-jar Best-Seller Trio Bundle (18% savings) + Mystery Charm add-on at $75+, keeping Lucky Bags, Subscription Box, and Gift Cards excluded.`,
        rationale:
          'Curated Seasonal Playbook Suggestions (Live AI on Hold): Preserving $59 store free shipping while lifting AOV via 3-pack bundles avoids margin erosion and prevents checkout confusion.',
      };
    case 'art_direction':
      return {
        suggestionText: `Hero & SMS Creative Spec for ${brandLabel} ${season.name} ${season.year}: Export paired 1920x700 Desktop + 1080x1350 Mobile PNG hero frames with high-contrast CTA pill (#4A2E1B on #FFF5F9 / #FFFFFF on #C94A6A) and send Static PNG (never heavy GIF) for MMS waves.`,
        rationale:
          'Curated Seasonal Playbook Suggestions (Live AI on Hold): Enforcing mobile-first aspect verification eliminates cropped hero CTAs, and static SMS creatives reduce Omnisend carrier credit burn by ~35%.',
      };
    case 'send_time':
    default:
      return {
        suggestionText: `Launch Cadence for ${brandLabel} ${season.name} ${season.year}: Open VIP Early-Access Email at 7:00 PM (19:00) PT, trigger Hero Banner + General SMS wave at 9:00 PM (21:00) PT, and schedule Non-Clicker Resend 18 hours before 11:59 PM (23:59) PT close.`,
        rationale:
          'Curated Seasonal Playbook Suggestions (Live AI on Hold): Aligning banner swaps with 9:00 PM PT peak engagement prevents teaser lag and protects full final-day conversion through 11:59 PM (23:59) PT.',
      };
  }
}

export async function GET(request: NextRequest) {
  const scope = normalizeStoreScope(request.nextUrl.searchParams.get('storeScope'));
  const auth = await requireApiAuth(request, { tab: 'claude', storeScope: scope });
  if (!auth.ok) return auth.response;
  const seasonId = request.nextUrl.searchParams.get('seasonId');
  const data = await loadDashboardData(scope);
  const suggestions = seasonId
    ? data.claudeSuggestions.filter((s) => s.season_id === seasonId)
    : data.claudeSuggestions;

  const liveConfigured = Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  return NextResponse.json({
    ok: true,
    connector: 'anthropic-claude',
    configured: liveConfigured,
    ai_hold_mode: !liveConfigured,
    playbookLabel: 'Curated Seasonal Playbook Suggestions (Live AI on Hold)',
    governanceRule: 'prompt_approved_by_roxy === true required before live Anthropic API call',
    suggestions,
  });
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      id,
      system_prompt_text,
      prompt_approved_by_roxy,
      adopted,
      next_year_actual_result,
      prompt_version,
    } = body;

    const auth = await requireApiAuth(request, {
      tab: 'claude',
      permission:
        typeof prompt_approved_by_roxy === 'boolean' ? 'approve_claude_prompts' : undefined,
    });
    if (!auth.ok) return auth.response;

    if (!id) {
      return NextResponse.json({ error: 'Suggestion id is required' }, { status: 400 });
    }

    const patch: Record<string, unknown> = {};
    if (typeof system_prompt_text === 'string') patch.system_prompt_text = system_prompt_text;
    if (typeof prompt_approved_by_roxy === 'boolean')
      patch.prompt_approved_by_roxy = prompt_approved_by_roxy;
    if (typeof adopted === 'boolean') patch.adopted = adopted;
    if (typeof next_year_actual_result === 'string')
      patch.next_year_actual_result = next_year_actual_result;
    if (typeof prompt_version === 'string') patch.prompt_version = prompt_version;

    const res = await updateClaudeSuggestion(id, patch);
    if (!res.ok) {
      return NextResponse.json({ error: 'Suggestion not found' }, { status: 404 });
    }
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update Claude suggestion' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth(request, { tab: 'claude' });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const {
      suggestionId,
      seasonId,
      storeScope,
      suggestionType = 'send_time',
      systemPromptText,
      promptApprovedByRoxy,
    } = body;

    const scope = normalizeStoreScope(storeScope);
    const auth = await requireApiAuth(request, {
      tab: 'claude',
      permission: promptApprovedByRoxy === true ? 'approve_claude_prompts' : undefined,
      storeScope: scope,
    });
    if (!auth.ok) return auth.response;
    const data = await loadDashboardData(scope);
    const existing = suggestionId
      ? data.claudeSuggestions.find((s) => s.id === suggestionId)
      : undefined;

    const isApproved =
      typeof promptApprovedByRoxy === 'boolean'
        ? promptApprovedByRoxy
        : existing?.prompt_approved_by_roxy === true;

    // Roxy Governance Rule: NEVER call Anthropic API unless prompt_approved_by_roxy === true
    if (!isApproved) {
      return NextResponse.json(
        {
          ok: false,
          blockedByGovernance: true,
          error:
            "Blocked by Roxy's Governance Gate: Roxy must review and approve this prompt (prompt_approved_by_roxy = true) before running recommendations.",
        },
        { status: 403 }
      );
    }

    const targetSeason =
      data.seasons.find((s) => s.id === (seasonId || existing?.season_id)) || data.seasons[0];

    if (!targetSeason || targetSeason.store_scope !== scope) {
      return NextResponse.json(
        { ok: false, error: 'No active season record found to attach recommendation.' },
        { status: 404 }
      );
    }

    const promptToUse =
      systemPromptText ||
      existing?.system_prompt_text ||
      'Analyze KSC historical seasonal performance in America/Los_Angeles PT and propose high-ROI optimizations.';

    const apiKey = (body.apiKey || process.env.ANTHROPIC_API_KEY || '').trim();
    const seasonSnapshots = data.snapshots
      .filter((s) => s.season_slug === targetSeason.slug)
      .slice(0, 6);
    const seasonCampaigns = data.campaigns
      .filter((c) => c.season_slug === targetSeason.slug)
      .slice(0, 6);

    // Graceful Hold Mode: NEVER return 400 or 500 when ANTHROPIC_API_KEY is intentionally on hold
    if (!apiKey) {
      const curated = buildCuratedPlaybookSuggestion(
        targetSeason,
        suggestionType as SuggestionType,
        scope
      );

      const created = await createClaudeSuggestion({
        season_id: targetSeason.id,
        suggestion_type: suggestionType as SuggestionType,
        prompt_version: `playbook-${Date.now().toString().slice(-4)}`,
        system_prompt_text: promptToUse,
        prompt_approved_by_roxy: true,
        suggestion_text: curated.suggestionText,
        rationale: curated.rationale,
        adopted: false,
        next_year_actual_result: 'Pending next-year tracking.',
      });

      return NextResponse.json({
        ok: true,
        ai_hold_mode: true,
        mode: 'curated-hold-playbook',
        label: 'Curated Seasonal Playbook Suggestions (Live AI on Hold)',
        suggestion: created.suggestion,
      });
    }

    const userContext = JSON.stringify({
      season: { name: targetSeason.name, year: targetSeason.year, store: targetSeason.store_scope },
      historicalSnapshots: seasonSnapshots,
      recentCampaigns: seasonCampaigns,
      requestedSuggestionType: suggestionType,
    });

    const anthropicRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 450,
        system: promptToUse,
        messages: [
          {
            role: 'user',
            content: `Return a concise JSON object with keys "suggestion" and "rationale" for ${targetSeason.name} (${suggestionType}). Always express PT times with both AM/PM and 24h formats. Data: ${userContext}`,
          },
        ],
      }),
    });

    if (!anthropicRes.ok) {
      const errText = await anthropicRes.text();
      return NextResponse.json(
        {
          ok: false,
          mode: 'live-error',
          error: `Anthropic API returned ${anthropicRes.status}: ${errText.slice(0, 240)}`,
        },
        { status: 502 }
      );
    }

    const anthropicJson = await anthropicRes.json();
    const rawText = anthropicJson.content?.[0]?.text || '';
    let parsedSuggestion = rawText;
    let parsedRationale = 'Generated via live Anthropic Claude API under Roxy-approved prompt.';

    try {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (match) {
        const obj = JSON.parse(match[0]);
        if (obj.suggestion) parsedSuggestion = obj.suggestion;
        if (obj.rationale) parsedRationale = obj.rationale;
      }
    } catch {
      // keep rawText
    }

    const created = await createClaudeSuggestion({
      season_id: targetSeason.id,
      suggestion_type: suggestionType as SuggestionType,
      prompt_version: `v${Date.now().toString().slice(-4)}-live`,
      system_prompt_text: promptToUse,
      prompt_approved_by_roxy: true,
      suggestion_text: parsedSuggestion,
      rationale: parsedRationale,
      adopted: false,
      next_year_actual_result: 'Live Claude output logged — awaiting next-year actuals comparison.',
    });

    return NextResponse.json({
      ok: true,
      ai_hold_mode: false,
      mode: 'live',
      suggestion: created.suggestion,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Claude suggestion failed' },
      { status: 500 }
    );
  }
}
