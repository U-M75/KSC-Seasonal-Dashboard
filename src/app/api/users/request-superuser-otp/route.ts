import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  createOtpChallengeToken,
  EMAIL_REGEX,
  getLatestOtpRequestAt,
  verifyAdmin,
} from '@/lib/auth';
import { getAppUserByEmail } from '@/lib/appUsers';
import { isSeasonalStoreScope } from '@/lib/permissions';
import {
  deleteSlackOtpMessage,
  getSeasonalSlackBotToken,
  sendSlackDirectMessage,
} from '@/lib/slackAuth';

export const dynamic = 'force-dynamic';

const elevationCooldownStore = new Map<string, number>();
const ELEVATION_COOLDOWN_MS = 15_000;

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
    if (!targetEmail || !EMAIL_REGEX.test(targetEmail)) {
      return NextResponse.json({ ok: false, error: 'A valid target email is required.' }, { status: 400 });
    }

    const actorEmail = (adminCheck.session.user?.email || '').trim().toLowerCase();
    const actorScope = adminCheck.session.user?.store_scope;
    if (!isSeasonalStoreScope(actorScope)) {
      return NextResponse.json({ ok: false, error: 'Invalid administrator website scope.' }, { status: 403 });
    }
    const existingTarget = await getAppUserByEmail(targetEmail);
    const rawTargetScope = body.target_scope ?? existingTarget?.store_scope;
    if (rawTargetScope !== undefined && !isSeasonalStoreScope(rawTargetScope)) {
      return NextResponse.json({ ok: false, error: 'Invalid target website scope.' }, { status: 400 });
    }
    if (
      (existingTarget && actorScope !== 'ALL' && existingTarget.store_scope !== actorScope) ||
      (rawTargetScope !== undefined && actorScope !== 'ALL' && rawTargetScope !== actorScope)
    ) {
      return NextResponse.json(
        { ok: false, error: 'You cannot manage a user outside your assigned website scope.' },
        { status: 403 }
      );
    }
    const lastRequest = Math.max(
      elevationCooldownStore.get(actorEmail) || 0,
      elevationCooldownStore.get(`target:${targetEmail}`) || 0,
      await getLatestOtpRequestAt(targetEmail, 'elevation'),
      actorEmail ? await getLatestOtpRequestAt(actorEmail, 'elevation', 'user_id') : 0
    );
    if (lastRequest && Date.now() - lastRequest < ELEVATION_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((ELEVATION_COOLDOWN_MS - (Date.now() - lastRequest)) / 1000);
      return NextResponse.json(
        { ok: false, error: `Please wait ${waitSeconds}s before requesting another elevation code.` },
        { status: 429 }
      );
    }
    const code = String(100000 + crypto.randomInt(900000));
    const formattedCode = `${code.slice(0, 3)} ${code.slice(3)}`;
    const messageText = [
      `Your Seasonal Operations Hub Super User verification code (${targetEmail}):`,
      '',
      formattedCode,
      '',
      "Expires in 10 minutes. If you didn't ask for this, ignore it and please contact the app developer.",
    ].join('\n');

    let slackChannel: string | null = null;
    let slackMessageTs: string | null = null;

    if (actorEmail.includes('@') && getSeasonalSlackBotToken()) {
      const sent = await sendSlackDirectMessage({
        email: actorEmail,
        text: messageText,
        isSecurityOtp: true,
      });
      slackChannel = sent.channel || null;
      slackMessageTs = sent.ts || null;
      if (!slackChannel || !slackMessageTs) {
        throw new Error('Slack did not return an OTP message ID. Please contact the app developer.');
      }
    } else if (!adminCheck.session.bypassMode) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Unable to dispatch 2FA via the Seasonal Dashboard Slack app. Check SEASONAL_SLACK_BOT_TOKEN or contact the app developer.',
        },
        { status: 500 }
      );
    }

    let challenge_id: string;
    try {
      challenge_id = await createOtpChallengeToken({
        email: targetEmail,
        userId: actorEmail,
        name: adminCheck.session.user?.name || 'Admin',
        avatar: null,
        code,
        slackChannel,
        slackMessageTs,
        purpose: 'elevation',
      });
    } catch (error) {
      await deleteSlackOtpMessage({ slackChannel, slackMessageTs });
      throw error;
    }
    elevationCooldownStore.set(actorEmail, Date.now());
    elevationCooldownStore.set(`target:${targetEmail}`, Date.now());

    return NextResponse.json({
      ok: true,
      challenge_id,
      message: adminCheck.session.bypassMode
        ? 'Local demo verification challenge created.'
        : `Verification code dispatched to your Slack DM (${actorEmail}).`,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to request 2FA OTP.' },
      { status: 500 }
    );
  }
}
