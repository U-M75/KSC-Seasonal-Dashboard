import { NextRequest, NextResponse } from 'next/server';
import { createAssetTask, loadDashboardData, updateAssetTask } from '@/lib/store';
import { AssetType } from '@/lib/types';
import { requireApiAuth } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, { tab: 'forward' });
  if (!auth.ok) return auth.response;

  const seasonId = request.nextUrl.searchParams.get('seasonId');
  const data = await loadDashboardData();
  const assets = seasonId ? data.assets.filter((a) => a.season_id === seasonId) : data.assets;
  return NextResponse.json({ source: data.source, assets });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiAuth(request, { tab: 'forward' });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const {
      season_id,
      asset_type,
      title,
      owner_name,
      due_at_pt,
      go_live_at_pt,
      takedown_at_pt,
      subject_or_copy,
      asset_file_url,
      mobile_asset_file_url,
    } = body;

    if (!season_id || !asset_type || !title) {
      return NextResponse.json(
        { error: 'season_id, asset_type, and title are required' },
        { status: 400 }
      );
    }

    const res = await createAssetTask({
      season_id,
      asset_type: asset_type as AssetType,
      title,
      owner_name: owner_name || 'Design Team',
      due_at_pt: due_at_pt || new Date().toISOString(),
      go_live_at_pt: go_live_at_pt || new Date().toISOString(),
      takedown_at_pt: takedown_at_pt || new Date().toISOString(),
      subject_or_copy: subject_or_copy || '',
      asset_file_url: asset_file_url || '/campaigns/pf-2026-email-sat.svg',
      mobile_asset_file_url: mobile_asset_file_url || '/campaigns/pf-2026-sms.svg',
      version: 1,
      mobile_verified: Boolean(mobile_asset_file_url),
      approval_status: asset_file_url ? 'uploaded' : 'pending',
      approved_by: null,
      approved_at: null,
      live_verified_by: null,
      live_verified_at: null,
    });

    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create asset task' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const { id, action, ...updates } = body;

    const needsApprovePerm = action === 'approve' || action === 'request_changes';
    const auth = await requireApiAuth(request, {
      tab: 'forward',
      permission: needsApprovePerm ? 'approve_assets' : undefined,
    });
    if (!auth.ok) return auth.response;

    if (!id) {
      return NextResponse.json({ error: 'Asset id is required' }, { status: 400 });
    }

    const actorName = auth.session.user?.name || 'Roxy';
    const nowIso = new Date().toISOString();
    let patch = { ...updates };

    if (action === 'upload') {
      patch = {
        ...patch,
        approval_status: 'uploaded',
      };
    } else if (action === 'approve') {
      patch = {
        ...patch,
        approval_status: 'approved',
        approved_by: updates.approved_by || actorName,
        approved_at: nowIso,
      };
    } else if (action === 'request_changes') {
      patch = {
        ...patch,
        approval_status: 'changes_requested',
        approved_by: updates.approved_by || actorName,
        approved_at: nowIso,
      };
    } else if (action === 'verify_live') {
      patch = {
        ...patch,
        live_verified_by: updates.live_verified_by || `${actorName} (Incognito + Mobile)`,
        live_verified_at: nowIso,
      };
    }

    const res = await updateAssetTask(id, patch);
    if (!res.ok) {
      return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
    }
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update asset' },
      { status: 500 }
    );
  }
}
