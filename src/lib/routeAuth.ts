import { NextRequest, NextResponse } from 'next/server';
import { verifySession, SessionVerificationResult } from './auth';
import {
  canAccessStoreScope,
  canAccessTab,
  canPerform,
  SeasonalTabId,
  SeasonalStoreScope,
} from './permissions';

export async function requireApiAuth(
  req: NextRequest,
  opts?: { tab?: SeasonalTabId; permission?: string; storeScope?: SeasonalStoreScope }
): Promise<
  | { ok: true; session: SessionVerificationResult }
  | { ok: false; response: NextResponse }
> {
  const session = await verifySession(req);
  if (!session.authenticated || !session.user) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: session.error || 'Unauthorized. Slack OTP sign-in required.' },
        { status: 401 }
      ),
    };
  }

  if (opts?.tab && !canAccessTab(session.user, opts.tab)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: `Forbidden. You do not have access to the '${opts.tab}' tab.` },
        { status: 403 }
      ),
    };
  }

  if (opts?.permission && !canPerform(session.user, opts.permission)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: `Forbidden. Permission '${opts.permission}' is required.` },
        { status: 403 }
      ),
    };
  }

  if (opts?.storeScope && !canAccessStoreScope(session.user, opts.storeScope)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: `Forbidden. Your account is not assigned to the '${opts.storeScope}' brand scope.` },
        { status: 403 }
      ),
    };
  }

  return { ok: true, session };
}
