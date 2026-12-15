import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookieOnResponse,
  createSessionToken,
  setSessionCookieOnResponse,
  verifySession,
} from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await verifySession(req);
  if (!auth.authenticated || !auth.user) {
    const res = NextResponse.json(
      { ok: false, authenticated: false, error: auth.error || 'No active session.' },
      { status: 401 }
    );
    clearSessionCookieOnResponse(res);
    return res;
  }

  const res = NextResponse.json({
    ok: true,
    authenticated: true,
    bypassMode: auth.bypassMode,
    user: auth.user,
    role: auth.role,
  });

  if (!auth.bypassMode) {
    const freshToken = createSessionToken(auth.user);
    setSessionCookieOnResponse(res, freshToken);
  }

  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true, message: 'Signed out successfully.' });
  clearSessionCookieOnResponse(res);
  return res;
}

export async function POST() {
  const res = NextResponse.json({ ok: true, message: 'Signed out successfully.' });
  clearSessionCookieOnResponse(res);
  return res;
}
