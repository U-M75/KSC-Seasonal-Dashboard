import { NextRequest, NextResponse } from 'next/server';
import {
  getConfiguredOmnisendBrands,
  normalizeStoreScope,
  resolveOmnisendKey,
} from '@/lib/integrations';
import { requireApiAuth } from '@/lib/routeAuth';
import { loadDashboardData, upsertCampaigns } from '@/lib/store';
import { formatLasVegasPT } from '@/lib/timezone';
import { CampaignChannel, SeasonCampaign, StoreScope } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function pickDefaultPreviewSvg(channel: CampaignChannel, year: number): string {
  if (channel === 'sms') {
    return year <= 2023
      ? '/campaigns/pf-2023-sms.svg'
      : year === 2024
      ? '/campaigns/pf-2024-sms.svg'
      : year === 2025
      ? '/campaigns/pf-2025-sms.svg'
      : '/campaigns/pf-2026-sms.svg';
  }
  if (channel === 'social') return '/campaigns/pf-2025-social.svg';
  if (year <= 2022) return `/campaigns/pf-${Math.max(2018, year)}-email.svg`;
  if (year === 2023) return '/campaigns/pf-2023-email.svg';
  if (year === 2024) return '/campaigns/pf-2024-email.svg';
  if (year === 2025) return '/campaigns/pf-2025-email.svg';
  return '/campaigns/pf-2026-email-sat.svg';
}

export async function GET(req: NextRequest) {
  const auth = await requireApiAuth(req);
  if (!auth.ok) return auth.response;

  const storeScope = normalizeStoreScope(req.nextUrl.searchParams.get('storeScope'));
  const scopedAuth = await requireApiAuth(req, { storeScope });
  if (!scopedAuth.ok) return scopedAuth.response;
  const { apiKey } = resolveOmnisendKey(storeScope);
  const brandsConfigured = getConfiguredOmnisendBrands();
  const data = await loadDashboardData(storeScope);

  return NextResponse.json({
    ok: true,
    connector: 'omnisend',
    storeScope,
    configured: Boolean(apiKey),
    brandsConfigured,
    mode: apiKey ? 'live' : 'seeded-fallback',
    campaignsCount: data.campaigns.length,
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const requestedScope: StoreScope = normalizeStoreScope(
      body.brand || body.storeScope || request.nextUrl.searchParams.get('brand')
    );
    const auth = await requireApiAuth(request, {
      permission: 'sync_integrations',
      storeScope: requestedScope,
    });
    if (!auth.ok) return auth.response;
    const { apiKey: envKey } = resolveOmnisendKey(requestedScope);
    const apiKey = String(body.apiKey || envKey || '').trim();
    const seasonSlug = String(body.seasonSlug || 'pink-friday').trim() || 'pink-friday';

    if (!apiKey) {
      const data = await loadDashboardData(requestedScope);
      const fallbackCampaigns = data.campaigns.filter((c) => c.season_slug === seasonSlug);
      return NextResponse.json({
        ok: true,
        mode: 'seeded-fallback',
        storeScope: requestedScope,
        campaignsSynced: fallbackCampaigns.length,
        message: `Loaded ${fallbackCampaigns.length} archived ${requestedScope} campaigns while live Omnisend key is pending.`,
      });
    }

    const headers = {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    };

    // Query v5 (channel + sendStartDate) and v3 (sent / opened / clicked metrics) in parallel
    const [v5Res, v3Res] = await Promise.all([
      fetch('https://api.omnisend.com/v5/campaigns?limit=50', { method: 'GET', headers }),
      fetch('https://api.omnisend.com/v3/campaigns?limit=50', { method: 'GET', headers }).catch(
        () => null
      ),
    ]);

    if (!v5Res.ok) {
      const errText = await v5Res.text();
      return NextResponse.json(
        {
          ok: false,
          mode: 'live-error',
          storeScope: requestedScope,
          error: `Omnisend API (${requestedScope}) returned ${v5Res.status}: ${errText.slice(0, 240)}`,
        },
        { status: 502 }
      );
    }

    const v5Json = await v5Res.json();
    const rawV5: Record<string, unknown>[] = Array.isArray(v5Json.campaigns)
      ? v5Json.campaigns
      : Array.isArray(v5Json)
      ? v5Json
      : [];
    const v5List = rawV5.slice(0, 50);

    const v3StatsById = new Map<string, Record<string, unknown>>();
    if (v3Res && v3Res.ok) {
      const v3Json = await v3Res.json().catch(() => ({}));
      const v3List: Record<string, unknown>[] = Array.isArray(v3Json.campaign)
        ? v3Json.campaign
        : Array.isArray(v3Json.campaigns)
        ? v3Json.campaigns
        : [];
      for (const row of v3List) {
        const cid = String(row.campaignID || row.id || '');
        if (cid) v3StatsById.set(cid, row);
      }
    }

    let totalSent = 0;
    let totalOpened = 0;
    let totalClicks = 0;

    const mapped: Omit<SeasonCampaign, 'id'>[] = v5List.map((c, idx) => {
      const rawId = String(c.campaignID || c.id || `omni-${idx}`);
      const v3 = v3StatsById.get(rawId) || {};
      const statsObj = (c.stats || {}) as Record<string, unknown>;

      const sentDateStr = String(
        c.sendStartDate || c.startDate || c.sentAt || v3.startDate || c.createdAt || new Date().toISOString()
      );
      const parsedYear = new Date(sentDateStr).getUTCFullYear();
      const sentYear = Number.isFinite(parsedYear) && parsedYear >= 2018 ? parsedYear : 2026;

      const typeStr = String(c.channel || c.type || v3.type || 'email').toLowerCase();
      const channel: CampaignChannel = typeStr.includes('sms') ? 'sms' : 'email';

      const sentCount = Number(v3.sent || statsObj.sent || c.recipientsCount || 0);
      const openedCount = Number(v3.opened || statsObj.opened || 0);
      const clickedCount = Number(v3.clicked || statsObj.clicked || c.clicks || 0);
      const clickRatePct =
        sentCount > 0 ? Number(((clickedCount / sentCount) * 100).toFixed(2)) : Number(statsObj.conversionRate || 0);
      const revenueEst = Number(statsObj.revenue || 0);

      totalSent += sentCount;
      totalOpened += openedCount;
      totalClicks += clickedCount;

      const subject = String(
        c.subjectLine || c.subject || v3.subject || c.smsText || c.name || 'Omnisend Campaign'
      );

      return {
        season_slug: seasonSlug,
        year: sentYear,
        store_scope: requestedScope,
        channel,
        external_campaign_id: `${requestedScope.toLowerCase()}-${rawId}`,
        title: `[${requestedScope}] ${String(c.name || c.title || v3.name || 'Omnisend Campaign')}`,
        subject_line_or_copy: subject,
        preview_image_url: String(
          c.thumbnailUrl || c.previewImageUrl || pickDefaultPreviewSvg(channel, sentYear)
        ),
        campaign_url: String(c.previewUrl || `https://app.omnisend.com/campaigns/${rawId}`),
        sent_at_pt: sentDateStr,
        total_clicks: clickedCount,
        conversion_rate: clickRatePct,
        revenue_generated: revenueEst,
        audience_size: sentCount,
        sms_cost_estimate:
          channel === 'sms' ? Number(statsObj.cost || (sentCount > 0 ? +(sentCount * 0.015).toFixed(2) : 0)) : 0,
      };
    });

    const upsertRes = await upsertCampaigns(mapped);
    const avgOpenRatePct = totalSent > 0 ? Number(((totalOpened / totalSent) * 100).toFixed(1)) : 0;
    const topCampaigns = mapped.slice(0, 2).map((m) => ({
      title: m.title,
      channel: m.channel,
      subject: m.subject_line_or_copy,
      sentAtPT: formatLasVegasPT(m.sent_at_pt),
      audienceSize: m.audience_size,
      clicks: m.total_clicks,
    }));

    return NextResponse.json({
      ok: true,
      mode: 'live',
      storeScope: requestedScope,
      campaignsSynced: upsertRes.count,
      totalSent,
      totalOpened,
      totalClicks,
      avgOpenRatePct,
      topCampaigns,
      storage: upsertRes.source,
      message: `Synced ${upsertRes.count} live Omnisend campaigns (${requestedScope}) — ${totalSent.toLocaleString()} recipients, ${avgOpenRatePct}% open rate, ${totalClicks.toLocaleString()} clicks.`,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Omnisend sync failed' },
      { status: 500 }
    );
  }
}
