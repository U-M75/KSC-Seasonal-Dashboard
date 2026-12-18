import { NextRequest, NextResponse } from 'next/server';
import { loadAllBrandsDashboardData, loadDashboardData } from '@/lib/store';
import { getIntegrationsStatus } from '@/lib/env-status';
import { normalizeStoreScope } from '@/lib/integrations';
import { requireApiAuth } from '@/lib/routeAuth';
import { StoreScope } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth(req);
  if (!auth.ok) return auth.response;

  const integrations = getIntegrationsStatus();
  const headers = {
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  };

  if (req.nextUrl.searchParams.get('all') === 'true') {
    const user = auth.session.user;
    const allowedScopes: StoreScope[] =
      user?.store_scope === 'ALL' || user?.role === 'admin'
        ? ['KSC', 'Jellyland', 'TKC']
        : [normalizeStoreScope(user?.store_scope)];

    const brands = await loadAllBrandsDashboardData(allowedScopes);
    return NextResponse.json({ ok: true, brands, integrations }, { headers });
  }

  const rawBrand =
    req.nextUrl.searchParams.get('brand') || req.nextUrl.searchParams.get('storeScope');
  const storeScope = normalizeStoreScope(rawBrand);
  const scopedAuth = await requireApiAuth(req, { storeScope });
  if (!scopedAuth.ok) return scopedAuth.response;

  const data = await loadDashboardData(storeScope);
  return NextResponse.json({ ...data, integrations }, { headers });
}
