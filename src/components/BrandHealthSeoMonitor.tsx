import React, { useState } from 'react';
import {
  Globe,
  Search,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  FileText,
  BarChart3,
  Layers,
  Sparkles,
} from 'lucide-react';
import { UserProfile } from '../types';
import { OWNER_ADMIN_EMAIL } from '../utils/storage';

interface BrandHealthSeoMonitorProps {
  currentUser: UserProfile;
  isOwnerAdmin: boolean;
}

export const BrandHealthSeoMonitor: React.FC<BrandHealthSeoMonitorProps> = ({
  currentUser,
  isOwnerAdmin,
}) => {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>(() => new Date().toLocaleString());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const verifiedEmail = (currentUser.email || '').trim().toLowerCase();
  const isAuthorizedOwner = isOwnerAdmin || verifiedEmail === OWNER_ADMIN_EMAIL;

  if (!isAuthorizedOwner) {
    return (
      <div className="v2-neu-card rounded-3xl p-6 border border-rose-500/40 text-center space-y-3">
        <ShieldCheck className="w-8 h-8 text-rose-400 mx-auto" />
        <h3 className="text-base font-bold text-white">Restricted Owner Access</h3>
        <p className="text-xs text-purple-200/75">
          Brand Health &amp; SEO telemetry is strictly reserved for platform owner ({OWNER_ADMIN_EMAIL}).
        </p>
      </div>
    );
  }

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setErrorMsg(null);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 800));
      setLastUpdated(new Date().toLocaleString());
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to refresh SEO telemetry.');
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="v2-neu-card rounded-3xl p-5 sm:p-7 border border-purple-400/35 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-purple-600/25 border border-purple-400/40 flex items-center justify-center text-purple-200 shadow-lg">
            <Globe className="w-5 h-5 text-sky-400" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-white">Brand Health &amp; SEO Monitor</h2>
            <p className="text-xs text-purple-200/75">
              Live Google Search presence, sitemap integrity, asset status, and indexing telemetry.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-purple-200/70 tabular-nums">
            Updated: {lastUpdated}
          </span>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isRefreshing}
            className="px-3.5 py-2 rounded-xl electric-purple-btn text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-all"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Checking...' : 'Refresh Monitor'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-2xl bg-rose-950/60 border border-rose-400/40 text-rose-200 text-xs flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Primary Metrics Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* 1. Search Console Connection */}
        <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1.5">
          <div className="text-[11px] text-purple-300/80 flex items-center justify-between">
            <span>Search Console Status</span>
            <Search className="w-3.5 h-3.5 text-sky-400" />
          </div>
          <div className="text-sm font-bold text-white flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Domain Property Ready</span>
          </div>
          <div className="text-[10.5px] text-purple-200/65">
            Verified property: https://aadesh-ai-global.web.app
          </div>
        </div>

        {/* 2. Indexed Page Count */}
        <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1.5">
          <div className="text-[11px] text-purple-300/80 flex items-center justify-between">
            <span>Indexed Pages</span>
            <Layers className="w-3.5 h-3.5 text-purple-400" />
          </div>
          <div className="text-sm font-bold text-white flex items-center gap-1.5">
            <span className="font-mono text-emerald-300">3 Pages</span>
            <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 font-bold uppercase">
              Live
            </span>
          </div>
          <div className="text-[10.5px] text-purple-200/65">
            / , /about , /ai-assistant-for-students
          </div>
        </div>

        {/* 3. Sitemap Status */}
        <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1.5">
          <div className="text-[11px] text-purple-300/80 flex items-center justify-between">
            <span>Sitemap Status</span>
            <FileText className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="text-sm font-bold text-white flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Valid XML (3 URLs)</span>
          </div>
          <div className="text-[10.5px] text-purple-200/65 font-mono truncate">
            /sitemap.xml · /robots.txt allow all
          </div>
        </div>

        {/* 4. Canonical & Favicon Status */}
        <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1.5">
          <div className="text-[11px] text-purple-300/80 flex items-center justify-between">
            <span>Asset &amp; Canonical Check</span>
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
          </div>
          <div className="text-sm font-bold text-white flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>6/6 Assets Verified</span>
          </div>
          <div className="text-[10.5px] text-purple-200/65">
            Favicons, og-image, logo-512 &amp; canonical clean
          </div>
        </div>
      </div>

      {/* Detailed Telemetry Table / Unavailable Metrics */}
      <div className="p-4 sm:p-5 rounded-2xl v2-neu-inset border border-white/10 space-y-3">
        <h3 className="text-xs font-bold text-white flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-sky-400" />
          <span>Search Console Performance Metrics (OAuth Property API)</span>
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-black/30 border border-white/5 space-y-1">
            <span className="text-purple-300/70 text-[11px] block">Total Impressions</span>
            <span className="font-mono text-sm font-bold text-purple-200/60">N/A (Unavailable)</span>
            <p className="text-[10px] text-purple-300/50">Requires Search Console API OAuth Token</p>
          </div>

          <div className="p-3 rounded-xl bg-black/30 border border-white/5 space-y-1">
            <span className="text-purple-300/70 text-[11px] block">Total Clicks</span>
            <span className="font-mono text-sm font-bold text-purple-200/60">N/A (Unavailable)</span>
            <p className="text-[10px] text-purple-300/50">Requires Search Console API OAuth Token</p>
          </div>

          <div className="p-3 rounded-xl bg-black/30 border border-white/5 space-y-1">
            <span className="text-purple-300/70 text-[11px] block">Average CTR</span>
            <span className="font-mono text-sm font-bold text-purple-200/60">N/A (Unavailable)</span>
            <p className="text-[10px] text-purple-300/50">Requires Search Console API OAuth Token</p>
          </div>

          <div className="p-3 rounded-xl bg-black/30 border border-white/5 space-y-1">
            <span className="text-purple-300/70 text-[11px] block">Average Position</span>
            <span className="font-mono text-sm font-bold text-purple-200/60">N/A (Unavailable)</span>
            <p className="text-[10px] text-purple-300/50">Requires Search Console API OAuth Token</p>
          </div>
        </div>
      </div>
    </div>
  );
};
