import type { Season, SeasonAssetTask, SeasonTeamChecklist } from './types';
import { getSeasonWindowEndExclusiveMs } from './timezone';

export const PROPOSED_LUNAR_MESSAGE =
  'Draft plan only: KSC, 6–21 February 2027 (Las Vegas PT). Live sync, AI and approvals unlock after owner confirmation.';

export const LUNAR_DRAFT_TASK_TITLE =
  'Lunar Year draft — select real SKUs and confirm stock';
export const LUNAR_DRAFT_TASK_COMMENTS =
  'Draft task only — no Shopify change has been made. Select a real variant or enter a SKU, then confirm stock manually.';

const LEGACY_LUNAR_TASK_TITLE =
  'Confirm Lunar Year dates, scope and year-round Active SKU list';
const LEGACY_LUNAR_TASK_COMMENTS =
  'Proposed planner only. Select real Shopify variants and confirm stock; do not draft seasonal products.';

export function isProposedLunarSeason(
  season: Pick<Season, 'slug' | 'status'> | null | undefined
): boolean {
  return season?.slug === 'lunar-year' && season.status === 'draft';
}

/**
 * Clean only the known demo placeholder already saved by the earlier migration.
 * Real user tasks and confirmed Lunar plans are never rewritten by this display helper.
 */
export function normalizeLunarDraftChecklist<T extends Pick<
  SeasonTeamChecklist,
  'season_id' | 'item_label' | 'sku_or_target' | 'comments'
>>(item: T, season: Pick<Season, 'id' | 'slug' | 'status'>): T {
  if (!isProposedLunarSeason(season) || item.season_id !== season.id) return item;
  const isKnownPlaceholder =
    item.sku_or_target === 'MANUAL-SKU-REQUIRED' &&
    item.item_label === LEGACY_LUNAR_TASK_TITLE &&
    item.comments === LEGACY_LUNAR_TASK_COMMENTS;
  if (!isKnownPlaceholder) return item;
  return {
    ...item,
    item_label: LUNAR_DRAFT_TASK_TITLE,
    sku_or_target: '',
    comments: LUNAR_DRAFT_TASK_COMMENTS,
  };
}

/** Forward View contains only unexpired, non-completed planning windows. */
export function isSeasonOpenForForwardView(
  season: Pick<Season, 'end_at_pt' | 'status'>,
  now = Date.now()
): boolean {
  const endExclusive = getSeasonWindowEndExclusiveMs(season.end_at_pt);
  return Number.isFinite(endExclusive) && endExclusive > now && season.status !== 'completed';
}

export function parseSeasonYear(value: unknown): number | null {
  const year = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^\d{4}$/.test(value.trim())
    ? Number(value.trim())
    : Number.NaN;
  return Number.isInteger(year) && year >= 2000 && year <= 9999 ? year : null;
}

export function mobileArtworkNeedsReview(
  asset: Pick<SeasonAssetTask,
    'mobile_verified' | 'approval_status' | 'asset_file_url' | 'mobile_asset_file_url'
  >
): boolean {
  return !asset.mobile_verified ||
    asset.approval_status !== 'approved' ||
    !asset.asset_file_url ||
    !asset.mobile_asset_file_url;
}
