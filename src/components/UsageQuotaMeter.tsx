import React from 'react';
import { Activity, Cpu, RefreshCw, Sparkles, Zap } from 'lucide-react';
import { UsageSummaryPayload } from '../types';

interface UsageQuotaMeterProps {
  usage: UsageSummaryPayload | null;
  loading?: boolean;
  onRefresh?: () => void;
  onOpenPlans?: () => void;
  compact?: boolean;
}

const FEATURE_LABELS: Array<{ key: string; label: string }> = [
  { key: 'ai_chat', label: 'AI Messages' },
  { key: 'image_generate', label: 'Image Studio' },
  { key: 'image_analyze', label: 'Vision Analysis' },
  { key: 'voice_tts', label: 'Voice Synthesis' },
  { key: 'voice_stt', label: 'Speech Transcribe' },
  { key: 'research', label: 'Web Research' },
  { key: 'study', label: 'Study Mode' },
  { key: 'file_analyze', label: 'File Analysis' },
];

export const UsageQuotaMeter: React.FC<UsageQuotaMeterProps> = ({
  usage,
  loading = false,
  onRefresh,
  onOpenPlans,
  compact = false,
}) => {
  if (!usage) {
    return (
      <div className="rounded-2xl v2-neu-inset border border-purple-400/20 p-4 text-xs text-purple-200/75 flex items-center justify-between gap-2">
        <span>Sign in to view server-verified UTC daily and monthly AI quotas.</span>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="px-2.5 py-1.5 rounded-xl bg-purple-600/25 hover:bg-purple-600/40 text-white font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
        )}
      </div>
    );
  }

  const aiDaily = usage.daily.features?.ai_chat || {
    used: 0,
    limit: usage.plan?.dailyAiMessages || 60,
    remaining: usage.plan?.dailyAiMessages || 60,
  };
  const aiDailyPct = Math.min(
    100,
    Math.round((aiDaily.used / Math.max(1, aiDaily.limit)) * 100)
  );
  const monthlyPct = Math.min(
    100,
    Math.round(
      (usage.monthly.aiMessagesUsed / Math.max(1, usage.monthly.aiMessagesLimit)) * 100
    )
  );

  const visibleFeatures = FEATURE_LABELS.filter((f) =>
    compact ? ['ai_chat', 'image_generate', 'voice_tts', 'research'].includes(f.key) : true
  );

  const providers = Object.entries(usage.daily.providerBreakdown || {}).sort(
    (a, b) => b[1] - a[1]
  );

  return (
    <div className="rounded-2xl v2-neu-inset border border-purple-400/25 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-4 h-4 text-sky-300 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-white flex items-center gap-2 flex-wrap">
              <span>Server Quota &amp; Usage ({usage.dateUtc} UTC)</span>
              <span className="px-2 py-0.5 rounded-full bg-purple-500/25 border border-purple-400/40 text-[10px] font-black uppercase text-purple-100">
                {usage.plan?.name || usage.planTier}
              </span>
              {usage.bonusCredits > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold text-emerald-200 tabular-nums">
                  +{usage.bonusCredits} bonus credits
                </span>
              )}
            </div>
            <p className="text-[11px] text-purple-200/70">
              Resets daily at 00:00 UTC · Estimated cost today: ${usage.daily.estimatedCostUsd.toFixed(4)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh usage summary"
              className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-purple-100 flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
          {onOpenPlans && (
            <button
              type="button"
              onClick={onOpenPlans}
              className="px-3 py-1.5 rounded-xl electric-purple-btn text-[11px] font-bold text-white flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              <span>Compare Plans</span>
            </button>
          )}
        </div>
      </div>

      {/* Primary Daily & Monthly AI Messages Bars */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="p-3 rounded-xl bg-[#0e091f]/80 border border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-purple-100">Daily AI Quota (UTC)</span>
            <span className="font-mono font-bold text-white tabular-nums">
              {aiDaily.used} / {aiDaily.limit}
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                aiDailyPct >= 95
                  ? 'bg-rose-500'
                  : aiDailyPct >= 80
                  ? 'bg-amber-400'
                  : 'bg-gradient-to-r from-sky-500 to-purple-500'
              }`}
              style={{ width: `${aiDailyPct}%` }}
            />
          </div>
          <div className="text-[10px] text-purple-200/70">
            {aiDaily.remaining} requests remaining today
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[#0e091f]/80 border border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-purple-100">Monthly AI Allowance ({usage.monthUtc})</span>
            <span className="font-mono font-bold text-white tabular-nums">
              {usage.monthly.aiMessagesUsed} / {usage.monthly.aiMessagesLimit}
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                monthlyPct >= 95
                  ? 'bg-rose-500'
                  : monthlyPct >= 80
                  ? 'bg-amber-400'
                  : 'bg-gradient-to-r from-purple-500 to-fuchsia-400'
              }`}
              style={{ width: `${monthlyPct}%` }}
            />
          </div>
          <div className="text-[10px] text-purple-200/70 tabular-nums">
            {usage.monthly.totalTokens.toLocaleString()} tokens processed this month
          </div>
        </div>
      </div>

      {/* Feature-by-Feature UTC Quota Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {visibleFeatures.map((feat) => {
          const metric = usage.daily.features?.[feat.key] || { used: 0, limit: 0, remaining: 0 };
          const pct = Math.min(100, Math.round((metric.used / Math.max(1, metric.limit)) * 100));
          return (
            <div
              key={feat.key}
              className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-1"
            >
              <div className="text-[10.5px] font-bold text-purple-100 truncate">{feat.label}</div>
              <div className="text-xs font-black text-white tabular-nums">
                {metric.used}
                <span className="text-[10px] font-semibold text-purple-200/65"> / {metric.limit}</span>
              </div>
              <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full ${
                    pct >= 90 ? 'bg-rose-400' : pct >= 75 ? 'bg-amber-400' : 'bg-sky-400'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Provider Breakdown */}
      {providers.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-1 text-[10.5px]">
          <span className="inline-flex items-center gap-1 font-bold text-purple-200/80">
            <Cpu className="w-3.5 h-3.5 text-purple-300" />
            <span>Today&apos;s Provider Routing:</span>
          </span>
          {providers.map(([prov, count]) => (
            <span
              key={prov}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-purple-500/15 border border-purple-400/25 text-purple-100 font-semibold capitalize tabular-nums"
            >
              <Zap className="w-2.5 h-2.5 text-amber-300" />
              {prov}: {count}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
