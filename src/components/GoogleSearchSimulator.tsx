import React, { useMemo, useState } from 'react';
import {
  Search,
  Smartphone,
  Monitor,
  Globe,
  Image as ImageIcon,
  ShieldAlert,
  CheckCircle2,
  Clock,
  ExternalLink,
  AlertTriangle,
  Sparkles,
  Calendar,
  Building2,
} from 'lucide-react';
import {
  FAVICON_AND_LOGO_ASSETS,
  GBP_ASSESSMENT,
  OFFICIAL_BRAND_IDENTITY,
  SOCIAL_BRAND_SPEC,
  THIRTY_DAY_ROADMAP,
} from '../utils/seoBrandSpec';

type PreviewViewport = 'desktop' | 'mobile';
type SimulatorPanelTab = 'serp' | 'favicons' | 'brand_social' | 'roadmap';
type PagePresetId = 'home' | 'students' | 'about';

const PAGE_PRESETS: Record<
  PagePresetId,
  {
    label: string;
    urlDisplay: string;
    breadcrumb: string;
    title: string;
    description: string;
    queryDefault: string;
  }
> = {
  home: {
    label: 'Homepage (/)',
    urlDisplay: 'https://aadesh-ai-global.web.app',
    breadcrumb: 'https://aadesh-ai-global.web.app/',
    title: OFFICIAL_BRAND_IDENTITY.homepageTitle,
    description: OFFICIAL_BRAND_IDENTITY.homepageDescription,
    queryDefault: 'Aadesh AI Global',
  },
  students: {
    label: 'Students Guide (/ai-assistant-for-students)',
    urlDisplay: 'https://aadesh-ai-global.web.app › ai-assistant-for-students',
    breadcrumb: 'https://aadesh-ai-global.web.app/ai-assistant-for-students',
    title: OFFICIAL_BRAND_IDENTITY.studentTitle,
    description:
      'Explore Aadesh AI Global, a multilingual AI assistant for students. Get help understanding topics, asking questions, studying, and translating text.',
    queryDefault: 'Aadesh AI Global student assistant',
  },
  about: {
    label: 'About Page (/about)',
    urlDisplay: 'https://aadesh-ai-global.web.app › about',
    breadcrumb: 'https://aadesh-ai-global.web.app/about',
    title: OFFICIAL_BRAND_IDENTITY.aboutTitle,
    description:
      'Learn about Aadesh AI Global, created by Aadesh Jaisi. Discover why this multilingual AI assistant was built for students and everyday users worldwide.',
    queryDefault: 'Who created Aadesh AI Global',
  },
};

export const GoogleSearchSimulator: React.FC = () => {
  const [activeTab, setActiveTab] = useState<SimulatorPanelTab>('serp');
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [presetId, setPresetId] = useState<PagePresetId>('home');
  const [query, setQuery] = useState<string>(PAGE_PRESETS.home.queryDefault);
  const [customTitle, setCustomTitle] = useState<string>(PAGE_PRESETS.home.title);
  const [customDescription, setCustomDescription] = useState<string>(
    PAGE_PRESETS.home.description
  );
  const [includeImagePreview, setIncludeImagePreview] = useState(true);
  const [includeSitelinks, setIncludeSitelinks] = useState(true);

  const activePreset = PAGE_PRESETS[presetId];

  const selectPreset = (id: PagePresetId) => {
    setPresetId(id);
    setQuery(PAGE_PRESETS[id].queryDefault);
    setCustomTitle(PAGE_PRESETS[id].title);
    setCustomDescription(PAGE_PRESETS[id].description);
  };

  const titleStats = useMemo(() => {
    const len = customTitle.trim().length;
    if (len < 30) return { len, label: 'Too short (< 30 chars)', tone: 'text-amber-300' };
    if (len > 60) return { len, label: 'May truncate (> 60 chars)', tone: 'text-amber-300' };
    return { len, label: 'Optimal snippet length (30–60)', tone: 'text-emerald-300' };
  }, [customTitle]);

  const descStats = useMemo(() => {
    const len = customDescription.trim().length;
    if (len < 120) return { len, label: 'Short (< 120 chars)', tone: 'text-amber-300' };
    if (len > 160) return { len, label: 'May truncate (> 160 chars)', tone: 'text-amber-300' };
    return { len, label: 'Optimal snippet length (120–160)', tone: 'text-emerald-300' };
  }, [customDescription]);

  return (
    <div className="space-y-6 text-slate-100">
      {/* Mandatory Clear Notice Banner */}
      <div
        role="note"
        className="rounded-xl border border-amber-400/35 bg-amber-950/35 px-4 py-3 flex items-start gap-3 text-xs text-amber-100"
      >
        <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-bold text-amber-200">
            Illustrative Google Search Preview. This is not a live Google search result or a guaranteed Google display.
          </p>
          <p className="text-amber-100/80">
            This simulator uses live project brand assets for design and snippet testing only. Actual Google display, sitelinks, knowledge panels, and favicons depend on Google crawling and indexing.
          </p>
        </div>
      </div>

      {/* Top Panel Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div className="space-y-0.5">
          <h2 className="text-lg font-extrabold tracking-tight text-white">
            Aadesh AI Global — Search &amp; Brand Simulator
          </h2>
          <p className="text-xs text-slate-400">
            Canonical target: https://aadesh-ai-global.web.app/ · Created by Aadesh Jaisi
          </p>
        </div>

        <div
          role="tablist"
          aria-label="SEO simulator sections"
          className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0d0a1c] border border-white/10"
        >
          {(
            [
              { id: 'serp', label: 'Search Preview' },
              { id: 'favicons', label: 'Favicon & Assets' },
              { id: 'brand_social', label: 'Social & Business Profile' },
              { id: 'roadmap', label: '30-Day Roadmap' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === tab.id
                  ? 'bg-purple-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: SEARCH RESULT SIMULATOR */}
      {activeTab === 'serp' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Live Sandbox Controls */}
          <div className="lg:col-span-4 rounded-2xl border border-white/10 bg-[#0d0a1c] p-5 space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 block">
                Page Preset
              </label>
              <div className="grid grid-cols-1 gap-1.5">
                {(Object.keys(PAGE_PRESETS) as PagePresetId[]).map((pid) => (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => selectPreset(pid)}
                    className={`text-left px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      presetId === pid
                        ? 'border-purple-400/60 bg-purple-600/20 text-white'
                        : 'border-white/10 bg-white/[0.02] text-slate-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    {PAGE_PRESETS[pid].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 block">
                Preview Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setViewport('desktop')}
                  className={`py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    viewport === 'desktop'
                      ? 'border-purple-400 bg-purple-600/25 text-white'
                      : 'border-white/10 text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>Desktop</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewport('mobile')}
                  className={`py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    viewport === 'mobile'
                      ? 'border-purple-400 bg-purple-600/25 text-white'
                      : 'border-white/10 text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Mobile</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sim-query" className="text-xs font-semibold text-slate-300 block">
                Simulated Search Query
              </label>
              <input
                id="sim-query"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#070510] border border-white/15 text-xs text-white focus:border-purple-400 outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="sim-title" className="font-semibold text-slate-300">
                  Page Title Preview
                </label>
                <span className={`font-mono tabular-nums text-[11px] ${titleStats.tone}`}>
                  {titleStats.len} chars
                </span>
              </div>
              <input
                id="sim-title"
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#070510] border border-white/15 text-xs text-white focus:border-purple-400 outline-none"
              />
              <p className={`text-[11px] ${titleStats.tone}`}>{titleStats.label}</p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="sim-desc" className="font-semibold text-slate-300">
                  Meta Description Preview
                </label>
                <span className={`font-mono tabular-nums text-[11px] ${descStats.tone}`}>
                  {descStats.len} chars
                </span>
              </div>
              <textarea
                id="sim-desc"
                rows={3}
                value={customDescription}
                onChange={(e) => setCustomDescription(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#070510] border border-white/15 text-xs text-white focus:border-purple-400 outline-none resize-none"
              />
              <p className={`text-[11px] ${descStats.tone}`}>{descStats.label}</p>
            </div>

            <div className="space-y-2 pt-1 text-xs text-slate-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSitelinks}
                  onChange={(e) => setIncludeSitelinks(e.target.checked)}
                  className="accent-purple-500"
                />
                <span>Show example sitelinks (illustrative)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeImagePreview}
                  onChange={(e) => setIncludeImagePreview(e.target.checked)}
                  className="accent-purple-500"
                />
                <span>Show image &amp; OG card thumbnail</span>
              </label>
            </div>
          </div>

          {/* Right: Illustrative SERP Frame */}
          <div className="lg:col-span-8 space-y-5">
            <div
              className={`mx-auto rounded-2xl border border-slate-700/80 bg-white text-slate-900 shadow-2xl overflow-hidden transition-all ${
                viewport === 'mobile' ? 'max-w-[390px]' : 'w-full'
              }`}
            >
              {/* Neutral Search Engine Bar Simulation (No Google Trademark Logo) */}
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <span className="text-xs font-bold text-slate-500 tracking-tight whitespace-nowrap shrink-0">
                    Search Preview
                  </span>
                  <div className="flex-1 min-w-0 flex items-center gap-2 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs text-slate-800 shadow-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{query || 'Aadesh AI Global'}</span>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                  {viewport === 'mobile' ? '390px' : 'Desktop'}
                </span>
              </div>

              {/* Main Result Canvas */}
              <div
                className={`p-5 ${
                  viewport === 'desktop'
                    ? 'grid grid-cols-1 xl:grid-cols-12 gap-6 items-start'
                    : 'space-y-5'
                }`}
              >
                {/* Left Organic Listing */}
                <div className={viewport === 'desktop' ? 'xl:col-span-7 space-y-5' : 'space-y-4'}>
                  {/* Organic Search Result */}
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <div className="w-7 h-7 rounded-full border border-slate-200 bg-[#070510] flex items-center justify-center overflow-hidden shrink-0">
                        <img
                          src="/favicon.png"
                          alt="Aadesh AI Global favicon"
                          width="28"
                          height="28"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 leading-tight">
                        <div className="text-sm font-medium text-slate-900 truncate">
                          Aadesh AI Global
                        </div>
                        <div className="text-xs text-slate-600 truncate">
                          {activePreset.urlDisplay}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <h3 className="text-lg sm:text-xl font-medium text-[#1a0dab] leading-snug hover:underline">
                          {customTitle}
                        </h3>
                        <p className="text-xs sm:text-sm text-[#4d5156] leading-relaxed">
                          {customDescription}
                        </p>
                      </div>
                      {includeImagePreview && viewport === 'mobile' && (
                        <img
                          src="/logo-512.png"
                          alt="Aadesh AI Global emblem thumbnail"
                          width="64"
                          height="64"
                          className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                        />
                      )}
                    </div>

                    {/* Illustrative Sitelinks */}
                    {includeSitelinks && (
                      <div
                        className={`pt-2 grid gap-3 ${
                          viewport === 'mobile' ? 'grid-cols-1' : 'grid-cols-2'
                        }`}
                      >
                        <div className="border-t border-slate-100 pt-2">
                          <div className="text-sm font-medium text-[#1a0dab]">
                            AI Assistant for Students
                          </div>
                          <p className="text-xs text-slate-600 line-clamp-2">
                            Study support, document summaries, and explanations in 19 languages.
                          </p>
                        </div>
                        <div className="border-t border-slate-100 pt-2">
                          <div className="text-sm font-medium text-[#1a0dab]">
                            About Aadesh AI Global
                          </div>
                          <p className="text-xs text-slate-600 line-clamp-2">
                            Created by Aadesh Jaisi. Mission, features, and multilingual platform overview.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Social Profiles Placeholder Notice inside Result Stack */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
                      <span>Official Social Profiles</span>
                      <span className="text-[11px] font-mono text-amber-700">
                        Unavailable (Pending Creation)
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      Social profiles for Aadesh AI Global are not created yet. Do not add unverified social URLs or connect external third-party listings.
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {SOCIAL_BRAND_SPEC.platforms.slice(0, 3).map((item) => (
                        <div
                          key={item.platform}
                          className="rounded-lg border border-dashed border-slate-300 bg-white px-2.5 py-2 text-[11px]"
                        >
                          <div className="font-semibold text-slate-800">{item.platform}</div>
                          <div className="text-slate-500">Unavailable</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Right: Organization Information & OG Image Preview */}
                <div
                  className={
                    viewport === 'desktop'
                      ? 'xl:col-span-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3'
                      : 'rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3'
                  }
                >
                  <div className="flex items-center gap-3 border-b border-slate-200 pb-3">
                    <img
                      src="/logo-512.png"
                      alt="Aadesh AI Global Organization logo"
                      width="48"
                      height="48"
                      className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-base font-bold text-slate-900 truncate">
                        Aadesh AI Global
                      </div>
                      <div className="text-xs text-slate-600">
                        Multilingual AI Software Platform
                      </div>
                    </div>
                  </div>

                  {includeImagePreview && (
                    <div className="space-y-1">
                      <img
                        src="/og-image.jpg"
                        alt="Aadesh AI Global Open Graph 1200x630 social preview"
                        width="1200"
                        height="630"
                        className="w-full h-auto rounded-lg border border-slate-200 object-cover"
                      />
                      <div className="text-[11px] text-slate-500 flex justify-between">
                        <span>og-image.jpg preview</span>
                        <span className="font-mono tabular-nums">1200 × 630</span>
                      </div>
                    </div>
                  )}

                  <dl className="space-y-1.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Creator</dt>
                      <dd className="font-semibold text-slate-900">Aadesh Jaisi</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Tagline</dt>
                      <dd className="font-medium text-slate-800">One AI. Endless Possibilities.</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Website</dt>
                      <dd className="font-mono text-[11px] text-purple-700 truncate">
                        aadesh-ai-global.web.app
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Languages</dt>
                      <dd className="font-medium text-slate-800">19 supported</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Social Links</dt>
                      <dd className="text-amber-700 font-medium">Pending official setup</dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: FAVICON & ASSET MATRIX */}
      {activeTab === 'favicons' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Dark Browser Tab Preview */}
            <div className="rounded-xl border border-white/10 bg-[#0d0a1c] p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-300">
                Dark Browser Tab &amp; Google Dark Theme Favicon Preview
              </div>
              <div className="rounded-lg bg-[#202124] px-3 py-2 flex items-center gap-2.5 max-w-xs border border-white/10">
                <img src="/favicon.png" alt="Dark tab favicon 16px" width="16" height="16" className="w-4 h-4 rounded-xs" />
                <span className="text-xs text-white truncate">Aadesh AI Global | Multilingual AI Assistant</span>
              </div>
            </div>

            {/* Light Browser Tab Preview */}
            <div className="rounded-xl border border-white/10 bg-[#0d0a1c] p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-300">
                Light Browser Tab &amp; Google Light Theme Favicon Preview
              </div>
              <div className="rounded-lg bg-slate-100 px-3 py-2 flex items-center gap-2.5 max-w-xs border border-slate-300">
                <img src="/favicon.png" alt="Light tab favicon 16px" width="16" height="16" className="w-4 h-4 rounded-xs" />
                <span className="text-xs text-slate-900 font-medium truncate">Aadesh AI Global | Multilingual AI Assistant</span>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#0d0a1c]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-white/[0.04] text-slate-300 border-b border-white/10">
                <tr>
                  <th className="py-3 px-4 font-semibold">Preview</th>
                  <th className="py-3 px-4 font-semibold">Asset</th>
                  <th className="py-3 px-4 font-semibold">Public Path</th>
                  <th className="py-3 px-4 font-semibold">Dimensions / Format</th>
                  <th className="py-3 px-4 font-semibold">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {FAVICON_AND_LOGO_ASSETS.map((asset) => (
                  <tr key={asset.path} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-4">
                      <img
                        src={asset.path}
                        alt={asset.name}
                        className="w-10 h-10 rounded-lg object-cover border border-white/15 bg-[#070510]"
                      />
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-white">{asset.name}</td>
                    <td className="py-2.5 px-4 font-mono text-purple-300">{asset.path}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-300">{asset.format}</td>
                    <td className="py-2.5 px-4 text-slate-300">{asset.usage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SOCIAL & GOOGLE BUSINESS PROFILE */}
      {activeTab === 'brand_social' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-2xl border border-white/10 bg-[#0d0a1c] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Globe className="w-4 h-4 text-purple-300" />
                <span>Social Brand Identity Specification</span>
              </h3>
              <span className="text-[11px] font-semibold text-amber-300">
                Profiles Not Ready Yet
              </span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{SOCIAL_BRAND_SPEC.statusNote}</p>

            <dl className="space-y-2 text-xs border-t border-white/10 pt-3">
              <div>
                <dt className="text-slate-400">Consistent Brand Name</dt>
                <dd className="font-semibold text-white">{SOCIAL_BRAND_SPEC.consistentBrandName}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Recommended Bio</dt>
                <dd className="text-slate-200">{SOCIAL_BRAND_SPEC.shortBio}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Profile Logo Dimensions</dt>
                <dd className="font-mono text-purple-200">{SOCIAL_BRAND_SPEC.profileLogoDimensions}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Cover Image Dimensions</dt>
                <dd className="font-mono text-purple-200">{SOCIAL_BRAND_SPEC.coverImageDimensions}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Suggested Usernames</dt>
                <dd className="font-mono text-slate-200">{SOCIAL_BRAND_SPEC.suggestedUsernames.join(' · ')}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-2xl border border-white/10 bg-[#0d0a1c] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Building2 className="w-4 h-4 text-sky-300" />
                <span>Google Business Profile Assessment</span>
              </h3>
              <span className="text-[11px] font-semibold text-rose-300">
                Not Eligible (Online Software)
              </span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{GBP_ASSESSMENT.summary}</p>
            <ul className="space-y-2 text-xs text-slate-300 list-disc pl-5 border-t border-white/10 pt-3">
              {GBP_ASSESSMENT.existingExternalListingGuidance.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {/* TAB 4: 30-DAY ROADMAP */}
      {activeTab === 'roadmap' && (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#0d0a1c]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-white/[0.04] text-slate-300 border-b border-white/10">
                <tr>
                  <th className="py-3 px-4 font-semibold">Week</th>
                  <th className="py-3 px-4 font-semibold">Task</th>
                  <th className="py-3 px-4 font-semibold">Priority</th>
                  <th className="py-3 px-4 font-semibold">Verification Method</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {THIRTY_DAY_ROADMAP.map((task) => (
                  <tr key={task.title} className="hover:bg-white/[0.02] align-top">
                    <td className="py-3 px-4 font-mono tabular-nums text-purple-300 whitespace-nowrap">
                      Week {task.week}
                    </td>
                    <td className="py-3 px-4 space-y-1">
                      <div className="font-semibold text-white">{task.title}</div>
                      <div className="text-[11px] text-slate-400">
                        Measure: {task.successMeasurement} · Tool: {task.freeAlternative}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-200 whitespace-nowrap">
                      {task.priority}
                    </td>
                    <td className="py-3 px-4 text-slate-300">{task.verificationMethod}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {task.status === 'completed' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Implemented</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Manual / Post-Deploy</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
