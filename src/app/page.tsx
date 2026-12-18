import DashboardShell from '@/components/DashboardShell';
import { verifySessionFromCookies } from '@/lib/auth';
import { filterDashboardPayloadByTabs, getAccessibleWebsiteScopes } from '@/lib/permissions';
import { loadAllBrandsDashboardData } from '@/lib/store';
import { getIntegrationsStatus } from '@/lib/env-status';
import { StoreScope } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await verifySessionFromCookies();

  let initialBrands = null;
  if (session.authenticated && session.user) {
    const scopes = getAccessibleWebsiteScopes(session.user);
    const brands = await loadAllBrandsDashboardData(scopes);
    initialBrands = Object.fromEntries(
      Object.entries(brands).map(([scope, payload]) => [
        scope,
        {
          ...filterDashboardPayloadByTabs(payload, session.user!.allowed_tabs),
          integrations: getIntegrationsStatus(scope as StoreScope),
        },
      ])
    );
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
