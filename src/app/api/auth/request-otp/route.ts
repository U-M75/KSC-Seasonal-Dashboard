import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createOtpChallengeToken, EMAIL_REGEX } from '@/lib/auth';
import { getAppUsersWithStatus, isAllowedUser } from '@/lib/appUsers';

export const dynamic = 'force-dynamic';

const SLACK_API_BASE = 'https://slack.com/api';
const otpRequestCooldownStore = new Map<string, number>();
const OTP_REQUEST_COOLDOWN_MS = 15 * 1000;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawEmail = body.email || '';
    const email = String(rawEmail).trim().toLowerCase();

    if (!email) {
      return NextResponse.json({ ok: false, error: 'Slack email is required.' }, { status: 400 });
    }
    if (!EMAIL_REGEX.test(email)) {
      return NextResponse.json(
        { ok: false, error: 'Please enter a valid email address.' },
        { status: 400 }
      );
    }

    // 100% DB-driven allowlist check in public.seasonal_app_users
    const allowed = await isAllowedUser(email);
    if (!allowed) {
      const status = await getAppUsersWithStatus();
      if (!status.tableExists) {
        return NextResponse.json(
          {
            ok: false,
            error:
              'User access database is not initialized yet. Run the Supabase schema & seed setup first.',
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        {
          ok: false,
          error: 'Access restricted. Your email is not authorized for Seasonal Operations Hub.',
        },
        { status: 403 }
      );
    }

    const lastRequest = otpRequestCooldownStore.get(email);
    if (lastRequest && Date.now() - lastRequest < OTP_REQUEST_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((OTP_REQUEST_COOLDOWN_MS - (Date.now() - lastRequest)) / 1000);
      return NextResponse.json(
        {
          ok: false,
          error: `Please wait ${waitSeconds}s before requesting another verification code.`,
        },
        { status: 429 }
      );
    }

    const slackToken = process.env.SLACK_BOT_TOKEN?.trim();
    if (!slackToken) {
      return NextResponse.json(
        {
          ok: false,
          error: 'SLACK_BOT_TOKEN is not configured on the server. Contact your administrator.',
        },
        { status: 500 }
      );
    }

    const lookupUrl = `${SLACK_API_BASE}/users.lookupByEmail?email=${encodeURIComponent(email)}`;
    const lookupRes = await fetch(lookupUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${slackToken}` },
    });
    const lookupData = await lookupRes.json();

    if (
      !lookupData.ok ||
      !lookupData.user ||
      lookupData.user.deleted ||
      lookupData.user.is_bot ||
      lookupData.user.id === 'USLACKBOT'
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'No active Slack member found with this email. Please use the email registered on your KSC Slack account.',
        },
        { status: 404 }
      );
    }

    const slackUser = lookupData.user;
    const userId = String(slackUser.id);
    const name =
      slackUser.profile?.real_name ||
      slackUser.real_name ||
      slackUser.profile?.display_name ||
      slackUser.name ||
      'Team Member';
    const firstName =
      String(slackUser.profile?.first_name || '').trim() ||
      name.trim().split(/\s+/)[0] ||
      'there';
    const avatar =
      slackUser.profile?.image_72 ||
      slackUser.profile?.image_48 ||
      slackUser.profile?.image_192 ||
      null;

    const code = Math.floor(100000 + crypto.randomInt(900000)).toString();
    const formattedCode = `${code.slice(0, 3)} ${code.slice(3)}`;
    const challengeToken = createOtpChallengeToken({ email, userId, name, avatar, code });

    const dmText = [
      'Your KSC Seasonal Operations Hub sign-in code:',
      '',
      formattedCode,
      '',
      "Expires in 10 minutes. If you didn't ask for this, ignore it and let Zunair know.",
    ].join('\n');

    const openRes = await fetch(`${SLACK_API_BASE}/conversations.open`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${slackToken}`,
      },
      body: JSON.stringify({ users: userId }),
    });
    const openData = await openRes.json().catch(() => ({}));
    const targetChannel = openData.ok && openData.channel?.id ? openData.channel.id : userId;

    const postDmRes = await fetch(`${SLACK_API_BASE}/chat.postMessage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${slackToken}`,
      },
      body: JSON.stringify({ channel: targetChannel, text: dmText }),
    });
    const postDmData = await postDmRes.json();

    if (!postDmData.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: `Failed to deliver Slack DM: ${postDmData.error || 'Slack delivery error'}`,
        },
        { status: 500 }
      );
    }

    otpRequestCooldownStore.set(email, Date.now());
    return NextResponse.json({
      ok: true,
      message: 'Code sent to your Slack DM',
      challengeToken,
      email,
      firstName,
      name,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Slack verification failed.' },
      { status: 500 }
    );
  }
}
