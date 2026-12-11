import React, { useEffect, useState } from 'react';
import {
  Check,
  Crown,
  Info,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { PlanTier, SubscriptionPlanSpec, SubscriptionRecord } from '../types';
import { fetchBillingPlans, requestBillingCheckout } from '../utils/platformApi';

interface PricingUpgradeViewProps {
  isOpen: boolean;
  onClose: () => void;
  currentTier?: PlanTier;
  onOpenSupport?: () => void;
}

export const PricingUpgradeView: React.FC<PricingUpgradeViewProps> = ({
  isOpen,
  onClose,
  currentTier = 'free',
  onOpenSupport,
}) => {
  const [loading, setLoading] = useState(false);
  const [billingEnabled, setBillingEnabled] = useState(false);
  const [plans, setPlans] = useState<SubscriptionPlanSpec[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    setFeedback(null);
    void fetchBillingPlans()
      .then((res) => {
        if (!active || !res) return;
        setBillingEnabled(res.billingEnabled);
        setPlans(res.plans);
        setSubscription(res.subscription);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const activeTier = subscription?.planTier || currentTier;

  const handleCheckoutAttempt = async (tier: PlanTier) => {
    setFeedback(null);
    const res = await requestBillingCheckout(tier);
    if (!res.ok) {
      setFeedback(
        res.error ||
          'Paid checkout is disabled right now (BILLING_ENABLED=false). Zero charges are active.'
      );
      return;
    }
    setFeedback('Checkout session initiated.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Subscription Plans and Quota Tiers"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto scroll-pane rounded-3xl glass-card border border-purple-400/40 bg-[#0d081c]/98 p-5 sm:p-7 shadow-[0_24px_80px_rgba(4,2,16,0.95)] space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-purple-300 mb-1">
              <Crown className="w-3.5 h-3.5 text-amber-300" />
              <span>Aadesh AI Global Plans</span>
            </div>
            <h2 className="text-lg sm:text-xl font-black text-white">
              Transparent Quotas &amp; Subscription Tiers
            </h2>
            <p className="text-xs text-purple-200/75 mt-1">
              Active Tier: <strong className="text-white uppercase">{activeTier}</strong> ·{' '}
              {subscription?.status === 'owner_granted'
                ? 'Owner-Granted Access'
                : 'Standard Workspace'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close plans modal"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-purple-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Billing Status Transparency Banner */}
        <div className="rounded-2xl bg-sky-950/45 border border-sky-400/35 px-4 py-3 flex items-start gap-2.5 text-xs text-sky-100">
          <Info className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
          <div>
            {billingEnabled ? (
              <span>
                Online checkout is enabled via verified payment webhooks. All plan entitlements are verified server-side.
              </span>
            ) : (
              <span>
                <strong>No Active Charges:</strong> Self-serve paid checkout is disabled by platform policy (<code>BILLING_ENABLED=false</code>). All core AI features operate on Free tier quotas unless granted Pro or Enterprise access by the platform owner.
              </span>
            )}
          </div>
        </div>

        {/* Billing Cycle Toggle */}
        <div className="flex items-center justify-center gap-2">
          {(['monthly', 'yearly'] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCycle(c)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                cycle === c
                  ? 'electric-purple-btn border-purple-400/60 text-white'
                  : 'bg-white/5 border-white/10 text-purple-200/75'
              }`}
            >
              {c === 'monthly' ? 'Monthly Display' : 'Annual Display (Save ~17%)'}
            </button>
          ))}
        </div>

        {loading && (!plans || plans.length === 0) ? (
          <div className="py-10 text-center text-xs text-purple-200">Loading plan specifications...</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(plans || []).map((plan) => {
              const isCurrent = activeTier === plan.tier;
              const price = cycle === 'monthly' ? plan.monthlyPriceUsd : plan.yearlyPriceUsd;
              return (
                <div
                  key={plan.tier}
                  className={`rounded-2xl p-4 border flex flex-col justify-between space-y-4 ${
                    plan.tier === 'pro'
                      ? 'bg-gradient-to-b from-purple-900/40 to-[#110b24] border-purple-400/60 shadow-[0_0_32px_rgba(147,51,234,0.2)]'
                      : 'v2-neu-inset border-white/15'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-black text-white flex items-center gap-1.5">
                        {plan.tier === 'enterprise' ? (
                          <ShieldCheck className="w-4 h-4 text-amber-300" />
                        ) : plan.tier === 'pro' ? (
                          <Sparkles className="w-4 h-4 text-purple-300" />
                        ) : (
                          <Zap className="w-4 h-4 text-sky-300" />
                        )}
                        {plan.name}
                      </span>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold text-emerald-200">
                          Current
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-purple-200/75 min-h-[32px]">{plan.tagline}</p>

                    <div className="flex items-baseline gap-1">
                      <span className="text-2xl font-black text-white tabular-nums">
                        ${price}
                      </span>
                      <span className="text-[11px] text-purple-200/65">
                        / {cycle === 'monthly' ? 'month' : 'year'}
                      </span>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-white/10">
                      {(plan.highlights || []).map((h) => (
                        <div key={h} className="flex items-start gap-2 text-[11px] text-purple-100">
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{h}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {isCurrent ? (
                    <div className="w-full py-2 rounded-xl bg-white/5 border border-white/15 text-center text-xs font-bold text-purple-200">
                      Active Workspace Tier
                    </div>
                  ) : plan.tier === 'free' ? (
                    <div className="w-full py-2 rounded-xl bg-white/5 border border-white/10 text-center text-xs font-semibold text-purple-200/70">
                      Included by Default
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleCheckoutAttempt(plan.tier)}
                      className="w-full py-2.5 px-3 rounded-xl electric-purple-btn text-xs font-bold text-white cursor-pointer"
                    >
                      {billingEnabled ? `Upgrade to ${plan.name}` : `Request ${plan.name} Access`}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className="rounded-xl bg-amber-950/60 border border-amber-400/40 px-3.5 py-2.5 text-xs text-amber-100 flex items-center justify-between gap-2"
          >
            <span>{feedback}</span>
            {onOpenSupport && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSupport();
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/40 text-amber-100 font-bold shrink-0 cursor-pointer"
              >
                Contact Owner
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
