import { NextRequest, NextResponse } from 'next/server';
import { consumeOtpChallenge, verifyAdmin, verifyOtpChallengeToken } from '@/lib/auth';
import {
  deleteAppUser,
  getAppUserByEmail,
  getAppUserById,
  getAppUsersWithStatus,
  SeasonalAppUserRow,
  upsertAppUser,
} from '@/lib/appUsers';
import {
  hasUserAccessPrivilege,
  requiresUserAccessElevation,
  isSeasonalStoreScope,
  SeasonalStoreScope,
} from '@/lib/permissions';
import { deleteSlackOtpMessage } from '@/lib/slackAuth';

export const dynamic = 'force-dynamic';

function actorScope(value: unknown): SeasonalStoreScope | null {
  return isSeasonalStoreScope(value) ? value : null;
}

function scopeAllowed(actor: SeasonalStoreScope, target: SeasonalStoreScope): boolean {
  return actor === 'ALL' || actor === target;
}

async function elevationError(
  req: NextRequest,
  body: Record<string, unknown>,
  targetEmail: string,
  actorEmail: string,
  bypassMode: boolean
): Promise<NextResponse | null> {
  if (bypassMode) return null;
  const challengeId = String(
    body.challenge_id || req.nextUrl.searchParams.get('challenge_id') || ''
  );
  const otp = String(
    body.elevation_otp || req.nextUrl.searchParams.get('elevation_otp') || ''
  );
  const confirmation = String(
    body.target_email_confirmation ||
      req.nextUrl.searchParams.get('target_email_confirmation') ||
      ''
  ).trim().toLowerCase();

  if (!challengeId || !otp || !confirmation) {
    return NextResponse.json(
      {
        ok: false,
        requires_double_verification: true,
        error: 'Double Verification required. Enter the 6-digit Slack OTP and confirm target email.',
      },
      { status: 428 }
    );
  }
  if (confirmation !== targetEmail) {
    return NextResponse.json(
      {
        ok: false,
        requires_double_verification: true,
        error: `Target email confirmation mismatch. Please type "${targetEmail}".`,
      },
      { status: 400 }
    );
  }

  const check = await verifyOtpChallengeToken(
    challengeId,
    targetEmail,
    otp,
    'elevation',
    actorEmail
  );
  if (!check.valid || !check.payload) {
    return NextResponse.json(
      {
        ok: false,
        requires_double_verification: true,
        error: check.error || 'Invalid 6-digit verification code.',
      },
      { status: 400 }
    );
  }
  if (!actorEmail || check.payload.userId.trim().toLowerCase() !== actorEmail) {
    return NextResponse.json(
      { ok: false, error: 'This elevation code was issued to a different administrator.' },
      { status: 403 }
    );
  }

  const cleanup = await deleteSlackOtpMessage(check.payload);
  if (!cleanup.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: cleanup.error || 'Used OTP message could not be removed; no change was applied.',
      },
      { status: 500 }
    );
  }
  const consumed = await consumeOtpChallenge(check.payload, 'elevation');
  if (!consumed.ok) {
    return NextResponse.json(
      { ok: false, error: consumed.error || 'This verification code is no longer valid.' },
      { status: 409 }
    );
  }
  return null;
}

export async function GET(req: NextRequest) {
  const adminCheck = await verifyAdmin(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      { ok: false, error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  try {
    const scope = actorScope(adminCheck.session.user?.store_scope);
    if (!scope) {
      return NextResponse.json({ ok: false, error: 'Invalid administrator website scope.' }, { status: 403 });
    }
    const result = await getAppUsersWithStatus(null, scope);
    return NextResponse.json({
      ok: true,
      data: result.users,
      tableExists: result.tableExists,
      bypassMode: adminCheck.session.bypassMode,
      storeScope: scope,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Failed to load users.' },
      { status: 500 }
    );
  }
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
    const body = await req.json() as Record<string, unknown>;
    if (!body.email) {
      return NextResponse.json({ ok: false, error: 'User email is required.' }, { status: 400 });
    }
    const targetEmail = String(body.email).trim().toLowerCase();
    const actorEmail = String(adminCheck.session.user?.email || '').trim().toLowerCase();
    const scope = actorScope(adminCheck.session.user?.store_scope);
    if (!scope) {
      return NextResponse.json({ ok: false, error: 'Invalid administrator website scope.' }, { status: 403 });
    }

    let existingUser = await getAppUserByEmail(targetEmail);
    if (body.id !== undefined && body.id !== null && String(body.id).trim()) {
      const identifiedUser = await getAppUserById(String(body.id));
      if (!identifiedUser) {
        return NextResponse.json({ ok: false, error: 'User ID was not found.' }, { status: 404 });
      }
      if (identifiedUser.email !== targetEmail) {
        return NextResponse.json(
          { ok: false, error: 'Login email cannot be changed for an existing user ID.' },
          { status: 400 }
        );
      }
      if (existingUser && existingUser.id !== identifiedUser.id) {
        return NextResponse.json({ ok: false, error: 'User ID and email identify different accounts.' }, { status: 409 });
      }
      existingUser = identifiedUser;
    }

    const rawTargetScope = body.store_scope ?? existingUser?.store_scope ??
      (scope === 'ALL' ? 'KSC' : scope);
    if (!isSeasonalStoreScope(rawTargetScope)) {
      return NextResponse.json({ ok: false, error: 'Invalid target website scope.' }, { status: 400 });
    }
    if (
      !scopeAllowed(scope, rawTargetScope) ||
      (existingUser && !scopeAllowed(scope, existingUser.store_scope))
    ) {
      return NextResponse.json(
        { ok: false, error: 'You cannot manage a user outside your assigned website scope.' },
        { status: 403 }
      );
    }
    body.store_scope = rawTargetScope;

    const isSensitive = requiresUserAccessElevation(existingUser, {
      role: body.role,
      allowed_tabs: body.allowed_tabs,
      permissions_json: body.permissions_json,
      permissions: body.permissions,
    } as Parameters<typeof requiresUserAccessElevation>[1]);

    if (isSensitive) {
      const error = await elevationError(
        req,
        body,
        targetEmail,
        actorEmail,
        Boolean(adminCheck.session.bypassMode)
      );
      if (error) return error;
    }

    const userInput = {
      ...body,
      email: targetEmail,
      store_scope: rawTargetScope,
    } as unknown as Partial<SeasonalAppUserRow> & {
      email: string;
      permissions?: Record<string, boolean>;
    };
    const updated = await upsertAppUser(userInput, null, actorEmail);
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
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const target = String(
      req.nextUrl.searchParams.get('id') ||
        req.nextUrl.searchParams.get('email') ||
        body.id ||
        body.email ||
        ''
    ).trim();
    if (!target) {
      return NextResponse.json({ ok: false, error: 'User ID or email is required for deletion.' }, { status: 400 });
    }

    const existingUser = target.includes('@')
      ? await getAppUserByEmail(target.toLowerCase())
      : await getAppUserById(target);
    if (!existingUser) {
      return NextResponse.json({ ok: false, error: 'User not found; no account was deleted.' }, { status: 404 });
    }

    const scope = actorScope(adminCheck.session.user?.store_scope);
    if (!scope || !scopeAllowed(scope, existingUser.store_scope)) {
      return NextResponse.json(
        { ok: false, error: 'You cannot manage a user outside your assigned website scope.' },
        { status: 403 }
      );
    }

    const actorEmail = String(adminCheck.session.user?.email || '').trim().toLowerCase();
    if (requiresUserAccessElevation(existingUser, {})) {
      const error = await elevationError(
        req,
        body,
        existingUser.email,
        actorEmail,
        Boolean(adminCheck.session.bypassMode)
      );
      if (error) return error;
    }

    await deleteAppUser(existingUser.id, null, actorEmail);
    return NextResponse.json({ ok: true, message: `User ${existingUser.email} removed successfully.` });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to delete user.' },
      { status: 400 }
    );
  }
}
