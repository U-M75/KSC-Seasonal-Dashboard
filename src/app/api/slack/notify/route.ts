import { NextRequest, NextResponse } from 'next/server';
import { formatLasVegasPT } from '@/lib/timezone';
import { requireApiAuth } from '@/lib/routeAuth';
import {
  getOpenTeamChecklistItems,
  getSeasonalSlackBotToken,
  isRecentSavedRecordTimestamp,
} from '@/lib/slackAuth';
import { normalizeStoreScope } from '@/lib/integrations';
import { loadDashboardData } from '@/lib/store';
import { isProposedLunarSeason } from '@/lib/season-rules';

export const dynamic = 'force-dynamic';

const ASSET_EVENTS = new Set(['approve', 'request_changes', 'verify_live']);
const TEAM_EVENTS = new Set(['team_checklist_reminder']);
const TEAMS = new Set(['inventory', 'web', 'operations']);

function slackText(value: unknown, maxLength: number): string {
  return String(value ?? '')
    .slice(0, maxLength)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function GET(req: NextRequest) {
  const storeScope = normalizeStoreScope(req.nextUrl.searchParams.get('storeScope'));
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const auth = await requireApiAuth(req, { storeScope });
  if (!auth.ok) return auth.response;

  const configured = Boolean(
    getSeasonalSlackBotToken() && process.env.SLACK_CHANNEL_ID?.trim()
  );
  return NextResponse.json({
    ok: true,
    connector: 'slack',
    app: 'Seasonal Dashboard',
    configured,
    mode: configured ? 'live' : 'unconfigured',
    channelId: process.env.SLACK_CHANNEL_ID?.trim() || null,
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const storeScope = normalizeStoreScope(body.storeScope);
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const eventType = String(body.eventType || '');
  const tab = ASSET_EVENTS.has(eventType) ? 'forward' : TEAM_EVENTS.has(eventType) ? 'teams' : null;
  if (!tab) {
    return NextResponse.json({ ok: false, error: 'Unsupported notification event.' }, { status: 400 });
  }
  const auth = await requireApiAuth(request, {
    tab,
    permission: 'send_slack_alerts',
    storeScope,
  });
  if (!auth.ok) return auth.response;

  try {
    const seasonId = String(body.seasonId || '').trim();
    if (!seasonId) {
      return NextResponse.json({ ok: false, error: 'seasonId is required.' }, { status: 400 });
    }

    const data = await loadDashboardData(storeScope);
    const season = data.seasons.find(
      (item) => item.id === seasonId && item.store_scope === storeScope
    );
    if (!season) {
      return NextResponse.json({ ok: false, error: 'Season not found for this website.' }, { status: 404 });
    }
    const actor = String(
      auth.session.user?.email || auth.session.user?.name || 'Seasonal Dashboard User'
    ).slice(0, 160);
    let title = '';
    let details = '';

    if (ASSET_EVENTS.has(eventType)) {
      const assetId = String(body.assetId || '').trim();
      const asset = data.assets.find(
        (item) => item.id === assetId && item.season_id === season.id
      );
      if (!asset) {
        return NextResponse.json({ ok: false, error: 'Asset not found for this season.' }, { status: 404 });
      }
      if (isProposedLunarSeason(season) && eventType !== 'request_changes') {
        return NextResponse.json(
          { ok: false, error: 'Proposed Lunar planning cannot generate approval or live-verification alerts.' },
          { status: 409 }
        );
      }

      // Notify only about the current session's just-saved record, not a client's
      // free-form claim or somebody else's older approval/attestation.
      if (eventType === 'approve') {
        if (
          asset.approval_status !== 'approved' ||
          asset.approved_by !== actor ||
          !isRecentSavedRecordTimestamp(asset.approved_at)
        ) {
          return NextResponse.json({ ok: false, error: 'No recent matching saved approval by this session.' }, { status: 409 });
        }
        details = `Artwork v${asset.version || 1} approval is saved in the dashboard. Mobile-readable attestation: ${asset.mobile_verified ? 'recorded' : 'missing'}. This is not external live verification.`;
      } else if (eventType === 'request_changes') {
        if (
          asset.approval_status !== 'changes_requested' ||
          asset.approved_by !== actor ||
          !isRecentSavedRecordTimestamp(asset.approved_at)
        ) {
          return NextResponse.json({ ok: false, error: 'No recent matching saved change request by this session.' }, { status: 409 });
        }
        details = `Artwork v${asset.version || 1} is marked changes_requested in the saved dashboard record.`;
      } else {
        const expectedAttestor = `${actor} (Incognito + Mobile)`;
        if (
          asset.live_verified_by !== expectedAttestor ||
          !asset.live_verified_at ||
          !isRecentSavedRecordTimestamp(asset.live_verified_at) ||
          (asset.live_verified_version || 1) !== (asset.version || 1)
        ) {
          return NextResponse.json(
            { ok: false, error: 'No recent matching current-version live attestation by this session.' },
            { status: 409 }
          );
        }
        details = `Manual incognito desktop/mobile attestation is saved for artwork v${asset.live_verified_version || 1} at ${formatLasVegasPT(asset.live_verified_at)}. This records the user's attestation, not automated external verification.`;
      }
      title = `${season.name} ${season.year} — ${asset.title}`;
    } else {
      const team = String(body.team || '');
      if (!TEAMS.has(team)) {
        return NextResponse.json({ ok: false, error: 'Invalid checklist team.' }, { status: 400 });
      }
      const openItems = getOpenTeamChecklistItems(data.checklists, season.id, storeScope, team);
      if (openItems.length === 0) {
        return NextResponse.json(
          { ok: false, error: 'No open saved checklist items match this exact season, website, and team.' },
          { status: 409 }
        );
      }
      title = `${season.name} ${season.year} — ${team} Readiness Reminder${isProposedLunarSeason(season) ? ' (PROPOSED)' : ''}`;
      details = `${openItems.length} saved checklist item(s) are open for ${storeScope}, derived on the server from this exact season and team. This is a dashboard reminder, not external verification.`;
    }

    // Server-owned credentials, actor and time only. Browser-supplied tokens,
    // channels, actors, timestamps and free-form evidence are ignored.
    const token = getSeasonalSlackBotToken();
    const channel = String(process.env.SLACK_CHANNEL_ID || '').trim();
    const formattedText = [
      `*Seasonal Dashboard • ${storeScope} • ${slackText(title, 240)}*`,
      `• *Event:* \`${eventType}\``,
      `• *Actor:* ${slackText(actor, 160)}`,
      `• *Las Vegas Time:* ${formatLasVegasPT(new Date())}`,
      `• *Details:* ${slackText(details, 2000)}`,
    ].join('\n');

    if (!token || !channel) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'unconfigured',
          error: 'SEASONAL_SLACK_BOT_TOKEN or SLACK_CHANNEL_ID is not configured on this server.',
        },
        { status: 400 }
      );
    }

    const slackRes = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ channel, text: formattedText }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = await slackRes.json().catch(() => ({}));
    if (!slackRes.ok || !json.ok) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'live-error',
          error: `Seasonal Dashboard Slack API error: ${json.error || slackRes.status}`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      mode: 'live',
      app: 'Seasonal Dashboard',
      ts: json.ts,
      channel: json.channel,
      message: 'Posted saved-record notification through the Seasonal Dashboard Slack app.',
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Slack notify failed' },
      { status: 500 }
    );
  }
}
