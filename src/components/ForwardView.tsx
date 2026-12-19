'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  Monitor,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import {
  AssetType,
  Season,
  SeasonAssetTask,
  SeasonDiscountCode,
  SeasonGuardrailCheck,
  StoreScope,
} from '@/lib/types';
import { formatCurrency, formatLasVegasDateKey, formatLasVegasDateOnly, formatLasVegasPT, lasVegasLocalToUtcIso, describeEndMismatch, getSeasonWindowEndExclusiveMs } from '@/lib/timezone';
import { isProposedLunarSeason, PROPOSED_LUNAR_MESSAGE } from '@/lib/season-rules';
import { AuthenticatedSeasonalUser, canPerform } from '@/lib/permissions';

interface ForwardViewProps {
  season: Season;
  assets: SeasonAssetTask[];
  guardrails: SeasonGuardrailCheck[];
  discountCodes: SeasonDiscountCode[];
  storeScope: StoreScope;
  user: AuthenticatedSeasonalUser;
  onRefreshData: () => Promise<void>;
}

const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  desktop_banner: 'Desktop Banner',
  mobile_banner: 'Mobile Banner',
  teaser_banner: 'Teaser / Coming Soon',
  exit_popup: 'Exit-Intent Popup',
  email: 'Email Campaign',
  sms_static: 'SMS Static Image',
  social_post: 'Social Post',
  discount_code: 'Discount Code',
  discount_creation: 'Discount Creation Task',
  email_marketing: 'Email Marketing Task',
  reporting: 'Reporting Task',
  collection_setup: 'Collection Setup',
};

const TASK_TYPE_OWNERS: Partial<Record<AssetType, string>> = {
  email: 'Email Marketing',
  email_marketing: 'Email Marketing',
  reporting: 'Reporting Team',
  discount_code: 'Ecommerce Team',
  discount_creation: 'Ecommerce Team',
};

function toPtDateTimeLocal(value: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

const GUARDRAIL_LABELS: Record<string, string> = {
  discount_end_time: 'Discount End-Time Sync (PT)',
  discount_exclusions: 'Discount Exclusions & $59+ Rule',
  sms_credit_balance: 'SMS Credit Balance & Country Gate',
  mobile_banner_wiring: 'Mobile Banner Theme Wiring',
  sku_active_not_draft: 'Year-round Active SKU Plan Verification',
  collection_sort_order: 'Collection Sort & Shortcuts',
};

export default function ForwardView({
  season,
  assets,
  guardrails,
  discountCodes,
  storeScope,
  user,
  onRefreshData,
}: ForwardViewProps) {
  const canEditPlan = canPerform(user, 'edit_guardrails');
  const canApproveAssets = canPerform(user, 'approve_assets');
  const canSendSlack = canPerform(user, 'send_slack_alerts');
  const proposedLunar = isProposedLunarSeason(season);
  const [previewAsset, setPreviewAsset] = useState<SeasonAssetTask | null>(null);
  const [uploadTarget, setUploadTarget] = useState<SeasonAssetTask | null>(null);
  const [uploadDesktopUrl, setUploadDesktopUrl] = useState('');
  const [uploadMobileUrl, setUploadMobileUrl] = useState('');
  const [uploadMobileVerified, setUploadMobileVerified] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);

  // Add asset form
  const [newAssetType, setNewAssetType] = useState<AssetType>('desktop_banner');
  const [newTitle, setNewTitle] = useState('');
  const [newOwner, setNewOwner] = useState('Design Team');
  const [newGoLiveLocal, setNewGoLiveLocal] = useState(() => toPtDateTimeLocal(season.start_at_pt));
  const [newTakedownLocal, setNewTakedownLocal] = useState(() => toPtDateTimeLocal(season.end_at_pt));
  const [newCopy, setNewCopy] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // SMS Credit Calculator state
  const [smsAudience, setSmsAudience] = useState(37100);
  const [smsAvailableCredits, setSmsAvailableCredits] = useState(
    season.slug === 'pink-friday' && season.year === 2026 ? 49 : 1200
  );
  const [smsMediaType, setSmsMediaType] = useState<'static' | 'gif'>('static');
  const [smsIncludeAustralia, setSmsIncludeAustralia] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mobileFileInputRef = useRef<HTMLInputElement | null>(null);

  // Escape key closes whichever modal is open
  useEffect(() => {
    if (!previewAsset && !uploadTarget && !showAddModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showAddModal) setShowAddModal(false);
        else if (uploadTarget) setUploadTarget(null);
        else if (previewAsset) setPreviewAsset(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewAsset, uploadTarget, showAddModal]);

  const seasonAssets = useMemo(
    () =>
      assets
        .filter((a) => a.season_id === season.id)
        .sort((a, b) => new Date(a.go_live_at_pt).getTime() - new Date(b.go_live_at_pt).getTime()),
    [assets, season.id]
  );

  const groupedByDate = useMemo(() => {
    const map = new Map<string, { label: string; items: SeasonAssetTask[] }>();
    for (const asset of seasonAssets) {
      const key = formatLasVegasDateKey(asset.go_live_at_pt);
      const label = formatLasVegasDateOnly(asset.go_live_at_pt);
      if (!map.has(key)) {
        map.set(key, { label, items: [] });
      }
      map.get(key)!.items.push(asset);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [seasonAssets]);

  // Discount end-time guardrail is intentionally hidden; end times are reviewed in Discount Code Validator.
  const seasonGuardrails = useMemo(
    () =>
      guardrails.filter((g) => g.season_id === season.id && g.check_type !== 'discount_end_time'),
    [guardrails, season.id]
  );

  const seasonDiscounts = useMemo(
    () => discountCodes.filter((d) => d.season_id === season.id),
    [discountCodes, season.id]
  );

  const costPerRecipient = smsMediaType === 'static' ? 0.02545 : 0.036;
  const estimatedSmsCost = Math.round(smsAudience * costPerRecipient * 100) / 100;
  const smsDeficit = Math.max(0, estimatedSmsCost - smsAvailableCredits);
  const smsBlocked = smsDeficit > 0 || smsIncludeAustralia || smsMediaType === 'gif';

  function handleLocalFileRead(
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: string) => void
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setter(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function submitAssetUpload() {
    if (!canEditPlan) {
      setUploadError('Your account has read-only planning access.');
      return;
    }
    if (!uploadTarget || isSubmitting) return;
    setUploadError(null);
    setNotice(null);
    if (!uploadMobileUrl.trim() && !uploadTarget.mobile_asset_file_url) {
      setUploadError('Choose mobile artwork before uploading.');
      return;
    }
    if (!uploadMobileVerified) {
      setUploadError('Confirm the fresh mobile-readable attestation before saving this version.');
      return;
    }
    setBusyId(uploadTarget.id);
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/assets', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: uploadTarget.id,
          storeScope,
          action: 'upload',
          asset_file_url:
            uploadDesktopUrl || uploadTarget.asset_file_url,
          mobile_asset_file_url:
            uploadMobileUrl || uploadTarget.mobile_asset_file_url,
          mobile_verified: uploadMobileVerified,
          version: (uploadTarget.version || 1) + 1,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUploadError(json.error || 'Failed to save uploaded artwork.');
        return;
      }
      setNotice({
        text: `Uploaded new artwork version for "${uploadTarget.title}". Ready for artwork review.`,
      });
      setUploadTarget(null);
      await onRefreshData();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      setBusyId(null);
      setIsSubmitting(false);
    }
  }

  async function handleApprovalAction(
    asset: SeasonAssetTask,
    action: 'approve' | 'request_changes' | 'verify_live'
  ) {
    if (!(action === 'verify_live' ? canEditPlan : canApproveAssets)) {
      setNotice({ text: 'Your account does not have permission for this artwork action.', isError: true });
      return;
    }
    if (proposedLunar && (action === 'approve' || action === 'verify_live')) {
      setNotice({ text: PROPOSED_LUNAR_MESSAGE, isError: true });
      return;
    }
    if (action === 'verify_live' && !window.confirm(
      `Attest that you personally checked "${asset.title}" v${asset.version || 1} LIVE in incognito desktop and mobile views, with no cutoff or code visibility issue?`
    )) return;
    setBusyId(asset.id);
    setNotice(null);
    try {
      const res = await fetch('/api/assets', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: asset.id,
          storeScope,
          action,
          live_attestation: action === 'verify_live' ? 'confirmed-incognito-desktop-mobile' : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ text: json.error || 'Failed to update asset status.', isError: true });
        return;
      }
      if (previewAsset?.id === asset.id && json.asset) {
        setPreviewAsset(json.asset);
      }
      let slackStatus = canSendSlack
        ? 'Slack notification was not sent; the asset update was saved.'
        : 'Slack notification skipped because this account lacks send_slack_alerts; the asset update was saved.';
      if (canSendSlack) {
        try {
          const slackRes = await fetch('/api/slack/notify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              eventType: action,
              seasonId: season.id,
              assetId: asset.id,
              storeScope,
            }),
          });
          const slackJson = await slackRes.json().catch(() => ({}));
          slackStatus = slackRes.ok
            ? 'Slack notification sent.'
            : `Slack notification failed${slackJson.error ? `: ${String(slackJson.error).slice(0, 240)}` : ''}; the asset update was saved.`;
        } catch {
          slackStatus = 'Slack notification could not be reached; the asset update was saved.';
        }
      }
      const actionMessage =
        action === 'verify_live'
          ? `Manual live-verification attestation recorded for "${asset.title}".`
          : action === 'approve'
          ? `Artwork approval recorded for "${asset.title}" by the signed-in session user.`
          : `Changes requested on "${asset.title}".`;
      setNotice({ text: `${actionMessage} ${slackStatus}` });
      await onRefreshData();
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Action failed. Please try again.',
        isError: true,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditPlan) {
      setCreateError('Your account has read-only planning access.');
      return;
    }
    if (isSubmitting) return;
    setCreateError(null);

    const trimmedTitle = newTitle.trim();
    if (!trimmedTitle) {
      setCreateError('Task Title is required.');
      return;
    }

    let goLiveIso: string;
    let takedownIso: string;
    try {
      goLiveIso = lasVegasLocalToUtcIso(newGoLiveLocal);
      takedownIso = lasVegasLocalToUtcIso(newTakedownLocal);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Invalid season date/time.');
      return;
    }
    if (new Date(takedownIso).getTime() < new Date(goLiveIso).getTime()) {
      setCreateError('Takedown timestamp must be on or after the Go Live timestamp (Las Vegas PT).');
      return;
    }

    setIsSubmitting(true);
    setNotice(null);
    try {
      const res = await fetch('/api/assets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          season_id: season.id,
          storeScope,
          asset_type: newAssetType,
          title: trimmedTitle,
          owner_name: newOwner.trim() || 'Design Team',
          due_at_pt: goLiveIso,
          go_live_at_pt: goLiveIso,
          takedown_at_pt: takedownIso,
          subject_or_copy: newCopy.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCreateError(json.error || 'Could not create season task.');
        return;
      }
      setShowAddModal(false);
      setNewTitle('');
      setNewCopy('');
      setNotice({ text: 'Added new task to the Single Source of Truth planner.' });
      await onRefreshData();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create season task.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function runGuardrailAudit() {
    if (!canEditPlan || proposedLunar) {
      setNotice({ text: proposedLunar ? PROPOSED_LUNAR_MESSAGE : 'Your account has read-only planning access.', isError: true });
      return;
    }
    setAuditing(true);
    setNotice(null);
    try {
      const res = await fetch('/api/guardrails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seasonId: season.id, storeScope }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ text: json.error || 'Guardrail audit failed.', isError: true });
        return;
      }
      setNotice({
        text: 'Saved-record guardrail audit completed. No external Shopify or Omnisend live verification was performed.',
      });
      await onRefreshData();
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Guardrail audit failed.',
        isError: true,
      });
    } finally {
      setAuditing(false);
    }
  }

  if (getSeasonWindowEndExclusiveMs(season.end_at_pt) <= Date.now()) {
    return (
      <section className="ksc-panel p-5" role="status">
        <h2 className="m-0 text-base font-extrabold" style={{ color: 'var(--brown)' }}>
          {season.name} {season.year} has ended
        </h2>
        <p className="mb-0 mt-1.5 text-xs" style={{ color: 'var(--brown-soft)' }}>
          Expired seasons are hidden from Forward View. Open Past View to review its historical tasks, sales and live email archive.
        </p>
      </section>
    );
  }

  function statusPill(status: SeasonAssetTask['approval_status']) {
    switch (status) {
      case 'approved':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#ebfbf3] px-2.5 py-0.5 text-[11px] font-extrabold text-[#227547]">
            <CheckCircle2 className="h-3 w-3" /> Approved
          </span>
        );
      case 'uploaded':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#ebf6fd] px-2.5 py-0.5 text-[11px] font-extrabold text-[#2b6cb0]">
            <Eye className="h-3 w-3" /> Ready for Review
          </span>
        );
      case 'changes_requested':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#feecee] px-2.5 py-0.5 text-[11px] font-extrabold text-[#b05260]">
            <AlertTriangle className="h-3 w-3" /> Changes Requested
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#fff1d4] px-2.5 py-0.5 text-[11px] font-extrabold text-[#9b702b]">
            <Clock className="h-3 w-3" /> Pending
          </span>
        );
    }
  }

  return (
    <div className="space-y-5">
      {proposedLunar && (
        <div role="status" className="rounded-xl border border-[#bae6fd] bg-[#eaf7fa] px-4 py-3 text-xs leading-relaxed text-[#27677a]">
          <strong className="font-extrabold">Lunar Year 2027 · Draft plan</strong>
          <p className="mb-0 mt-1 font-semibold">{PROPOSED_LUNAR_MESSAGE} Manual planning and SKU tasks remain available.</p>
        </div>
      )}
      {/* Clean Season Window Header */}
      <div className="ksc-panel flex flex-wrap items-center justify-between gap-4 px-5 py-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 text-sm font-extrabold" style={{ color: '#4A3525' }}>
              {season.name} {season.year} Launch Schedule
            </h2>
            <span
              className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
              style={{ background: '#EAF7FA', color: '#0284C7' }}
            >
              {season.store_scope}
            </span>
            <span
              className="rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase"
              style={{ background: '#FDEEF4', color: '#4A3525' }}
            >
              {season.status.replace('_', ' ')}
            </span>
          </div>
          {season.notes && (
            <p className="m-0 text-xs font-medium" style={{ color: '#6B625D' }}>
              {season.notes}
            </p>
          )}
        </div>

        <div
          className="flex flex-col items-start gap-1 rounded-xl border px-3.5 py-2.5 text-xs sm:items-end"
          style={{ background: '#FDEEF4', borderColor: '#F3E8EC' }}
        >
          <div>
            <span className="font-bold" style={{ color: '#6B625D' }}>Start (PT): </span>
            <span className="font-bold" style={{ color: '#4A3525' }}>
              {formatLasVegasPT(season.start_at_pt)}
            </span>
          </div>
          <div>
            <span className="font-bold" style={{ color: '#6B625D' }}>End (PT): </span>
            <span className="font-bold" style={{ color: '#4A3525' }}>
              {formatLasVegasPT(season.end_at_pt)}
            </span>
          </div>
        </div>
      </div>

      {notice && (
        <div
          role={notice.isError ? 'alert' : 'status'}
          className="rounded-xl border px-4 py-2.5 text-xs font-bold"
          style={{
            background: notice.isError ? '#fff0f2' : '#ebfbf3',
            borderColor: notice.isError ? '#f0cbd2' : '#bdebd0',
            color: notice.isError ? 'var(--red)' : '#227547',
          }}
        >
          {notice.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* LEFT 2 COLUMNS: Date-Grouped Asset & Launch Schedule */}
        <div className="space-y-5 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-black" style={{ color: 'var(--brown)' }}>
                Date-Grouped Task &amp; Launch Schedule ({seasonAssets.length} items)
              </h3>
              <p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                Create asset, email marketing, reporting and discount tasks; assign owners, approve and log launch checks.
              </p>
            </div>
            <button
              type="button"
              disabled={!canEditPlan}
              onClick={() => {
                setCreateError(null);
                setShowAddModal(true);
              }}
              className="ksc-btn-pink inline-flex items-center gap-1.5 text-xs"
            >
              <Plus className="h-4 w-4" /> Add Task
            </button>
          </div>

          {groupedByDate.length === 0 ? (
            <div
              className="rounded-2xl border border-dashed bg-white p-10 text-center text-xs font-semibold"
              style={{ borderColor: '#f0cbd7', color: 'var(--brown-soft)' }}
            >
              No tasks scheduled yet for {season.name} {season.year}. Click &ldquo;Add Task&rdquo; to build the launch timeline.
            </div>
          ) : (
            groupedByDate.map(([dateKey, group]) => (
              <div key={dateKey} className="ksc-panel p-4">
                <div
                  className="mb-3 flex items-center justify-between border-b pb-2.5"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div className="flex items-center gap-2">
                    <Calendar className="h-4 w-4" style={{ color: '#c94a6a' }} />
                    <h4 className="text-sm font-black" style={{ color: 'var(--brown)' }}>
                      {group.label}
                    </h4>
                  </div>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[11px] font-extrabold"
                    style={{ background: 'var(--pink-soft)', color: '#9f3354' }}
                  >
                    {group.items.length} task{group.items.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="space-y-3">
                  {group.items.map((asset) => (
                    <div
                      key={asset.id}
                      className="flex flex-col gap-3 rounded-xl border p-3.5 transition sm:flex-row sm:items-start"
                      style={{ borderColor: 'var(--line)', background: 'var(--card)' }}
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewAsset(asset)}
                        className="group relative h-24 w-full shrink-0 overflow-hidden rounded-xl border bg-white sm:w-36"
                        style={{ borderColor: 'var(--line)' }}
                        title="Open Desktop + Mobile Mockup Preview"
                      >
                        <img
                          src={asset.asset_file_url || '/campaigns/placeholder-task.svg'}
                          alt={asset.title}
                          className="h-full w-full object-cover transition group-hover:scale-105"
                        />
                        <span
                          className="absolute inset-x-0 bottom-0 py-0.5 text-center text-[10px] font-bold text-white"
                          style={{ background: 'rgba(74, 46, 27, 0.82)' }}
                        >
                          Mockup Preview
                        </span>
                      </button>

                      <div className="flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase"
                              style={{ background: 'var(--pink-soft)', color: 'var(--brown)' }}
                            >
                              {ASSET_TYPE_LABELS[asset.asset_type] || asset.asset_type}
                            </span>
                            <span className="text-sm font-extrabold" style={{ color: 'var(--brown)' }}>
                              {asset.title}
                            </span>
                          </div>
                          {statusPill(asset.approval_status)}
                        </div>

                        <p className="text-xs" style={{ color: 'var(--brown-soft)' }}>
                          <span className="font-bold" style={{ color: 'var(--brown)' }}>
                            Subject / Copy:
                          </span>{' '}
                          {asset.subject_or_copy || '—'}
                        </p>

                        <div
                          className="grid grid-cols-1 gap-1 pt-0.5 text-[11px] sm:grid-cols-2"
                          style={{ color: 'var(--brown-soft)' }}
                        >
                          <div>
                            <strong>Owner:</strong> {asset.owner_name} •{' '}
                            <strong>Mobile Verified:</strong>{' '}
                            <span
                              className={
                                asset.mobile_verified
                                  ? 'font-bold text-[#227547]'
                                  : 'font-bold text-[#b05260]'
                              }
                            >
                              {asset.mobile_verified ? 'Yes' : 'Missing'}
                            </span>
                          </div>
                          <div>
                            <strong>Go Live:</strong> {formatLasVegasPT(asset.go_live_at_pt)}
                          </div>
                          <div>
                            <strong>Takedown:</strong> {formatLasVegasPT(asset.takedown_at_pt)}
                          </div>
                          <div>
                            {asset.approved_by ? (
                              <span className="font-bold text-[#227547]">
                                Approved by {asset.approved_by} (v{asset.version || 1})
                              </span>
                            ) : (
                              <span>Awaiting verified artwork approval</span>
                            )}
                          </div>
                        </div>

                        {asset.live_verified_by && (
                          <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#ebfbf3] px-2.5 py-1 text-[11px] font-bold text-[#227547]">
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Live Verified by {asset.live_verified_by} • v{asset.live_verified_version || asset.version || 1} •{' '}
                            {formatLasVegasPT(asset.live_verified_at)}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1.5">
                          <button
                            type="button"
                            disabled={!canEditPlan}
                            onClick={() => {
                              setUploadError(null);
                              setUploadTarget(asset);
                              setUploadDesktopUrl(asset.asset_file_url || '');
                              setUploadMobileUrl(asset.mobile_asset_file_url || '');
                              // Every new version requires a fresh mobile-readable attestation.
                              setUploadMobileVerified(false);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border bg-white px-2.5 py-1 text-[11px] font-extrabold transition hover:bg-[#fff0f4]"
                            style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                          >
                            <Upload className="h-3 w-3" /> Upload Asset
                          </button>

                          <button
                            type="button"
                            onClick={() => setPreviewAsset(asset)}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition hover:opacity-90"
                            style={{ background: 'var(--pink-soft)', color: '#9f3354' }}
                          >
                            <Monitor className="h-3 w-3" /> Desktop + Mobile Preview
                          </button>

                          {asset.approval_status !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => handleApprovalAction(asset, 'approve')}
                              disabled={busyId === asset.id || !canApproveAssets || proposedLunar || !asset.asset_file_url || !asset.mobile_asset_file_url || !asset.mobile_verified}
                              title={!asset.mobile_verified ? 'Fresh mobile-readable attestation required' : !asset.mobile_asset_file_url ? 'Mobile artwork required' : undefined}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#F48FB1] px-2.5 py-1 text-[11px] font-extrabold text-white transition hover:bg-[#EC709B] disabled:opacity-60"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Approve Artwork
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleApprovalAction(asset, 'verify_live')}
                            disabled={busyId === asset.id || !canEditPlan || proposedLunar || !asset.asset_file_url || !asset.mobile_asset_file_url || !asset.mobile_verified || asset.approval_status !== 'approved'}
                            title={asset.approval_status !== 'approved' ? 'Approve artwork before live verification' : !asset.mobile_verified ? 'Mobile attestation required' : undefined}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#BAE6FD] bg-[#EAF7FA] px-2.5 py-1 text-[11px] font-extrabold text-[#0284C7] transition hover:bg-[#38BDF8] hover:text-white disabled:opacity-60"
                          >
                            <ShieldCheck className="h-3 w-3" />{' '}
                            {asset.live_verified_by
                              ? 'Re-Verify Live'
                              : 'Verify Live (Mobile + Desktop)'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>

        {/* RIGHT COLUMN: Automated Launch Guardrails */}
        <div className="space-y-5">
          <div className="ksc-panel p-4">
            <div
              className="flex items-center justify-between border-b pb-3"
              style={{ borderColor: 'var(--line)' }}
            >
              <div>
                <h3 className="text-sm font-black" style={{ color: 'var(--brown)' }}>
                  Automated Launch Guardrails
                </h3>
                <p className="text-[11px] font-semibold" style={{ color: 'var(--brown-soft)' }}>
                  Current-season launch safeguards
                </p>
              </div>
              <button
                type="button"
                onClick={runGuardrailAudit}
                disabled={auditing || !canEditPlan || proposedLunar}
                className="ksc-btn-primary inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px]"
              >
                <RefreshCw className={`h-3 w-3 ${auditing ? 'animate-spin' : ''}`} />
                {auditing ? 'Auditing...' : 'Run Audit'}
              </button>
            </div>

            <div className="mt-3 space-y-2.5">
              {seasonGuardrails.length === 0 ? (
                <p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                  No guardrail records for this season.
                </p>
              ) : (
                seasonGuardrails.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-xl border p-3 text-xs"
                    style={{
                      borderColor:
                        g.status === 'fail'
                          ? '#f8d0d6'
                          : g.status === 'warning'
                          ? '#f4d64e'
                          : '#bdebd0',
                      background:
                        g.status === 'fail'
                          ? '#feecee'
                          : g.status === 'warning'
                          ? '#fff8e6'
                          : '#ebfbf3',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold" style={{ color: 'var(--brown)' }}>
                        {GUARDRAIL_LABELS[g.check_type] || g.check_type}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-black uppercase"
                        style={{
                          background:
                            g.status === 'fail'
                              ? '#C24156'
                              : g.status === 'warning'
                              ? '#f4d64e'
                              : '#227547',
                          color: g.status === 'warning' ? '#4A3525' : '#ffffff',
                        }}
                      >
                        {g.status}
                      </span>
                    </div>
                    <p
                      className="mt-1 text-[11px] leading-relaxed"
                      style={{ color: '#6B625D' }}
                    >
                      {g.details}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Discount Code End-Time & Exclusion Validator */}
          <div className="ksc-panel p-4">
            <h3 className="text-sm font-black" style={{ color: 'var(--brown)' }}>
              Discount Code Validator ({seasonDiscounts.length})
            </h3>
            <p className="text-[11px] font-semibold" style={{ color: 'var(--brown-soft)' }}>
              Validates Shopify endsAt (PT), exclusions &amp; $59+ store shipping rule.
            </p>

            <div className="mt-3 space-y-2.5">
              {seasonDiscounts.length === 0 ? (
                <p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                  No discount codes linked yet.
                </p>
              ) : (
                seasonDiscounts.map((d) => {
                  const hasEndMismatch = Boolean(
                    d.shopify_ends_at_pt && d.shopify_ends_at_pt !== d.ends_at_pt
                  );
                  const exclusionsOk =
                    d.excludes_lucky_bags &&
                    d.excludes_subscription_box &&
                    d.excludes_gift_cards &&
                    d.uses_store_free_shipping;

                  return (
                    <div
                      key={d.id}
                      className="rounded-xl border p-3 text-xs"
                      style={{
                        borderColor: hasEndMismatch || !exclusionsOk ? '#f8d0d6' : 'var(--line)',
                        background: hasEndMismatch || !exclusionsOk ? '#feecee' : 'var(--card)',
                      }}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                        <span
                          className="min-w-0 break-all font-mono text-xs font-black"
                          style={{ color: '#9f3354' }}
                        >
                          {d.code}
                        </span>
                        {d.value_label && d.value_label !== d.code && (
                          <span
                            className="min-w-0 break-words text-right font-extrabold"
                            style={{ color: 'var(--brown)' }}
                          >
                            {d.value_label}
                          </span>
                        )}
                      </div>

                      <div
                        className="mt-1.5 space-y-0.5 text-[11px]"
                        style={{ color: 'var(--brown-soft)' }}
                      >
                        <p>
                          <strong>Intended End:</strong> {formatLasVegasPT(d.ends_at_pt)}
                        </p>
                        {d.shopify_ends_at_pt && (
                          <p className={hasEndMismatch ? 'font-bold text-[#b05260]' : ''}>
                            <strong>Shopify End:</strong> {formatLasVegasPT(d.shopify_ends_at_pt)}
                          </p>
                        )}
                        <p>
                          <strong>Usage:</strong> {d.usage_count.toLocaleString()}{' '}
                          {d.usage_count === 1 ? 'order' : 'orders'} •{' '}
                          <strong>Sales:</strong> {formatCurrency(d.sales_generated)}
                        </p>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-1">
                        {[
                          d.excludes_lucky_bags ? '✓ Excl. Lucky Bags' : '✗ Missing Lucky Bag Excl.',
                          d.excludes_subscription_box
                            ? '✓ Excl. Sub Box'
                            : '✗ Missing Sub Box Excl.',
                          d.excludes_gift_cards
                            ? '✓ Excl. Gift Cards'
                            : '✗ Missing Gift Cards Excl.',
                          d.uses_store_free_shipping
                            ? '✓ Store $59+ Shipping'
                            : '✗ Store $59+ Shipping Off',
                        ].map((badge) => (
                          <span
                            key={badge}
                            className="rounded border bg-white px-1.5 py-0.5 text-[10px] font-bold"
                            style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                          >
                            {badge}
                          </span>
                        ))}
                      </div>

                      {hasEndMismatch && (
                        <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-[#b05260] px-2.5 py-1.5 text-[11px] font-bold text-white">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{describeEndMismatch(d.ends_at_pt, d.shopify_ends_at_pt).message}</span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* SMS Credit Calculator & Pre-Send Alert */}
          <div className="ksc-panel p-4">
            <div className="flex items-center gap-2">
              <Send className="h-4 w-4" style={{ color: '#c94a6a' }} />
              <h3 className="text-sm font-black" style={{ color: 'var(--brown)' }}>
                SMS Credit Calculator &amp; Guardrail
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] font-semibold" style={{ color: 'var(--brown-soft)' }}>
              Checks audience cost vs. pre-loaded credits, static PNG vs GIF, and Australia block.
            </p>

            <div className="mt-3 space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="sms-audience"
                    className="block text-[11px] font-bold"
                    style={{ color: 'var(--brown)' }}
                  >
                    Audience Contacts
                  </label>
                  <input
                    id="sms-audience"
                    type="number"
                    value={smsAudience}
                    onChange={(e) => setSmsAudience(Number(e.target.value) || 0)}
                    className="mt-1 w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold outline-none"
                    style={{
                      borderColor: 'var(--line)',
                      background: 'var(--card)',
                      color: 'var(--brown)',
                    }}
                  />
                </div>
                <div>
                  <label
                    htmlFor="sms-credits"
                    className="block text-[11px] font-bold"
                    style={{ color: 'var(--brown)' }}
                  >
                    Available Credits ($)
                  </label>
                  <input
                    id="sms-credits"
                    type="number"
                    value={smsAvailableCredits}
                    onChange={(e) => setSmsAvailableCredits(Number(e.target.value) || 0)}
                    className="mt-1 w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold outline-none"
                    style={{
                      borderColor: 'var(--line)',
                      background: 'var(--card)',
                      color: 'var(--brown)',
                    }}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-bold" style={{ color: 'var(--brown)' }}>
                  Creative Format:
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSmsMediaType('static')}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition"
                    style={{
                      background: smsMediaType === 'static' ? '#F48FB1' : '#FFFFFF',
                      color: smsMediaType === 'static' ? '#ffffff' : '#4A3525',
                      border: `1px solid ${smsMediaType === 'static' ? '#F48FB1' : '#F3E8EC'}`,
                    }}
                  >
                    Static PNG (Safe)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSmsMediaType('gif')}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition"
                    style={{
                      background: smsMediaType === 'gif' ? '#F48FB1' : '#FFFFFF',
                      color: smsMediaType === 'gif' ? '#ffffff' : '#4A3525',
                      border: `1px solid ${smsMediaType === 'gif' ? '#F48FB1' : '#F3E8EC'}`,
                    }}
                  >
                    GIF (Higher Cost)
                  </button>
                </div>
              </div>

              <label
                className="flex cursor-pointer items-center gap-2 pt-1 text-[11px] font-bold"
                style={{ color: 'var(--brown)' }}
              >
                <input
                  type="checkbox"
                  checked={smsIncludeAustralia}
                  onChange={(e) => setSmsIncludeAustralia(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#c94a6a]"
                />
                Include Australia segment (must verify first)
              </label>

              <div
                className="mt-2 rounded-xl border p-3"
                style={{
                  borderColor: smsBlocked ? '#f8d0d6' : '#bdebd0',
                  background: smsBlocked ? '#feecee' : '#ebfbf3',
                  color: smsBlocked ? '#b05260' : '#227547',
                }}
              >
                <div className="flex items-center justify-between font-extrabold">
                  <span>Estimated Cost:</span>
                  <span className="tabular-nums">{formatCurrency(estimatedSmsCost)}</span>
                </div>
                {smsDeficit > 0 && (
                  <p className="mt-1 flex items-center gap-1 text-[11px] font-extrabold">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    Top-up required: short by {formatCurrency(smsDeficit)}!
                  </p>
                )}
                {smsMediaType === 'gif' && (
                  <p className="mt-1 text-[11px] font-bold">
                    • Roxy rule: use Static Image, not GIF, to save SMS credits.
                  </p>
                )}
                {smsIncludeAustralia && (
                  <p className="mt-1 text-[11px] font-bold">
                    • Australia cannot be sent until sender ID is verified.
                  </p>
                )}
                {!smsBlocked && (
                  <p className="mt-1 text-[11px] font-bold">
                    ✓ Credits sufficient ({formatCurrency(smsAvailableCredits - estimatedSmsCost)} buffer).
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Desktop + Mobile Mockup Preview & Roxy Approval Modal */}
      {previewAsset && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mockup-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ background: 'rgba(45, 27, 34, 0.56)' }}
          onClick={() => setPreviewAsset(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-3xl border bg-white p-6 shadow-2xl"
            style={{ borderColor: 'var(--line)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-start justify-between gap-4 border-b pb-4"
              style={{ borderColor: 'var(--line)' }}
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase"
                    style={{ background: 'var(--pink-soft)', color: '#9f3354' }}
                  >
                    {ASSET_TYPE_LABELS[previewAsset.asset_type]} • v{previewAsset.version || 1}
                  </span>
                  {statusPill(previewAsset.approval_status)}
                </div>
                <h3
                  id="mockup-preview-title"
                  className="mt-1.5 text-xl font-black"
                  style={{ color: 'var(--brown)' }}
                >
                  {previewAsset.title}
                </h3>
                <p className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                  Go Live: {formatLasVegasPT(previewAsset.go_live_at_pt)} → Takedown:{' '}
                  {formatLasVegasPT(previewAsset.takedown_at_pt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                aria-label="Close mockup preview"
                className="rounded-full p-2 transition hover:bg-[#fff0f4]"
                style={{ background: 'var(--pink-soft)', color: 'var(--brown)' }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Side-by-Side Live Storefront Mockup */}
            <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <div
                  className="mb-2 flex items-center gap-1.5 text-xs font-extrabold"
                  style={{ color: 'var(--brown)' }}
                >
                  <Monitor className="h-4 w-4" style={{ color: '#c94a6a' }} /> Desktop Storefront Mockup (1440px)
                </div>
                <div
                  className="overflow-hidden rounded-2xl border bg-white shadow-md"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div
                    className="flex items-center gap-2 border-b px-3 py-2"
                    style={{ borderColor: 'var(--line)', background: 'var(--card)' }}
                  >
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                    <div
                      className="ml-2 flex-1 rounded-md bg-white px-3 py-1 text-[11px]"
                      style={{ color: 'var(--brown-soft)' }}
                    >
                      https://kawaiislimecompany.com
                    </div>
                  </div>
                  <div
                    className="flex items-center justify-between border-b px-5 py-2.5 text-[11px] font-extrabold"
                    style={{
                      borderColor: 'var(--line)',
                      background: 'var(--pink-soft)',
                      color: 'var(--brown)',
                    }}
                  >
                    <span>KAWAII SLIME CO.</span>
                    <span style={{ color: '#9f3354' }}>FREE SHIPPING $59+ STOREWIDE</span>
                    <span>CART (2)</span>
                  </div>
                  <img
                    src={previewAsset.asset_file_url || '/campaigns/placeholder-task.svg'}
                    alt="Desktop mockup"
                    className="h-64 w-full object-cover"
                  />
                  <div className="bg-white px-5 py-3 text-xs" style={{ color: 'var(--brown-soft)' }}>
                    <strong style={{ color: 'var(--brown)' }}>Headline / Copy:</strong>{' '}
                    {previewAsset.subject_or_copy}
                  </div>
                </div>
              </div>

              <div>
                <div
                  className="mb-2 flex items-center gap-1.5 text-xs font-extrabold"
                  style={{ color: 'var(--brown)' }}
                >
                  <Smartphone className="h-4 w-4" style={{ color: '#c94a6a' }} /> Mobile Viewport Mockup (390px)
                </div>
                <div
                  className="mx-auto w-64 overflow-hidden rounded-[2rem] border-4 bg-white shadow-lg"
                  style={{ borderColor: '#4a2e1b' }}
                >
                  <div
                    className="py-1.5 text-center text-[10px] font-bold text-white"
                    style={{ background: '#4a2e1b' }}
                  >
                    kawaiislimecompany.com
                  </div>
                  <div
                    className="py-1 text-center text-[9px] font-bold text-white"
                    style={{ background: '#F48FB1' }}
                  >
                    FREE US SHIPPING AT $59+
                  </div>
                  <img
                    src={
                      previewAsset.mobile_asset_file_url ||
                      previewAsset.asset_file_url ||
                      previewAsset.mobile_asset_file_url || '/campaigns/placeholder-task.svg'
                    }
                    alt="Mobile mockup"
                    className="h-64 w-full object-cover"
                  />
                  <div className="p-3 text-[11px]" style={{ color: 'var(--brown-soft)' }}>
                    <p className="font-extrabold" style={{ color: 'var(--brown)' }}>
                      Mobile Safe-Zone Check:
                    </p>
                    <p className="mt-0.5">
                      {previewAsset.mobile_verified
                        ? '✓ Verified readable on mobile without cutoff.'
                        : '⚠ Mobile crop needs verification before approval.'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div
              className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4"
              style={{ borderColor: 'var(--line)' }}
            >
              <div className="text-xs font-semibold" style={{ color: 'var(--brown-soft)' }}>
                {previewAsset.approved_by ? (
                  <span>
                    Last recorded decision by{' '}
                    <strong style={{ color: 'var(--brown)' }}>{previewAsset.approved_by}</strong> on{' '}
                    {formatLasVegasPT(previewAsset.approved_at)}
                  </span>
                ) : (
                  <span>
                    In-app approval replaces Slack message approvals and logs version + timestamp.
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleApprovalAction(previewAsset, 'request_changes')}
                  disabled={busyId === previewAsset.id || !canApproveAssets}
                  className="rounded-xl border border-[#F2B8C6] bg-white px-4 py-2 text-xs font-extrabold text-[#4A3525] transition hover:bg-[#FDEEF4] disabled:opacity-60"
                >
                  Request Changes
                </button>
                <button
                  type="button"
                  onClick={() => handleApprovalAction(previewAsset, 'approve')}
                  disabled={busyId === previewAsset.id || !canApproveAssets || proposedLunar || !previewAsset.asset_file_url || !previewAsset.mobile_asset_file_url || !previewAsset.mobile_verified}
                  className="rounded-xl bg-[#F48FB1] px-4 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-[#EC709B] disabled:opacity-60"
                >
                  Approve Artwork
                </button>
                <button
                  type="button"
                  onClick={() => handleApprovalAction(previewAsset, 'verify_live')}
                  disabled={busyId === previewAsset.id || !canEditPlan || proposedLunar || previewAsset.approval_status !== 'approved'}
                  className="rounded-xl bg-[#38BDF8] px-4 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-[#0284C7] disabled:opacity-60"
                >
                  Verify Live (Desktop + Mobile)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Upload Asset Modal */}
      {uploadTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-asset-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ background: 'rgba(45, 27, 34, 0.56)' }}
          onClick={() => setUploadTarget(null)}
        >
          <div
            className="w-full max-w-lg rounded-3xl border bg-white p-6 shadow-2xl"
            style={{ borderColor: 'var(--line)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between border-b pb-3"
              style={{ borderColor: 'var(--line)' }}
            >
              <h3 id="upload-asset-title" className="text-base font-black" style={{ color: 'var(--brown)' }}>
                Upload Artwork — {uploadTarget.title}
              </h3>
              <button
                type="button"
                onClick={() => setUploadTarget(null)}
                aria-label="Close upload modal"
                className="rounded-full p-1.5"
                style={{ background: 'var(--pink-soft)', color: 'var(--brown)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {uploadError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-[#f8d0d6] bg-[#feecee] px-3 py-2 text-xs font-bold text-[#b05260]"
              >
                {uploadError}
              </div>
            )}

            <div className="mt-4 space-y-4 text-xs">
              <div>
                <label className="block font-extrabold" style={{ color: 'var(--brown)' }}>
                  Desktop / Primary Creative File or URL
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="text"
                    value={uploadDesktopUrl}
                    onChange={(e) => setUploadDesktopUrl(e.target.value)}
                    placeholder="https://… or choose an image below"
                    className="ua-text-input flex-1"
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => handleLocalFileRead(e, setUploadDesktopUrl)}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-xl border bg-white px-3 py-2 font-extrabold"
                    style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                  >
                    Choose File
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-extrabold" style={{ color: 'var(--brown)' }}>
                  Mobile Crop Creative File or URL (Required for Banners)
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="text"
                    value={uploadMobileUrl}
                    onChange={(e) => setUploadMobileUrl(e.target.value)}
                    placeholder="https://… or choose an image below"
                    className="ua-text-input flex-1"
                  />
                  <input
                    ref={mobileFileInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => handleLocalFileRead(e, setUploadMobileUrl)}
                  />
                  <button
                    type="button"
                    onClick={() => mobileFileInputRef.current?.click()}
                    className="rounded-xl border bg-white px-3 py-2 font-extrabold"
                    style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                  >
                    Choose Mobile
                  </button>
                </div>
              </div>

              <label
                className="flex cursor-pointer items-center gap-2 rounded-xl border p-3 font-bold"
                style={{ background: 'var(--pink-soft)', borderColor: '#f6d8e0', color: 'var(--brown)' }}
              >
                <input
                  type="checkbox"
                  checked={uploadMobileVerified}
                  onChange={(e) => setUploadMobileVerified(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#c94a6a]"
                />
                Confirm mobile version is sized and readable (no code cutoff)
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUploadTarget(null)}
                  className="rounded-xl border bg-white px-4 py-2 font-extrabold"
                  style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={submitAssetUpload}
                  disabled={isSubmitting || busyId === uploadTarget.id || !canEditPlan}
                  className="ksc-btn-pink"
                >
                  {isSubmitting ? 'Saving...' : 'Save Upload & Mark Ready'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add New Season Task Modal */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-asset-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ background: 'rgba(45, 27, 34, 0.56)' }}
          onClick={() => setShowAddModal(false)}
        >
          <form
            onSubmit={handleCreateAsset}
            noValidate
            className="w-full max-w-lg space-y-4 rounded-3xl border bg-white p-6 shadow-2xl"
            style={{ borderColor: 'var(--line)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between border-b pb-3"
              style={{ borderColor: 'var(--line)' }}
            >
              <h3 id="add-asset-title" className="text-base font-black" style={{ color: 'var(--brown)' }}>
                Add Season Task ({season.name} {season.year})
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close add asset modal"
                className="rounded-full p-1.5"
                style={{ background: 'var(--pink-soft)', color: 'var(--brown)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {createError && (
              <div
                role="alert"
                className="rounded-xl border border-[#f8d0d6] bg-[#feecee] px-3 py-2 text-xs font-bold text-[#b05260]"
              >
                {createError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="new-asset-type" className="block font-extrabold" style={{ color: 'var(--brown)' }}>
                  Task Category
                </label>
                <select
                  id="new-asset-type"
                  value={newAssetType}
                  onChange={(e) => {
                    const nextType = e.target.value as AssetType;
                    setNewAssetType(nextType);
                    setNewOwner(TASK_TYPE_OWNERS[nextType] || 'Design Team');
                  }}
                  className="ua-text-input mt-1"
                >
                  {Object.entries(ASSET_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="new-asset-owner" className="block font-extrabold" style={{ color: 'var(--brown)' }}>
                  Owner
                </label>
                <input
                  id="new-asset-owner"
                  type="text"
                  value={newOwner}
                  onChange={(e) => setNewOwner(e.target.value)}
                  className="ua-text-input mt-1"
                />
              </div>
            </div>

            <div className="text-xs">
              <label htmlFor="new-asset-title" className="block font-extrabold" style={{ color: 'var(--brown)' }}>
                Task Title *
              </label>
              <input
                id="new-asset-title"
                type="text"
                required
                value={newTitle}
                onChange={(e) => {
                  setNewTitle(e.target.value);
                  setCreateError(null);
                }}
                placeholder="e.g. Christmas Mobile Banner (1080x1350)"
                className="ua-text-input mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="new-asset-golive" className="block font-extrabold" style={{ color: 'var(--brown)' }}>
                  Go Live (Las Vegas PT)
                </label>
                <input
                  id="new-asset-golive"
                  type="datetime-local"
                  value={newGoLiveLocal}
                  onChange={(e) => {
                    setNewGoLiveLocal(e.target.value);
                    setCreateError(null);
                  }}
                  className="ua-text-input mt-1"
                />
              </div>
              <div>
                <label htmlFor="new-asset-takedown" className="block font-extrabold" style={{ color: 'var(--brown)' }}>
                  Takedown (Las Vegas PT)
                </label>
                <input
                  id="new-asset-takedown"
                  type="datetime-local"
                  value={newTakedownLocal}
                  onChange={(e) => {
                    setNewTakedownLocal(e.target.value);
                    setCreateError(null);
                  }}
                  className="ua-text-input mt-1"
                />
              </div>
            </div>

            <div className="text-xs">
              <label htmlFor="new-asset-copy" className="block font-extrabold" style={{ color: 'var(--brown)' }}>
                Subject Line / Copy
              </label>
              <textarea
                id="new-asset-copy"
                rows={2}
                value={newCopy}
                onChange={(e) => setNewCopy(e.target.value)}
                placeholder="Subject line, discount code, or social post caption..."
                className="mt-1 w-full rounded-xl border px-3 py-2 text-xs outline-none"
                style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 text-xs">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-xl border bg-white px-4 py-2 font-extrabold"
                style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !canEditPlan}
                className="ksc-btn-pink"
              >
                {isSubmitting ? 'Creating...' : 'Create Task'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
