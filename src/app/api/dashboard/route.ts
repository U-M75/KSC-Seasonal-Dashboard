import { NextRequest, NextResponse } from 'next/server';
import { loadAllBrandsDashboardData, loadDashboardData } from '@/lib/store';
import { getIntegrationsStatus } from '@/lib/env-status';
import { normalizeStoreScope } from '@/lib/integrations';
import { requireApiAuth } from '@/lib/routeAuth';
import { filterDashboardPayloadByTabs } from '@/lib/permissions';
import { StoreScope } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth(req);
  if (!auth.ok) return auth.response;

  const headers = {
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  };

  try {
    if (req.nextUrl.searchParams.get('all') === 'true') {
      const user = auth.session.user;
      let allowedScopes: StoreScope[];
      if (user?.store_scope === 'ALL') {
        allowedScopes = ['KSC', 'Jellyland', 'TKC'];
      } else {
        const ownScope = normalizeStoreScope(user?.store_scope);
        if (!ownScope) {
          return NextResponse.json(
            { error: 'Your account has an invalid website scope. Contact an administrator.' },
            { status: 403, headers }
          );
        }
        allowedScopes = [ownScope];
      }

      const brands = await loadAllBrandsDashboardData(allowedScopes);
      const scopedBrands = Object.fromEntries(
        Object.entries(brands).map(([scope, payload]) => [
          scope,
          {
            ...filterDashboardPayloadByTabs(payload, user?.allowed_tabs || []),
            integrations: getIntegrationsStatus(user?.store_scope === 'ALL' ? 'ALL' : scope as StoreScope),
          },
        ])
      );
      return NextResponse.json({
        ok: true,
        brands: scopedBrands,
        integrations: getIntegrationsStatus(user?.store_scope === 'ALL' ? 'ALL' : allowedScopes[0]),
      }, { headers });
    }

    const rawBrand =
      req.nextUrl.searchParams.get('brand') || req.nextUrl.searchParams.get('storeScope');
    const storeScope = normalizeStoreScope(rawBrand);
    if (!storeScope) {
      return NextResponse.json(
        { error: 'Invalid or missing store scope.' },
        { status: 400, headers }
      );
    }
    const scopedAuth = await requireApiAuth(req, { storeScope });
    if (!scopedAuth.ok) return scopedAuth.response;

    const data = await loadDashboardData(storeScope);
    return NextResponse.json({
      ...filterDashboardPayloadByTabs(data, auth.session.user?.allowed_tabs || []),
      integrations: getIntegrationsStatus(storeScope),
    }, { headers });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load dashboard data.' },
      { status: 500, headers }
    );
  }
}
