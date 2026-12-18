import type { Season, SeasonAssetTask } from './types';

export const PROPOSED_LUNAR_MESSAGE =
  'Lunar Year dates and KSC-only scope are still proposed. Owner confirmation is required before live sync, AI generation, artwork approval, guardrail audits, or live verification.';

export function isProposedLunarSeason(
  season: Pick<Season, 'slug' | 'status'> | null | undefined
): boolean {
  return season?.slug === 'lunar-year' && season.status === 'draft';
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
