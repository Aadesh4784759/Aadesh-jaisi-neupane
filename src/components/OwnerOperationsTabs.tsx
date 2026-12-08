import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Check,
  CreditCard,
  Flag,
  LifeBuoy,
  RefreshCw,
  Send,
  Sliders,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  FeatureFlagItem,
  PlanTier,
  ProviderConfigItem,
  SubscriptionRecord,
  SupportTicketItem,
} from '../types';
import { OwnerManagedUser } from '../utils/ownerAdmin';
import {
  ownerAdjustUserQuota,
  ownerBroadcastNotification,
  ownerFetchBillingOverview,
  ownerFetchFlagsAndProviders,
  ownerFetchSupportTickets,
  ownerFetchTelemetryOverview,
  ownerGrantPlanTier,
  ownerReplySupportTicket,
  ownerSaveFeatureFlag,
  ownerSaveProviderConfig,
} from '../utils/platformApi';

export type OwnerOpsTabKind = 'usageBilling' | 'support' | 'flagsBroadcast';

interface OwnerOperationsTabsProps {
  tab: OwnerOpsTabKind;
  users: OwnerManagedUser[];
  onActionCompleted?: (toastMessage: string) => void;
}

export const OwnerOperationsTabs: React.FC<OwnerOperationsTabsProps> = ({
  tab,
  users,
  onActionCompleted,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Telemetry & Billing state
  const [telemetryData, setTelemetryData] = useState<Awaited<
    ReturnType<typeof ownerFetchTelemetryOverview>
  > | null>(null);
  const [billingData, setBillingData] = useState<Awaited<
    ReturnType<typeof ownerFetchBillingOverview>
  > | null>(null);

  // Plan & Quota override form
  const [targetUid, setTargetUid] = useState('');
  const [targetPlanTier, setTargetPlanTier] = useState<PlanTier>('pro');
  const [bonusCreditsInput, setBonusCreditsInput] = useState('25');
  const [resetTodayChecked, setResetTodayChecked] = useState(false);
  const [overrideReason, setOverrideReason] = useState('Owner complimentary adjustment');
  const [confirmOverrideChecked, setConfirmOverrideChecked] = useState(false);
  const [submittingOverride, setSubmittingOverride] = useState(false);

  // Support state
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'in_review' | 'resolved' | 'closed'>('all');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, { status: SupportTicketItem['status']; reply: string }>>({});
  const [savingTicketId, setSavingTicketId] = useState<string | null>(null);

  // Flags, Provider Configs, Broadcast
  const [flags, setFlags] = useState<FeatureFlagItem[]>([]);
  const [providerConfigs, setProviderConfigs] = useState<ProviderConfigItem[]>([]);
  const [newFlagKey, setNewFlagKey] = useState('');
  const [newFlagLabel, setNewFlagLabel] = useState('');
  const [newFlagDesc, setNewFlagDesc] = useState('');
  const [newFlagTier, setNewFlagTier] = useState<'all' | 'pro' | 'enterprise' | 'owner_only'>('all');
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcastPriority, setBroadcastPriority] = useState<'info' | 'warning' | 'critical' | 'success'>('info');
  const [confirmBroadcast, setConfirmBroadcast] = useState(false);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  useEffect(() => {
    if (!targetUid && users.length > 0) {
      setTargetUid(users[0].uid);
    }
  }, [users, targetUid]);

  const loadTabData = async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'usageBilling') {
        const [tel, bill] = await Promise.all([
          ownerFetchTelemetryOverview(),
          ownerFetchBillingOverview(),
        ]);
        setTelemetryData(tel);
        setBillingData(bill);
      } else if (tab === 'support') {
        const list = await ownerFetchSupportTickets();
        setTickets(list);
      } else if (tab === 'flagsBroadcast') {
        const res = await ownerFetchFlagsAndProviders();
        if (res) {
          setFlags(res.flags);
          setProviderConfigs(res.providerConfigs);
        }
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to load owner operations data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTabData();
  }, [tab]);

  const notifyDone = (msg: string) => {
    setFeedback(msg);
    setError(null);
    onActionCompleted?.(msg);
    setTimeout(() => setFeedback(null), 4000);
  };

  const handleApplyPlanOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUid || !confirmOverrideChecked || overrideReason.trim().length < 3) {
      setError('Select a user, enter a reason (min 3 chars), and check owner confirmation.');
      return;
    }
    setSubmittingOverride(true);
    setError(null);
    try {
      const res = await ownerGrantPlanTier({
        uid: targetUid,
        planTier: targetPlanTier,
        reason: overrideReason.trim(),
      });
      if (!res.ok) {
        setError(res.error || 'Failed to update plan tier.');
      } else {
        setConfirmOverrideChecked(false);
        notifyDone(`Updated user plan to ${targetPlanTier.toUpperCase()}.`);
        await loadTabData();
      }
    } finally {
      setSubmittingOverride(false);
    }
  };

  const handleApplyQuotaAdjustment = async () => {
    if (!targetUid || !confirmOverrideChecked || overrideReason.trim().length < 3) {
      setError('Select a user, enter a reason (min 3 chars), and check owner confirmation.');
      return;
    }
    const parsedBonus = Number(bonusCreditsInput);
    setSubmittingOverride(true);
    setError(null);
    try {
      const res = await ownerAdjustUserQuota({
        uid: targetUid,
        bonusCredits: Number.isFinite(parsedBonus) ? parsedBonus : undefined,
        resetToday: resetTodayChecked,
        reason: overrideReason.trim(),
      });
      if (!res.ok) {
        setError(res.error || 'Failed to adjust quota.');
      } else {
        setConfirmOverrideChecked(false);
        setResetTodayChecked(false);
        notifyDone('Applied user quota bonus / reset.');
        await loadTabData();
      }
    } finally {
      setSubmittingOverride(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-purple-200/80">
          {tab === 'usageBilling' &&
            'Server telemetry, UTC ledger aggregates, billing controls, and owner plan/quota overrides.'}
          {tab === 'support' &&
            'Review user support requests and suspended account appeals with immutable audit logging.'}
          {tab === 'flagsBroadcast' &&
            'Manage rollout feature flags, AI provider routing priority, and global user notifications.'}
        </div>
        <button
          type="button"
          onClick={() => void loadTabData()}
          disabled={loading}
          className="px-3 py-1.5 rounded-xl v2-neu-inset border border-white/15 hover:border-sky-400/40 text-xs font-bold text-sky-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {tab === 'usageBilling' && (
        <div className="space-y-6">
          {/* Telemetry Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="v2-neu-card rounded-2xl p-4 border border-sky-500/30 space-y-1">
              <div className="text-[11px] text-purple-200/75 flex items-center justify-between">
                <span>Telemetry Events</span>
                <Activity className="w-4 h-4 text-sky-400" />
              </div>
              <div className="text-2xl font-black text-white tabular-nums">
                {telemetryData?.telemetry.totalEvents ?? 0}
              </div>
              <div className="text-[10.5px] text-sky-300 tabular-nums">
                Avg latency: {Math.round(telemetryData?.telemetry.avgLatencyMs ?? 0)}ms
              </div>
            </div>

            <div className="v2-neu-card rounded-2xl p-4 border border-rose-500/30 space-y-1">
              <div className="text-[11px] text-purple-200/75">Tracked API Errors</div>
              <div className="text-2xl font-black text-white tabular-nums">
                {telemetryData?.telemetry.errorCount ?? 0}
              </div>
              <div className="text-[10.5px] text-rose-300">Server-captured exceptions</div>
            </div>

            <div className="v2-neu-card rounded-2xl p-4 border border-purple-500/30 space-y-1">
              <div className="text-[11px] text-purple-200/75">Monthly AI Tokens</div>
              <div className="text-2xl font-black text-white tabular-nums">
                {(telemetryData?.usageAggregates.totalMonthlyTokens ?? 0).toLocaleString()}
              </div>
              <div className="text-[10.5px] text-purple-300 tabular-nums">
                Est. cost: ${(telemetryData?.usageAggregates.totalEstimatedCostUsd ?? 0).toFixed(4)}
              </div>
            </div>

            <div className="v2-neu-card rounded-2xl p-4 border border-emerald-500/30 space-y-1">
              <div className="text-[11px] text-purple-200/75 flex items-center justify-between">
                <span>Billing Mode</span>
                <CreditCard className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-xl font-black text-white">
                {billingData?.billingEnabled ? 'LIVE' : 'STANDBY (OFF)'}
              </div>
              <div className="text-[10.5px] text-emerald-300 tabular-nums">
                Revenue: ${(billingData?.totalRevenueUsd ?? 0).toFixed(2)} · {billingData?.subscriptions.length ?? 0} subs
              </div>
            </div>
          </div>

          {/* Owner Plan & Quota Override Form */}
          <form
            onSubmit={handleApplyPlanOverride}
            className="v2-neu-card rounded-3xl p-5 border border-amber-500/35 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>Owner Plan &amp; Quota Adjustment Control</span>
              </h3>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-500/20 text-amber-200">
                Server Audited
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="text-purple-200/80 font-semibold block">Target User</span>
                <select
                  value={targetUid}
                  onChange={(e) => setTargetUid(e.target.value)}
                  className="w-full v2-neu-inset border border-white/15 rounded-xl px-3 py-2 text-white bg-[#130e24] outline-none"
                >
                  {users.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.displayName} ({u.email || u.uid}) [{u.planTier || 'free'}]
                    </option>
                  ))}
                  {users.length === 0 && <option value="">No users loaded</option>}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-purple-200/80 font-semibold block">Subscription Plan Tier</span>
                <select
                  value={targetPlanTier}
                  onChange={(e) => setTargetPlanTier(e.target.value as PlanTier)}
                  className="w-full v2-neu-inset border border-white/15 rounded-xl px-3 py-2 text-white bg-[#130e24] outline-none"
                >
                  <option value="free">Free</option>
                  <option value="pro">Pro (Owner Grant)</option>
                  <option value="enterprise">Enterprise (Owner Grant)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-purple-200/80 font-semibold block">Bonus Credits Grant</span>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={bonusCreditsInput}
                  onChange={(e) => setBonusCreditsInput(e.target.value)}
                  className="w-full v2-neu-inset border border-white/15 rounded-xl px-3 py-2 text-white outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
              <input
                type="text"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Audit reason (required, min 3 characters)..."
                aria-label="Owner override audit reason"
                className="w-full v2-neu-inset border border-white/15 rounded-xl px-3 py-2 text-white outline-none"
              />
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-purple-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resetTodayChecked}
                    onChange={(e) => setResetTodayChecked(e.target.checked)}
                    className="accent-sky-400"
                  />
                  <span>Reset Today&apos;s UTC Quota</span>
                </label>
                <label className="flex items-center gap-2 text-amber-200 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmOverrideChecked}
                    onChange={(e) => setConfirmOverrideChecked(e.target.checked)}
                    className="accent-amber-400"
                  />
                  <span>Confirm Owner Mutation</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={submittingOverride || !confirmOverrideChecked}
                className="electric-purple-btn px-4 py-2 rounded-xl font-bold text-white cursor-pointer disabled:opacity-45"
              >
                {submittingOverride ? 'Applying...' : 'Apply Plan Tier'}
              </button>
              <button
                type="button"
                disabled={submittingOverride || !confirmOverrideChecked}
                onClick={() => void handleApplyQuotaAdjustment()}
                className="px-4 py-2 rounded-xl bg-sky-600/25 hover:bg-sky-600/40 border border-sky-400/45 text-sky-100 font-bold cursor-pointer disabled:opacity-45"
              >
                Grant Bonus / Reset Quota
              </button>
            </div>
          </form>

          {/* Subscriptions & Active Usage Ledgers */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
            <div className="v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-3">
              <h3 className="text-sm font-bold text-white">Subscriptions ({billingData?.subscriptions.length ?? 0})</h3>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {(billingData?.subscriptions || []).map((sub: SubscriptionRecord) => (
                  <div
                    key={sub.userId}
                    className="p-3 rounded-xl v2-neu-inset border border-white/10 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] text-white truncate">{sub.userId}</div>
                      <div className="text-[10px] text-purple-200/70">
                        Provider: {sub.provider} · Updated {new Date(sub.updatedAt).toLocaleDateString()}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-purple-500/25 border border-purple-400/40 font-bold uppercase text-[10px] text-purple-100">
                      {sub.planTier} ({sub.status})
                    </span>
                  </div>
                ))}
                {(billingData?.subscriptions || []).length === 0 && (
                  <p className="text-gray-400 italic">No non-default subscription records yet.</p>
                )}
              </div>
            </div>

            <div className="v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-3">
              <h3 className="text-sm font-bold text-white">
                Active Usage Ledgers ({telemetryData?.usageAggregates.activeLedgers ?? 0})
              </h3>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {(telemetryData?.usageAggregates.ledgers || []).slice(0, 20).map((ledger: any, idx: number) => (
                  <div
                    key={`${ledger.userId}-${ledger.dateUtc || idx}`}
                    className="p-3 rounded-xl v2-neu-inset border border-white/10 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] text-white truncate">{ledger.userId}</div>
                      <div className="text-[10px] text-purple-200/70">
                        {ledger.dateUtc || ledger.monthUtc} · {(ledger.totalTokens || 0).toLocaleString()} tokens
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-emerald-300 font-bold tabular-nums">
                      ${Number(ledger.estimatedCostUsd || 0).toFixed(4)}
                    </span>
                  </div>
                ))}
                {(telemetryData?.usageAggregates.ledgers || []).length === 0 && (
                  <p className="text-gray-400 italic">No usage ledgers recorded in this window yet.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'support' && (
        <div className="v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <LifeBuoy className="w-4 h-4 text-emerald-400" />
              <span>Support Tickets &amp; Account Appeals ({tickets.length})</span>
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'open', 'in_review', 'resolved', 'closed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setTicketFilter(st)}
                  className={`px-2.5 py-1 rounded-lg border text-[10.5px] font-bold capitalize cursor-pointer ${
                    ticketFilter === st
                      ? 'electric-purple-btn text-white border-purple-400/50'
                      : 'bg-white/5 border-white/10 text-purple-200/75'
                  }`}
                >
                  {st.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
            {tickets
              .filter((t) => ticketFilter === 'all' || t.status === ticketFilter)
              .map((t) => {
                const draft = replyDrafts[t.id] || {
                  status: t.status,
                  reply: t.ownerReply || '',
                };
                return (
                  <div key={t.id} className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-white text-sm">{t.subject}</div>
                        <div className="text-[10.5px] text-purple-200/70">
                          {t.userEmail || t.userId} · Category: <span className="uppercase">{t.category.replace('_', ' ')}</span> ·{' '}
                          {new Date(t.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-purple-500/20 border border-purple-400/35 text-[10px] font-bold uppercase text-purple-100">
                        {t.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="text-gray-200 whitespace-pre-wrap">{t.message}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-white/10">
                      <select
                        value={draft.status}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({
                            ...prev,
                            [t.id]: { ...draft, status: e.target.value as SupportTicketItem['status'] },
                          }))
                        }
                        aria-label={`Status for ticket ${t.id}`}
                        className="v2-neu-inset border border-white/15 rounded-xl px-2.5 py-2 text-white bg-[#130e24] outline-none"
                      >
                        <option value="open">Open</option>
                        <option value="in_review">In Review</option>
                        <option value="resolved">Resolved</option>
                        <option value="closed">Closed</option>
                      </select>
                      <input
                        type="text"
                        value={draft.reply}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({
                            ...prev,
                            [t.id]: { ...draft, reply: e.target.value },
                          }))
                        }
                        placeholder="Write owner reply..."
                        className="sm:col-span-2 v2-neu-inset border border-white/15 rounded-xl px-3 py-2 text-white outline-none"
                      />
                      <button
                        type="button"
                        disabled={savingTicketId === t.id || !draft.reply.trim()}
                        onClick={async () => {
                          setSavingTicketId(t.id);
                          try {
                            const res = await ownerReplySupportTicket({
                              ticketId: t.id,
                              status: draft.status,
                              ownerReply: draft.reply.trim(),
                            });
                            if (res.ok && res.ticket) {
                              setTickets((prev) => prev.map((x) => (x.id === t.id ? res.ticket! : x)));
                              notifyDone(`Replied to support ticket "${t.subject}".`);
                            } else {
                              setError(res.error || 'Failed to update ticket.');
                            }
                          } finally {
                            setSavingTicketId(null);
                          }
                        }}
                        className="electric-purple-btn px-3 py-2 rounded-xl font-bold text-white cursor-pointer disabled:opacity-45"
                      >
                        {savingTicketId === t.id ? 'Saving...' : 'Send Reply'}
                      </button>
                    </div>
                  </div>
                );
              })}
            {tickets.length === 0 && (
              <p className="py-8 text-center text-gray-400 italic">No support tickets submitted yet.</p>
            )}
          </div>
        </div>
      )}

      {tab === 'flagsBroadcast' && (
        <div className="space-y-6 text-xs">
          {/* Feature Flags */}
          <div className="v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-white/10 pb-2.5">
              <Flag className="w-4 h-4 text-sky-400" />
              <span>Feature Flags ({flags.length})</span>
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {flags.map((flag) => (
                <div
                  key={flag.key}
                  className="p-3.5 rounded-2xl v2-neu-inset border border-white/10 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-white flex items-center gap-2">
                      <span>{flag.label}</span>
                      <span className="font-mono text-[10px] text-sky-300">{flag.key}</span>
                    </div>
                    <p className="text-[11px] text-purple-200/70 truncate">{flag.description}</p>
                    <span className="inline-block mt-1 px-2 py-0.5 rounded bg-purple-500/20 text-[10px] font-bold uppercase text-purple-200">
                      Tier: {flag.rolloutTier}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await ownerSaveFeatureFlag({
                        ...flag,
                        enabled: !flag.enabled,
                        reason: `Toggled ${flag.key} to ${!flag.enabled}`,
                      });
                      if (res.ok && res.flag) {
                        setFlags((prev) => prev.map((f) => (f.key === flag.key ? res.flag! : f)));
                        notifyDone(`Feature flag "${flag.key}" ${!flag.enabled ? 'enabled' : 'disabled'}.`);
                      } else {
                        setError(res.error || 'Failed to save flag.');
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl font-bold cursor-pointer shrink-0 ${
                      flag.enabled
                        ? 'bg-emerald-500/25 border border-emerald-400/45 text-emerald-200'
                        : 'bg-white/10 border border-white/15 text-gray-300'
                    }`}
                  >
                    {flag.enabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              ))}
            </div>

            <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 grid grid-cols-1 sm:grid-cols-5 gap-2">
              <input
                type="text"
                value={newFlagKey}
                onChange={(e) => setNewFlagKey(e.target.value)}
                placeholder="flag_key"
                className="v2-neu-inset border border-white/15 rounded-xl px-2.5 py-1.5 text-white font-mono outline-none"
              />
              <input
                type="text"
                value={newFlagLabel}
                onChange={(e) => setNewFlagLabel(e.target.value)}
                placeholder="Label"
                className="v2-neu-inset border border-white/15 rounded-xl px-2.5 py-1.5 text-white outline-none"
              />
              <input
                type="text"
                value={newFlagDesc}
                onChange={(e) => setNewFlagDesc(e.target.value)}
                placeholder="Description"
                className="v2-neu-inset border border-white/15 rounded-xl px-2.5 py-1.5 text-white outline-none"
              />
              <select
                value={newFlagTier}
                onChange={(e) => setNewFlagTier(e.target.value as any)}
                className="v2-neu-inset border border-white/15 rounded-xl px-2.5 py-1.5 text-white bg-[#130e24] outline-none"
              >
                <option value="all">All Users</option>
                <option value="pro">Pro+</option>
                <option value="enterprise">Enterprise</option>
                <option value="owner_only">Owner Only</option>
              </select>
              <button
                type="button"
                onClick={async () => {
                  if (!newFlagKey.trim() || !newFlagLabel.trim()) return;
                  const res = await ownerSaveFeatureFlag({
                    key: newFlagKey.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
                    label: newFlagLabel.trim(),
                    description: newFlagDesc.trim() || newFlagLabel.trim(),
                    enabled: true,
                    rolloutTier: newFlagTier,
                    reason: 'Owner created feature flag',
                  });
                  if (res.ok && res.flag) {
                    setFlags((prev) => [res.flag!, ...prev.filter((f) => f.key !== res.flag!.key)]);
                    setNewFlagKey('');
                    setNewFlagLabel('');
                    setNewFlagDesc('');
                    notifyDone(`Saved feature flag "${res.flag.key}".`);
                  } else {
                    setError(res.error || 'Failed to add flag.');
                  }
                }}
                className="electric-purple-btn px-3 py-1.5 rounded-xl font-bold text-white cursor-pointer"
              >
                Add Flag
              </button>
            </div>
          </div>

          {/* Provider Routing Configs */}
          <div className="v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-white/10 pb-2.5">
              <Sliders className="w-4 h-4 text-purple-300" />
              <span>AI Provider Controls ({providerConfigs.length})</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {providerConfigs.map((cfg) => (
                <div
                  key={cfg.providerId}
                  className="p-3.5 rounded-2xl v2-neu-inset border border-white/10 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-white uppercase flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-amber-300" />
                      <span>{cfg.providerId}</span>
                    </div>
                    <div className="text-[10.5px] text-purple-200/70">
                      Priority #{cfg.priorityOrder} · Max {cfg.maxRequestsPerMinute} RPM ·{' '}
                      {cfg.allowPaidModels ? 'Paid models allowed' : 'Free tier only'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await ownerSaveProviderConfig({
                        ...cfg,
                        enabled: !cfg.enabled,
                        reason: `Owner toggled ${cfg.providerId} enabled=${!cfg.enabled}`,
                      });
                      if (res.ok && res.providerConfig) {
                        setProviderConfigs((prev) =>
                          prev.map((c) => (c.providerId === cfg.providerId ? res.providerConfig! : c))
                        );
                        notifyDone(`Provider ${cfg.providerId} ${!cfg.enabled ? 'enabled' : 'disabled'}.`);
                      } else {
                        setError(res.error || 'Failed to update provider config.');
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl font-bold cursor-pointer ${
                      cfg.enabled
                        ? 'bg-emerald-500/25 border border-emerald-400/45 text-emerald-200'
                        : 'bg-rose-500/25 border border-rose-400/45 text-rose-200'
                    }`}
                  >
                    {cfg.enabled ? 'Active' : 'Disabled'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Broadcast Notification */}
          <div className="v2-neu-card rounded-3xl p-5 border border-amber-500/30 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2 border-b border-white/10 pb-2.5">
              <Bell className="w-4 h-4 text-amber-300" />
              <span>Broadcast In-App Notification to All Users</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={broadcastTitle}
                onChange={(e) => setBroadcastTitle(e.target.value)}
                placeholder="Notification title..."
                className="sm:col-span-2 v2-neu-inset border border-white/15 rounded-xl px-3 py-2 text-white outline-none"
              />
              <select
                value={broadcastPriority}
                onChange={(e) => setBroadcastPriority(e.target.value as any)}
                className="v2-neu-inset border border-white/15 rounded-xl px-3 py-2 text-white bg-[#130e24] outline-none"
              >
                <option value="info">Info</option>
                <option value="success">Success</option>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <textarea
              rows={3}
              value={broadcastMessage}
              onChange={(e) => setBroadcastMessage(e.target.value)}
              placeholder="Announcement body shown in users' Notification Center..."
              className="w-full v2-neu-inset border border-white/15 rounded-xl p-3 text-white outline-none resize-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-amber-200 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmBroadcast}
                  onChange={(e) => setConfirmBroadcast(e.target.checked)}
                  className="accent-amber-400"
                />
                <span>Confirm sending notification to registered users</span>
              </label>
              <button
                type="button"
                disabled={sendingBroadcast || !confirmBroadcast || !broadcastTitle.trim() || !broadcastMessage.trim()}
                onClick={async () => {
                  setSendingBroadcast(true);
                  try {
                    const res = await ownerBroadcastNotification({
                      title: broadcastTitle.trim(),
                      message: broadcastMessage.trim(),
                      priority: broadcastPriority,
                    });
                    if (res.ok) {
                      setBroadcastTitle('');
                      setBroadcastMessage('');
                      setConfirmBroadcast(false);
                      notifyDone(`Broadcast sent to ${res.sentCount ?? 0} account(s).`);
                    } else {
                      setError(res.error || 'Broadcast failed.');
                    }
                  } finally {
                    setSendingBroadcast(false);
                  }
                }}
                className="electric-purple-btn px-4 py-2 rounded-xl font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sendingBroadcast ? 'Sending...' : 'Send Broadcast'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
