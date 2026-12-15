import { NextRequest, NextResponse } from 'next/server';
import { formatLasVegasPT } from '@/lib/timezone';
import { requireApiAuth } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth(req);
  if (!auth.ok) return auth.response;

  const configured = Boolean(
    process.env.SLACK_BOT_TOKEN?.trim() && process.env.SLACK_CHANNEL_ID?.trim()
  );
  return NextResponse.json({
    ok: true,
    connector: 'slack',
    configured,
    mode: configured ? 'live' : 'unconfigured',
    channelId: process.env.SLACK_CHANNEL_ID?.trim() || null,
  });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth(request, { permission: 'send_slack_alerts' });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const token = (body.token || process.env.SLACK_BOT_TOKEN || '').trim();
    const channel = (body.channel || process.env.SLACK_CHANNEL_ID || '').trim();
    const eventType = body.eventType || 'live_verification';
    const title = body.title || 'KSC Seasonal Operations Hub Notification';
    const details = body.details || 'Verified in America/Los_Angeles (Las Vegas PT).';
    const actor = body.actor || 'Roxy';
    const timestamp = body.timestamp || new Date().toISOString();

    const formattedText = [
      `*KSC Seasonal Operations Hub • ${title}*`,
      `• *Event:* \`${eventType}\``,
      `• *Actor:* ${actor}`,
      `• *Las Vegas Time:* ${formatLasVegasPT(timestamp)}`,
      `• *Details:* ${details}`,
    ].join('\n');

    if (!token || !channel) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'unconfigured',
          error: 'SLACK_BOT_TOKEN or SLACK_CHANNEL_ID is not configured on this server.',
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
      body: JSON.stringify({
        channel,
        text: formattedText,
      }),
    });

    const json = await slackRes.json();
    if (!slackRes.ok || !json.ok) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'live-error',
          error: `Slack API error: ${json.error || slackRes.status}`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      mode: 'live',
      ts: json.ts,
      channel: json.channel,
      message: 'Posted notification to Slack successfully.',
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Slack notify failed' },
      { status: 500 }
    );
  }
}
