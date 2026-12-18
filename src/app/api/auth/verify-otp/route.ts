import { NextRequest, NextResponse } from 'next/server';
import {
  createSessionToken,
  setSessionCookieOnResponse,
  verifyOtpChallengeToken,
} from '@/lib/auth';
import { isAllowedUser, resolveAppUserAccess } from '@/lib/appUsers';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const challengeToken = String(body.challengeToken || '').trim();

    if (!email || !code || !challengeToken) {
      return NextResponse.json(
        { ok: false, error: 'Email, 6-digit code, and challenge token are required.' },
        { status: 400 }
      );
    }

    const verification = verifyOtpChallengeToken(challengeToken, email, code);
    if (!verification.valid || !verification.payload) {
      return NextResponse.json(
        { ok: false, error: verification.error || 'Invalid or expired verification code.' },
        { status: 400 }
      );
    }

    const allowed = await isAllowedUser(verification.payload.email);
    if (!allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Access restricted. Your email is not authorized for Seasonal Operations Hub.',
        },
        { status: 403 }
      );
    }

    const access = await resolveAppUserAccess(verification.payload.email);
    const user = {
      ...access,
      email: verification.payload.email,
      name: access.name || verification.payload.name || 'KSC Seasonal Member',
      avatar: access.avatar || verification.payload.avatar || null,
    };

    const token = createSessionToken(user);

    const slackToken = process.env.SLACK_BOT_TOKEN?.trim();
    const userId = verification.payload.userId;
    if (slackToken && userId) {
      try {
        const formattedTime = new Intl.DateTimeFormat('en-US', {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
          timeZone: 'America/Los_Angeles',
        }).format(new Date());
        const confirmText = `✅ Code used to sign in to KSC Seasonal Operations Hub on ${formattedTime}.\nIf this wasn't you, tell Zunair right away.`;
        const openRes = await fetch('https://slack.com/api/conversations.open', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${slackToken}`,
          },
          body: JSON.stringify({ users: userId }),
        });
        const openData = await openRes.json().catch(() => ({}));
        const channel = openData.ok && openData.channel?.id ? openData.channel.id : userId;
        await fetch('https://slack.com/api/chat.postMessage', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${slackToken}`,
          },
          body: JSON.stringify({ channel, text: confirmText }),
        });
      } catch {
        // Non-blocking Slack confirmation DM
      }
    }

    const res = NextResponse.json({
      ok: true,
      user,
      role: user.role,
      message: `Welcome to KSC Seasonal Operations Hub (${user.role === 'admin' ? 'Super User' : user.role})!`,
    });
    setSessionCookieOnResponse(res, token);
    return res;
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Verification failed.' },
      { status: 500 }
    );
  }
}
