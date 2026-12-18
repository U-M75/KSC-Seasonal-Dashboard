import { NextRequest, NextResponse } from 'next/server';
import {
  createChecklistItem,
  loadDashboardData,
  updateChecklistItem,
} from '@/lib/store';
import { requireApiAuth } from '@/lib/routeAuth';
import { normalizeStoreScope } from '@/lib/integrations';
import { SeasonTeamChecklist, StoreScope } from '@/lib/types';

export const dynamic = 'force-dynamic';

const TEAMS = new Set(['inventory', 'web', 'operations']);
const TARGET_STATUSES = new Set(['active', 'no_change']);
const TASK_TYPES = new Set(['sku_status', 'price_change', 'web_task', 'operations_task']);

function optionalString(value: unknown, maxLength = 2000): string | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  return String(value).trim().slice(0, maxLength);
}

function optionalPrice(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Number(parsed.toFixed(2)) : null;
}

function validDate(value: string | null): boolean {
  return value === null || Number.isFinite(new Date(value).getTime());
}

export async function GET(request: NextRequest) {
  const storeScope = normalizeStoreScope(request.nextUrl.searchParams.get('storeScope'));
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const auth = await requireApiAuth(request, { tab: 'teams', storeScope });
  if (!auth.ok) return auth.response;

  try {
    const seasonId = request.nextUrl.searchParams.get('seasonId');
    const data = await loadDashboardData(storeScope);
    if (seasonId && !data.seasons.some((season) => season.id === seasonId && season.store_scope === storeScope)) {
      return NextResponse.json({ error: 'Season not found for this website.' }, { status: 404 });
    }
    const checklists = seasonId
      ? data.checklists.filter((item) => item.season_id === seasonId)
      : data.checklists;
    return NextResponse.json({ source: data.source, checklists });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load checklist' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    if (!body.store_scope) {
      return NextResponse.json({ error: 'store_scope is required.' }, { status: 400 });
    }
    const requestedScope = normalizeStoreScope(body.store_scope);
    if (!requestedScope) {
      return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
    }
    const auth = await requireApiAuth(request, {
      tab: 'teams',
      permission: 'edit_guardrails',
      storeScope: requestedScope,
    });
    if (!auth.ok) return auth.response;

    const seasonId = String(body.season_id || '').trim();
    const team = String(body.team || 'inventory').trim();
    const itemLabel = String(body.item_label || '').trim().slice(0, 240);
    const skuOrTarget = String(body.sku_or_target || '').trim().slice(0, 200);
    if (!seasonId || !itemLabel) {
      return NextResponse.json({ error: 'season_id and item_label are required.' }, { status: 400 });
    }
    if (!TEAMS.has(team)) {
      return NextResponse.json({ error: 'Invalid team.' }, { status: 400 });
    }
    if ((team === 'inventory' || team === 'web') && !skuOrTarget) {
      return NextResponse.json(
        { error: 'Inventory and Web tasks require a Shopify variant or manual SKU.' },
        { status: 400 }
      );
    }

    const data = await loadDashboardData(requestedScope);
    const season = data.seasons.find(
      (item) => item.id === seasonId && item.store_scope === requestedScope
    );
    if (!season) {
      return NextResponse.json({ error: 'Season not found for this website.' }, { status: 404 });
    }

    const targetStatus = optionalString(body.target_status, 20);
    if (targetStatus && !TARGET_STATUSES.has(targetStatus)) {
      return NextResponse.json(
        { error: 'target_status must be active or no_change; seasonal products are never drafted.' },
        { status: 400 }
      );
    }
    const currentPrice = optionalPrice(body.current_price);
    const requestedPrice = optionalPrice(body.requested_price);
    if (body.current_price !== undefined && body.current_price !== null && body.current_price !== '' && currentPrice === null) {
      return NextResponse.json({ error: 'Current price must be a non-negative number.' }, { status: 400 });
    }
    if (body.requested_price !== undefined && body.requested_price !== null && body.requested_price !== '' && requestedPrice === null) {
      return NextResponse.json({ error: 'Requested price must be a non-negative number.' }, { status: 400 });
    }

    let stockLevel: number | null = null;
    if (body.stock_level !== null && body.stock_level !== undefined && body.stock_level !== '') {
      const parsed = Number(body.stock_level);
      if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
        return NextResponse.json(
          { error: 'Stock level must be a non-negative integer.' },
          { status: 400 }
        );
      }
      stockLevel = parsed;
    }

    const goLiveAt = optionalString(body.go_live_at_pt, 80) || season.start_at_pt;
    const takedownAt = optionalString(body.takedown_at_pt, 80) || season.end_at_pt;
    const selloutRiskDate = optionalString(body.sellout_risk_date, 80);
    if (!validDate(goLiveAt) || !validDate(takedownAt) || !validDate(selloutRiskDate)) {
      return NextResponse.json({ error: 'Invalid task date.' }, { status: 400 });
    }
    if (new Date(takedownAt).getTime() < new Date(goLiveAt).getTime()) {
      return NextResponse.json(
        { error: 'Takedown must be on or after go-live.' },
        { status: 400 }
      );
    }

    const derivedTaskType =
      team === 'inventory'
        ? requestedPrice !== null
          ? 'price_change'
          : 'sku_status'
        : team === 'web'
        ? 'web_task'
        : 'operations_task';
    const requestedTaskType = optionalString(body.task_type, 40) || derivedTaskType;
    if (!TASK_TYPES.has(requestedTaskType)) {
      return NextResponse.json({ error: 'Invalid task_type.' }, { status: 400 });
    }

    const variantId = optionalString(body.variant_id, 200);
    const productId = optionalString(body.product_id, 200);
    if (variantId && !productId) {
      return NextResponse.json({ error: 'A variant association requires its product ID.' }, { status: 400 });
    }

    const input: Omit<SeasonTeamChecklist, 'id'> = {
      season_id: seasonId,
      team: team as SeasonTeamChecklist['team'],
      item_label: itemLabel,
      sku_or_target: skuOrTarget,
      stock_level: stockLevel,
      sku_health: optionalString(body.sku_health, 40) || 'healthy',
      sellout_risk_date: selloutRiskDate,
      go_live_at_pt: goLiveAt,
      takedown_at_pt: takedownAt,
      completed: false,
      verified_by: null,
      store_scope: requestedScope,
      product_id: variantId ? productId : null,
      variant_id: variantId,
      product_title: variantId ? optionalString(body.product_title, 240) : null,
      variant_title: variantId ? optionalString(body.variant_title, 240) : null,
      target_status: (targetStatus || 'no_change') as SeasonTeamChecklist['target_status'],
      current_price: currentPrice,
      requested_price: requestedPrice,
      comments: optionalString(body.comments, 2000),
      task_type: requestedTaskType,
    };

    const result = await createChecklistItem(input);
    if (!result.ok || !result.item) {
      return NextResponse.json(
        { error: result.error || 'Could not create team task.' },
        { status: 500 }
      );
    }
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to create checklist task' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    if (!body.store_scope) {
      return NextResponse.json({ error: 'store_scope is required.' }, { status: 400 });
    }
    const requestedScope = normalizeStoreScope(body.store_scope);
    if (!requestedScope) {
      return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
    }
    const auth = await requireApiAuth(request, {
      tab: 'teams',
      permission: 'edit_guardrails',
      storeScope: requestedScope,
    });
    if (!auth.ok) return auth.response;

    const id = String(body.id || '').trim();
    if (!id) return NextResponse.json({ error: 'Checklist id is required.' }, { status: 400 });

    const data = await loadDashboardData(requestedScope);
    const existing = data.checklists.find(
      (item) =>
        item.id === id &&
        item.store_scope === requestedScope &&
        data.seasons.some(
          (season) => season.id === item.season_id && season.store_scope === requestedScope
        )
    );
    if (!existing) {
      return NextResponse.json(
        { error: 'Checklist item not found for this website.' },
        { status: 404 }
      );
    }

    const patch: Partial<SeasonTeamChecklist> = {};
    if (typeof body.completed === 'boolean') {
      patch.completed = body.completed;
      patch.verified_by = body.completed
        ? auth.session.user?.email || auth.session.user?.name || 'Team Member'
        : null;
    }

    for (const field of ['stock_level', 'current_price', 'requested_price'] as const) {
      if (body[field] === undefined) continue;
      if (body[field] === null || body[field] === '') {
        patch[field] = null;
        continue;
      }
      const value = Number(body[field]);
      const valid = Number.isFinite(value) && value >= 0 &&
        (field !== 'stock_level' || Number.isInteger(value));
      if (!valid) {
        return NextResponse.json({ error: `Invalid ${field}.` }, { status: 400 });
      }
      patch[field] = field === 'stock_level' ? Math.round(value) : Number(value.toFixed(2));
    }

    if (body.target_status !== undefined) {
      if (body.target_status === null) patch.target_status = null;
      else if (TARGET_STATUSES.has(String(body.target_status))) {
        patch.target_status = body.target_status as SeasonTeamChecklist['target_status'];
      } else {
        return NextResponse.json({ error: 'Invalid target_status.' }, { status: 400 });
      }
    }
    if (body.task_type !== undefined) {
      if (body.task_type === null) patch.task_type = null;
      else if (TASK_TYPES.has(String(body.task_type))) patch.task_type = String(body.task_type);
      else return NextResponse.json({ error: 'Invalid task_type.' }, { status: 400 });
    }

    if (body.sku_health !== undefined) {
      patch.sku_health = optionalString(body.sku_health, 40) || 'action_needed';
    }
    if (body.comments !== undefined) {
      patch.comments = optionalString(body.comments, 2000);
    }

    const associationFields = [
      'sku_or_target', 'product_id', 'variant_id', 'product_title', 'variant_title',
    ] as const;
    if (associationFields.some((field) => body[field] !== undefined)) {
      const skuChanged = body.sku_or_target !== undefined &&
        String(body.sku_or_target || '').trim() !== existing.sku_or_target;
      const nextSku = body.sku_or_target !== undefined
        ? String(body.sku_or_target || '').trim().slice(0, 200)
        : existing.sku_or_target;
      if ((existing.team === 'inventory' || existing.team === 'web') && !nextSku) {
        return NextResponse.json({ error: 'Inventory and Web tasks require a SKU or target.' }, { status: 400 });
      }
      if (skuChanged) patch.sku_or_target = nextSku;

      // Changing only the SKU is manual entry: clear every old Shopify association.
      // New associations require variant + product together, preventing stale metadata.
      if (skuChanged && associationFields.slice(1).every((field) => body[field] === undefined)) {
        patch.product_id = null;
        patch.variant_id = null;
        patch.product_title = null;
        patch.variant_title = null;
      } else {
        const nextVariantId = body.variant_id !== undefined
          ? optionalString(body.variant_id, 200)
          : existing.variant_id || null;
        const nextProductId = body.product_id !== undefined
          ? optionalString(body.product_id, 200)
          : existing.product_id || null;
        if (nextVariantId && (!nextProductId || !nextSku)) {
          return NextResponse.json(
            { error: 'A variant association requires product ID and SKU.' },
            { status: 400 }
          );
        }
        patch.variant_id = nextVariantId;
        patch.product_id = nextVariantId ? nextProductId : null;
        patch.product_title = nextVariantId
          ? body.product_title !== undefined
            ? optionalString(body.product_title, 240)
            : existing.product_title || null
          : null;
        patch.variant_title = nextVariantId
          ? body.variant_title !== undefined
            ? optionalString(body.variant_title, 240)
            : existing.variant_title || null
          : null;
      }
    }

    const result = await updateChecklistItem(id, patch, requestedScope, existing.season_id);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || 'Checklist item not found for this website.' },
        { status: result.error?.includes('not found') ? 404 : 500 }
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update checklist' },
      { status: 500 }
    );
  }
}
