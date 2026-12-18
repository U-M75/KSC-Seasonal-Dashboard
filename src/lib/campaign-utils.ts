import type { Season, SeasonCampaign } from './types';
import { isWithinSeasonWindow } from './timezone';

export const LIVE_OMNISEND_STATUSES = ['sent', 'started', 'paused'] as const;
export const DEFAULT_MAX_EMAILS_PER_SEASON = 3;

interface SeasonKeywordRule {
  slug: string;
  patterns: RegExp[];
}

// Explicit campaign names/tags win over date windows. This is especially important
// because Pink Friday and Cyber Monday can share part of their sales windows.
const SEASON_KEYWORD_RULES: SeasonKeywordRule[] = [
  { slug: 'cyber-monday', patterns: [/\bcyber[\s_-]*monday\b/i, /\bcyber[\s_-]*20\d{2}\b/i, /\bCM20\d{2}\b/i] },
  { slug: 'pink-friday', patterns: [/\bpink[\s_-]*friday\b/i, /\bpinkfriday\b/i, /\bPF20\d{2}\b/i] },
  { slug: 'thanksgiving', patterns: [/\bthanksgiving\b/i, /\bthanks[\s_-]*giving\b/i] },
  { slug: 'christmas', patterns: [/\bchristmas\b/i, /\bxmas\b/i, /\bmerry[\s_-]*ksc\b/i] },
  { slug: 'lunar-year', patterns: [/\blunar[\s_-]*(?:new[\s_-]*)?year\b/i, /\bchinese[\s_-]*new[\s_-]*year\b/i] },
  { slug: 'valentines', patterns: [/\bvalentine'?s?\b/i, /\bvalentines?\b/i] },
  { slug: 'easter', patterns: [/\beaster\b/i, /\bbunnyslime\b/i] },
  { slug: 'winter', patterns: [/\bwinter\b/i, /\bclearance\b/i] },
  { slug: 'fall', patterns: [/\bfall\b/i, /\bhalloween\b/i] },
];

const RESEND_OR_TEST_PATTERN =
  /(?:\bnon[\s_-]?clickers?\b|\bresend\b|\bbooster\b|\bdraft\b|\binternal[\s_-]+test\b|\btest[\s_-]+email\b|\bsend[\s_-]+test\b|\b(?:a\s*\/\s*b|ab)[\s_-]*test\b)/i;

export function getExplicitSeasonSlug(text: string): string | null {
  const normalized = String(text || '').trim();
  if (!normalized) return null;
  for (const rule of SEASON_KEYWORD_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(normalized))) return rule.slug;
  }
  return null;
}

export function isResendTestOrDraftCampaign(campaign: {
  title?: string;
  subject_line_or_copy?: string;
  campaign_type?: string;
  campaign_status?: string;
}): boolean {
  const type = String(campaign.campaign_type || 'regular').toLowerCase();
  if (type !== 'regular') return true;
  if (String(campaign.campaign_status || '').toLowerCase() === 'draft') return true;
  return RESEND_OR_TEST_PATTERN.test(
    `${campaign.title || ''} ${campaign.subject_line_or_copy || ''}`
  );
}

export function campaignMatchesSeason(
  campaign: Pick<SeasonCampaign, 'season_slug' | 'title' | 'subject_line_or_copy' | 'external_campaign_id'>,
  seasonSlug: string
): boolean {
  const explicitSlug = getExplicitSeasonSlug(
    `${campaign.title || ''} ${campaign.subject_line_or_copy || ''} ${campaign.external_campaign_id || ''}`
  );
  return explicitSlug ? explicitSlug === seasonSlug : campaign.season_slug === seasonSlug;
}

export function isDisplayableEmailCampaign(campaign: SeasonCampaign, now = Date.now()): boolean {
  if (campaign.channel !== 'email') return false;
  // Seed/demo rows and legacy rows without an explicit live marker are never
  // presented as live Omnisend evidence. Run a live sync to populate them.
  if (campaign.data_source !== 'live') return false;
  const status = String(campaign.campaign_status || '').toLowerCase();
  if (!LIVE_OMNISEND_STATUSES.includes(status as (typeof LIVE_OMNISEND_STATUSES)[number])) {
    return false;
  }
  if (isResendTestOrDraftCampaign(campaign)) return false;
  const sentMs = new Date(campaign.sent_at_pt).getTime();
  if (!Number.isFinite(sentMs)) return false;
  // Scheduled/future seed rows are not live or sent email evidence.
  if (sentMs > now + 5 * 60 * 1000) return false;
  return true;
}

export function prepareEmailCampaignsForView(
  campaigns: SeasonCampaign[],
  seasonSlug: string,
  maxPerYear = DEFAULT_MAX_EMAILS_PER_SEASON,
  now = Date.now()
): SeasonCampaign[] {
  const safeCap = Math.max(1, Math.min(20, Math.floor(maxPerYear || DEFAULT_MAX_EMAILS_PER_SEASON)));
  const byYear = new Map<number, SeasonCampaign[]>();

  for (const campaign of campaigns) {
    if (!campaignMatchesSeason(campaign, seasonSlug)) continue;
    if (!isDisplayableEmailCampaign(campaign, now)) continue;
    const year = Number(campaign.year);
    if (!Number.isFinite(year)) continue;
    const list = byYear.get(year) || [];
    list.push(campaign);
    byYear.set(year, list);
  }

  const result: SeasonCampaign[] = [];
  for (const year of Array.from(byYear.keys()).sort((a, b) => b - a)) {
    const sorted = (byYear.get(year) || []).sort(
      (a, b) => new Date(b.sent_at_pt).getTime() - new Date(a.sent_at_pt).getTime()
    );
    const seenIds = new Set<string>();
    const seenSubjects = new Set<string>();
    const deduped: SeasonCampaign[] = [];
    for (const campaign of sorted) {
      const externalId = String(campaign.external_campaign_id || campaign.id).toLowerCase();
      const subjectKey = String(campaign.subject_line_or_copy || campaign.title || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
      if (seenIds.has(externalId) || (subjectKey && seenSubjects.has(subjectKey))) continue;
      seenIds.add(externalId);
      if (subjectKey) seenSubjects.add(subjectKey);
      deduped.push(campaign);
      if (deduped.length >= safeCap) break;
    }
    result.push(...deduped);
  }
  return result;
}

export function getPtYear(value: string | Date): number {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return Number.NaN;
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
    }).format(date)
  );
}

export function classifyCampaignSeason(input: {
  title: string;
  subject: string;
  externalId: string;
  sentAt: string;
  seasons: Season[];
  storeScope: Season['store_scope'];
}): { slug: string; year: number } | null {
  const sentMs = new Date(input.sentAt).getTime();
  if (!Number.isFinite(sentMs)) return null;
  const sentYear = getPtYear(new Date(sentMs));
  const scopedSeasons = input.seasons.filter((season) => season.store_scope === input.storeScope);
  const explicitSlug = getExplicitSeasonSlug(
    `${input.title} ${input.subject} ${input.externalId}`
  );

  if (explicitSlug) {
    const exact = scopedSeasons.find(
      (season) => season.slug === explicitSlug && season.year === sentYear
    );
    if (exact) return { slug: exact.slug, year: exact.year };
    // Never pull an older explicit campaign into a different planner year just
    // because that historical season row is absent.
    return { slug: explicitSlug, year: sentYear };
  }

  const dateMatches = scopedSeasons
    .filter((season) =>
      isWithinSeasonWindow(new Date(sentMs), season.start_at_pt, season.end_at_pt)
    )
    .sort((a, b) => {
      const aDuration = new Date(a.end_at_pt).getTime() - new Date(a.start_at_pt).getTime();
      const bDuration = new Date(b.end_at_pt).getTime() - new Date(b.start_at_pt).getTime();
      // The shortest matching window wins (Cyber Monday over a longer Pink Friday window).
      return aDuration - bDuration || b.year - a.year;
    });

  const match = dateMatches[0];
  return match ? { slug: match.slug, year: match.year } : null;
}
