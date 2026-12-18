import { NextRequest, NextResponse } from 'next/server';
import {
  getConfiguredOmnisendBrands,
  normalizeStoreScope,
  resolveOmnisendKey,
} from '@/lib/integrations';
import { requireApiAuth } from '@/lib/routeAuth';
import { loadDashboardData, replaceLiveCampaignsForSeason } from '@/lib/store';
import { formatLasVegasPT, getSeasonWindowEndExclusiveMs } from '@/lib/timezone';
import {
  classifyCampaignSeason,
  DEFAULT_MAX_EMAILS_PER_SEASON,
  isResendTestOrDraftCampaign,
  LIVE_OMNISEND_STATUSES,
} from '@/lib/campaign-utils';
import { Season, SeasonCampaign, StoreScope } from '@/lib/types';
import { isProposedLunarSeason, parseSeasonYear, PROPOSED_LUNAR_MESSAGE } from '@/lib/season-rules';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type RawRow = Record<string, unknown>;

const API_BASE = 'https://api.omnisend.com/api';
const REPORT_ALIAS = 'seasonal-email-performance';
const METRIC_NAMES = [
  'sent',
  'failed',
  'failRate',
  'openedUnique',
  'opened',
  'openRate',
  'clickedUnique',
  'clicked',
  'clickRate',
  'attributedOrdersUnique',
  'attributedOrders',
  'attributedOrderRate',
  'attributedRevenue',
  'markedAsSpamUnique',
  'markedAsSpamRate',
  'unsubscribedUnique',
  'unsubscribeRate',
] as const;

function asRow(value: unknown): RawRow {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as RawRow)
    : {};
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    const number = typeof value === 'number' ? value : Number(value);
    if (value !== null && value !== '' && Number.isFinite(number)) return number;
  }
  return null;
}

function ratioToPercent(
  value: number | null,
  numerator: number | null = null,
  denominator: number | null = null
): number | null {
  if (numerator !== null && denominator !== null && denominator > 0) {
    return Number(((numerator / denominator) * 100).toFixed(2));
  }
  if (value === null) return null;
  // Omnisend Reports document rates as ratios (0.025 = 2.5%).
  return Number((value * 100).toFixed(2));
}

function getEmailCap(): number {
  const parsed = Number(process.env.OMNISEND_MAX_EMAILS_PER_SEASON || DEFAULT_MAX_EMAILS_PER_SEASON);
  return Number.isFinite(parsed)
    ? Math.max(1, Math.min(20, Math.floor(parsed)))
    : DEFAULT_MAX_EMAILS_PER_SEASON;
}

function getReportCacheTtlMinutes(): number {
  const parsed = Number(process.env.OMNISEND_REPORT_CACHE_TTL_MINUTES || '15');
  return Number.isFinite(parsed) ? Math.max(0, Math.min(1440, Math.floor(parsed))) : 15;
}

const PRESERVED_METRIC_FIELDS = [
  'total_clicks', 'conversion_rate', 'revenue_generated', 'audience_size',
  'sent_count', 'delivered_count', 'delivery_failed_count', 'delivery_failure_rate',
  'opened_count', 'opened_total_count', 'open_rate', 'unique_clicks',
  'attributed_orders', 'attributed_order_rate', 'spam_complaint_count',
  'spam_complaint_rate', 'unsubscribed_count', 'unsubscribe_rate', 'metrics_updated_at',
] as const;

function preservePreviousMetrics(
  base: Omit<SeasonCampaign, 'id'>,
  previous: SeasonCampaign | undefined
): Omit<SeasonCampaign, 'id'> {
  if (!previous) return base;
  const merged: RawRow = { ...base };
  for (const field of PRESERVED_METRIC_FIELDS) {
    if (previous[field] !== undefined) merged[field] = previous[field];
  }
  return merged as Omit<SeasonCampaign, 'id'>;
}

function getCampaignSubject(campaign: RawRow): string {
  const content = asRow(campaign.content);
  const email = asRow(content.email);
  return firstString(email.subject, campaign.name, 'Omnisend Email Campaign');
}

function getCampaignSentAt(campaign: RawRow): string {
  const sendingSettings = asRow(campaign.sendingSettings);
  return firstString(
    campaign.startedAt,
    campaign.endedAt,
    sendingSettings.scheduledAt
  );
}

function chooseTargetSeason(
  seasons: Season[],
  storeScope: StoreScope,
  seasonSlug: string,
  requestedYear: number
): Season | undefined {
  if (!Number.isInteger(requestedYear) || requestedYear < 2000 || requestedYear > 9999) {
    return undefined;
  }
  return seasons.find(
    (season) =>
      season.slug === seasonSlug &&
      season.store_scope === storeScope &&
      season.year === requestedYear
  );
}

async function fetchLiveEmailCampaigns(apiKey: string): Promise<{
  campaigns: RawRow[];
  error?: string;
  status?: number;
}> {
  const version = String(process.env.OMNISEND_API_VERSION || '2026-03-15').trim();
  const headers = {
    Authorization: `Omnisend-API-Key ${apiKey}`,
    'Omnisend-Version': version,
    Accept: 'application/json',
  };
  const campaigns = new Map<string, RawRow>();
  let after = '';

  // Official cursor contract: keep every filter unchanged between pages.
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams({
      limit: '250',
      view: 'summary',
      include: 'content',
      sort: 'createdAt',
      direction: 'desc',
      channel: 'email',
      type: 'regular',
    });
    for (const status of LIVE_OMNISEND_STATUSES) params.append('status', status);
    if (after) params.set('after', after);

    const res = await fetch(`${API_BASE}/campaigns?${params.toString()}`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) {
      const text = await res.text();
      return {
        campaigns: [],
        status: res.status,
        error: `Omnisend campaign API returned ${res.status}: ${text.slice(0, 300)}`,
      };
    }

    const json = await res.json().catch(() => ({}));
    const rows = Array.isArray(json.campaigns) ? json.campaigns : [];
    for (const raw of rows) {
      const campaign = asRow(raw);
      const id = firstString(campaign.id);
      const status = firstString(campaign.status).toLowerCase();
      const channel = firstString(campaign.channel).toLowerCase();
      const type = firstString(campaign.type, 'regular').toLowerCase();
      if (!id) continue;
      if (!LIVE_OMNISEND_STATUSES.includes(status as (typeof LIVE_OMNISEND_STATUSES)[number])) {
        continue;
      }
      if (channel !== 'email' || type !== 'regular') continue;
      campaigns.set(id, campaign);
    }

    const hasMore = json.paging?.hasMore;
    if (typeof hasMore !== 'boolean' || !Array.isArray(json.campaigns)) {
      return {
        campaigns: [],
        status: 502,
        error: 'Omnisend returned malformed campaign pagination; no partial data was saved.',
      };
    }
    if (!hasMore) return { campaigns: Array.from(campaigns.values()) };
    const next = firstString(json.paging?.cursors?.after);
    if (!next || next === after) {
      return {
        campaigns: [],
        status: 502,
        error: 'Omnisend returned an incomplete or repeating cursor; no partial data was saved.',
      };
    }
    if (page === 19) {
      return {
        campaigns: [],
        status: 413,
        error: 'More than 5,000 matching live campaigns were found. Narrow the Omnisend account/filter scope before syncing; no partial data was saved.',
      };
    }
    after = next;
  }

  return {
    campaigns: [],
    status: 502,
    error: 'Omnisend campaign pagination did not complete; no partial data was saved.',
  };
}

async function fetchCampaignMetrics(
  apiKey: string,
  campaignIds: string[],
  season: Season,
  sentDates: string[]
): Promise<{ rows: Map<string, RawRow>; error?: string }> {
  if (campaignIds.length === 0) return { rows: new Map() };

  const now = Date.now();
  const earliestAllowedDate = new Date(now);
  earliestAllowedDate.setUTCFullYear(earliestAllowedDate.getUTCFullYear() - 5);
  const earliestAllowed = earliestAllowedDate.getTime();
  const seasonStart = new Date(season.start_at_pt).getTime();
  const seasonEndExclusive = getSeasonWindowEndExclusiveMs(season.end_at_pt);
  const sentTimes = sentDates
    .map((value) => new Date(value).getTime())
    .filter((value) => Number.isFinite(value));
  const naturalFrom = Math.min(seasonStart, ...sentTimes);
  // Reports' `to` is exclusive. Include the final season second and any
  // explicitly classified campaign sent at the exact upper boundary.
  const naturalTo = Math.max(seasonEndExclusive, ...sentTimes.map((value) => value + 1000));
  const fromMs = Math.max(naturalFrom, earliestAllowed);
  const lastCompletedHour = Math.floor(now / 3_600_000) * 3_600_000;
  const toMs = Math.min(naturalTo, lastCompletedHour);

  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    return {
      rows: new Map(),
      error: 'Analytics is unavailable for this future/current-hour window or outside Omnisend’s 5-year retention. Current-hour data is intentionally not treated as final.',
    };
  }
  const twelveMonthLimit = new Date(fromMs);
  twelveMonthLimit.setUTCFullYear(twelveMonthLimit.getUTCFullYear() + 1);
  if (toMs > twelveMonthLimit.getTime()) {
    return {
      rows: new Map(),
      error: 'The analytics custom span exceeds Omnisend’s rolling 12-month limit. Sync one season/year at a time.',
    };
  }

  const version = String(process.env.OMNISEND_API_VERSION || '2026-03-15').trim();
  const res = await fetch(`${API_BASE}/analytics/reports`, {
    method: 'POST',
    headers: {
      Authorization: `Omnisend-API-Key ${apiKey}`,
      'Omnisend-Version': version,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      queries: [
        {
          alias: REPORT_ALIAS,
          metrics: METRIC_NAMES.map((name) => ({ name })),
          dimensions: [{ name: 'marketingActivityID' }],
          dateRange: {
            interval: 'custom',
            from: new Date(fromMs).toISOString(),
            to: new Date(toMs).toISOString(),
          },
          filters: [
            { name: 'marketingActivityType', operator: 'in', values: ['Campaign'] },
            { name: 'marketingActivityID', operator: 'in', values: campaignIds },
          ],
        },
      ],
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  });

  if (!res.ok) {
    const text = await res.text();
    return {
      rows: new Map(),
      error: `Omnisend analytics returned ${res.status}: ${text.slice(0, 300)}. Verify analytics.read and the 10 requests/minute + 55 requests/24 hours brand limits.`,
    };
  }

  const json = await res.json().catch(() => ({}));
  const report = Array.isArray(json.reports)
    ? json.reports.find((item: RawRow) => item.alias === REPORT_ALIAS) || json.reports[0]
    : null;
  if (!report || !Array.isArray(report.rows)) {
    return {
      rows: new Map(),
      error: 'Omnisend analytics returned a malformed Reports response; last-known-good metrics were preserved.',
    };
  }
  const rows = new Map<string, RawRow>();
  const countKeys = [
    'sent',
    'failed',
    'openedUnique',
    'opened',
    'clickedUnique',
    'clicked',
    'attributedOrdersUnique',
    'attributedOrders',
    'attributedRevenue',
    'markedAsSpamUnique',
    'unsubscribedUnique',
  ];

  for (const raw of Array.isArray(report?.rows) ? report.rows : []) {
    const row = asRow(raw);
    const id = firstString(row.marketingActivityID);
    if (!id) continue;
    const previous = rows.get(id) || {};
    const merged: RawRow = { ...previous, ...row, marketingActivityID: id };
    for (const key of countKeys) {
      const previousValue = firstNumber(previous[key]);
      const currentValue = firstNumber(row[key]);
      if (previousValue !== null || currentValue !== null) {
        merged[key] = (previousValue || 0) + (currentValue || 0);
      }
    }
    rows.set(id, merged);
  }
  return { rows };
}

export async function GET(request: NextRequest) {
  const storeScope = normalizeStoreScope(request.nextUrl.searchParams.get('storeScope'));
  if (!storeScope) {
    return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
  }
  const auth = await requireApiAuth(request, { tab: 'past', storeScope });
  if (!auth.ok) return auth.response;

  try {
    const { apiKey } = resolveOmnisendKey(storeScope);
    const data = await loadDashboardData(storeScope);
    return NextResponse.json({
      ok: true,
      connector: 'omnisend',
      storeScope,
      configured: Boolean(apiKey),
      brandsConfigured: getConfiguredOmnisendBrands(),
      mode: apiKey ? 'live-configured' : 'not-configured',
      apiVersion: process.env.OMNISEND_API_VERSION || '2026-03-15',
      emailCapPerSeasonYear: getEmailCap(),
      curatedLiveCampaignsCount: data.campaigns.filter(
        (campaign) => campaign.data_source === 'live'
      ).length,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Omnisend status failed.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const requestedScope = normalizeStoreScope(
      body.storeScope || body.brand || request.nextUrl.searchParams.get('storeScope')
    );
    if (!requestedScope) {
      return NextResponse.json({ error: 'Invalid or missing store scope.' }, { status: 400 });
    }
    const auth = await requireApiAuth(request, {
      tab: 'past',
      permission: 'sync_integrations',
      storeScope: requestedScope,
    });
    if (!auth.ok) return auth.response;

    // Browser-supplied API keys are deliberately ignored.
    const { apiKey } = resolveOmnisendKey(requestedScope);
    const scopeEnvName = `OMNISEND_API_KEY_${requestedScope.toUpperCase()}`;
    if (!apiKey) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'not-configured',
          storeScope: requestedScope,
          error: `${scopeEnvName} is not configured. Add an Omnisend key with campaigns.read and analytics.read, then retry. No demo data was labeled live.`,
        },
        { status: 400 }
      );
    }

    const seasonSlug = firstString(body.seasonSlug);
    const rawYear = body.year ?? body.seasonYear ?? request.nextUrl.searchParams.get('year');
    const requestedYear = parseSeasonYear(rawYear);
    if (!seasonSlug || requestedYear === null) {
      return NextResponse.json(
        { ok: false, error: 'seasonSlug and an integer year are required; no fallback season is selected.' },
        { status: 400 }
      );
    }
    const data = await loadDashboardData(requestedScope);
    const targetSeason = chooseTargetSeason(
      data.seasons,
      requestedScope,
      seasonSlug,
      requestedYear
    );

    if (!targetSeason) {
      return NextResponse.json(
        {
          ok: false,
          error: `No ${requestedScope} season found for ${seasonSlug}${requestedYear ? ` ${requestedYear}` : ''}. Run the latest Supabase QC migration first.`,
        },
        { status: 404 }
      );
    }

    if (isProposedLunarSeason(targetSeason)) {
      return NextResponse.json({ ok: false, error: PROPOSED_LUNAR_MESSAGE }, { status: 409 });
    }

    const year = targetSeason.year;
    const cap = getEmailCap();
    const fetched = await fetchLiveEmailCampaigns(apiKey);
    if (fetched.error) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'live-error',
          storeScope: requestedScope,
          error: fetched.error,
        },
        { status: fetched.status === 413 ? 413 : 502 }
      );
    }

    const candidates: Array<{
      raw: RawRow;
      id: string;
      sentAt: string;
      title: string;
      subject: string;
      status: string;
    }> = [];
    let crossSeasonSkipped = 0;
    let unassignedSkipped = 0;
    let resendOrTestSkipped = 0;

    for (const raw of fetched.campaigns) {
      const id = firstString(raw.id);
      const sentAt = getCampaignSentAt(raw);
      if (!id || !sentAt || !Number.isFinite(new Date(sentAt).getTime())) {
        unassignedSkipped += 1;
        continue;
      }
      const title = firstString(raw.name, 'Omnisend Email Campaign');
      const subject = getCampaignSubject(raw);
      const campaignType = firstString(raw.type, 'regular');
      const campaignStatus = firstString(raw.status, 'sent');
      if (
        campaignType.toLowerCase() !== 'regular' ||
        isResendTestOrDraftCampaign({
          title,
          subject_line_or_copy: subject,
          campaign_type: campaignType,
          campaign_status: campaignStatus,
        })
      ) {
        resendOrTestSkipped += 1;
        continue;
      }

      const classification = classifyCampaignSeason({
        title,
        subject,
        externalId: id,
        sentAt,
        seasons: data.seasons,
        storeScope: requestedScope,
      });
      if (!classification) {
        unassignedSkipped += 1;
        continue;
      }
      if (classification.slug !== seasonSlug || classification.year !== year) {
        crossSeasonSkipped += 1;
        continue;
      }
      candidates.push({
        raw,
        id,
        sentAt,
        title,
        subject,
        status: campaignStatus.toLowerCase(),
      });
    }

    candidates.sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
    const seenIds = new Set<string>();
    const seenSubjects = new Set<string>();
    const selected: typeof candidates = [];
    for (const candidate of candidates) {
      const subjectKey = candidate.subject
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
      if (seenIds.has(candidate.id) || (subjectKey && seenSubjects.has(subjectKey))) continue;
      seenIds.add(candidate.id);
      if (subjectKey) seenSubjects.add(subjectKey);
      selected.push(candidate);
      if (selected.length >= cap) break;
    }

    const previousLiveByExternalId = new Map(
      data.campaigns
        .filter((campaign) =>
          campaign.data_source === 'live' &&
          campaign.season_slug === seasonSlug &&
          campaign.year === year &&
          campaign.store_scope === requestedScope
        )
        .map((campaign) => [campaign.external_campaign_id, campaign] as const)
    );
    if (selected.length === 0 && previousLiveByExternalId.size > 0) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'live-no-match',
          storeScope: requestedScope,
          seasonSlug,
          year,
          error: 'No current Omnisend campaigns matched this exact season. Last-known-good saved campaigns were not deleted; verify classification, account scope and season window before retrying.',
          fetchedLiveEmails: fetched.campaigns.length,
          crossSeasonSkipped,
          unassignedSkipped,
          resendOrTestSkipped,
        },
        { status: 409 }
      );
    }
    const cacheTtlMinutes = getReportCacheTtlMinutes();
    const cacheTtlMs = cacheTtlMinutes * 60_000;
    const useMetricsCache = selected.length > 0 && cacheTtlMs > 0 && selected.every((candidate) => {
      const previous = previousLiveByExternalId.get(`${requestedScope.toLowerCase()}-${candidate.id}`);
      const updatedAt = previous?.metrics_updated_at ? new Date(previous.metrics_updated_at).getTime() : Number.NaN;
      return Boolean(previous) && Number.isFinite(updatedAt) && Date.now() - updatedAt <= cacheTtlMs;
    });
    const metrics = useMetricsCache
      ? { rows: new Map<string, RawRow>() }
      : await fetchCampaignMetrics(
          apiKey,
          selected.map((candidate) => candidate.id),
          targetSeason,
          selected.map((candidate) => candidate.sentAt)
        );
    const hasReportMetrics = (id: string) => {
      const report = metrics.rows.get(id);
      return Boolean(report && METRIC_NAMES.some(
        (name) => report[name] !== undefined && report[name] !== null
      ));
    };
    const missingReportCount = useMetricsCache || metrics.error
      ? 0
      : selected.filter((candidate) => !hasReportMetrics(candidate.id)).length;
    const capTruncated = candidates.length > cap;
    const syncedAt = new Date().toISOString();

    const mapped: Omit<SeasonCampaign, 'id'>[] = selected.map(
      ({ raw, id, sentAt, title, subject, status }) => {
        const previous = previousLiveByExternalId.get(`${requestedScope.toLowerCase()}-${id}`);
        const report = metrics.rows.get(id) || {};
        const sent = firstNumber(report.sent);
        const failed = firstNumber(report.failed);
        const openedUnique = firstNumber(report.openedUnique);
        const openedTotal = firstNumber(report.opened);
        const uniqueClicks = firstNumber(report.clickedUnique);
        const totalClicks = firstNumber(report.clicked);
        const attributedOrdersUnique = firstNumber(report.attributedOrdersUnique);
        const attributedOrders = firstNumber(report.attributedOrders);
        const attributedRevenue = firstNumber(report.attributedRevenue);
        const spamComplaints = firstNumber(report.markedAsSpamUnique);
        const unsubscribed = firstNumber(report.unsubscribedUnique);
        const hasMetrics = METRIC_NAMES.some(
          (name) => report[name] !== undefined && report[name] !== null
        );
        const sentCount = sent !== null ? Math.max(0, Math.round(sent)) : null;
        const failedCount = failed !== null ? Math.max(0, Math.round(failed)) : null;
        const openedCount = openedUnique !== null ? Math.max(0, Math.round(openedUnique)) : null;
        const uniqueClickCount = uniqueClicks !== null ? Math.max(0, Math.round(uniqueClicks)) : null;

        const base: Omit<SeasonCampaign, 'id'> = {
          season_slug: seasonSlug,
          year,
          store_scope: requestedScope,
          data_source: 'live',
          channel: 'email',
          external_campaign_id: `${requestedScope.toLowerCase()}-${id}`,
          title,
          subject_line_or_copy: subject,
          // The current Campaign API has no creative thumbnail field. Do not
          // substitute a different season's artwork as if it were the email.
          preview_image_url: '',
          campaign_url: firstString(raw.url),
          sent_at_pt: new Date(sentAt).toISOString(),
          total_clicks: totalClicks !== null ? Math.max(0, Math.round(totalClicks)) : null,
          conversion_rate:
            ratioToPercent(firstNumber(report.clickRate), uniqueClickCount, sentCount),
          revenue_generated: attributedRevenue,
          audience_size: sentCount,
          sms_cost_estimate: 0,
          campaign_status: status,
          campaign_type: 'regular',
          sent_count: sentCount,
          delivered_count:
            sentCount !== null && failedCount !== null
              ? Math.max(0, sentCount - failedCount)
              : null,
          delivery_failed_count: failedCount,
          delivery_failure_rate: ratioToPercent(
            firstNumber(report.failRate),
            failedCount,
            sentCount
          ),
          opened_count: openedCount,
          opened_total_count: openedTotal !== null ? Math.max(0, Math.round(openedTotal)) : null,
          open_rate: ratioToPercent(
            firstNumber(report.openRate),
            openedCount,
            sentCount
          ),
          unique_clicks: uniqueClickCount,
          attributed_orders:
            attributedOrders !== null ? Math.max(0, Math.round(attributedOrders)) : null,
          attributed_order_rate: ratioToPercent(
            firstNumber(report.attributedOrderRate),
            attributedOrdersUnique !== null ? Math.round(attributedOrdersUnique) : null,
            sentCount
          ),
          spam_complaint_count:
            spamComplaints !== null ? Math.max(0, Math.round(spamComplaints)) : null,
          spam_complaint_rate: ratioToPercent(
            firstNumber(report.markedAsSpamRate),
            spamComplaints !== null ? Math.round(spamComplaints) : null,
            sentCount
          ),
          unsubscribed_count:
            unsubscribed !== null ? Math.max(0, Math.round(unsubscribed)) : null,
          unsubscribe_rate: ratioToPercent(
            firstNumber(report.unsubscribeRate),
            unsubscribed !== null ? Math.round(unsubscribed) : null,
            sentCount
          ),
          metrics_updated_at: hasMetrics ? syncedAt : null,
        };
        // A cache hit or analytics outage must never erase last-known-good
        // metrics. A successful empty report, however, remains genuinely empty.
        return useMetricsCache || metrics.error || !hasMetrics
          ? preservePreviousMetrics(base, previous)
          : base;
      }
    );

    const replacement = await replaceLiveCampaignsForSeason(
      mapped,
      requestedScope,
      seasonSlug,
      year
    );
    if (!replacement.ok) {
      return NextResponse.json(
        {
          ok: false,
          mode: 'storage-error',
          error: `Live campaigns were fetched but could not be saved: ${replacement.error || 'Unknown Supabase error'}`,
        },
        { status: 500 }
      );
    }

    const sumCompleteMetric = (field: 'sent_count' | 'delivery_failed_count' | 'total_clicks') => {
      if (mapped.length === 0 || mapped.some((campaign) => typeof campaign[field] !== 'number')) {
        return null;
      }
      return mapped.reduce((sum, campaign) => sum + Number(campaign[field]), 0);
    };
    const metricCoverage = (field: 'sent_count' | 'delivery_failed_count' | 'total_clicks' | 'revenue_generated') => ({
      available: mapped.filter((campaign) => typeof campaign[field] === 'number').length,
      total: mapped.length,
    });
    const totalSent = sumCompleteMetric('sent_count');
    const totalFailed = sumCompleteMetric('delivery_failed_count');
    const totalClicks = sumCompleteMetric('total_clicks');
    const missingMetricCampaigns = mapped.filter((campaign) =>
      (['sent_count', 'delivery_failed_count', 'total_clicks', 'revenue_generated'] as const)
        .some((field) => typeof campaign[field] !== 'number')
    ).length;
    const warnings = [
      metrics.error,
      missingReportCount > 0
        ? `${missingReportCount} campaign(s) had no usable Reports row; last-known-good metrics were preserved where available.`
        : null,
      missingMetricCampaigns > 0
        ? `${missingMetricCampaigns} campaign(s) have unavailable Reports metrics; missing values are shown as —, not zero.`
        : null,
      capTruncated
        ? `More than ${cap} campaigns matched; only the curated cap was saved and stale live rows outside that set were removed.`
        : null,
    ].filter(Boolean) as string[];
    const analyticsWarning = warnings.length > 0 ? warnings.join(' ') : null;
    const baseMessage = metrics.error
      ? `Saved ${replacement.count} curated live email(s); last-known-good metrics were preserved where available.`
      : useMetricsCache
      ? `Reused metrics cached within ${cacheTtlMinutes} minutes for ${replacement.count} live email(s); no additional Reports quota was consumed.`
      : `Synced ${replacement.count} primary live email(s) for ${requestedScope} ${seasonSlug} ${year}. Drafts, scheduled emails, resends, tests, boosters, A/B parents and cross-season campaigns are excluded; maximum ${cap} per website/season/year. Metrics use completed hours only.`;

    return NextResponse.json({
      ok: true,
      mode: metrics.error || missingMetricCampaigns > 0 || missingReportCount > 0 || capTruncated
        ? 'live-partial'
        : useMetricsCache ? 'live-cached' : 'live',
      storeScope: requestedScope,
      seasonSlug,
      year,
      fetchedLiveEmails: fetched.campaigns.length,
      matchingLiveEmails: candidates.length,
      campaignsSynced: replacement.count,
      campaignsDisplayed: mapped.length,
      emailCapPerSeasonYear: cap,
      crossSeasonSkipped,
      unassignedSkipped,
      resendOrTestSkipped,
      totalSent,
      totalDeliveryFailed: totalFailed,
      deliveryFailureRate:
        totalFailed !== null && totalSent !== null && totalSent > 0
          ? ratioToPercent(null, totalFailed, totalSent)
          : null,
      totalClicks,
      metricCoverage: {
        sent: metricCoverage('sent_count'),
        deliveryFailed: metricCoverage('delivery_failed_count'),
        totalClicks: metricCoverage('total_clicks'),
        attributedRevenue: metricCoverage('revenue_generated'),
      },
      analyticsWarning,
      missingReportCount,
      capTruncated,
      reportCacheHit: useMetricsCache,
      reportCacheTtlMinutes: cacheTtlMinutes,
      metricsDefinition:
        'sent = recipient messages (not a verified unique-contact count). failed/failRate = delivery failures including bounces and invalid addresses, not a pure-bounce metric.',
      topCampaigns: mapped.map((campaign) => ({
        title: campaign.title,
        sentAtPT: formatLasVegasPT(campaign.sent_at_pt),
        sent: campaign.sent_count,
        delivered: campaign.delivered_count,
        deliveryFailureRate: campaign.delivery_failure_rate,
        clicks: campaign.total_clicks,
      })),
      storage: replacement.source,
      message: `${baseMessage}${analyticsWarning ? ` Metrics warning: ${analyticsWarning}` : ''}`,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Omnisend sync failed' },
      { status: 500 }
    );
  }
}
