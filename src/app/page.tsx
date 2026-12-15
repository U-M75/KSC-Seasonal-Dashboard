import DashboardShell from '@/components/DashboardShell';
import { verifySessionFromCookies } from '@/lib/auth';
import { normalizeStoreScope } from '@/lib/integrations';
import { loadAllBrandsDashboardData } from '@/lib/store';
import { StoreScope } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await verifySessionFromCookies();

  let initialBrands = null;
  if (session.authenticated && session.user) {
    const scopes: StoreScope[] =
      session.user.store_scope === 'ALL' || session.user.role === 'admin'
        ? ['KSC', 'Jellyland', 'TKC']
        : [normalizeStoreScope(session.user.store_scope)];
    initialBrands = await loadAllBrandsDashboardData(scopes);
  }

  return (
    <DashboardShell
      initialAuth={{
        authenticated: session.authenticated,
        bypassMode: session.bypassMode,
        user: session.user,
      }}
      initialBrands={initialBrands}
    />
  );
}
