import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createOtpChallengeToken, verifyAdmin } from '@/lib/auth';
import { sendSlackDirectMessage } from '@/lib/slackAuth';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const adminCheck = await verifyAdmin(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      { ok: false, error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const targetEmail = String(body.target_email || '').trim().toLowerCase();
    if (!targetEmail) {
      return NextResponse.json({ ok: false, error: 'Target email is required.' }, { status: 400 });
    }

    const actorEmail = adminCheck.session.user?.email || 'admin';
    const code = String(Math.floor(100000 + crypto.randomInt(900000)));
    const challenge_id = createOtpChallengeToken({
      email: targetEmail,
      userId: actorEmail,
      name: adminCheck.session.user?.name || 'Admin',
      avatar: null,
      code,
    });

    const formattedCode = `${code.slice(0, 3)} ${code.slice(3)}`;
    const messageText = [
      `Your KSC Seasonal Operations Hub Super User verification code (${targetEmail}):`,
      '',
      formattedCode,
      '',
      "Expires in 10 minutes. If you didn't ask for this, ignore it and let Zunair know.",
    ].join('\n');

    if (actorEmail.includes('@') && process.env.SLACK_BOT_TOKEN?.trim()) {
      await sendSlackDirectMessage({
        email: actorEmail,
        text: messageText,
        isSecurityOtp: true,
      });
    } else if (!adminCheck.session.bypassMode) {
      return NextResponse.json(
        { ok: false, error: 'Unable to dispatch 2FA code via Slack DM.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      challenge_id,
      message: `Verification code dispatched to your Slack DM (${actorEmail}).`,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to request 2FA OTP.' },
      { status: 500 }
    );
  }
}
