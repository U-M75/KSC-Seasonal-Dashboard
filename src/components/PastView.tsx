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
        .filter((s) => s.season_slug === seasonSlug && (s.store_scope || 'KSC') === storeScope)
        .sort((a, b) => b.year - a.year),
    [snapshots, seasonSlug, storeScope]
  );

  const seasonCampaigns = useMemo(
    () =>
      campaigns.filter((c) => {
        if (c.season_slug !== seasonSlug) return false;
        const ext = String(c.external_campaign_id || '').toLowerCase();
        const inferredScope: StoreScope =
          c.store_scope ||
          (ext.startsWith('jellyland-') ? 'Jellyland' : ext.startsWith('tkc-') ? 'TKC' : 'KSC');
        return inferredScope === storeScope;
      }),
    [campaigns, seasonSlug, storeScope]
  );

  const chartData = useMemo(
    () =>
      [...seasonSnapshots]
        .sort((a, b) => a.year - b.year)
        .map((s) => ({
          year: String(s.year),
          sales: s.total_sales,
          yoyPct: s.prior_year_diff_pct,
          isBest: s.is_best_year,
        })),
    [seasonSnapshots]
  );

  const bestYear = useMemo(
    () => seasonSnapshots.find((s) => s.is_best_year) || seasonSnapshots[0],
    [seasonSnapshots]
  );

  const latestYear = seasonSnapshots[0];

  const totalCampaignRevenue = useMemo(
    () => seasonCampaigns.reduce((acc, c) => acc + (c.revenue_generated || 0), 0),
    [seasonCampaigns]
  );

  const avgConversion = useMemo(() => {
    if (seasonCampaigns.length === 0) return 0;
    const sum = seasonCampaigns.reduce((acc, c) => acc + (c.conversion_rate || 0), 0);
    return sum / seasonCampaigns.length;
  }, [seasonCampaigns]);

  async function handleSync(target: 'shopify' | 'omnisend') {
    if (target === 'shopify') setSyncingShopify(true);
    else setSyncingOmnisend(true);
    setSyncBanner(null);

    try {
      const res = await fetch(
        `/api/${target}/sync?brand=${encodeURIComponent(storeScope)}&_t=${Date.now()}`,
        {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seasonSlug, storeScope, brand: storeScope }),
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
            {seasonName} Historical Snapshot ({seasonSnapshots.length} years)
          </span>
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
              {syncingOmnisend ? 'Syncing Omnisend...' : 'Sync Omnisend Campaigns'}
            </button>
          </div>
        </div>
      )}

      {isAutoSyncing && (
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
            Latest Window ({latestYear?.year ?? '—'})
          </p>
          {isAutoSyncing && !latestYear ? (
            <div className="ksc-skeleton mt-2 h-7 w-28" />
          ) : (
            <p className="mt-1 text-2xl font-black tabular-nums" style={{ color: 'var(--brown)' }}>
              {latestYear ? formatCurrency(latestYear.total_sales) : '—'}
            </p>
          )}
          {latestYear && (
            <div className="mt-1.5 flex items-center gap-1.5 text-xs font-bold">
              {latestYear.prior_year_diff_amt >= 0 ? (
                <span className="inline-flex items-center gap-1 text-[#227547]">
                  <TrendingUp className="h-3.5 w-3.5" />
                  {formatSignedPct(latestYear.prior_year_diff_pct)} (
                  {formatSignedCurrency(latestYear.prior_year_diff_amt)}) vs Prior
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#b05260]">
                  <TrendingDown className="h-3.5 w-3.5" />
                  {formatSignedPct(latestYear.prior_year_diff_pct)} (
                  {formatSignedCurrency(latestYear.prior_year_diff_amt)}) vs Prior
                </span>
              )}
            </div>
          )}
        </div>

        <div className="ksc-stat-card gold">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: '#4A3525' }}>
              All-Time Best Year
            </p>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7DB] px-2 py-0.5 text-[11px] font-black" style={{ color: '#4A3525' }}>
              <Crown className="h-3 w-3" /> {bestYear?.year ?? '—'}
            </span>
          </div>
          <p className="mt-1 text-2xl font-black tabular-nums" style={{ color: '#4A3525' }}>
            {bestYear ? formatCurrency(bestYear.total_sales) : '—'}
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
            {latestYear ? formatSignedCurrency(latestYear.best_year_diff_amt) : '—'}
          </p>
          <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
            {latestYear
              ? `${formatSignedPct(latestYear.best_year_diff_pct)} compared to ${bestYear?.year ?? 'Best Year'}`
              : `No synced data for ${storeScope} yet. Run Shopify sync.`}
          </p>
        </div>

        <div className="ksc-stat-card green">
          <p className="text-[10px] font-black uppercase tracking-wider" style={{ color: 'var(--brown-soft)' }}>
            Archived Campaigns ({seasonCampaigns.length})
          </p>
          <p className="mt-1 text-2xl font-black tabular-nums" style={{ color: '#b05260' }}>
            {formatCurrency(totalCampaignRevenue)}
          </p>
          <p className="mt-1.5 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
            Avg Conversion:{' '}
            <span className="font-extrabold" style={{ color: 'var(--brown)' }}>
              {avgConversion.toFixed(2)}%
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
                Year-over-Year Window Sales &amp; YoY % Lift ({chartData[0]?.year}–
                {chartData[chartData.length - 1]?.year})
              </h3>
              <p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                Gold bar indicates the all-time Best Year benchmark. Hover any year for exact Shopify totals.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-bold" style={{ color: 'var(--brown-soft)' }}>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#FFA8BD]" /> Window Sales ($)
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
                  tickFormatter={(v) => `$${Math.round(v / 1000)}k`}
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
                    if (name === 'sales') return [formatCurrency(num), 'Window Sales'];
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

      {/* Year-by-Year Sections (Largest Year on Top: 2026 down to 2018) */}
      {seasonSnapshots.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed p-10 text-center"
          style={{ borderColor: '#f0cbd7', background: 'var(--card)' }}
        >
          <Sparkles className="mx-auto h-8 w-8" style={{ color: '#F48FB1' }} />
          <h3 className="mt-3 text-base font-extrabold" style={{ color: 'var(--brown)' }}>
            No historical snapshot synced yet for {storeScope}
          </h3>
          <p className="mt-1 text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
            {canSync
              ? `Click "Sync Shopify Sales" or "Sync Omnisend Campaigns" above to load live ${storeScope} metrics for ${seasonName}.`
              : `Historical campaign archives for ${storeScope} will appear here once synced.`}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {seasonSnapshots.map((snap, index) => {
            const yearCampaigns = seasonCampaigns.filter((c) => c.year === snap.year);
            const isNewest = index === 0;

            return (
              <section
                key={snap.id}
                className="ksc-panel p-5 transition"
                style={{
                  borderColor: snap.is_best_year
                    ? '#f4d64e'
                    : isNewest
                    ? '#ffa8bd'
                    : 'var(--line)',
                  boxShadow: snap.is_best_year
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
                          snap.year === 2026 || isNewest ? 'text-4xl' : 'text-2xl'
                        }`}
                        style={{ color: 'var(--brown)' }}
                      >
                        {snap.year}
                      </h3>

                      {snap.is_best_year && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-300 px-3 py-1 text-xs font-black uppercase tracking-wide text-amber-950 shadow-sm">
                          <Crown className="h-3.5 w-3.5" /> Best Year Benchmark
                        </span>
                      )}

                      {snap.top_discount_code && (
                        <span
                          className="rounded-full px-2.5 py-1 font-mono text-xs font-extrabold"
                          style={{ background: 'var(--pink-soft)', color: '#9f3354' }}
                        >
                          {snap.top_discount_code}
                        </span>
                      )}
                    </div>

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
                  </div>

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
                        Shopify Window Sales
                      </p>
                      <p className="text-xl font-black tabular-nums" style={{ color: 'var(--brown)' }}>
                        {formatCurrency(snap.total_sales)}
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
                        {snap.year === 2018
                          ? 'Baseline'
                          : `${formatSignedPct(snap.prior_year_diff_pct)} (${formatSignedCurrency(snap.prior_year_diff_amt)})`}
                      </p>
                    </div>

                    <div
                      className="rounded-xl border px-3.5 py-2 text-left sm:text-right"
                      style={{
                        background: snap.is_best_year ? '#fff8cc' : 'var(--card)',
                        borderColor: snap.is_best_year ? '#f4d64e' : 'var(--line)',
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
                          snap.is_best_year
                            ? 'text-amber-900'
                            : snap.best_year_diff_amt < 0
                            ? 'text-[#b05260]'
                            : 'text-[#227547]'
                        }`}
                      >
                        {snap.is_best_year
                          ? '🏆 #1 Best Year'
                          : `${formatSignedPct(snap.best_year_diff_pct)} (${formatSignedCurrency(snap.best_year_diff_amt)})`}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Retrospective Note */}
                {snap.post_season_retrospective && (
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

                {/* Campaign Visual Gallery */}
                <div className="mt-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <h4
                      className="text-xs font-extrabold uppercase tracking-wider"
                      style={{ color: 'var(--brown-soft)' }}
                    >
                      Omnisend Email, SMS &amp; Social Campaigns ({yearCampaigns.length})
                    </h4>
                  </div>

                  {yearCampaigns.length === 0 ? (
                    <p className="text-xs italic" style={{ color: 'var(--brown-soft)' }}>
                      No campaign thumbnails synced for {snap.year}.
                    </p>
                  ) : (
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
                            <img
                              src={camp.preview_image_url || '/campaigns/pf-2026-email-sat.svg'}
                              alt={camp.title}
                              className="h-44 w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                            />
                            <span
                              className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur"
                              style={{ background: 'rgba(74, 46, 27, 0.85)' }}
                            >
                              {camp.channel === 'email' && <Mail className="h-3 w-3 text-[#ffa8bd]" />}
                              {camp.channel === 'sms' && <MessageSquare className="h-3 w-3 text-[#7cd5f3]" />}
                              {camp.channel === 'social' && <Share2 className="h-3 w-3 text-[#fff28a]" />}
                              {camp.channel}
                            </span>
                            <span
                              className="absolute bottom-2.5 right-2.5 rounded-lg bg-white/95 px-2 py-1 text-[10px] font-extrabold opacity-0 shadow-sm transition group-hover:opacity-100"
                              style={{ color: 'var(--brown)' }}
                            >
                              Click to enlarge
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
                                  {camp.total_clicks.toLocaleString()}
                                </p>
                              </div>
                              <div>
                                <span style={{ color: 'var(--brown-soft)' }}>Conversion Rate:</span>
                                <p className="font-extrabold tabular-nums" style={{ color: '#9f3354' }}>
                                  {camp.conversion_rate.toFixed(2)}%
                                </p>
                              </div>
                              <div
                                className="col-span-2 flex items-center justify-between border-t pt-1.5"
                                style={{ borderColor: 'var(--line)' }}
                              >
                                <span style={{ color: 'var(--brown-soft)' }}>Sales Attributed:</span>
                                <span className="text-sm font-black tabular-nums text-[#227547]">
                                  {formatCurrency(camp.revenue_generated)}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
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
                  {selectedCampaign.channel} • {selectedCampaign.year}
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

            <div
              className="mt-4 overflow-hidden rounded-2xl border"
              style={{ borderColor: 'var(--line)', background: 'var(--card)' }}
            >
              <img
                src={selectedCampaign.preview_image_url}
                alt={selectedCampaign.title}
                className="w-full object-contain"
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Clicks</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>
                  {selectedCampaign.total_clicks.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Conversion</p>
                <p className="text-base font-black tabular-nums" style={{ color: '#9f3354' }}>
                  {selectedCampaign.conversion_rate.toFixed(2)}%
                </p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Revenue</p>
                <p className="text-base font-black tabular-nums text-[#227547]">
                  {formatCurrency(selectedCampaign.revenue_generated)}
                </p>
              </div>
              <div className="rounded-xl border p-3" style={{ background: 'var(--card)', borderColor: 'var(--line)' }}>
                <p className="text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>Audience</p>
                <p className="text-base font-black tabular-nums" style={{ color: 'var(--brown)' }}>
                  {selectedCampaign.audience_size.toLocaleString()}
                </p>
              </div>
            </div>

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
                  Open Full Campaign in Omnisend <ExternalLink className="h-4 w-4" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
