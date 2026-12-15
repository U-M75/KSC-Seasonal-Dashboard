import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/auth';
import { fetchSlackWorkspaceUsers } from '@/lib/slackAuth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const adminCheck = await verifyAdmin(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      { ok: false, error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  const forceRefresh = req.nextUrl.searchParams.get('refresh') === 'true';
  const users = await fetchSlackWorkspaceUsers({ forceRefresh });
  return NextResponse.json({ ok: true, data: users });
}
