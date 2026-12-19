'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Crown,
  ExternalLink,
  Mail,
  MessageSquare,
  RefreshCw,
  Share2,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { AuthenticatedSeasonalUser, canPerform } from '@/lib/permissions';
import { SeasonCampaign, SeasonPastSnapshot, StoreScope } from '@/lib/types';
import { prepareEmailCampaignsForView } from '@/lib/campaign-utils';
import { PROPOSED_LUNAR_MESSAGE } from '@/lib/season-rules';
import {
  formatCurrency,
  formatLasVegasDateOnly,
  formatLasVegasPT,
  formatLasVegasTimeBoth,
  formatSignedCurrency,
  formatSignedPct,
} from '@/lib/timezone';

interface PastViewProps {
  user: AuthenticatedSeasonalUser | null;
  storeScope?: StoreScope;
  isAutoSyncing?: boolean;
  seasonSlug: string;
  seasonName: string;
  seasonYear: number;
  isProposed?: boolean;
  snapshots: SeasonPastSnapshot[];
  campaigns: SeasonCampaign[];
  onRefreshData: (opts?: { snapshot?: SeasonPastSnapshot; scope?: StoreScope }) => Promise<void>;
}

export default function PastView({
  user,
  storeScope = 'KSC',
  isAutoSyncing = false,
  seasonSlug,
  seasonName,
  seasonYear,
  isProposed = false,
  snapshots,
  campaigns,
  onRefreshData,
}: PastViewProps) {
  const [selectedCampaign, setSelectedCampaign] = useState<SeasonCampaign | null>(null);
  const [syncingShopify, setSyncingShopify] = useState(false);
  const [syncingOmnisend, setSyncingOmnisend] = useState(false);
  const [syncBanner, setSyncBanner] = useState<{
    text: string;
    isError?: boolean;
    retryTarget?: 'shopify' | 'omnisend';
  } | null>(null);

  const canSync = canPerform(user, 'sync_integrations');

  useEffect(() => {
    if (!selectedCampaign) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedCampaign(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCampaign]);

  const seasonSnapshots = useMemo(
    () =>
      snapshots
        .filter((s) => s.season_slug === seasonSlug && s.store_scope === storeScope)
        .sort((a, b) => b.year - a.year),
    [snapshots, seasonSlug, storeScope]
  );

  const seasonCampaigns = useMemo(() => {
    const scopedCampaigns = campaigns.filter(
      (campaign) => campaign.store_scope === storeScope
    );
    // Primary live emails only, explicit season matching, and at most 3 per year.
    return prepareEmailCampaignsForView(scopedCampaigns, seasonSlug, 3);
  }, [campaigns, seasonSlug, storeScope]);

  const chartCurrency = seasonSnapshots[0]?.currency_code || 'USD';
  const chartData = useMemo(
    () =>
      seasonSnapshots
        .filter((snapshot) => (snapshot.currency_code || 'USD') === chartCurrency)
        .sort((a, b) => a.year - b.year)
        .map((s) => ({
          year: String(s.year),
          sales: s.total_sales,
          yoyPct: s.prior_year_comparison_available === false ? null : s.prior_year_diff_pct,
          isBest: s.is_best_year,
        })),
    [seasonSnapshots, chartCurrency]
  );

  const bestYear = useMemo(
    () => seasonSnapshots.find((s) => s.is_best_year) || seasonSnapshots[0],
    [seasonSnapshots]
  );

  const latestYear = seasonSnapshots[0];
  const archiveYears = useMemo(
    () => Array.from(new Set([
      ...seasonSnapshots.map((snapshot) => snapshot.year),
      ...seasonCampaigns.map((campaign) => campaign.year),
    ])).sort((a, b) => b - a),
    [seasonSnapshots, seasonCampaigns]
  );

  const yearsWithoutCampaigns = useMemo(
    () => archiveYears.filter(
      (year) => !seasonCampaigns.some((campaign) => campaign.year === year)
    ),
    [archiveYears, seasonCampaigns]
  );

  const campaignsWithMetrics = useMemo(
    () => seasonCampaigns.filter((campaign) => Boolean(campaign.metrics_updated_at)),
    [seasonCampaigns]
  );
  const campaignsWithRevenue = useMemo(
    () => campaignsWithMetrics.filter((campaign) => typeof campaign.revenue_generated === 'number'),
    [campaignsWithMetrics]
  );
  const totalCampaignRevenue = useMemo(
    () => campaignsWithRevenue.reduce((acc, campaign) => acc + (campaign.revenue_generated ?? 0), 0),
    [campaignsWithRevenue]
  );
  const clickRateSummary = useMemo(() => {
    const rated = campaignsWithMetrics.filter(
      (campaign) => typeof campaign.conversion_rate === 'number'
    );
    if (rated.length === 0) return { value: null, label: 'Click Rate' };
    const countable = rated.filter(
      (campaign) =>
        typeof campaign.unique_clicks === 'number' &&
        typeof campaign.sent_count === 'number' &&
        campaign.sent_count > 0
    );
    if (countable.length === rated.length) {
      const sent = countable.reduce((sum, campaign) => sum + (campaign.sent_count ?? 0), 0);
      const clicks = countable.reduce((sum, campaign) => sum + (campaign.unique_clicks ?? 0), 0);
      return {
        value: sent > 0 ? (clicks / sent) * 100 : null,
        label: 'Weighted Unique Click Rate',
      };
    }
    const sum = rated.reduce((acc, campaign) => acc + (campaign.conversion_rate ?? 0), 0);
    return { value: sum / rated.length, label: 'Avg Campaign Click Rate (unweighted)' };
  }, [campaignsWithMetrics]);

  async function handleSync(target: 'shopify' | 'omnisend') {
    if (isProposed) {
      setSyncBanner({ text: PROPOSED_LUNAR_MESSAGE, isError: true });
      return;
    }
    if (target === 'shopify') setSyncingShopify(true);
    else setSyncingOmnisend(true);
    setSyncBanner(null);

    try {
      const res = await fetch(
        `/api/${target}/sync?storeScope=${encodeURIComponent(storeScope)}&_t=${Date.now()}`,
        {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            seasonSlug,
            year: seasonYear,
            seasonYear,
            storeScope,
            brand: storeScope,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setSyncBanner({
          text: json.error || `Failed to sync ${target}.`,
          isError: true,
          retryTarget: target,
        });
        return;
      }
      setSyncBanner({ text: json.message || `Synced ${target} data.` });
      await onRefreshData({
        snapshot: target === 'shopify' ? json.snapshot : undefined,
        scope: storeScope,
      });
    } catch (err) {
      setSyncBanner({
        text: err instanceof Error ? err.message : `Failed to sync ${target}.`,
        isError: true,
        retryTarget: target,
      });
    } finally {
      setSyncingShopify(false);
      setSyncingOmnisend(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Compact Action Strip (Gated by sync_integrations permission) */}
      {canSync && (
        <div className="ksc-panel flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <span
            className="text-xs font-extrabold uppercase tracking-wider"
            style={{ color: '#4A3525' }}
          >
            {seasonName} {seasonYear} • Historical Archive ({seasonSnapshots.length} saved years)
          </span>
          {isProposed ? (
            <span className="max-w-xl rounded-xl bg-[#fff8e6] px-3 py-2 text-[11px] font-bold leading-relaxed text-[#805c20]">
              Draft plan · {PROPOSED_LUNAR_MESSAGE}
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => handleSync('shopify')}
                disabled={syncingShopify}
                className="ksc-btn-primary inline-flex items-center gap-1.5 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingShopify ? 'animate-spin' : ''}`} />
                {syncingShopify ? 'Syncing Shopify...' : 'Sync Shopify Sales'}
              </button>
              <button
                type="button"
                onClick={() => handleSync('omnisend')}
                disabled={syncingOmnisend}
                className="ksc-btn-pink inline-flex items-center gap-1.5 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingOmnisend ? 'animate-spin' : ''}`} />
                {syncingOmnisend ? 'Syncing Omnisend...' : 'Sync Omnisend Live Emails'}
              </button>
            </div>
          )}
        </div>
      )}

      {isAutoSyncing && !isProposed && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold"
          style={{
            background: '#EAF7FA',
            borderColor: '#BAE6FD',
            color: '#4A3525',
          }}
        >
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#0284C7]" />
          <span>Syncing live {storeScope} Shopify &amp; Omnisend data in the background...</span>
        </div>
      )}

      {syncBanner && (
        <div
          role={syncBanner.isError ? 'alert' : 'status'}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold"
          style={{
            background: syncBanner.isError ? '#fff0f2' : 'var(--pink-soft)',
            borderColor: syncBanner.isError ? '#f0cbd2' : '#f0cbd7',
            color: syncBanner.isError ? 'var(--red)' : 'var(--brown)',
          }}
        >
          <span>{syncBanner.text}</span>
          {syncBanner.isError && syncBanner.retryTarget && (
            <button
              type="button"
              onClick={() => void handleSync(syncBanner.retryTarget!)}
              className="ksc-btn-pink px-3 py-1 text-[11px]"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Top KPI Bar */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="ksc-stat-card">
          <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: 'var(--brown-soft)' }}>
            {latestYear?.data_source === 'live'
              ? `Latest Shopify Live Sync (${latestYear.year})`
              : `Latest Saved Window — Not Live (${latestYear?.year ?? '—'})`}
          </p>
          {isAutoSyncing && !latestYear ? (
            <div className="ksc-skeleton mt-2 h-7 w-28" />
          ) : (
            <p className="mt-1 text-2xl font-black tabular-nums" style={{ color: 'var(--brown)' }}>
              {latestYear ? formatCurrency(latestYear.total_sales, latestYear.currency_code) : '—'}
            </p>
          )}
          {latestYear && latestYear.prior_year_comparison_available === false && (
            <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>Prior-year live comparison unavailable</p>
          )}
          {latestYear && latestYear.prior_year_comparison_available !== false && (
            <div className="mt-1.5 flex items-center gap-1.5 text-xs font-bold">
              {latestYear.prior_year_diff_amt >= 0 ? (
                <span className="inline-flex items-center gap-1 text-[#227547]">
                  <TrendingUp className="h-3.5 w-3.5" />
                  {formatSignedPct(latestYear.prior_year_diff_pct)} (
                  {formatSignedCurrency(latestYear.prior_year_diff_amt, latestYear.currency_code)}) vs Prior
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#b05260]">
                  <TrendingDown className="h-3.5 w-3.5" />
                  {formatSignedPct(latestYear.prior_year_diff_pct)} (
                  {formatSignedCurrency(latestYear.prior_year_diff_amt, latestYear.currency_code)}) vs Prior
                </span>
              )}
            </div>
          )}
        </div>

        <div className="ksc-stat-card gold">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: '#4A3525' }}>
              Best Saved Year
            </p>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7DB] px-2 py-0.5 text-[11px] font-black" style={{ color: '#4A3525' }}>
              <Crown className="h-3 w-3" /> {bestYear?.year ?? '—'}
            </span>
          </div>
          <p className="mt-1 text-2xl font-black tabular-nums" style={{ color: '#4A3525' }}>
            {bestYear ? formatCurrency(bestYear.total_sales, bestYear.currency_code) : '—'}
          </p>
          <p className="mt-1.5 text-xs font-semibold" style={{ color: '#6B625D' }}>
            Top Code: <span className="font-extrabold" style={{ color: '#4A3525' }}>{bestYear?.top_discount_code || 'N/A'}</span>
          </p>
        </div>

        <div className="ksc-stat-card blue">
          <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: 'var(--brown-soft)' }}>
            Latest vs. Best Year Gap
          </p>
          <p
            className={`mt-1 text-2xl font-black tabular-nums ${
              (latestYear?.best_year_diff_amt ?? 0) >= 0 ? 'text-[#227547]' : 'text-[#b05260]'
            }`}
          >
            {latestYear && latestYear.best_year_comparison_available !== false ? formatSignedCurrency(latestYear.best_year_diff_amt, latestYear.currency_code) : '—'}
          </p>
          <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
            {latestYear && latestYear.best_year_comparison_available === false
              ? 'Best-year live benchmark unavailable'
              : latestYear
              ? `${formatSignedPct(latestYear.best_year_diff_pct)} compared to ${bestYear?.year ?? 'Best Year'}`
              : `No synced data for ${storeScope} yet. Run Shopify sync.`}
          </p>
        </div>

        <div className="ksc-stat-card green">
          <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: 'var(--brown-soft)' }}>
            Live Email Campaigns ({seasonCampaigns.length})
          </p>
          <p className="mt-1 text-2xl font-black tabular-nums" style={{ color: '#b05260' }}>
            {campaignsWithRevenue.length > 0 ? formatCurrency(totalCampaignRevenue) : '—'}
          </p>
          <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
            Attributed revenue: {campaignsWithRevenue.length}/{seasonCampaigns.length} reports
          </p>
          <p className="mt-1 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
            {clickRateSummary.label}:{' '}
            <span className="font-extrabold" style={{ color: 'var(--brown)' }}>
              {clickRateSummary.value === null ? '—' : `${clickRateSummary.value.toFixed(2)}%`}
            </span>
          </p>
        </div>
      </div>

      {/* Interactive Year-over-Year Chart */}
      {chartData.length > 0 && (
        <div className="ksc-panel p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold" style={{ color: 'var(--brown)' }}>
                Year-over-Year Saved Window Value ({chartCurrency}) &amp; YoY % Lift ({chartData[0]?.year}–
                {chartData[chartData.length - 1]?.year})
              </h3>
              <p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                Gold bar indicates the saved best-year benchmark. Only {chartCurrency} rows are charted so currencies are never mixed.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-bold" style={{ color: 'var(--brown-soft)' }}>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#FFA8BD]" /> Window Value ({chartCurrency})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" /> Best Year
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-4 bg-[#7CD5F3]" /> YoY % Lift
              </span>
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: 8, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1e7e1" />
                <XAxis dataKey="year" tick={{ fontSize: 12, fill: '#8a5d3b', fontWeight: 700 }} />
                <YAxis
                  yAxisId="left"
                  tickFormatter={(v) => new Intl.NumberFormat('en-US', { style: 'currency', currency: chartCurrency, notation: 'compact', maximumFractionDigits: 1 }).format(Number(v))}
                  tick={{ fontSize: 11, fill: '#b47a4f' }}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 11, fill: '#4b8294' }}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => {
                    const num = Number(value ?? 0);
                    if (value === null || value === undefined) return ['—', String(name)];
                    if (name === 'sales') return [formatCurrency(num, chartCurrency), 'Window Value'];
                    return [`${num > 0 ? '+' : ''}${num.toFixed(2)}%`, 'YoY Lift'];
                  }}
                  contentStyle={{
                    borderRadius: '14px',
                    border: '1px solid #f6d8e0',
                    fontSize: '12px',
                    color: '#8a5d3b',
                  }}
                />
                <Bar yAxisId="left" dataKey="sales" radius={[10, 10, 0, 0]} maxBarSize={54}>
                  {chartData.map((entry) => (
                    <Cell key={entry.year} fill={entry.isBest ? '#F59E0B' : '#FFA8BD'} />
                  ))}
                </Bar>
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="yoyPct"
                  stroke="#7CD5F3"
                  strokeWidth={3}
                  dot={{ r: 4, fill: '#4b8294' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {yearsWithoutCampaigns.length > 0 && (
        <div className="rounded-xl border border-dashed px-4 py-2.5 text-xs font-semibold" style={{ borderColor: '#f0cbd7', background: 'var(--card)', color: 'var(--brown-soft)' }}>
          {isProposed
            ? `No live campaigns are expected for this draft plan (${yearsWithoutCampaigns.join(', ')}). Live sync unlocks after owner confirmation.`
            : `No curated live emails to display for ${yearsWithoutCampaigns.join(', ')}. Sync the selected year above; unavailable years stay compact and Shopify history remains visible. Omnisend Reports generally supports up to 5 years of lookback.`}
        </div>
      )}

      {/* Year-by-Year Sections (Largest Year on Top: 2026 down to 2018) */}
      {archiveYears.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed p-5 text-center"
          style={{ borderColor: '#f0cbd7', background: 'var(--card)' }}
        >
          <Sparkles className="mx-auto h-5 w-5" style={{ color: '#F48FB1' }} />
          <h3 className="mt-3 text-base font-extrabold" style={{ color: 'var(--brown)' }}>
            No saved Shopify snapshots or live campaigns yet for {storeScope}
          </h3>
          <p className="mt-1 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
            {isProposed
              ? 'This is a draft plan, not a live performance archive. Manual planning remains available; live sync unlocks after owner confirmation.'
              : canSync
              ? `Click "Sync Shopify Sales" or "Sync Omnisend Campaigns" above to load live ${storeScope} metrics for ${seasonName}.`
              : `Historical campaign archives for ${storeScope} will appear here once synced.`}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {archiveYears.map((year, index) => {
            const snap = seasonSnapshots.find((snapshot) => snapshot.year === year);
            const yearCampaigns = seasonCampaigns.filter((campaign) => campaign.year === year);
            const isNewest = index === 0;

            return (
              <section
                key={snap?.id || `campaigns-${year}`}
                className="ksc-panel p-5 transition"
                style={{
                  borderColor: snap?.is_best_year
                    ? '#f4d64e'
                    : isNewest
                    ? '#ffa8bd'
                    : 'var(--line)',
                  boxShadow: snap?.is_best_year
                    ? '0 0 0 2px rgba(244, 214, 78, 0.45), 0 10px 30px rgba(138, 93, 59, 0.06)'
                    : undefined,
                }}
              >
                {/* Year Header */}
                <div
                  className="flex flex-col gap-4 border-b pb-4 lg:flex-row lg:items-center lg:justify-between"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-3">
                      <h3
                        className={`font-black tracking-tight ${
                          year === 2026 || isNewest ? 'text-4xl' : 'text-2xl'
                        }`}
                        style={{ color: 'var(--brown)' }}
                      >
                        {year}
                      </h3>

                      {snap && (snap.data_source === 'live' ? (
                        <span className="rounded-full bg-[#ebfbf3] px-2.5 py-1 text-[10px] font-black uppercase text-[#227547]">
                          Live Shopify sync
                        </span>
                      ) : (
                        <span className="rounded-full bg-[#fff1d4] px-2.5 py-1 text-[10px] font-black uppercase text-[#805c20]">
                          Seed / demo snapshot — not live
                        </span>
                      ))}

                      {snap?.is_best_year && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-300 px-3 py-1 text-xs font-black uppercase tracking-wide text-amber-950 shadow-sm">
                          <Crown className="h-3.5 w-3.5" /> Best Year Benchmark
                        </span>
                      )}

                      {snap?.top_discount_code && (
                        <span
                          className="rounded-full px-2.5 py-1 font-mono text-xs font-extrabold"
                          style={{ background: 'var(--pink-soft)', color: '#9f3354' }}
                        >
                          {snap?.top_discount_code}
                        </span>
                      )}
                    </div>

                    {snap ? (
                      <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                        Window:{' '}
                        <span className="font-bold" style={{ color: 'var(--brown)' }}>
                          {formatLasVegasPT(snap.window_start_pt)}
                        </span>{' '}
                        →{' '}
                        <span className="font-bold" style={{ color: 'var(--brown)' }}>
                          {formatLasVegasPT(snap.window_end_pt)}
                        </span>
                      </p>
                    ) : (
                      <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                        No Shopify snapshot saved for this year; live Omnisend campaigns are shown below.
                      </p>
                    )}
                  </div>

                  {snap ? (
                    <>
                    {/* Sales & Variance Badges */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div
                        className="rounded-xl border px-3.5 py-2 text-left sm:text-right"
                        style={{ background: 'var(--card)', borderColor: 'var(--line)' }}
                      >
                        <p
                          className="text-[10px] font-black uppercase tracking-wide"
                          style={{ color: 'var(--brown-soft)' }}
                        >
                          {snap.data_source === 'live' ? 'Gross Order Value (before refunds)' : 'Saved Window Value (seed/unverified)'}
                        </p>
                        <p className="text-xl font-black tabular-nums" style={{ color: 'var(--brown)' }}>
                          {formatCurrency(snap.total_sales, snap.currency_code)}
                        </p>
                      </div>

                      <div
                        className="rounded-xl border px-3.5 py-2 text-left sm:text-right"
                        style={{ background: 'var(--card)', borderColor: 'var(--line)' }}
                      >
                        <p
                          className="text-[10px] font-black uppercase tracking-wide"
                          style={{ color: 'var(--brown-soft)' }}
                        >
                          +/- vs Prior Year
                        </p>
                        <p
                          className={`text-sm font-extrabold tabular-nums ${
                            snap.prior_year_diff_amt > 0
                              ? 'text-[#227547]'
                              : snap.prior_year_diff_amt < 0
                              ? 'text-[#b05260]'
                              : ''
                          }`}
                          style={
                            snap.prior_year_diff_amt === 0 ? { color: 'var(--brown-soft)' } : undefined
                          }
                        >
                          {snap.prior_year_comparison_available === false
                            ? '—'
                            : snap.year === 2018
                            ? 'Baseline'
                            : `${formatSignedPct(snap.prior_year_diff_pct)} (${formatSignedCurrency(snap.prior_year_diff_amt, snap.currency_code)})`}
                        </p>
                      </div>

                      <div
                        className="rounded-xl border px-3.5 py-2 text-left sm:text-right"
                        style={{
                          background: snap?.is_best_year ? '#fff8cc' : 'var(--card)',
                          borderColor: snap?.is_best_year ? '#f4d64e' : 'var(--line)',
                        }}
                      >
                        <p
                          className="text-[10px] font-black uppercase tracking-wide"
                          style={{ color: 'var(--brown-soft)' }}
                        >
                          +/- vs Best Year
                        </p>
                        <p
                          className={`text-sm font-extrabold tabular-nums ${
                            snap?.is_best_year
                              ? 'text-amber-900'
                              : snap.best_year_diff_amt < 0
                              ? 'text-[#b05260]'
                              : 'text-[#227547]'
                          }`}
                        >
                          {snap.best_year_comparison_available === false
                            ? '—'
                            : snap?.is_best_year
                            ? '🏆 #1 Best Saved Year'
                            : `${formatSignedPct(snap.best_year_diff_pct)} (${formatSignedCurrency(snap.best_year_diff_amt, snap.currency_code)})`}
                        </p>
                      </div>
                    </div>
                    </>
                  ) : (
                    <div className="rounded-xl border border-dashed px-3.5 py-3 text-xs font-semibold" style={{ color: 'var(--brown-soft)', borderColor: 'var(--line)' }}>
                      Shopify sales and YoY comparisons unavailable for {year}.
                    </div>
                  )}
                </div>

                {/* Retrospective Note */}
                {snap && snap.post_season_retrospective && (
                  <p
                    className="mt-3 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed"
                    style={{
                      background: 'var(--card)',
                      borderColor: 'var(--line)',
                      color: 'var(--brown)',
                    }}
                  >
                    <span className="font-extrabold" style={{ color: '#9f3354' }}>
                      Post-Season Review:{' '}
                    </span>
                    {snap.post_season_retrospective}
                  </p>
                )}

                {/* Campaign Visual Gallery: empty years do not get large blank rows. */}
                {yearCampaigns.length > 0 && (
                <div className="mt-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <h4
                      className="text-xs font-extrabold uppercase tracking-wider"
                      style={{ color: 'var(--brown-soft)' }}
                    >
                      Live Omnisend Email Campaigns ({yearCampaigns.length} / max 3)
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                      {yearCampaigns.map((camp) => (
                        <div
                          key={camp.id}
                          className="group overflow-hidden rounded-2xl border bg-white transition hover:shadow-md"
                          style={{ borderColor: 'var(--line)' }}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedCampaign(camp)}
                            className="relative block w-full overflow-hidden text-left"
                            style={{ background: 'var(--pink-soft)' }}
                          >
                            {camp.preview_image_url ? (
                              <img
                                src={camp.preview_image_url}
                                alt={camp.title}
                                className="h-44 w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                              />
                            ) : (
                              <div className="grid h-36 place-items-center px-5 text-center" style={{ color: 'var(--brown-soft)' }}>
                                <div>
                                  <Mail className="mx-auto h-7 w-7" style={{ color: '#F48FB1' }} />
                                  <p className="mt-2 text-[11px] font-bold">Live metrics synced from Omnisend</p>
                                  <p className="mt-1 text-[10px]">Open the Omnisend report for the actual creative preview.</p>
                                </div>
                              </div>
                            )}
                            <span
                              className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur"
                              style={{ background: 'rgba(74, 46, 27, 0.85)' }}
                            >
                              {camp.channel === 'email' && <Mail className="h-3 w-3 text-[#ffa8bd]" />}
                              {camp.channel === 'sms' && <MessageSquare className="h-3 w-3 text-[#7cd5f3]" />}
                              {camp.channel === 'social' && <Share2 className="h-3 w-3 text-[#fff28a]" />}
                              {camp.campaign_status || 'live'}
                            </span>
                            <span
                              className="absolute bottom-2.5 right-2.5 rounded-lg bg-white/95 px-2 py-1 text-[10px] font-extrabold opacity-0 shadow-sm transition group-hover:opacity-100"
                              style={{ color: 'var(--brown)' }}
                            >
                              View metrics & creative link
                            </span>
                          </button>

                          <div className="space-y-2.5 p-3.5">
                            <div>
                              <p
                                className="line-clamp-1 text-xs font-extrabold"
                                style={{ color: 'var(--brown)' }}
                              >
                                {camp.title}
                              </p>
                              <p className="mt-1 text-[10px] font-extrabold uppercase tracking-wide text-[#227547]">
                                {camp.data_source === 'live'
                                  ? 'Live Omnisend sync'
                                  : 'Saved entry — not live synced'}
                              </p>
                              <p
                                className="mt-0.5 line-clamp-2 text-xs"
                                style={{ color: 'var(--brown-soft)' }}
                              >
                                <span className="font-bold" style={{ color: 'var(--brown)' }}>
                                  Subject/Copy:
                                </span>{' '}
                                {camp.subject_line_or_copy}
                              </p>
                            </div>

                            <div
                              className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl border p-2.5 text-[11px]"
                              style={{ background: 'var(--card)', borderColor: 'var(--line)' }}
                            >
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Date Sent:</span>
                                <p className="font-bold" style={{ color: 'var(--brown)' }}>
                                  {formatLasVegasDateOnly(camp.sent_at_pt)}
                                </p>
                              </div>
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Time Sent PT:</span>
                                <p className="font-bold" style={{ color: 'var(--brown)' }}>
                                  {formatLasVegasTimeBoth(camp.sent_at_pt)}
                                </p>
                              </div>
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Total Clicks:</span>
                                <p className="font-extrabold tabular-nums" style={{ color: 'var(--brown)' }}>
                                  {typeof camp.total_clicks === 'number' ? camp.total_clicks.toLocaleString() : '—'}
                                </p>
                              </div>
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Click Rate:</span>
                                <p className="font-extrabold tabular-nums" style={{ color: '#9f3354' }}>
                                  {typeof camp.conversion_rate === 'number' ? `${camp.conversion_rate.toFixed(2)}%` : '—'}
                                </p>
                              </div>
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Sent / Recipient Messages:</span>
                                <p className="font-extrabold tabular-nums" style={{ color: 'var(--brown)' }}>
                                  {camp.sent_count === null || camp.sent_count === undefined ? '—' : camp.sent_count.toLocaleString()}
                                </p>
                              </div>
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Estimated Delivered:</span>
                                <p className="font-extrabold tabular-nums" style={{ color: 'var(--brown)' }}>
                                  {camp.delivered_count === null || camp.delivered_count === undefined
                                    ? '—'
                                    : camp.delivered_count.toLocaleString()}
                                </p>
                              </div>
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Delivery Failures* (not pure bounces):</span>
                                <p className="font-extrabold tabular-nums" style={{ color: 'var(--brown)' }}>
                                  {camp.delivery_failure_rate === null || camp.delivery_failure_rate === undefined
                                    ? '—'
                                    : `${camp.delivery_failure_rate.toFixed(2)}%`}
                                  {camp.delivery_failed_count !== null && camp.delivery_failed_count !== undefined
                                    ? ` (${camp.delivery_failed_count.toLocaleString()})`
                                    : ''}
                                </p>
                              </div>
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Unique Open Rate:</span>
                                <p className="font-extrabold tabular-nums" style={{ color: 'var(--brown)' }}>
                                  {camp.open_rate === null || camp.open_rate === undefined
                                    ? '—'
                                    : `${camp.open_rate.toFixed(2)}%`}
                                  {camp.opened_count !== null && camp.opened_count !== undefined
                                    ? ` (${camp.opened_count.toLocaleString()})`
                                    : ''}
                                </p>
                              </div>
                              <div
                                className="col-span-2 flex items-center justify-between border-t pt-1.5"
                                style={{ borderColor: 'var(--line)' }}
                              >
                                <span style={{ color: 'var(--brown-soft)' }}>Attributed Revenue:</span>
                                <span className="text-sm font-black tabular-nums text-[#227547]">
                                  {typeof camp.revenue_generated === 'number' ? formatCurrency(camp.revenue_generated) : '—'}
                                </span>
                              </div>
                            </div>
                            <p className="text-[9.5px] leading-relaxed" style={{ color: 'var(--brown-soft)' }}>
                              * Sent counts recipient messages, not verified unique contacts. Delivery failures include bounces, invalid addresses and other failures; Omnisend Reports does not expose a separate pure-bounce metric. Estimated delivered = sent − failed.
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Full-Size Campaign Preview Modal */}
      {selectedCampaign && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="campaign-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ background: 'rgba(45, 27, 34, 0.56)' }}
          onClick={() => setSelectedCampaign(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-3xl border bg-white p-6 shadow-2xl"
            style={{ borderColor: 'var(--line)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-start justify-between gap-4 border-b pb-4"
              style={{ borderColor: 'var(--line)' }}
            >
              <div>
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase"
                  style={{ background: 'var(--pink-soft)', color: '#9f3354' }}
                >
                  LIVE OMNISEND • {selectedCampaign.campaign_status || 'live'} • {selectedCampaign.year}
                </span>
                <h3
                  id="campaign-preview-title"
                  className="mt-1.5 text-xl font-black"
                  style={{ color: 'var(--brown)' }}
                >
                  {selectedCampaign.title}
                </h3>
                <p className="mt-0.5 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                  Sent: {formatLasVegasPT(selectedCampaign.sent_at_pt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCampaign(null)}
                className="rounded-full p-2 transition hover:bg-[#fff0f4]"
                style={{ background: 'var(--pink-soft)', color: 'var(--brown)' }}
                aria-label="Close campaign preview"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {selectedCampaign.preview_image_url ? (
              <div className="mt-4 overflow-hidden rounded-2xl border" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
                <img src={selectedCampaign.preview_image_url} alt={selectedCampaign.title} className="w-full object-contain" />
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-dashed px-4 py-5 text-center text-xs font-semibold" style={{ borderColor: 'var(--line)', background: 'var(--card)', color: 'var(--brown-soft)' }}>
                <Mail className="mx-auto mb-2 h-6 w-6" style={{ color: '#F48FB1' }} />
                The Campaign API does not provide a creative thumbnail. Use the official Omnisend report link below for the actual email preview.
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Sent / Recipient Messages</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>{selectedCampaign.sent_count === null || selectedCampaign.sent_count === undefined ? '—' : selectedCampaign.sent_count.toLocaleString()}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Estimated Delivered</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>{selectedCampaign.delivered_count === null || selectedCampaign.delivered_count === undefined ? '—' : selectedCampaign.delivered_count.toLocaleString()}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Delivery Failures* (not pure bounces)</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>{selectedCampaign.delivery_failed_count === null || selectedCampaign.delivery_failed_count === undefined ? '—' : selectedCampaign.delivery_failed_count.toLocaleString()}{selectedCampaign.delivery_failure_rate === null || selectedCampaign.delivery_failure_rate === undefined ? '' : ` / ${selectedCampaign.delivery_failure_rate.toFixed(2)}%`}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Unique Open Rate</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>{selectedCampaign.open_rate === null || selectedCampaign.open_rate === undefined ? '—' : `${selectedCampaign.open_rate.toFixed(2)}%`}</p>
                <p className="text-[10px]" style={{ color: 'var(--brown-soft)' }}>{selectedCampaign.opened_count === null || selectedCampaign.opened_count === undefined ? '' : `${selectedCampaign.opened_count.toLocaleString()} unique opens`}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Total Clicks</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>{typeof selectedCampaign.total_clicks === 'number' ? selectedCampaign.total_clicks.toLocaleString() : '—'}</p>
                <p className="text-[10px]" style={{ color: 'var(--brown-soft)' }}>{selectedCampaign.unique_clicks === null || selectedCampaign.unique_clicks === undefined ? '' : `${selectedCampaign.unique_clicks.toLocaleString()} unique`}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Click Rate</p>
                <p className="text-base font-black tabular-nums" style={{ color: '#9f3354' }}>{typeof selectedCampaign.conversion_rate === 'number' ? `${selectedCampaign.conversion_rate.toFixed(2)}%` : '—'}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Attributed Orders</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>{selectedCampaign.attributed_orders === null || selectedCampaign.attributed_orders === undefined ? '—' : selectedCampaign.attributed_orders.toLocaleString()}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Revenue</p>
                <p className="text-base font-black tabular-nums text-[#227547]">{typeof selectedCampaign.revenue_generated === 'number' ? formatCurrency(selectedCampaign.revenue_generated) : '—'}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Unsubscribes / Rate</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>{selectedCampaign.unsubscribed_count === null || selectedCampaign.unsubscribed_count === undefined ? '—' : selectedCampaign.unsubscribed_count.toLocaleString()}{selectedCampaign.unsubscribe_rate === null || selectedCampaign.unsubscribe_rate === undefined ? '' : ` / ${selectedCampaign.unsubscribe_rate.toFixed(2)}%`}</p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Spam Complaints / Rate</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>{selectedCampaign.spam_complaint_count === null || selectedCampaign.spam_complaint_count === undefined ? '—' : selectedCampaign.spam_complaint_count.toLocaleString()}{selectedCampaign.spam_complaint_rate === null || selectedCampaign.spam_complaint_rate === undefined ? '' : ` / ${selectedCampaign.spam_complaint_rate.toFixed(2)}%`}</p>
              </div>
            </div>

            <p className="mt-3 text-[10px] leading-relaxed" style={{ color: 'var(--brown-soft)' }}>
              * Sent is the number of recipient messages, not a verified unique-contact count. Failed delivery includes bounces, invalid addresses and other failures; this is not a pure-bounce metric. Estimated delivered = sent − failed. Open/click unique counts are unique messages, not contact-level identity logs.
            </p>

            <div
              className="mt-4 rounded-xl border p-3 text-xs"
              style={{ background: 'var(--card)', borderColor: 'var(--line)', color: 'var(--brown)' }}
            >
              <span className="font-extrabold">Subject Line / Copy: </span>
              {selectedCampaign.subject_line_or_copy}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
              {selectedCampaign.campaign_url && (
                <a
                  href={selectedCampaign.campaign_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ksc-btn-pink inline-flex items-center gap-2 text-xs no-underline"
                >
                  Open Live Report in Omnisend <ExternalLink className="h-4 w-4" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
