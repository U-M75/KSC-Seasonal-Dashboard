'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Globe,
  Package,
  Plus,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Season, SeasonTeamChecklist, StoreScope } from '@/lib/types';
import { formatCurrency, formatLasVegasPT } from '@/lib/timezone';
import { AuthenticatedSeasonalUser, canPerform } from '@/lib/permissions';
import {
  isProposedLunarSeason,
  LUNAR_DRAFT_TASK_TITLE,
  normalizeLunarDraftChecklist,
} from '@/lib/season-rules';

interface TeamsTabProps {
  season: Season;
  checklists: SeasonTeamChecklist[];
  user: AuthenticatedSeasonalUser;
  onRefreshData: () => Promise<void>;
}

interface ShopifyProductOption {
  id: string;
  productId: string;
  productTitle: string;
  variantTitle: string;
  sku: string;
  price: number | null;
  inventoryQuantity: number | null;
  status: string;
}

type TargetStatus = 'active' | 'no_change';

export default function TeamsTab({ season, checklists, user, onRefreshData }: TeamsTabProps) {
  const canEditPlan = canPerform(user, 'edit_guardrails');
  const canSendSlack = canPerform(user, 'send_slack_alerts');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sendingReminder, setSendingReminder] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ text: string; isError?: boolean } | null>(null);

  const [showTaskModal, setShowTaskModal] = useState(false);
  const [taskTeam, setTaskTeam] = useState<'inventory' | 'web' | 'operations'>('inventory');
  const [taskTitle, setTaskTitle] = useState('');
  const [targetStatus, setTargetStatus] = useState<TargetStatus>('active');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [manualSku, setManualSku] = useState('');
  const [currentPrice, setCurrentPrice] = useState('');
  const [requestedPrice, setRequestedPrice] = useState('');
  const [stockLevel, setStockLevel] = useState('');
  const [comments, setComments] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [productReloadKey, setProductReloadKey] = useState(0);
  const [variantSearch, setVariantSearch] = useState('');
  const [products, setProducts] = useState<ShopifyProductOption[]>([]);
  const [productOptions, setProductOptions] = useState<Array<{ id: string; title: string; status: string }>>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [productsLoading, setProductsLoading] = useState(false);
  const [variantsLoading, setVariantsLoading] = useState(false);
  const [productNotice, setProductNotice] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const storeScope = season.store_scope;
  const seasonItems = useMemo(
    () => checklists
      .filter((item) => item.season_id === season.id)
      .map((item) => normalizeLunarDraftChecklist(item, season)),
    [checklists, season]
  );
  const inventoryItems = seasonItems.filter((item) => item.team === 'inventory');
  const webItems = seasonItems.filter((item) => item.team === 'web');
  const opsItems = seasonItems.filter((item) => item.team === 'operations');

  const filteredProducts = useMemo(() => {
    const query = variantSearch.trim().toLowerCase();
    if (!query) return products;
    return products.filter((product) =>
      `${product.variantTitle} ${product.sku} ${product.productTitle}`.toLowerCase().includes(query)
    );
  }, [products, variantSearch]);
  const selectedProductInfo = useMemo(
    () => productOptions.find((product) => product.id === selectedProductId) || null,
    [productOptions, selectedProductId]
  );

  const selectedProduct = useMemo(
    () => products.find((product) => product.id === selectedVariantId) || null,
    [products, selectedVariantId]
  );

  useEffect(() => {
    if (!showTaskModal) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setProductsLoading(true);
      setProductNotice('');
      try {
        const res = await fetch(
          `/api/shopify/products?storeScope=${encodeURIComponent(storeScope)}&seasonId=${encodeURIComponent(season.id)}&search=${encodeURIComponent(productSearch.trim())}`,
          { cache: 'no-store', signal: controller.signal }
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Could not load Shopify products.');
        setProductOptions(Array.isArray(json.productOptions) ? json.productOptions : []);
        setProductNotice(
          [
            json.versionWarning,
            json.paginationWarning,
            json.message,
            json.mode === 'live' || json.mode === 'live-partial'
              ? `Loaded ${json.totalProducts || 0} product(s) from ${storeScope}. Select one to load its variants.`
              : '',
            (json.mode === 'live' || json.mode === 'live-partial') && !json.totalProducts
              ? 'No products matched. Try another title or use Find SKU in Shopify below.'
              : '',
          ].filter(Boolean).join(' ')
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        setProductOptions([]);
        setProductNotice(error instanceof Error ? error.message : 'Could not load Shopify products.');
      } finally {
        if (!controller.signal.aborted) setProductsLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showTaskModal, storeScope, season.id, productSearch, productReloadKey]);

  useEffect(() => {
    if (!showTaskModal || !selectedProductId) {
      setProducts([]);
      return;
    }
    const controller = new AbortController();
    setVariantsLoading(true);
    fetch(
      `/api/shopify/products?storeScope=${encodeURIComponent(storeScope)}&seasonId=${encodeURIComponent(season.id)}&productId=${encodeURIComponent(selectedProductId)}`,
      { cache: 'no-store', signal: controller.signal }
    )
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Could not load Shopify variants.');
        if (controller.signal.aborted) return;
        const variants = Array.isArray(json.variants) ? json.variants : Array.isArray(json.products) ? json.products : [];
        setProducts(variants);
        setProductNotice(
          [json.versionWarning, json.inventoryWarning, json.paginationWarning,
            `Loaded ${variants.length} variant(s) from ${storeScope}.`]
            .filter(Boolean)
            .join(' ')
        );
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setProducts([]);
        setProductNotice(error instanceof Error ? error.message : 'Could not load Shopify variants.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setVariantsLoading(false);
      });
    return () => controller.abort();
  }, [showTaskModal, selectedProductId, storeScope, season.id]);

  function openTaskModal(team: 'inventory' | 'web' | 'operations' = 'inventory') {
    if (!canEditPlan) {
      setStatusBanner({ text: 'Your account has read-only team planning access.', isError: true });
      return;
    }
    setTaskTeam(team);
    setTargetStatus(team === 'inventory' ? 'active' : 'no_change');
    setTaskTitle('');
    setProductOptions([]);
    setProducts([]);
    setSelectedProductId('');
    setSelectedVariantId('');
    setManualSku('');
    setVariantSearch('');
    setCurrentPrice('');
    setRequestedPrice('');
    setStockLevel('');
    setComments('');
    setProductSearch('');
    setProductReloadKey(0);
    setVariantSearch('');
    setProductNotice('');
    setFormError('');
    setStatusBanner(null);
    setShowTaskModal(true);
  }

  function handleTeamChange(team: 'inventory' | 'web' | 'operations') {
    setTaskTeam(team);
    setTargetStatus(team === 'inventory' ? 'active' : 'no_change');
  }

  function handleProductSelect(productId: string) {
    setSelectedProductId(productId);
    setSelectedVariantId('');
    setProducts([]);
    setManualSku('');
    setCurrentPrice('');
    setStockLevel('');
    const product = productOptions.find((item) => item.id === productId);
    if (product && !taskTitle.trim()) setTaskTitle(product.title);
    setFormError('');
  }

  function lookupManualSku() {
    const sku = manualSku.trim();
    if (!sku) {
      setProductNotice('Enter a SKU first, then choose Find SKU in Shopify.');
      return;
    }
    setSelectedProductId('');
    setSelectedVariantId('');
    setProducts([]);
    setProductSearch(/^sku:/i.test(sku) ? sku : `sku:${sku}`);
    setProductReloadKey((value) => value + 1);
  }

  function handleVariantSelect(variantId: string) {
    setSelectedVariantId(variantId);
    const product = products.find((item) => item.id === variantId);
    if (!product) return;
    setManualSku(product.sku);
    setCurrentPrice(product.price !== null ? String(product.price) : '');
    setStockLevel(product.inventoryQuantity !== null ? String(product.inventoryQuantity) : '');
    if (!taskTitle.trim()) setTaskTitle(product.productTitle);
    setFormError('');
  }

  async function toggleItem(item: SeasonTeamChecklist) {
    if (!canEditPlan) return;
    setBusyId(item.id);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/checklists', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          store_scope: storeScope,
          completed: !item.completed,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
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

  async function createTeamTask(event: React.FormEvent) {
    event.preventDefault();
    if (!canEditPlan) {
      setFormError('Your account has read-only team planning access.');
      return;
    }
    if (submitting) return;
    setFormError('');
    const sku = (selectedProduct?.sku || manualSku).trim();
    if (!taskTitle.trim()) {
      setFormError('Task title is required.');
      return;
    }
    if ((taskTeam === 'inventory' || taskTeam === 'web') && !sku) {
      setFormError('Select a Shopify variant or enter a SKU manually for Inventory/Web tasks.');
      return;
    }
    if (requestedPrice && (!Number.isFinite(Number(requestedPrice)) || Number(requestedPrice) < 0)) {
      setFormError('Requested price must be a valid non-negative number.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/checklists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          season_id: season.id,
          store_scope: storeScope,
          team: taskTeam,
          item_label: taskTitle.trim(),
          sku_or_target: sku,
          target_status: targetStatus,
          current_price: currentPrice === '' ? null : Number(currentPrice),
          requested_price: requestedPrice === '' ? null : Number(requestedPrice),
          stock_level: stockLevel === '' ? null : Number(stockLevel),
          comments: comments.trim(),
          product_id: selectedProduct?.productId || selectedProductId || null,
          variant_id: selectedProduct?.id || null,
          product_title: selectedProduct?.productTitle || selectedProductInfo?.title || null,
          variant_title: selectedProduct?.variantTitle || null,
          go_live_at_pt: season.start_at_pt,
          takedown_at_pt: season.end_at_pt,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(json.error || 'Could not create team task.');
        return;
      }
      setShowTaskModal(false);
      setStatusBanner({
        text: `Task created for ${storeScope}. It is saved as a team instruction; Shopify status and price were NOT changed automatically.`,
      });
      await onRefreshData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create team task.');
    } finally {
      setSubmitting(false);
    }
  }

  async function sendTeamReminder(teamName: string) {
    if (!canSendSlack) {
      setStatusBanner({ text: 'Your account lacks send_slack_alerts permission.', isError: true });
      return;
    }
    setSendingReminder(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/slack/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'team_checklist_reminder',
          seasonId: season.id,
          team: teamName.toLowerCase(),
          storeScope,
          title: `${season.name} ${season.year} — ${teamName} Readiness Reminder`,
          actor: 'Seasonal Dashboard',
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
        return <span className="rounded-full bg-[#ebfbf3] px-2.5 py-0.5 text-[11px] font-extrabold text-[#227547]">Healthy</span>;
      case 'low_stock':
        return <span className="rounded-full bg-[#fff1d4] px-2.5 py-0.5 text-[11px] font-extrabold text-[#9b702b]">Low Stock Risk</span>;
      case 'missing_media':
        return <span className="rounded-full bg-[#feecee] px-2.5 py-0.5 text-[11px] font-extrabold text-[#b05260]">Missing Photo / Tag</span>;
      default:
        return <span className="rounded-full bg-[#feecee] px-2.5 py-0.5 text-[11px] font-extrabold text-[#b05260]">Action Needed</span>;
    }
  }

  function targetBadge(status?: string | null) {
    if (status === 'active') {
      return <span className="rounded-full bg-[#ebfbf3] px-2 py-0.5 text-[10px] font-black uppercase text-[#227547]">Plan: Keep Active</span>;
    }
    if (status === 'draft') {
      return <span className="rounded-full bg-[#fff0f2] px-2 py-0.5 text-[10px] font-black uppercase text-[#b05260]">Legacy Draft — Review</span>;
    }
    return <span className="rounded-full bg-[#eaf7fa] px-2 py-0.5 text-[10px] font-black uppercase text-[#0284c7]">No Status Change</span>;
  }

  function sourceBadge(item: SeasonTeamChecklist) {
    if (isProposedLunarSeason(season) && item.item_label === LUNAR_DRAFT_TASK_TITLE) {
      return <span className="rounded-full bg-[#fff1d4] px-2 py-0.5 text-[10px] font-extrabold text-[#805c20]">Draft placeholder · not live</span>;
    }
    if (item.product_id && item.variant_id) {
      return <span className="rounded-full bg-[#eaf7fa] px-2 py-0.5 text-[10px] font-extrabold text-[#27677a]">Shopify lookup · task saved manually</span>;
    }
    return <span className="rounded-full bg-[#f3f4f6] px-2 py-0.5 text-[10px] font-extrabold text-[#6B625D]">Saved entry · not live synced</span>;
  }

  function priceLabel(item: SeasonTeamChecklist) {
    if (item.current_price === null || item.current_price === undefined) {
      return item.requested_price !== null && item.requested_price !== undefined
        ? `New: ${formatCurrency(item.requested_price)}`
        : '—';
    }
    return `${formatCurrency(item.current_price)}${
      item.requested_price !== null && item.requested_price !== undefined
        ? ` → ${formatCurrency(item.requested_price)}`
        : ''
    }`;
  }

  function TaskDetails({ item }: { item: SeasonTeamChecklist }) {
    return (
      <div className="mt-1.5 space-y-1 text-[11px]" style={{ color: 'var(--brown-soft)' }}>
        <div className="flex flex-wrap items-center gap-1.5">
          {targetBadge(item.target_status)}
          {sourceBadge(item)}
          {item.task_type && <span className="font-bold capitalize">{item.task_type.replace(/_/g, ' ')}</span>}
        </div>
        {(item.current_price !== null && item.current_price !== undefined) ||
        (item.requested_price !== null && item.requested_price !== undefined) ? (
          <p><strong>Price:</strong> {priceLabel(item)}</p>
        ) : null}
        {item.comments && <p className="max-w-xl whitespace-pre-wrap"><strong>Comments:</strong> {item.comments}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="ksc-panel flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <p className="m-0 max-w-3xl text-xs font-medium" style={{ color: '#6B625D' }}>
          <strong style={{ color: '#4A3525' }}>Year-round Inventory Plan:</strong> keep products Active and manage them by stock count—never draft them. Tasks save instructions only; nothing auto-edits Shopify status, price or inventory.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-xl border px-3.5 py-1.5 text-xs font-bold" style={{ background: '#FDEEF4', borderColor: '#F3E8EC', color: '#4A3525' }}>
            Website: {storeScope}
          </span>
          <button type="button" disabled={!canEditPlan} onClick={() => openTaskModal('inventory')} className="ksc-btn-pink inline-flex items-center gap-1.5 text-xs">
            <Plus className="h-4 w-4" /> Create SKU / Web Task
          </button>
        </div>
      </div>

      {statusBanner && (
        <div role={statusBanner.isError ? 'alert' : 'status'} className="rounded-xl border px-4 py-2.5 text-xs font-bold" style={{ background: statusBanner.isError ? '#fff0f2' : '#ebfbf3', borderColor: statusBanner.isError ? '#f0cbd2' : '#bdebd0', color: statusBanner.isError ? 'var(--red)' : '#227547' }}>
          {statusBanner.text}
        </div>
      )}

      <section className="ksc-panel p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4" style={{ borderColor: '#F3E8EC' }}>
          <div className="flex items-center gap-3">
            <div className="rounded-xl p-2" style={{ background: '#FDEEF4', color: '#F48FB1' }}><Package className="h-5 w-5" /></div>
            <div>
              <h3 className="text-sm font-extrabold" style={{ color: '#4A3525' }}>Inventory Readiness &amp; SKU Plans</h3>
              <p className="text-xs font-medium" style={{ color: '#6B625D' }}>Select each {storeScope} product variant, keep it Active year-round, and record stock or price comments.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!canEditPlan} onClick={() => openTaskModal('inventory')} className="inline-flex items-center gap-1.5 rounded-xl border bg-white px-3.5 py-2 text-xs font-bold" style={{ borderColor: '#F3E8EC', color: '#4A3525' }}><Plus className="h-3.5 w-3.5" /> New SKU Task</button>
            <button type="button" disabled={sendingReminder || !canSendSlack} onClick={() => sendTeamReminder('Inventory')} className="inline-flex items-center gap-1.5 rounded-xl border bg-white px-3.5 py-2 text-xs font-bold disabled:opacity-60" style={{ borderColor: '#F3E8EC', color: '#4A3525' }}><BellRing className="h-3.5 w-3.5" style={{ color: '#F48FB1' }} />{sendingReminder ? 'Sending...' : 'Remind Inventory via Slack'}</button>
          </div>
        </div>

        {inventoryItems.length === 0 ? (
          <p className="py-6 text-center text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>No inventory SKUs mapped to {season.name} {season.year} yet. Create the first SKU task above.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[1080px] text-left text-xs">
              <thead><tr className="border-b text-[11px] font-extrabold uppercase tracking-wider" style={{ borderColor: 'var(--line)', color: 'var(--brown-soft)' }}>
                <th className="pb-2.5 pr-4">Done</th><th className="pb-2.5 pr-4">Task / Comments</th><th className="pb-2.5 pr-4">SKU / Product</th><th className="pb-2.5 pr-4">Plan</th><th className="pb-2.5 pr-4">Stock / Sell-Out</th><th className="pb-2.5 pr-4">Price</th><th className="pb-2.5 pr-4">Health</th><th className="pb-2.5">Verified By</th>
              </tr></thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--line)' }}>
                {inventoryItems.map((item) => (
                  <tr key={item.id} className="align-top hover:bg-[#fff9fb]">
                    <td className="py-3 pr-4"><input type="checkbox" aria-label={`Mark ${item.item_label} completed`} checked={item.completed} disabled={busyId === item.id || !canEditPlan} onChange={() => toggleItem(item)} className="h-4 w-4 cursor-pointer rounded accent-[#c94a6a]" /></td>
                    <td className="max-w-[280px] py-3 pr-4"><p className="font-bold" style={{ color: 'var(--brown)' }}>{item.item_label}</p><TaskDetails item={item} /></td>
                    <td className="py-3 pr-4"><p className="font-mono text-[11px] font-bold" style={{ color: 'var(--brown-soft)' }}>{item.sku_or_target || '—'}</p>{item.product_title && <p className="mt-1 max-w-[220px] text-[11px]" style={{ color: 'var(--brown-soft)' }}>{item.product_title}{item.variant_title ? ` — ${item.variant_title}` : ''}</p>}</td>
                    <td className="py-3 pr-4">{targetBadge(item.target_status)}</td>
                    <td className="py-3 pr-4"><p className="font-extrabold tabular-nums" style={{ color: 'var(--brown)' }}>{item.stock_level !== null && item.stock_level !== undefined ? item.stock_level.toLocaleString() : '—'}</p><p className="mt-1 text-[10px]" style={{ color: 'var(--brown-soft)' }}>{item.sellout_risk_date ? formatLasVegasPT(item.sellout_risk_date) : 'No sell-out date'}</p></td>
                    <td className="py-3 pr-4 font-bold" style={{ color: 'var(--brown)' }}>{priceLabel(item)}</td>
                    <td className="py-3 pr-4">{healthBadge(item.sku_health)}</td>
                    <td className="py-3">{item.verified_by ? <span className="inline-flex items-center gap-1 font-bold text-[#227547]"><CheckCircle2 className="h-3.5 w-3.5" />{item.verified_by}</span> : <span className="inline-flex items-center gap-1 font-bold text-[#9b702b]"><AlertTriangle className="h-3.5 w-3.5" />Pending</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="ksc-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3.5" style={{ borderColor: 'var(--line)' }}>
            <div className="flex items-center gap-2.5"><div className="rounded-xl bg-[#f4ebfd] p-2 text-[#6e3ea7]"><Globe className="h-5 w-5" /></div><div><h3 className="text-sm font-black" style={{ color: 'var(--brown)' }}>Web Launch Schedule &amp; Flow Tag Timers</h3><p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>Banner timings, SKU wiring, prices and web comments.</p></div></div>
            <button type="button" onClick={() => openTaskModal('web')} className="inline-flex items-center gap-1 rounded-lg border bg-white px-2.5 py-1.5 text-[11px] font-bold" style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}><Plus className="h-3 w-3" /> Web Task</button>
          </div>
          <div className="mt-4 space-y-3">
            {webItems.length === 0 ? <p className="py-4 text-center text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>No web tasks configured for this season.</p> : webItems.map((item) => (
              <div key={item.id} className="flex items-start gap-3 rounded-xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
                <input type="checkbox" aria-label={`Mark ${item.item_label} completed`} checked={item.completed} disabled={busyId === item.id || !canEditPlan} onChange={() => toggleItem(item)} className="mt-0.5 h-4 w-4 cursor-pointer rounded accent-[#c94a6a]" />
                <div className="flex-1 space-y-1"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-extrabold" style={{ color: 'var(--brown)' }}>{item.item_label}</p>{healthBadge(item.sku_health)}</div><p className="font-mono text-[11px]" style={{ color: 'var(--brown-soft)' }}>{item.sku_or_target || '—'}</p><TaskDetails item={item} /><div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px]" style={{ color: 'var(--brown-soft)' }}><span className="inline-flex items-center gap-1"><Clock className="h-3 w-3 text-[#227547]" /><strong>Go Live:</strong> {formatLasVegasPT(item.go_live_at_pt)}</span>{item.takedown_at_pt && <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3 text-[#b05260]" /><strong>Takedown:</strong> {formatLasVegasPT(item.takedown_at_pt)}</span>}</div></div>
              </div>
            ))}
          </div>
        </section>

        <section className="ksc-panel p-5">
          <div className="flex items-center justify-between border-b pb-3.5" style={{ borderColor: 'var(--line)' }}><div className="flex items-center gap-2.5"><div className="rounded-xl bg-[#ebfbf3] p-2 text-[#227547]"><ShieldCheck className="h-5 w-5" /></div><div><h3 className="text-sm font-black" style={{ color: 'var(--brown)' }}>Operations &amp; Live-Theme Verification</h3><p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>Launch checks, live-theme verification and operational notes.</p></div></div></div>
          <div className="mt-4 space-y-3">
            {opsItems.length === 0 ? <p className="py-4 text-center text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>No operations tasks configured for this season.</p> : opsItems.map((item) => (
              <div key={item.id} className="flex items-start gap-3 rounded-xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
                <input type="checkbox" aria-label={`Mark ${item.item_label} completed`} checked={item.completed} disabled={busyId === item.id || !canEditPlan} onChange={() => toggleItem(item)} className="mt-0.5 h-4 w-4 cursor-pointer rounded accent-[#c94a6a]" />
                <div className="flex-1 space-y-1"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-extrabold" style={{ color: 'var(--brown)' }}>{item.item_label}</p><span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${item.completed ? 'bg-[#ebfbf3] text-[#227547]' : 'bg-[#fff1d4] text-[#9b702b]'}`}>{item.completed ? 'Verified' : 'Pending'}</span></div><p className="font-mono text-[11px]" style={{ color: 'var(--brown-soft)' }}>{item.sku_or_target || '—'}</p><TaskDetails item={item} />{item.go_live_at_pt && <p className="text-[11px]" style={{ color: 'var(--brown-soft)' }}><strong>Check Time:</strong> {formatLasVegasPT(item.go_live_at_pt)}</p>}{item.verified_by && <p className="text-[11px] font-bold text-[#227547]">Confirmed by: {item.verified_by}</p>}</div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {showTaskModal && (
        <div role="dialog" aria-modal="true" aria-labelledby="sku-task-title" className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm" style={{ background: 'rgba(45,27,34,.56)' }} onClick={() => !submitting && setShowTaskModal(false)}>
          <form onSubmit={createTeamTask} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border bg-white p-6 shadow-2xl" style={{ borderColor: 'var(--line)' }} onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 border-b pb-3" style={{ borderColor: 'var(--line)' }}>
              <div><h3 id="sku-task-title" className="text-base font-black" style={{ color: 'var(--brown)' }}>Create Inventory / Web Task</h3><p className="mt-1 text-xs" style={{ color: 'var(--brown-soft)' }}>{season.name} {season.year} • Website: <strong>{storeScope}</strong></p></div>
              <button type="button" aria-label="Close task modal" onClick={() => setShowTaskModal(false)} disabled={submitting} className="rounded-full p-1.5" style={{ background: 'var(--pink-soft)', color: 'var(--brown)' }}><X className="h-4 w-4" /></button>
            </div>

            <p className="mt-3 rounded-xl bg-[#eaf7fa] px-3 py-2 text-[11px] font-semibold text-[#27677a]">To work on another website, close this form and switch KSC / Jellyland / TKC using the top store switcher. This form always saves to the shown website.</p>

            {formError && <div role="alert" className="mt-3 rounded-xl border border-[#f8d0d6] bg-[#feecee] px-3 py-2 text-xs font-bold text-[#b05260]">{formError}</div>}

            <div className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div><label htmlFor="task-team" className="block font-extrabold" style={{ color: 'var(--brown)' }}>Assign To</label><select id="task-team" value={taskTeam} onChange={(event) => handleTeamChange(event.target.value as typeof taskTeam)} className="ua-text-input mt-1"><option value="inventory">Inventory Team</option><option value="web">Web Team</option><option value="operations">Operations</option></select></div>
              <div><label htmlFor="task-status" className="block font-extrabold" style={{ color: 'var(--brown)' }}>Product Status Plan</label><select id="task-status" value={targetStatus} onChange={(event) => setTargetStatus(event.target.value as TargetStatus)} className="ua-text-input mt-1"><option value="active">Keep Active year-round (plan only)</option><option value="no_change">No status change</option></select></div>
            </div>

            <div className="mt-3 text-xs"><label htmlFor="task-name" className="block font-extrabold" style={{ color: 'var(--brown)' }}>Task Title *</label><input id="task-name" value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} placeholder="e.g. Lunar Year Cloud Slime — Live + price review" className="ua-text-input mt-1" /></div>

            <div className="mt-4 rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="product-picker" className="text-xs font-extrabold" style={{ color: 'var(--brown)' }}>1. Search &amp; Select Shopify Product</label>
                {(productsLoading || variantsLoading) && <span className="text-[11px] font-bold text-[#0284c7]">{productsLoading ? 'Loading products…' : 'Loading variants…'}</span>}
              </div>
              <div className="relative mt-2">
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: 'var(--brown-soft)' }} />
                <input
                  aria-label="Search Shopify products"
                  value={productSearch}
                  onChange={(event) => {
                    setProductSearch(event.target.value);
                    setManualSku('');
                    setSelectedProductId('');
                    setSelectedVariantId('');
                    setProducts([]);
                  }}
                  placeholder="Product title, or Shopify syntax such as sku:ABC123…"
                  className="ua-text-input"
                  style={{ paddingLeft: '2.5rem' }}
                />
              </div>
              <select id="product-picker" value={selectedProductId} onChange={(event) => handleProductSelect(event.target.value)} disabled={productsLoading || productOptions.length === 0} className="ua-text-input mt-2">
                <option value="">{productsLoading ? 'Loading Shopify products…' : productOptions.length ? 'Select a product…' : 'No products loaded — use manual SKU below'}</option>
                {productOptions.map((product) => <option key={product.id} value={product.id}>{product.title} [{product.status}]</option>)}
              </select>

              <label htmlFor="variant-search" className="mt-3 block text-xs font-extrabold" style={{ color: 'var(--brown)' }}>2. Search & Select Product Variant / SKU</label>
              <input id="variant-search" value={variantSearch} onChange={(event) => setVariantSearch(event.target.value)} placeholder="Filter all loaded variants by SKU, variant, or product…" className="ua-text-input mt-2" disabled={variantsLoading || products.length === 0} />
              {selectedProductId && !variantsLoading && <p className="mt-1 text-[11px] font-semibold" style={{ color: 'var(--brown-soft)' }}>Showing {filteredProducts.length} of {products.length} loaded variants; no display cap.</p>}
              <select id="variant-picker" value={selectedVariantId} onChange={(event) => handleVariantSelect(event.target.value)} disabled={variantsLoading || !selectedProductId || filteredProducts.length === 0} className="ua-text-input mt-2">
                <option value="">{variantsLoading ? 'Loading Shopify variants…' : !selectedProductId ? 'Select a product first…' : filteredProducts.length ? 'Select a variant…' : 'No variants loaded — use manual SKU below'}</option>
                {filteredProducts.map((product) => <option key={product.id} value={product.id}>{product.variantTitle} — {product.sku || 'NO SKU'}{product.price !== null ? ` — $${product.price}` : ''}{product.inventoryQuantity !== null ? ` — stock ${product.inventoryQuantity}` : ''}</option>)}
              </select>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input
                  aria-label="Manual SKU"
                  value={manualSku}
                  onChange={(event) => {
                    setManualSku(event.target.value);
                    setSelectedVariantId('');
                    // Manual entry must not inherit a previously selected product identity.
                    setSelectedProductId('');
                    setProducts([]);
                    setCurrentPrice('');
                    setStockLevel('');
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      lookupManualSku();
                    }
                  }}
                  placeholder="Enter SKU manually or find it in Shopify"
                  className="ua-text-input min-w-0 flex-1 font-mono"
                />
                <button
                  type="button"
                  onClick={lookupManualSku}
                  disabled={productsLoading || !manualSku.trim()}
                  className="shrink-0 rounded-lg border bg-white px-3 py-2 text-[11px] font-extrabold disabled:opacity-50"
                  style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                >
                  Find SKU in Shopify
                </button>
              </div>
              {productNotice && <p className="mt-2 text-[11px] font-semibold" style={{ color: 'var(--brown-soft)' }}>{productNotice}</p>}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
              <div><label htmlFor="current-price" className="block font-extrabold" style={{ color: 'var(--brown)' }}>Current Price ($)</label><input id="current-price" type="number" min="0" step="0.01" value={currentPrice} onChange={(event) => setCurrentPrice(event.target.value)} className="ua-text-input mt-1" /></div>
              <div><label htmlFor="requested-price" className="block font-extrabold" style={{ color: 'var(--brown)' }}>Requested Price ($)</label><input id="requested-price" type="number" min="0" step="0.01" value={requestedPrice} onChange={(event) => setRequestedPrice(event.target.value)} placeholder="Optional" className="ua-text-input mt-1" /></div>
              <div><label htmlFor="task-stock" className="block font-extrabold" style={{ color: 'var(--brown)' }}>Stock Level</label><input id="task-stock" type="number" min="0" step="1" value={stockLevel} onChange={(event) => setStockLevel(event.target.value)} placeholder="Optional" className="ua-text-input mt-1" /></div>
            </div>

            <div className="mt-3 text-xs"><label htmlFor="task-comments" className="block font-extrabold" style={{ color: 'var(--brown)' }}>Comments / Instructions</label><textarea id="task-comments" rows={3} value={comments} onChange={(event) => setComments(event.target.value)} placeholder="Price-change reason, stock notes, collection/banner wiring, exclusions, or other team instructions…" className="mt-1 w-full rounded-xl border px-3 py-2 text-xs outline-none" style={{ borderColor: 'var(--line)', color: 'var(--brown)' }} /></div>

            <p className="mt-3 rounded-xl bg-[#fff8e6] px-3 py-2 text-[11px] font-bold text-[#805c20]">Planning only: submitting saves this task in Seasonal Dashboard. It does NOT change Shopify product status, inventory, or price.</p>

            <div className="mt-4 flex justify-end gap-2 text-xs"><button type="button" onClick={() => setShowTaskModal(false)} disabled={submitting} className="rounded-xl border bg-white px-4 py-2 font-extrabold" style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}>Cancel</button><button type="submit" disabled={submitting || !canEditPlan} className="ksc-btn-pink">{submitting ? 'Creating…' : 'Create Team Task'}</button></div>
          </form>
        </div>
      )}
    </div>
  );
}
