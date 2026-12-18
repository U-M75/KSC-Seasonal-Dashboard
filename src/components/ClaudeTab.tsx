'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  Sparkles,
  Unlock,
  Wand2,
  ShieldAlert,
} from 'lucide-react';
import { ClaudeSuggestion, Season, StoreScope, SuggestionType } from '@/lib/types';
import { AuthenticatedSeasonalUser, canPerform } from '@/lib/permissions';

function buildDefaultPrompt(season: Season, storeScope: StoreScope): string {
  return `Review ${storeScope} ${season.name} ${season.year} using only this website's verified Shopify and Omnisend results in America/Los_Angeles (PT). Recommend send times (AM/PM + 24h), subject lines, and creative improvements; do not claim unverified performance or change any integration automatically.`;
}

interface ClaudeTabProps {
  season: Season;
  storeScope?: StoreScope;
  suggestions: ClaudeSuggestion[];
  user: AuthenticatedSeasonalUser;
  onRefreshData: () => Promise<void>;
}

export default function ClaudeTab({
  season,
  storeScope = 'KSC',
  suggestions,
  user,
  onRefreshData,
}: ClaudeTabProps) {
  const canEditPlan = canPerform(user, 'edit_guardrails');
  const canApprovePrompts = canPerform(user, 'approve_claude_prompts');
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState('');
  const [newType, setNewType] = useState<SuggestionType>('send_time');
  const [newPromptText, setNewPromptText] = useState(() =>
    buildDefaultPrompt(season, storeScope)
  );
  const [newPromptApproved, setNewPromptApproved] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [aiHoldMode, setAiHoldMode] = useState(true);
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean } | null>(null);

  useEffect(() => {
    setNewPromptText(buildDefaultPrompt(season, storeScope));
    setNewPromptApproved(false);
    setFeedback(null);
  }, [season.id, season.name, season.year, storeScope]);

  useEffect(() => {
    let active = true;
    fetch(`/api/claude/suggest?seasonId=${encodeURIComponent(season.id)}&storeScope=${encodeURIComponent(storeScope)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (active && json && typeof json.ai_hold_mode === 'boolean') {
          setAiHoldMode(json.ai_hold_mode);
        }
      })
      .catch(() => {
        // default hold mode remains safely active
      });
    return () => {
      active = false;
    };
  }, [season.id, storeScope]);

  const seasonSuggestions = useMemo(
    () => suggestions.filter((s) => s.season_id === season.id),
    [suggestions, season.id]
  );

  async function handleToggleRoxyApproval(item: ClaudeSuggestion) {
    if (!canApprovePrompts) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      const res = await fetch('/api/claude/suggest', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          storeScope,
          prompt_approved_by_roxy: !item.prompt_approved_by_roxy,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ text: json.error || 'Could not update prompt approval.', isError: true });
        return;
      }
      await onRefreshData();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Failed to update approval.',
        isError: true,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSavePrompt(item: ClaudeSuggestion) {
    if (!canApprovePrompts) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      const res = await fetch('/api/claude/suggest', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          storeScope,
          system_prompt_text: promptDraft,
          prompt_approved_by_roxy: false,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ text: json.error || 'Could not save prompt.', isError: true });
        return;
      }
      setEditingPromptId(null);
      setFeedback({ text: 'Prompt updated. Verified approval reset to pending for governance safety.' });
      await onRefreshData();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Failed to save prompt.',
        isError: true,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleAdopted(item: ClaudeSuggestion) {
    if (!canEditPlan) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      const res = await fetch('/api/claude/suggest', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          storeScope,
          adopted: !item.adopted,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setFeedback({ text: json.error || 'Failed to update adoption status.', isError: true });
        return;
      }
      await onRefreshData();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Failed to update adoption status.',
        isError: true,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleUpdateActualResult(item: ClaudeSuggestion, resultText: string) {
    if (!canEditPlan) return;
    setBusyId(item.id);
    try {
      const res = await fetch('/api/claude/suggest', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          storeScope,
          next_year_actual_result: resultText,
        }),
      });
      if (res.ok) {
        await onRefreshData();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleGenerateClaude() {
    if (!newPromptApproved || !canApprovePrompts) {
      setFeedback({ text: 'Fresh verified prompt approval and approve_claude_prompts permission are required.', isError: true });
      return;
    }
    setGenerating(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/claude/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seasonId: season.id,
          storeScope,
          suggestionType: newType,
          systemPromptText: newPromptText,
          promptApprovedByRoxy: newPromptApproved,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ text: json.error || 'Blocked by prompt-governance lock.', isError: true });
      } else {
        if (typeof json.ai_hold_mode === 'boolean') {
          setAiHoldMode(json.ai_hold_mode);
        }
        setFeedback({
          text:
            json.mode === 'live'
              ? 'Live Claude suggestion generated and logged!'
              : 'Curated Seasonal Playbook Suggestions (Live AI on Hold) — recommendation generated and logged for team review.',
        });
        await onRefreshData();
      }
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Failed to generate Claude suggestion.',
        isError: true,
      });
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Governance Header */}
      <div className="ksc-panel p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold"
                style={{ background: '#FDEEF4', borderColor: '#F3E8EC', color: '#4A3525' }}
              >
                <Sparkles className="h-3.5 w-3.5" style={{ color: '#F48FB1' }} /> Verified Prompt Approval Gate
              </div>
              {aiHoldMode && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold"
                  style={{
                    background: '#fff8e1',
                    borderColor: '#f4d64e',
                    color: '#4A3525',
                  }}
                >
                  Curated Seasonal Playbook Suggestions (Live AI on Hold)
                </span>
              )}
            </div>
            <p className="mt-2.5 max-w-2xl text-xs font-medium" style={{ color: '#6B625D' }}>
              Currently authorized approvers verify every optimization prompt before recommendations run for{' '}
              <strong style={{ color: '#4A3525' }}>
                {season.name} {season.year} ({storeScope})
              </strong>
              . Adopted suggestions are tracked against next year&apos;s actual Shopify &amp; Omnisend results.
            </p>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.isError ? 'alert' : 'status'}
          className="rounded-xl border px-4 py-2.5 text-xs font-bold"
          style={{
            background: feedback.isError ? '#fff0f2' : '#FDEEF4',
            borderColor: feedback.isError ? '#f0cbd2' : '#F2B8C6',
            color: feedback.isError ? 'var(--red)' : '#4A3525',
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Prompt Draft & Generate Box */}
      <div className="ksc-panel p-5">
        <h3 className="text-sm font-extrabold" style={{ color: 'var(--brown)' }}>
          Draft &amp; Approve New Claude Optimization Prompt
        </h3>
        <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-4">
          <div>
            <label
              htmlFor="claude-focus"
              className="block text-xs font-extrabold"
              style={{ color: 'var(--brown)' }}
            >
              Optimization Focus
            </label>
            <select
              id="claude-focus"
              value={newType}
              onChange={(e) => setNewType(e.target.value as SuggestionType)}
              className="mt-1.5 w-full rounded-xl border px-3 py-2 text-xs font-bold outline-none"
              style={{
                borderColor: 'var(--line)',
                background: 'var(--card)',
                color: 'var(--brown)',
              }}
            >
              <option value="send_time">Send Time (PT)</option>
              <option value="subject_line">Subject Line</option>
              <option value="art_direction">Art Direction &amp; Contrast</option>
              <option value="offer_structure">Offer Structure</option>
            </select>

            <label
              className="mt-4 flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-xs font-bold"
              style={{
                borderColor: 'var(--line)',
                background: 'var(--card)',
                color: 'var(--brown)',
              }}
            >
              <input
                type="checkbox"
                checked={newPromptApproved}
                disabled={!canApprovePrompts}
                onChange={(e) => setNewPromptApproved(e.target.checked)}
                className="h-4 w-4 rounded accent-[#c94a6a]"
              />
              <span>I approve with my verified identity</span>
            </label>
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="claude-prompt-draft"
              className="block text-xs font-extrabold"
              style={{ color: 'var(--brown)' }}
            >
              System Prompt Draft (Editable for Authorized Review)
            </label>
            <textarea
              id="claude-prompt-draft"
              rows={4}
              value={newPromptText}
              onChange={(e) => {
                setNewPromptText(e.target.value);
                setNewPromptApproved(false);
              }}
              className="mt-1.5 w-full rounded-xl border p-3 font-mono text-xs outline-none"
              style={{
                borderColor: 'var(--line)',
                background: 'var(--card)',
                color: 'var(--brown)',
              }}
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--brown-soft)' }}>
                {newPromptApproved ? (
                  <>
                    <Unlock className="h-3.5 w-3.5 text-[#227547]" />
                    <span className="font-bold text-[#227547]">
                      Unlocked: you approved this draft; the server records your identity
                    </span>
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5 text-[#9b702b]" />
                    <span className="font-bold text-[#9b702b]">
                      Locked: check verified approval to enable generation
                    </span>
                  </>
                )}
              </span>

              <button
                type="button"
                onClick={handleGenerateClaude}
                disabled={generating || !newPromptApproved || !canApprovePrompts}
                className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold shadow-sm transition disabled:opacity-60"
                style={{
                  background: newPromptApproved ? '#F48FB1' : '#fff1d4',
                  color: newPromptApproved ? '#ffffff' : '#4A3525',
                  border: newPromptApproved ? 'none' : '1px solid #f4d64e',
                }}
              >
                <Wand2 className="h-3.5 w-3.5" />
                {generating
                  ? 'Running Claude...'
                  : newPromptApproved
                  ? 'Run Claude Suggestion'
                  : 'Test Governance Lock (Blocked)'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Tracked Suggestions & Learning Loop */}
      <div className="space-y-4">
        {seasonSuggestions.length === 0 ? (
          <div
            className="rounded-2xl border border-dashed bg-white p-8 text-center text-xs font-semibold"
            style={{ borderColor: '#f0cbd7', color: 'var(--brown-soft)' }}
          >
            No Claude suggestions logged for {season.name} {season.year} yet. Approve a prompt above to generate one.
          </div>
        ) : (
          seasonSuggestions.map((item) => (
            <div key={item.id} className="ksc-panel p-6">
              <div
                className="flex flex-wrap items-center justify-between gap-3 border-b pb-3.5"
                style={{ borderColor: '#F3E8EC' }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold uppercase"
                    style={{ background: '#FDEEF4', borderColor: '#F3E8EC', color: '#4A3525' }}
                  >
                    {item.suggestion_type.replace('_', ' ')}
                  </span>
                  <span className="rounded-full bg-[#eaf7fa] px-2.5 py-0.5 text-[11px] font-extrabold text-[#0284c7]">
                    {item.generation_mode === 'live' ? 'Live AI Output' : 'Curated / Seed Plan'}
                  </span>
                  {item.prompt_approved_by_roxy ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#ebfbf3] px-2.5 py-0.5 text-[11px] font-extrabold text-[#227547]">
                      <CheckCircle2 className="h-3 w-3" /> Approved: {item.prompt_approved_by || 'verified approver'}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#fff1d4] px-2.5 py-0.5 text-[11px] font-extrabold text-[#4A3525]">
                      <ShieldAlert className="h-3 w-3" /> Pending verified approval
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleRoxyApproval(item)}
                    disabled={busyId === item.id || !canApprovePrompts}
                    className="rounded-xl px-3 py-1.5 text-xs font-extrabold transition disabled:opacity-60"
                    style={{
                      background: item.prompt_approved_by_roxy ? '#FFFFFF' : '#F48FB1',
                      color: item.prompt_approved_by_roxy ? '#4A3525' : '#FFFFFF',
                      border: item.prompt_approved_by_roxy ? '1px solid #F3E8EC' : 'none',
                    }}
                  >
                    {item.prompt_approved_by_roxy ? 'Revoke verified approval' : 'Approve with my verified identity'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleAdopted(item)}
                    disabled={busyId === item.id || !canEditPlan}
                    className="rounded-xl px-3 py-1.5 text-xs font-extrabold transition disabled:opacity-60"
                    style={{
                      background: item.adopted ? '#F48FB1' : 'var(--pink-soft)',
                      color: item.adopted ? '#ffffff' : '#4A3525',
                      border: item.adopted ? 'none' : '1px solid #f0cbd7',
                    }}
                  >
                    {item.adopted ? '✓ Adopted in Plan' : 'Mark Adopted'}
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <p
                    className="text-xs font-extrabold uppercase tracking-wider"
                    style={{ color: 'var(--brown-soft)' }}
                  >
                    {item.generation_mode === 'live' ? 'Live Claude Recommendation' : 'Curated Planning Recommendation'}
                  </p>
                  <p className="mt-1 text-sm font-bold" style={{ color: 'var(--brown)' }}>
                    {item.suggestion_text}
                  </p>
                  <p className="mt-2 text-xs" style={{ color: 'var(--brown-soft)' }}>
                    <span className="font-extrabold" style={{ color: 'var(--brown)' }}>
                      Rationale:
                    </span>{' '}
                    {item.rationale}
                  </p>
                </div>

                <div
                  className="space-y-3 rounded-xl border p-3.5"
                  style={{ background: 'var(--card)', borderColor: 'var(--line)' }}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span
                        className="text-[11px] font-extrabold uppercase tracking-wider"
                        style={{ color: 'var(--brown-soft)' }}
                      >
                        System Prompt Text
                      </span>
                      {editingPromptId !== item.id && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPromptId(item.id);
                            setPromptDraft(item.system_prompt_text);
                          }}
                          disabled={!canApprovePrompts}
                          className="text-[11px] font-extrabold underline disabled:opacity-50"
                          style={{ color: '#9f3354' }}
                        >
                          Edit Prompt
                        </button>
                      )}
                    </div>
                    {editingPromptId === item.id ? (
                      <div className="mt-1.5 space-y-2">
                        <textarea
                          rows={3}
                          value={promptDraft}
                          onChange={(e) => setPromptDraft(e.target.value)}
                          className="w-full rounded-lg border bg-white p-2 font-mono text-[11px]"
                          style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleSavePrompt(item)}
                            disabled={busyId === item.id || !canApprovePrompts}
                            className="ksc-btn-pink rounded-lg px-3 py-1 text-[11px]"
                          >
                            Save Prompt
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingPromptId(null)}
                            className="rounded-lg border bg-white px-3 py-1 text-[11px] font-bold"
                            style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p
                        className="mt-1 font-mono text-[11px] leading-relaxed"
                        style={{ color: 'var(--brown-soft)' }}
                      >
                        {item.system_prompt_text}
                      </p>
                    )}
                  </div>

                  <div className="border-t pt-2.5" style={{ borderColor: 'var(--line)' }}>
                    <label
                      className="block text-[11px] font-extrabold uppercase tracking-wider"
                      style={{ color: 'var(--brown-soft)' }}
                    >
                      Next Year Actual Result (Learning Loop)
                    </label>
                    <input
                      type="text"
                      disabled={!canEditPlan}
                      defaultValue={item.next_year_actual_result}
                      onBlur={(e) => {
                        if (e.target.value !== item.next_year_actual_result) {
                          handleUpdateActualResult(item, e.target.value);
                        }
                      }}
                      placeholder="Log actual YoY impact next season..."
                      className="mt-1 w-full rounded-lg border bg-white px-2.5 py-1.5 text-xs outline-none"
                      style={{ borderColor: 'var(--line)', color: 'var(--brown)' }}
                    />
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
