'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Globe,
  Package,
  ShieldCheck,
} from 'lucide-react';
import { Season, SeasonTeamChecklist } from '@/lib/types';
import { formatLasVegasPT } from '@/lib/timezone';

interface TeamsTabProps {
  season: Season;
  checklists: SeasonTeamChecklist[];
  onRefreshData: () => Promise<void>;
}

export default function TeamsTab({ season, checklists, onRefreshData }: TeamsTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sendingReminder, setSendingReminder] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ text: string; isError?: boolean } | null>(null);

  const seasonItems = useMemo(
    () => checklists.filter((c) => c.season_id === season.id),
    [checklists, season.id]
  );

  const inventoryItems = seasonItems.filter((i) => i.team === 'inventory');
  const webItems = seasonItems.filter((i) => i.team === 'web');
  const opsItems = seasonItems.filter((i) => i.team === 'operations');

  async function toggleItem(item: SeasonTeamChecklist) {
    setBusyId(item.id);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/checklists', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          completed: !item.completed,
          verified_by:
            item.team === 'inventory'
              ? 'Inventory Lead'
              : item.team === 'web'
              ? 'Web / IT Geeks'
              : 'Roxy (Ops)',
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setStatusBanner({ text: json.error || 'Failed to update checklist item.', isError: true });
        return;
      }
      await onRefreshData();
    } catch (err) {
      setStatusBanner({
        text: err instanceof Error ? err.message : 'Failed to update checklist item.',
        isError: true,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function sendTeamReminder(teamName: string, openCount: number) {
    setSendingReminder(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/slack/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'team_checklist_reminder',
          title: `${season.name} ${season.year} — ${teamName} Readiness Reminder`,
          actor: 'Seasonal Operations Hub',
          details: `${openCount} checklist item(s) still open ahead of launch (${formatLasVegasPT(season.start_at_pt)}).`,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusBanner({ text: json.error || 'Failed to send Slack reminder.', isError: true });
        return;
      }
      setStatusBanner({ text: json.message || 'Slack reminder dispatched.' });
    } catch (err) {
      setStatusBanner({
        text: err instanceof Error ? err.message : 'Failed to send Slack reminder.',
        isError: true,
      });
    } finally {
      setSendingReminder(false);
    }
  }

  function healthBadge(health: string) {
    switch (health) {
      case 'healthy':
        return (
          <span className="rounded-full bg-[#ebfbf3] px-2.5 py-0.5 text-[11px] font-extrabold text-[#227547]">
            Active &amp; Healthy
          </span>
        );
      case 'low_stock':
        return (
          <span className="rounded-full bg-[#fff1d4] px-2.5 py-0.5 text-[11px] font-extrabold text-[#9b702b]">
            Low Stock Risk
          </span>
        );
      case 'missing_media':
        return (
          <span className="rounded-full bg-[#feecee] px-2.5 py-0.5 text-[11px] font-extrabold text-[#b05260]">
            Missing Photo / Tag
          </span>
        );
      default:
        return (
          <span className="rounded-full bg-[#feecee] px-2.5 py-0.5 text-[11px] font-extrabold text-[#b05260]">
            Action Needed
          </span>
        );
    }
  }

  return (
    <div className="space-y-5">
      {/* Rule & Go-Live Card */}
      <div className="ksc-panel flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <p className="m-0 text-xs font-medium" style={{ color: '#6B625D' }}>
          <strong style={{ color: '#4A3525' }}>Inventory Rule:</strong> Seasonal products stay{' '}
          <strong style={{ color: '#4A3525' }}>ACTIVE</strong> year-round and are managed by stock count — never drafted.
        </p>
        <div
          className="rounded-xl border px-3.5 py-1.5 text-xs font-bold"
          style={{ background: '#FDEEF4', borderColor: '#F3E8EC', color: '#4A3525' }}
        >
          Season Go-Live: {formatLasVegasPT(season.start_at_pt)}
        </div>
      </div>

      {statusBanner && (
        <div
          role={statusBanner.isError ? 'alert' : 'status'}
          className="rounded-xl border px-4 py-2.5 text-xs font-bold"
          style={{
            background: statusBanner.isError ? '#fff0f2' : '#ebfbf3',
            borderColor: statusBanner.isError ? '#f0cbd2' : '#bdebd0',
            color: statusBanner.isError ? 'var(--red)' : '#227547',
          }}
        >
          {statusBanner.text}
        </div>
      )}

      {/* 1. Inventory Readiness */}
      <section className="ksc-panel p-6">
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"
          style={{ borderColor: '#F3E8EC' }}
        >
          <div className="flex items-center gap-3">
            <div className="rounded-xl p-2" style={{ background: '#FDEEF4', color: '#F48FB1' }}>
              <Package className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold" style={{ color: '#4A3525' }}>
                Inventory Readiness
              </h3>
              <p className="text-xs font-medium" style={{ color: '#6B625D' }}>
                SKU stock levels, product health checks, and sell-out risk dates (PT).
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={sendingReminder}
            onClick={() =>
              sendTeamReminder(
                'Inventory',
                inventoryItems.filter((i) => !i.completed).length
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl border bg-white px-3.5 py-2 text-xs font-bold transition hover:bg-[#FDEEF4] disabled:opacity-60"
            style={{ borderColor: '#F3E8EC', color: '#4A3525' }}
          >
            <BellRing className="h-3.5 w-3.5" style={{ color: '#F48FB1' }} />
            {sendingReminder ? 'Sending...' : 'Remind Inventory via Slack'}
          </button>
        </div>

        {inventoryItems.length === 0 ? (
          <p className="py-6 text-center text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
            No inventory SKUs mapped to {season.name} {season.year} yet.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr
                  className="border-b text-[11px] font-extrabold uppercase tracking-wider"
                  style={{ borderColor: 'var(--line)', color: 'var(--brown-soft)' }}
                >
                  <th className="pb-2.5 pr-4">Done</th>
                  <th className="pb-2.5 pr-4">SKU / Check</th>
                  <th className="pb-2.5 pr-4">Target SKU</th>
                  <th className="pb-2.5 pr-4">Stock Level</th>
                  <th className="pb-2.5 pr-4">SKU Health</th>
                  <th className="pb-2.5 pr-4">Sell-Out Risk (PT)</th>
                  <th className="pb-2.5">Verified By</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--line)' }}>
                {inventoryItems.map((item) => (
                  <tr key={item.id} className="hover:bg-[#fff9fb]">
                    <td className="py-3 pr-4">
                      <input
                        type="checkbox"
                        aria-label={`Mark ${item.item_label} completed`}
                        checked={item.completed}
                        disabled={busyId === item.id}
                        onChange={() => toggleItem(item)}
                        className="h-4 w-4 cursor-pointer rounded accent-[#c94a6a]"
                      />
                    </td>
                    <td className="py-3 pr-4 font-bold" style={{ color: 'var(--brown)' }}>
                      {item.item_label}
                    </td>
                    <td className="py-3 pr-4 font-mono text-[11px]" style={{ color: 'var(--brown-soft)' }}>
                      {item.sku_or_target}
                    </td>
                    <td className="py-3 pr-4 font-extrabold tabular-nums" style={{ color: 'var(--brown)' }}>
                      {item.stock_level !== null ? item.stock_level.toLocaleString() : '—'}
                    </td>
                    <td className="py-3 pr-4">{healthBadge(item.sku_health)}</td>
                    <td className="py-3 pr-4 font-semibold" style={{ color: 'var(--brown)' }}>
                      {item.sellout_risk_date ? formatLasVegasPT(item.sellout_risk_date) : 'No risk'}
                    </td>
                    <td className="py-3">
                      {item.verified_by ? (
                        <span className="inline-flex items-center gap-1 font-bold text-[#227547]">
                          <CheckCircle2 className="h-3.5 w-3.5" /> {item.verified_by}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-bold text-[#9b702b]">
                          <AlertTriangle className="h-3.5 w-3.5" /> Pending
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 2. Web Launch Schedule & Operations */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="ksc-panel p-5">
          <div
            className="flex items-center justify-between border-b pb-3.5"
            style={{ borderColor: 'var(--line)' }}
          >
            <div className="flex items-center gap-2.5">
              <div className="rounded-xl bg-[#f4ebfd] p-2 text-[#6e3ea7]">
                <Globe className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-black" style={{ color: 'var(--brown)' }}>
                  Web Launch Schedule &amp; Flow Tag Timers
                </h3>
                <p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                  Exact banner live/takedown timings &amp; automated Shopify Flow sale-tag schedules.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {webItems.length === 0 ? (
              <p className="py-4 text-center text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                No web tasks configured for this season.
              </p>
            ) : (
              webItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-3 rounded-xl border p-3.5"
                  style={{ borderColor: 'var(--line)', background: 'var(--card)' }}
                >
                  <input
                    type="checkbox"
                    aria-label={`Mark ${item.item_label} completed`}
                    checked={item.completed}
                    disabled={busyId === item.id}
                    onChange={() => toggleItem(item)}
                    className="mt-0.5 h-4 w-4 cursor-pointer rounded accent-[#c94a6a]"
                  />
                  <div className="flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-extrabold" style={{ color: 'var(--brown)' }}>
                        {item.item_label}
                      </p>
                      {healthBadge(item.sku_health)}
                    </div>
                    <p className="font-mono text-[11px]" style={{ color: 'var(--brown-soft)' }}>
                      {item.sku_or_target}
                    </p>
                    <div
                      className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px]"
                      style={{ color: 'var(--brown-soft)' }}
                    >
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-[#227547]" />
                        <strong>Go Live:</strong> {formatLasVegasPT(item.go_live_at_pt)}
                      </span>
                      {item.takedown_at_pt && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3 text-[#b05260]" />
                          <strong>Takedown:</strong> {formatLasVegasPT(item.takedown_at_pt)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="ksc-panel p-5">
          <div
            className="flex items-center justify-between border-b pb-3.5"
            style={{ borderColor: 'var(--line)' }}
          >
            <div className="flex items-center gap-2.5">
              <div className="rounded-xl bg-[#ebfbf3] p-2 text-[#227547]">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-black" style={{ color: 'var(--brown)' }}>
                  Operations &amp; Live-Theme Verification
                </h3>
                <p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                  SMS credit pre-funding, 2 AM PT incognito site checks, and Bold prepaid safeguards.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {opsItems.length === 0 ? (
              <p className="py-4 text-center text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                No operations tasks configured for this season.
              </p>
            ) : (
              opsItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-3 rounded-xl border p-3.5"
                  style={{ borderColor: 'var(--line)', background: 'var(--card)' }}
                >
                  <input
                    type="checkbox"
                    aria-label={`Mark ${item.item_label} completed`}
                    checked={item.completed}
                    disabled={busyId === item.id}
                    onChange={() => toggleItem(item)}
                    className="mt-0.5 h-4 w-4 cursor-pointer rounded accent-[#c94a6a]"
                  />
                  <div className="flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-extrabold" style={{ color: 'var(--brown)' }}>
                        {item.item_label}
                      </p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          item.completed
                            ? 'bg-[#ebfbf3] text-[#227547]'
                            : 'bg-[#fff1d4] text-[#9b702b]'
                        }`}
                      >
                        {item.completed ? 'Verified' : 'Pending'}
                      </span>
                    </div>
                    <p className="font-mono text-[11px]" style={{ color: 'var(--brown-soft)' }}>
                      {item.sku_or_target}
                    </p>
                    {item.go_live_at_pt && (
                      <p className="text-[11px]" style={{ color: 'var(--brown-soft)' }}>
                        <strong>Check Time:</strong> {formatLasVegasPT(item.go_live_at_pt)}
                      </p>
                    )}
                    {item.verified_by && (
                      <p className="text-[11px] font-bold text-[#227547]">
                        Confirmed by: {item.verified_by}
                      </p>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
