import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/auth';
import { getAppUsersWithStatus } from '@/lib/appUsers';
import { isSeasonalStoreScope } from '@/lib/permissions';
import { fetchSlackWorkspaceUsers, limitSlackDirectoryToAppUsers } from '@/lib/slackAuth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const adminCheck = await verifyAdmin(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      { ok: false, error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  try {
    const storeScope = adminCheck.session.user?.store_scope;
    if (!isSeasonalStoreScope(storeScope)) {
      return NextResponse.json({ ok: false, error: 'Invalid administrator website scope.' }, { status: 403 });
    }
    const forceRefresh = req.nextUrl.searchParams.get('refresh') === 'true';
    const users = await fetchSlackWorkspaceUsers({ forceRefresh });

    // A Slack workspace is global, but a website-scoped administrator must not
    // receive its global membership list. They only see directory records already
    // linked to an app user in their own scope; new members can be entered by email.
    if (storeScope !== 'ALL') {
      const appUsers = await getAppUsersWithStatus(null, storeScope);
      const scopedUsers = limitSlackDirectoryToAppUsers(users, appUsers.users);
      return NextResponse.json({
        ok: true,
        data: scopedUsers,
        storeScope,
        directoryScope: 'assigned-users-only',
      });
    }

    return NextResponse.json({
      ok: true,
      data: users,
      storeScope,
      directoryScope: 'workspace',
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Slack directory unavailable.' },
      { status: 502 }
    );
  }
}
