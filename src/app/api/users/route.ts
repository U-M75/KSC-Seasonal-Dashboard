import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin, verifyOtpChallengeToken } from '@/lib/auth';
import {
  deleteAppUser,
  getAppUserByEmail,
  getAppUsersWithStatus,
  upsertAppUser,
} from '@/lib/appUsers';
import { canPerform } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const adminCheck = await verifyAdmin(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      { ok: false, error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  const result = await getAppUsersWithStatus();
  return NextResponse.json({
    ok: true,
    data: result.users,
    tableExists: result.tableExists,
    bypassMode: adminCheck.session.bypassMode,
  });
}

export async function POST(req: NextRequest) {
  const adminCheck = await verifyAdmin(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      { ok: false, error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  try {
    const body = await req.json();
    if (!body.email) {
      return NextResponse.json({ ok: false, error: 'User email is required.' }, { status: 400 });
    }

    const targetEmail = String(body.email).trim().toLowerCase();
    const actorEmail = adminCheck.session.user?.email || 'admin';
    const existingUser = await getAppUserByEmail(targetEmail);

    const isTargetExistingAdmin = Boolean(existingUser && existingUser.role === 'admin');
    const isElevatingToAdmin = body.role === 'admin';
    const isGrantingManageUser = Boolean(
      body.permissions_json?.manage_user_access || body.permissions?.manage_user_access
    );

    const isSensitive = isTargetExistingAdmin || isElevatingToAdmin || isGrantingManageUser;

    // Enforce 2FA Slack OTP Double Verification when Slack + Supabase are live
    if (isSensitive && !adminCheck.session.bypassMode) {
      const { challenge_id, elevation_otp, target_email_confirmation } = body;
      if (!challenge_id || !elevation_otp || !target_email_confirmation) {
        return NextResponse.json(
          {
            ok: false,
            requires_double_verification: true,
            error:
              'Double Verification required for Super User elevation or modification. Enter the 6-digit Slack OTP and confirm target email.',
          },
          { status: 428 }
        );
      }

      if (String(target_email_confirmation).trim().toLowerCase() !== targetEmail) {
        return NextResponse.json(
          {
            ok: false,
            requires_double_verification: true,
            error: `Target email confirmation mismatch. Please type "${targetEmail}".`,
          },
          { status: 400 }
        );
      }

      const check = verifyOtpChallengeToken(challenge_id, targetEmail, elevation_otp);
      if (!check.valid) {
        return NextResponse.json(
          {
            ok: false,
            requires_double_verification: true,
            error: check.error || 'Invalid 6-digit verification code.',
          },
          { status: 400 }
        );
      }
    }

    const updated = await upsertAppUser(body, null, actorEmail);
    return NextResponse.json({ ok: true, data: updated });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to save user.' },
      { status: 400 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  return POST(req);
}

export async function DELETE(req: NextRequest) {
  const adminCheck = await verifyAdmin(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      { ok: false, error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const target =
      req.nextUrl.searchParams.get('id') ||
      req.nextUrl.searchParams.get('email') ||
      body.id ||
      body.email;

    if (!target) {
      return NextResponse.json(
        { ok: false, error: 'User ID or email is required for deletion.' },
        { status: 400 }
      );
    }

    const actorEmail = adminCheck.session.user?.email || 'admin';
    const targetEmail = String(target).includes('@') ? String(target).trim().toLowerCase() : null;
    const existingUser = targetEmail ? await getAppUserByEmail(targetEmail) : null;

    if (
      existingUser &&
      !adminCheck.session.bypassMode &&
      (existingUser.role === 'admin' || canPerform(existingUser, 'manage_user_access'))
    ) {
      const challenge_id = req.nextUrl.searchParams.get('challenge_id') || body.challenge_id;
      const elevation_otp = req.nextUrl.searchParams.get('elevation_otp') || body.elevation_otp;
      const target_email_confirmation =
        req.nextUrl.searchParams.get('target_email_confirmation') ||
        body.target_email_confirmation;

      if (!challenge_id || !elevation_otp || !target_email_confirmation) {
        return NextResponse.json(
          {
            ok: false,
            requires_double_verification: true,
            error:
              'Double Verification required to remove a Super User. Enter the 6-digit Slack OTP and target email confirmation.',
          },
          { status: 428 }
        );
      }

      if (String(target_email_confirmation).trim().toLowerCase() !== targetEmail) {
        return NextResponse.json(
          {
            ok: false,
            requires_double_verification: true,
            error: `Target email confirmation mismatch. Please type "${targetEmail}".`,
          },
          { status: 400 }
        );
      }

      const check = verifyOtpChallengeToken(challenge_id, targetEmail!, elevation_otp);
      if (!check.valid) {
        return NextResponse.json(
          {
            ok: false,
            requires_double_verification: true,
            error: check.error || 'Invalid 6-digit verification code.',
          },
          { status: 400 }
        );
      }
    }

    await deleteAppUser(String(target), null, actorEmail);
    return NextResponse.json({ ok: true, message: `User ${target} removed successfully.` });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to delete user.' },
      { status: 400 }
    );
  }
}
