import { NextRequest, NextResponse } from 'next/server';
import { loadDashboardData, updateChecklistItem } from '@/lib/store';
import { requireApiAuth } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, { tab: 'teams' });
  if (!auth.ok) return auth.response;

  const seasonId = request.nextUrl.searchParams.get('seasonId');
  const data = await loadDashboardData();
  const checklists = seasonId
    ? data.checklists.filter((c) => c.season_id === seasonId)
    : data.checklists;
  return NextResponse.json({ source: data.source, checklists });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireApiAuth(request, { tab: 'teams' });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const { id, completed, verified_by, stock_level, sku_health } = body;
    if (!id) {
      return NextResponse.json({ error: 'Checklist id is required' }, { status: 400 });
    }

    const patch: Record<string, unknown> = {};
    if (typeof completed === 'boolean') {
      patch.completed = completed;
      patch.verified_by = completed ? verified_by || 'Team Lead' : null;
    }
    if (typeof stock_level === 'number') patch.stock_level = stock_level;
    if (typeof sku_health === 'string') patch.sku_health = sku_health;

    const res = await updateChecklistItem(id, patch);
    if (!res.ok) {
      return NextResponse.json({ error: 'Checklist item not found' }, { status: 404 });
    }
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update checklist' },
      { status: 500 }
    );
  }
}
