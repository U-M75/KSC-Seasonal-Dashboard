import { NextRequest, NextResponse } from 'next/server';
import { createAssetTask, loadDashboardData, updateAssetTask } from '@/lib/store';
import { AssetType, SeasonAssetTask, StoreScope } from '@/lib/types';
import { normalizeStoreScope } from '@/lib/integrations';
import { requireApiAuth } from '@/lib/routeAuth';
import { isProposedLunarSeason, PROPOSED_LUNAR_MESSAGE } from '@/lib/season-rules';

export const dynamic = 'force-dynamic';

const ALLOWED_TASK_TYPES = new Set<AssetType>([
  'desktop_banner',
  'mobile_banner',
  'teaser_banner',
  'exit_popup',
  'email',
  'email_marketing',
  'sms_static',
  'social_post',
  'discount_code',
  'discount_creation',
  'reporting',
  'collection_setup',
]);

function defaultOwner(assetType: string): string {
  if (['email', 'email_marketing'].includes(assetType)) return 'Email Marketing';
  if (assetType === 'reporting') return 'Reporting Team';
  if (['discount_code', 'discount_creation'].includes(assetType)) return 'Ecommerce Team';
  return 'Design Team';
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(new Date(value).getTime());
}

const MAX_ARTWORK_BYTES = 2 * 1024 * 1024;

function artworkValidationError(value: string, savedValue: string): string | null {
  if (!value) return null;
  const unchangedSavedCampaignUrl = Boolean(
    value === savedValue &&
    /^\/campaigns\/(?!\.{1,2}$)[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
  );
  if (unchangedSavedCampaignUrl) return null;

  if (value.startsWith('data:')) {
    if (value.length > Math.ceil(MAX_ARTWORK_BYTES * 4 / 3) + 128) {
      return 'Artwork is too large (max 2 MB per image).';
    }
    const match = value.match(/^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match) return 'New artwork must be a base64 PNG, JPEG, WebP or GIF data URL, or an HTTPS URL.';
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.toString('base64').replace(/=+$/, '') !== match[2].replace(/=+$/, '')) {
      return 'Artwork data URL is not valid base64.';
    }
    if (buffer.byteLength > MAX_ARTWORK_BYTES) return 'Artwork is too large (max 2 MB per image).';
    const mime = match[1].toLowerCase();
    const signatureValid = mime === 'image/png'
      ? buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : mime === 'image/jpeg' || mime === 'image/jpg'
      ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      : mime === 'image/gif'
      ? buffer.length >= 6 && ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'))
      : buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    return signatureValid ? null : 'Artwork bytes do not match the declared image format.';
  }

  if (value.length > 2048) return 'Artwork HTTPS URL is too long.';
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return null;
  } catch {
    // Fall through to the common validation message.
  }
  return 'New artwork must be an image data URL or valid HTTPS URL. Existing saved campaign paths may only be retained unchanged.';
}

export async function GET(request: NextRequest) {
  const storeScope = normalizeStoreScope(request.nextUrl.searchParams.get('storeScope'));
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const auth = await requireApiAuth(request, { tab: 'forward', storeScope });
  if (!auth.ok) return auth.response;

  try {
    const seasonId = request.nextUrl.searchParams.get('seasonId');
    const data = await loadDashboardData(storeScope);
    if (seasonId && !data.seasons.some((season) => season.id === seasonId)) {
      return NextResponse.json({ error: 'Season not found for this website.' }, { status: 404 });
    }
    const assets = seasonId
      ? data.assets.filter((asset) => asset.season_id === seasonId)
      : data.assets;
    return NextResponse.json({ source: data.source, assets });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load tasks' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    if (!body.storeScope) {
      return NextResponse.json({ error: 'storeScope is required.' }, { status: 400 });
    }
    const storeScope = normalizeStoreScope(body.storeScope);
    if (!storeScope) {
      return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
    }
    const auth = await requireApiAuth(request, {
      tab: 'forward',
      permission: 'edit_guardrails',
      storeScope,
    });
    if (!auth.ok) return auth.response;

    const seasonId = String(body.season_id || '').trim();
    const assetType = String(body.asset_type || '').trim();
    const title = String(body.title || '').trim().slice(0, 240);
    if (!seasonId || !assetType || !title) {
      return NextResponse.json(
        { error: 'season_id, asset_type, and title are required.' },
        { status: 400 }
      );
    }
    if (!ALLOWED_TASK_TYPES.has(assetType as AssetType)) {
      return NextResponse.json({ error: 'Invalid task category.' }, { status: 400 });
    }

    const data = await loadDashboardData(storeScope);
    const season = data.seasons.find((item) => item.id === seasonId);
    if (!season) {
      return NextResponse.json({ error: 'Season not found for this website.' }, { status: 404 });
    }

    const dueAt = body.due_at_pt || season.start_at_pt;
    const goLiveAt = body.go_live_at_pt || season.start_at_pt;
    const takedownAt = body.takedown_at_pt || season.end_at_pt;
    if (!validDate(dueAt) || !validDate(goLiveAt) || !validDate(takedownAt)) {
      return NextResponse.json({ error: 'Invalid task timestamp.' }, { status: 400 });
    }
    if (new Date(takedownAt).getTime() < new Date(goLiveAt).getTime()) {
      return NextResponse.json(
        { error: 'Takedown must be on or after go-live.' },
        { status: 400 }
      );
    }

    const result = await createAssetTask({
      season_id: seasonId,
      asset_type: assetType as AssetType,
      title,
      owner_name: String(body.owner_name || '').trim().slice(0, 160) || defaultOwner(assetType),
      due_at_pt: dueAt,
      go_live_at_pt: goLiveAt,
      takedown_at_pt: takedownAt,
      subject_or_copy: String(body.subject_or_copy || '').trim().slice(0, 5000),
      asset_file_url: '',
      mobile_asset_file_url: '',
      version: 1,
      mobile_verified: false,
      approval_status: 'pending',
      approved_by: null,
      approved_at: null,
      live_verified_by: null,
      live_verified_at: null,
      live_verified_version: null,
    });
    if (!result.ok || !result.asset) {
      return NextResponse.json(
        { error: result.error || 'Could not create season task.' },
        { status: 500 }
      );
    }
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to create asset task' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    if (!body.storeScope) {
      return NextResponse.json({ error: 'storeScope is required.' }, { status: 400 });
    }
    const storeScope = normalizeStoreScope(body.storeScope);
    if (!storeScope) {
      return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
    }
    const action = String(body.action || '').trim();
    const needsApprovePermission = action === 'approve' || action === 'request_changes';
    const needsVerificationPermission = action === 'verify_live';
    const auth = await requireApiAuth(request, {
      tab: 'forward',
      permission: needsVerificationPermission
        ? 'edit_guardrails'
        : needsApprovePermission
        ? 'approve_assets'
        : action === 'upload'
        ? 'edit_guardrails'
        : undefined,
      storeScope,
    });
    if (!auth.ok) return auth.response;

    const id = String(body.id || '').trim();
    if (!id) return NextResponse.json({ error: 'Asset id is required.' }, { status: 400 });
    if (!['upload', 'approve', 'request_changes', 'verify_live'].includes(action)) {
      return NextResponse.json({ error: 'Invalid asset action.' }, { status: 400 });
    }

    const data = await loadDashboardData(storeScope);
    const existing = data.assets.find(
      (asset) =>
        asset.id === id && data.seasons.some((season) => season.id === asset.season_id)
    );
    if (!existing) {
      return NextResponse.json({ error: 'Asset task not found for this website.' }, { status: 404 });
    }

    const existingSeason = data.seasons.find((season) => season.id === existing.season_id);
    if (!existingSeason) {
      return NextResponse.json({ error: 'Season not found for this website.' }, { status: 404 });
    }
    if (
      isProposedLunarSeason(existingSeason) &&
      (action === 'approve' || action === 'verify_live')
    ) {
      return NextResponse.json({ error: PROPOSED_LUNAR_MESSAGE }, { status: 409 });
    }

    const actorName = auth.session.user?.email || auth.session.user?.name || 'Team Member';
    const nowIso = new Date().toISOString();
    let patch: Partial<SeasonAssetTask> = {};

    if (action === 'upload') {
      const desktop = String(body.asset_file_url || '').trim();
      const mobile = String(body.mobile_asset_file_url || '').trim();
      if (!desktop && !existing.asset_file_url) {
        return NextResponse.json({ error: 'Choose desktop artwork before uploading.' }, { status: 400 });
      }
      if (!mobile && !existing.mobile_asset_file_url) {
        return NextResponse.json({ error: 'Choose mobile artwork before uploading.' }, { status: 400 });
      }
      if (body.mobile_verified !== true) {
        return NextResponse.json(
          { error: 'Fresh mobile-readable attestation is required for every new artwork version.' },
          { status: 400 }
        );
      }
      for (const [value, savedValue] of [
        [desktop, existing.asset_file_url],
        [mobile, existing.mobile_asset_file_url || ''],
      ] as const) {
        const validationError = artworkValidationError(value, savedValue);
        if (validationError) {
          return NextResponse.json(
            { error: validationError },
            { status: validationError.includes('too large') ? 413 : 400 }
          );
        }
      }
      const rawVersion = body.version;
      const version = typeof rawVersion === 'number'
        ? rawVersion
        : typeof rawVersion === 'string' && /^\d+$/.test(rawVersion.trim())
        ? Number(rawVersion.trim())
        : Number.NaN;
      const expectedVersion = (existing.version || 1) + 1;
      if (!Number.isInteger(version) || version !== expectedVersion) {
        return NextResponse.json(
          { error: `Artwork version must be exactly ${expectedVersion}; reload the latest saved version.` },
          { status: 409 }
        );
      }
      patch = {
        asset_file_url: desktop || existing.asset_file_url,
        mobile_asset_file_url: mobile || existing.mobile_asset_file_url || '',
        mobile_verified: Boolean(body.mobile_verified),
        version,
        approval_status: 'uploaded',
        approved_by: null,
        approved_at: null,
        live_verified_by: null,
        live_verified_at: null,
        live_verified_version: null,
      };
    } else if (action === 'approve') {
      if (!existing.asset_file_url || !existing.mobile_asset_file_url || !existing.mobile_verified) {
        return NextResponse.json(
          { error: 'Desktop/mobile artwork and a fresh mobile-readable attestation are required before approval.' },
          { status: 409 }
        );
      }
      patch = {
        approval_status: 'approved',
        approved_by: actorName,
        approved_at: nowIso,
      };
    } else if (action === 'request_changes') {
      patch = {
        approval_status: 'changes_requested',
        approved_by: actorName,
        approved_at: nowIso,
        live_verified_by: null,
        live_verified_at: null,
        live_verified_version: null,
      };
    } else {
      if (body.live_attestation !== 'confirmed-incognito-desktop-mobile') {
        return NextResponse.json(
          { error: 'Explicit incognito desktop and mobile attestation is required.' },
          { status: 400 }
        );
      }
      if (
        existing.approval_status !== 'approved' ||
        !existing.asset_file_url ||
        !existing.mobile_asset_file_url ||
        !existing.mobile_verified
      ) {
        return NextResponse.json(
          { error: 'Artwork must be approved with a mobile-readable attestation before live verification.' },
          { status: 409 }
        );
      }
      patch = {
        live_verified_by: `${actorName} (Incognito + Mobile)`,
        live_verified_at: nowIso,
        live_verified_version: existing.version || 1,
      };
    }

    const result = await updateAssetTask(id, patch, existing.season_id);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || 'Asset task not found for this website.' },
        { status: 500 }
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update asset' },
      { status: 500 }
    );
  }
}
