import { NextRequest, NextResponse } from 'next/server';
import {
  consumeOtpChallenge,
  createSessionToken,
  setSessionCookieOnResponse,
  verifyOtpChallengeToken,
} from '@/lib/auth';
import { isAllowedUser, resolveAppUserAccess } from '@/lib/appUsers';
import { deleteSlackOtpMessage } from '@/lib/slackAuth';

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

    const verification = await verifyOtpChallengeToken(challengeToken, email, code, 'signin');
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
    if (!access.is_active) {
      return NextResponse.json(
        { ok: false, error: 'Access restricted. Your account role or website scope is invalid.' },
        { status: 403 }
      );
    }
    const user = {
      ...access,
      email: verification.payload.email,
      name: access.name || verification.payload.name || 'KSC Seasonal Member',
      avatar: access.avatar || verification.payload.avatar || null,
    };

    // Consume the code and remove the original Slack DM before creating a session.
    // No second "code used" message is posted, so no OTP remains visible in Slack.
    const cleanup = await deleteSlackOtpMessage(verification.payload);
    if (!cleanup.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            cleanup.error ||
            'The code was verified but its Slack message could not be removed. Please contact the app developer and request a new code.',
        },
        { status: 500 }
      );
    }

    const consumed = await consumeOtpChallenge(verification.payload, 'signin');
    if (!consumed.ok) {
      return NextResponse.json(
        { ok: false, error: consumed.error || 'This verification code is no longer valid.' },
        { status: 409 }
      );
    }

    const token = createSessionToken(user);

    const res = NextResponse.json({
      ok: true,
      user,
      role: user.role,
      message: `Welcome to Seasonal Operations Hub (${user.role === 'admin' ? 'Super User' : user.role})!`,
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
