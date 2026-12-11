import React, { useState, useRef, lazy, Suspense } from 'react';
import {
  ArrowLeft,
  Camera,
  Compass,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Moon,
  RefreshCw,
  ScanText,
  Sparkles,
  Upload,
  Wand2,
  AlertCircle,
  Send,
  ExternalLink,
  CheckCircle2,
  Trash2,
  GraduationCap,
} from 'lucide-react';
import {
  AppSettings,
  AstrologyReadingResult,
  GeotaggedMedia,
  ImageAnalysisModeId,
  RecommendationCategoryId,
  StructuredImageAnalysisResult,
  StructuredRecommendationResult,
  UserProfile,
} from '../types';
import { getAuthHeaders } from '../utils/firebase';
import { buildApiUrl } from '../utils/apiConfig';

const ImageStudioView = lazy(() =>
  import('./ImageStudioView').then((m) => ({ default: m.ImageStudioView }))
);
const GeotagGalleryView = lazy(() =>
  import('./GeotagGalleryView').then((m) => ({ default: m.GeotagGalleryView }))
);
const CameraScannerModal = lazy(() =>
  import('./CameraScannerModal').then((m) => ({ default: m.CameraScannerModal }))
);

export type ExploreToolId =
  | 'image-generator'
  | 'gallery'
  | 'image-reader'
  | 'astrology'
  | 'recommendations'
  | 'smart-suggestions';

interface FullImageAnalysisResponse {
  ok: boolean;
  mode: ImageAnalysisModeId;
  extractedText: string;
  uncertainties: string[];
  analysis: StructuredImageAnalysisResult;
  modelUsed: string;
  providerUsed: string;
  generatedAt: string;
  status: string;
  latencyMs: number;
}

interface ExploreViewProps {
  user: UserProfile;
  settings: AppSettings;
  isOnline: boolean;
  mediaItems: GeotaggedMedia[];
  onAddMedia: (media: GeotaggedMedia) => void;
  onDeleteMedia: (id: string) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onImageGenerated: (latencyMs: number) => void;
  onReturnToChat: () => void;
  onOpenAnalysis: () => void;
  onOpenSettings: () => void;
  onSendPromptToChat: (prompt: string) => void;
  onOpenStudyMode?: () => void;
}

const RECOMMENDATION_CATEGORIES: Array<{ id: RecommendationCategoryId; label: string; hint: string }> = [
  { id: 'education', label: 'Education', hint: 'Courses, degrees, study paths & exam prep' },
  { id: 'career', label: 'Career', hint: 'Job tracks, portfolios, skills & transitions' },
  { id: 'technology', label: 'Technology', hint: 'Software stacks, tools & hardware choices' },
  { id: 'products_services', label: 'Products & Services', hint: 'Objective comparisons & value checks' },
  { id: 'productivity', label: 'Productivity', hint: 'Workflows, time management & focus habits' },
  { id: 'travel', label: 'Travel', hint: 'Routes, seasons, budgeting & itineraries' },
  { id: 'problem_solving', label: 'Problem Solving', hint: 'Structured decisions & risk trade-offs' },
];

const READER_MODES: Array<{ id: ImageAnalysisModeId; label: string }> = [
  { id: 'general', label: 'General Reader' },
  { id: 'handwriting', label: 'Handwriting / OCR' },
  { id: 'document_pdf', label: 'Document' },
  { id: 'screenshot', label: 'Screenshot' },
  { id: 'math', label: 'Math / Equations' },
  { id: 'chart_graph', label: 'Chart / Graph' },
];

export const ExploreView: React.FC<ExploreViewProps> = ({
  user,
  settings,
  isOnline,
  mediaItems,
  onAddMedia,
  onDeleteMedia,
  onUpdateSettings,
  onImageGenerated,
  onReturnToChat,
  onOpenAnalysis,
  onOpenSettings,
  onSendPromptToChat,
  onOpenStudyMode,
}) => {
  const [activeTool, setActiveTool] = useState<ExploreToolId | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Image Reader state
  const readerFileRef = useRef<HTMLInputElement>(null);
  const [readerImages, setReaderImages] = useState<Array<{ name: string; dataUrl: string; mimeType: string }>>([]);
  const [readerMode, setReaderMode] = useState<ImageAnalysisModeId>('general');
  const [readerQuestion, setReaderQuestion] = useState('');
  const [readerUploadPct, setReaderUploadPct] = useState<number>(0);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [readerResult, setReaderResult] = useState<FullImageAnalysisResponse | null>(null);

  // Astrology state
  const [astroSystem, setAstroSystem] = useState<'vedic' | 'western'>(settings.astrologySystem || 'vedic');
  const [astroFocus, setAstroFocus] = useState<'daily' | 'weekly' | 'monthly' | 'natal'>('daily');
  const [astroSign, setAstroSign] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [birthTime, setBirthTime] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [astroQuery, setAstroQuery] = useState('');
  const [astroLoading, setAstroLoading] = useState(false);
  const [astroError, setAstroError] = useState<string | null>(null);
  const [astroResult, setAstroResult] = useState<AstrologyReadingResult | null>(null);

  // Recommendations state
  const [recCategory, setRecCategory] = useState<RecommendationCategoryId>('technology');
  const [recGoal, setRecGoal] = useState('');
  const [recConstraints, setRecConstraints] = useState('');
  const [recLoading, setRecLoading] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const [recResult, setRecResult] = useState<StructuredRecommendationResult | null>(null);

  const handleReaderFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setReaderError(null);
    const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    const selected = Array.from(files).slice(0, 4 - readerImages.length);

    for (const file of selected) {
      if (!allowedTypes.includes(file.type.toLowerCase())) {
        setReaderError(`Unsupported file "${file.name}". Allowed formats: PNG, JPG/JPEG, WebP.`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        setReaderError(`File "${file.name}" exceeds 10 MB size limit.`);
        continue;
      }
      setReaderUploadPct(35);
      const reader = new FileReader();
      reader.onload = (ev) => {
        const dataUrl = String(ev.target?.result || '');
        if (dataUrl) {
          setReaderImages((prev) =>
            [...prev, { name: file.name, dataUrl, mimeType: file.type }].slice(0, 4)
          );
        }
        setReaderUploadPct(100);
        window.setTimeout(() => setReaderUploadPct(0), 600);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRunImageReader = async () => {
    if (readerImages.length === 0) {
      setReaderError('Attach at least one PNG, JPG/JPEG, or WebP image first.');
      return;
    }
    if (!isOnline) {
      setReaderError('Multimodal Image Reader requires an internet connection.');
      return;
    }
    setReaderLoading(true);
    setReaderError(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(buildApiUrl('/api/images/analyze'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: readerMode,
          question: readerQuestion.trim() || undefined,
          targetLanguage: settings.aiResponseLanguage || settings.defaultTargetLanguage || 'en',
          images: readerImages.map((img) => ({
            dataUrl: img.dataUrl,
            mimeType: img.mimeType,
            name: img.name,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Image Reader returned ${res.status}`);
      }
      setReaderResult(data as FullImageAnalysisResponse);
    } catch (err: any) {
      setReaderError(err?.message || 'Unable to analyze image right now.');
    } finally {
      setReaderLoading(false);
    }
  };

  const handleRunAstrology = async () => {
    if (!isOnline) {
      setAstroError('Astrology readings require an internet connection.');
      return;
    }
    setAstroLoading(true);
    setAstroError(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(buildApiUrl('/api/astrology'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          system: astroSystem,
          timeframe: astroFocus,
          signOrRashi: astroSign.trim() || undefined,
          birthDetails:
            birthDate || birthTime || birthPlace
              ? {
                  date: birthDate || undefined,
                  time: birthTime || undefined,
                  birthplace: birthPlace || undefined,
                }
              : undefined,
          question: astroQuery.trim() || undefined,
          targetLanguage: settings.aiResponseLanguage || settings.defaultTargetLanguage || 'en',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Astrology request failed (${res.status})`);
      }
      setAstroResult(data as AstrologyReadingResult);
    } catch (err: any) {
      setAstroError(err?.message || 'Unable to generate astrology reading.');
    } finally {
      setAstroLoading(false);
    }
  };

  const handleRunRecommendation = async () => {
    if (!recGoal.trim()) {
      setRecError('Describe your goal, scenario, or question to get grounded recommendations.');
      return;
    }
    if (!isOnline) {
      setRecError('Recommendations require an internet connection.');
      return;
    }
    setRecLoading(true);
    setRecError(null);
    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(buildApiUrl('/api/recommendations'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          category: recCategory,
          query: recGoal.trim(),
          constraints: recConstraints.trim() || undefined,
          targetLanguage: settings.aiResponseLanguage || settings.defaultTargetLanguage || 'en',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Recommendation request failed (${res.status})`);
      }
      setRecResult(data as StructuredRecommendationResult);
    } catch (err: any) {
      setRecError(err?.message || 'Unable to generate recommendation right now.');
    } finally {
      setRecLoading(false);
    }
  };

  const exploreCards: Array<{
    id: ExploreToolId | 'image-analysis-tab' | 'study-mode-tab';
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    accent: string;
  }> = [
    ...(onOpenStudyMode
      ? [
          {
            id: 'study-mode-tab' as const,
            title: 'AI Study Mode',
            subtitle: 'Socratic AI tutor, 21+ subjects, levels & focus tracking',
            icon: GraduationCap,
            accent: 'text-sky-300 bg-sky-500/20 border-sky-400/45',
          },
        ]
      : []),
    {
      id: 'image-generator',
      title: 'Image Generator',
      subtitle: 'Create visuals with Nano Banana & Cloudflare AI',
      icon: Wand2,
      accent: 'text-fuchsia-300 bg-fuchsia-500/20 border-fuchsia-400/35',
    },
    {
      id: 'gallery',
      title: 'Gallery',
      subtitle: 'Browse geotagged media & visual memories',
      icon: ImageIcon,
      accent: 'text-violet-300 bg-violet-500/20 border-violet-400/35',
    },
    {
      id: 'image-reader',
      title: 'Image Reader',
      subtitle: 'Camera & upload OCR (Nepali + Multilingual)',
      icon: ScanText,
      accent: 'text-sky-300 bg-sky-500/20 border-sky-400/35',
    },
    {
      id: 'image-analysis-tab',
      title: 'Image Analysis',
      subtitle: '8 structured inspection modes in Analysis Studio',
      icon: Layers,
      accent: 'text-cyan-300 bg-cyan-500/20 border-cyan-400/35',
    },
    {
      id: 'astrology',
      title: 'Astrology',
      subtitle: 'Vedic & Western readings with Rashi & Nakshatra',
      icon: Moon,
      accent: 'text-amber-300 bg-amber-500/20 border-amber-400/35',
    },
    {
      id: 'recommendations',
      title: 'Recommendations',
      subtitle: 'Grounded 7-category decisions & trade-offs',
      icon: Lightbulb,
      accent: 'text-emerald-300 bg-emerald-500/20 border-emerald-400/35',
    },
    {
      id: 'smart-suggestions',
      title: 'Smart Suggestions',
      subtitle: 'Control AI follow-up chips & quick starters',
      icon: Sparkles,
      accent: 'text-indigo-300 bg-indigo-500/20 border-indigo-400/35',
    },
  ];

  return (
    <div className="max-w-5xl mx-auto w-full px-3 sm:px-6 py-5 pb-28 space-y-5">
      {/* Top Navigation & Header */}
      <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-purple-400/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
            <Compass className="w-4 h-4 text-sky-400" />
            <span>Aadesh AI · Explore Hub</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-white">Explore Visual, Advisory &amp; Creative Tools</h1>
          <p className="text-xs sm:text-sm text-purple-200/75">
            Generate art, extract multilingual text from photos, run deep analysis, check Vedic/Western astrology, or get grounded recommendations.
          </p>
        </div>

        <button
          type="button"
          onClick={() => (activeTool ? setActiveTool(null) : onReturnToChat())}
          className="min-h-[42px] px-4 py-2 rounded-2xl bg-purple-950/75 hover:bg-purple-900/75 border border-purple-400/35 text-xs font-bold text-purple-100 flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{activeTool ? 'Back to Explore Hub' : 'Back to Chat'}</span>
        </button>
      </div>

      {!activeTool ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {exploreCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => {
                  if (card.id === 'study-mode-tab' && onOpenStudyMode) {
                    onOpenStudyMode();
                    return;
                  }
                  if (card.id === 'image-analysis-tab') {
                    onOpenAnalysis();
                    return;
                  }
                  setActiveTool(card.id as ExploreToolId);
                }}
                className="v2-neu-card glass-card-hover rounded-2xl p-4 sm:p-5 border border-purple-400/25 hover:border-sky-400/60 flex flex-col justify-between gap-3 text-left cursor-pointer min-h-[132px] group transition-all"
              >
                <span className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${card.accent}`}>
                  <Icon className="w-5 h-5" />
                </span>
                <div className="space-y-1">
                  <div className="text-sm font-extrabold text-white group-hover:text-sky-200 transition-colors">
                    {card.title}
                  </div>
                  <p className="text-xs text-purple-200/75 leading-relaxed">{card.subtitle}</p>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          {activeTool === 'image-generator' && (
            <Suspense fallback={<div className="p-6 text-xs text-purple-200">Loading Image Studio...</div>}>
              <ImageStudioView
                settings={settings}
                user={user}
                isOnline={isOnline}
                onOpenSettings={onOpenSettings}
                onImageGenerated={(latency) => onImageGenerated(latency ?? 0)}
              />
            </Suspense>
          )}

          {activeTool === 'gallery' && (
            <Suspense fallback={<div className="p-6 text-xs text-purple-200">Loading Gallery...</div>}>
              <GeotagGalleryView
                mediaItems={mediaItems}
                onAddMedia={onAddMedia}
                onDeleteMedia={onDeleteMedia}
                isOnline={isOnline}
              />
            </Suspense>
          )}

          {activeTool === 'image-reader' && (
            <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-sky-400/35 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <ScanText className="w-5 h-5 text-sky-400" />
                    <span>Multimodal Image Reader &amp; OCR</span>
                  </h2>
                  <p className="text-xs text-purple-200/75">
                    Attach 1–4 images (PNG, JPG/JPEG, WebP up to 10 MB each). Extracted text is cleanly separated from AI explanation.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <input
                    ref={readerFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/jpg,image/webp"
                    multiple
                    onChange={(e) => {
                      handleReaderFiles(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-purple-950/70 hover:bg-purple-900/70 border border-purple-400/35 text-xs font-bold text-purple-100 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-sky-300" />
                    <span>Camera</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => readerFileRef.current?.click()}
                    className="electric-purple-btn min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Upload Images</span>
                  </button>
                </div>
              </div>

              {readerUploadPct > 0 && (
                <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-purple-500 to-sky-400 transition-all"
                    style={{ width: `${readerUploadPct}%` }}
                  />
                </div>
              )}

              {readerImages.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {readerImages.map((img, idx) => (
                    <div key={`${img.name}-${idx}`} className="relative rounded-2xl overflow-hidden border border-purple-400/30 bg-[#0c081a]">
                      <img src={img.dataUrl} alt={img.name} className="w-full h-28 object-cover" />
                      <button
                        type="button"
                        onClick={() => setReaderImages((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label={`Remove ${img.name}`}
                        className="absolute top-1.5 right-1.5 p-1 rounded-lg bg-black/75 text-rose-300 hover:text-white cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <div className="px-2 py-1 text-[10px] text-purple-200 truncate">{img.name}</div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={readerMode}
                  onChange={(e) => setReaderMode(e.target.value as ImageAnalysisModeId)}
                  aria-label="Reader Mode"
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none"
                >
                  {READER_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={readerQuestion}
                  onChange={(e) => setReaderQuestion(e.target.value)}
                  placeholder="Optional follow-up question about these images..."
                  className="sm:col-span-2 min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none"
                />
              </div>

              {readerError && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-400/40 text-xs text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{readerError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleRunImageReader()}
                disabled={readerLoading || readerImages.length === 0}
                className="purple-glow-btn min-h-[42px] px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white flex items-center gap-2 cursor-pointer disabled:opacity-45"
              >
                {readerLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ScanText className="w-4 h-4" />}
                <span>{readerLoading ? 'Reading Images...' : 'Extract Text & Explain'}</span>
              </button>

              {readerResult && (
                <div className="space-y-3 pt-2 border-t border-white/10">
                  <div className="p-4 rounded-2xl v2-neu-inset border border-sky-400/35 space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                      Extracted Text (OCR)
                    </div>
                    <pre className="text-xs text-gray-100 whitespace-pre-wrap font-sans leading-relaxed">
                      {readerResult.extractedText || 'No readable text detected in the uploaded image(s).'}
                    </pre>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3.5 rounded-2xl bg-[#0c081a] border border-purple-400/25 space-y-1">
                      <div className="font-bold text-purple-200">What Was Detected</div>
                      <p className="text-gray-200">{readerResult.analysis?.whatDetected}</p>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#0c081a] border border-purple-400/25 space-y-1">
                      <div className="font-bold text-purple-200">Detailed Explanation</div>
                      <p className="text-gray-200">{readerResult.analysis?.detailedExplanation}</p>
                    </div>
                  </div>

                  {readerResult.uncertainties && readerResult.uncertainties.length > 0 && (
                    <div className="p-3 rounded-xl bg-amber-950/45 border border-amber-400/35 text-xs text-amber-200">
                      <span className="font-bold">Unreadable / Uncertain Areas: </span>
                      {readerResult.uncertainties.join(', ')}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-purple-200/75">
                    <span>
                      Provider: <strong className="text-white">{readerResult.providerUsed || 'gemini'}</strong> · Model:{' '}
                      <strong className="text-sky-300 font-mono">{readerResult.modelUsed}</strong> · Status:{' '}
                      <strong className="text-emerald-300">{readerResult.status}</strong> ·{' '}
                      <span className="tabular-nums">{new Date(readerResult.generatedAt || '').toLocaleTimeString()}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onSendPromptToChat(
                          `Discuss this extracted image text:\n\n${readerResult.extractedText || readerResult.analysis?.whatDetected}`
                        )
                      }
                      className="px-3 py-1.5 rounded-xl bg-purple-600/30 hover:bg-purple-600/50 border border-purple-400/40 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Continue in Chat</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTool === 'astrology' && (
            <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-amber-400/35 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <Moon className="w-5 h-5 text-amber-300" />
                    <span>Vedic &amp; Western Astrology Assistant</span>
                  </h2>
                  <p className="text-xs text-purple-200/75">
                    Traditional, cultural, and reflective guidance — separate preferences for Vedic (Rashi/Nakshatra) &amp; Western zodiac.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 bg-[#0c081a] p-1 rounded-xl border border-purple-400/30">
                  {(['vedic', 'western'] as const).map((sys) => (
                    <button
                      key={sys}
                      type="button"
                      onClick={() => {
                        setAstroSystem(sys);
                        onUpdateSettings({ astrologySystem: sys });
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize cursor-pointer ${
                        astroSystem === sys
                          ? 'bg-amber-500/80 text-black'
                          : 'text-purple-200 hover:text-white'
                      }`}
                    >
                      {sys}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <select
                  value={astroFocus}
                  onChange={(e) => setAstroFocus(e.target.value as any)}
                  aria-label="Horoscope Timeframe"
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none"
                >
                  <option value="daily">Daily Reading</option>
                  <option value="weekly">Weekly Reading</option>
                  <option value="monthly">Monthly Reading</option>
                  <option value="natal">Birth Chart / Personality</option>
                </select>
                <input
                  type="text"
                  value={astroSign}
                  onChange={(e) => setAstroSign(e.target.value)}
                  placeholder={astroSystem === 'vedic' ? 'Rashi / Nakshatra (optional)' : 'Zodiac Sign (optional)'}
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none"
                />
                <input
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  aria-label="Optional Birth Date"
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none"
                />
                <div className="grid grid-cols-1 xs:grid-cols-2 gap-1.5">
                  <input
                    type="time"
                    value={birthTime}
                    onChange={(e) => setBirthTime(e.target.value)}
                    aria-label="Optional Birth Time"
                    className="min-h-[42px] px-2.5 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none"
                  />
                  <input
                    type="text"
                    value={birthPlace}
                    onChange={(e) => setBirthPlace(e.target.value)}
                    placeholder="Birthplace"
                    className="min-h-[42px] px-2.5 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none"
                  />
                </div>
              </div>

              <input
                type="text"
                value={astroQuery}
                onChange={(e) => setAstroQuery(e.target.value)}
                placeholder="Ask about Zodiac/Rashi traits, Nakshatra meanings, reflection themes, or daily outlook..."
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none"
              />

              {astroError && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-400/40 text-xs text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{astroError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleRunAstrology()}
                disabled={astroLoading}
                className="purple-glow-btn min-h-[42px] px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {astroLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Moon className="w-4 h-4" />}
                <span>{astroLoading ? 'Preparing Reading...' : 'Generate Astrology Reading'}</span>
              </button>

              {astroResult && (
                <div className="space-y-3 pt-3 border-t border-white/10">
                  <div className="p-4 rounded-2xl v2-neu-inset border border-amber-400/30 space-y-2 text-xs text-gray-100">
                    <div className="font-extrabold text-amber-200 text-sm">
                      {astroResult.signOrRashi || `${astroResult.system.toUpperCase()} Overview`} ·{' '}
                      <span className="capitalize">{astroResult.timeframe}</span>
                    </div>
                    <p className="leading-relaxed">{astroResult.overview}</p>
                    <p className="text-purple-200/90 leading-relaxed">{astroResult.insights?.workAndGrowth || astroResult.overview}</p>
                    {astroResult.uncertaintyNotice && (
                      <p className="text-amber-300/90 italic">{astroResult.uncertaintyNotice}</p>
                    )}
                  </div>
                  <div className="p-3 rounded-xl bg-purple-950/55 border border-purple-400/30 text-[11px] text-purple-200">
                    <strong>Disclaimer:</strong> {astroResult.disclaimer}
                  </div>
                  <div className="text-[11px] text-purple-200/75">
                    Provider: <strong className="text-white">{astroResult.providerUsed || 'gemini'}</strong> · Model:{' '}
                    <strong className="text-sky-300 font-mono">{astroResult.modelUsed}</strong> ·{' '}
                    <span className="tabular-nums">{new Date(astroResult.generatedAt || '').toLocaleTimeString()}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTool === 'recommendations' && (
            <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-emerald-400/35 space-y-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <Lightbulb className="w-5 h-5 text-emerald-300" />
                  <span>Grounded 7-Category Recommendations</span>
                </h2>
                <p className="text-xs text-purple-200/75">
                  Objective options backed by clear reasoning, pros, cons, alternatives, and transparent limitations.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                {RECOMMENDATION_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setRecCategory(cat.id)}
                    title={cat.hint}
                    className={`min-h-[40px] px-2.5 py-2 rounded-xl border text-[11px] font-bold cursor-pointer transition-all ${
                      recCategory === cat.id
                        ? 'electric-purple-btn text-white border-sky-300/60'
                        : 'bg-[#0c081a] border-purple-400/25 text-purple-200 hover:border-sky-400/45'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={recGoal}
                  onChange={(e) => setRecGoal(e.target.value)}
                  placeholder="What are you deciding? (e.g. Best lightweight laptop for computer science)"
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none"
                />
                <input
                  type="text"
                  value={recConstraints}
                  onChange={(e) => setRecConstraints(e.target.value)}
                  placeholder="Budget, country, skill level, or constraints (optional)"
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none"
                />
              </div>

              {recError && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-400/40 text-xs text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{recError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleRunRecommendation()}
                disabled={recLoading || !recGoal.trim()}
                className="purple-glow-btn min-h-[42px] px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white flex items-center gap-2 cursor-pointer disabled:opacity-45"
              >
                {recLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lightbulb className="w-4 h-4" />}
                <span>{recLoading ? 'Researching Options...' : 'Get Recommendation'}</span>
              </button>

              {recResult && (
                <div className="space-y-3 pt-3 border-t border-white/10 text-xs">
                  <div className="p-4 rounded-2xl v2-neu-inset border border-emerald-400/35 space-y-1.5">
                    <div className="text-[11px] font-bold uppercase text-emerald-300">Recommended Option</div>
                    <div className="text-sm font-black text-white">{recResult.recommendedOption}</div>
                    <p className="text-gray-200 leading-relaxed">{recResult.whyRecommended}</p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-3.5 rounded-2xl bg-[#0c081a] border border-emerald-400/25 space-y-1">
                      <div className="font-bold text-emerald-300">Advantages</div>
                      <ul className="list-disc pl-4 space-y-1 text-gray-200">
                        {recResult.advantages.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#0c081a] border border-rose-400/25 space-y-1">
                      <div className="font-bold text-rose-300">Disadvantages</div>
                      <ul className="list-disc pl-4 space-y-1 text-gray-200">
                        {recResult.disadvantages.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#0c081a] border border-sky-400/25 space-y-1">
                      <div className="font-bold text-sky-300">Alternatives</div>
                      <ul className="list-disc pl-4 space-y-1 text-gray-200">
                        {recResult.alternatives.map((alt, i) => (
                          <li key={i}>{alt.name} — {alt.bestFor}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[#0c081a] border border-amber-400/25 space-y-1">
                      <div className="font-bold text-amber-300">Limitations</div>
                      <p className="text-gray-200 leading-relaxed">
                        {Array.isArray(recResult.limitations) ? recResult.limitations.join(', ') : String(recResult.limitations || '')}
                      </p>
                    </div>
                  </div>
                  {recResult.sources && recResult.sources.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {recResult.sources.map((src) => (
                        <a
                          key={src.uri}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-sky-300"
                        >
                          <span>{src.title}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTool === 'smart-suggestions' && (
            <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-indigo-400/35 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-indigo-300" />
                    <span>Smart AI Follow-up Suggestions</span>
                  </h2>
                  <p className="text-xs text-purple-200/75">
                    Show contextual follow-up buttons beneath AI replies. Nothing is ever sent automatically until you tap a chip.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      smartSuggestionsEnabled: settings.smartSuggestionsEnabled === false,
                    })
                  }
                  className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 cursor-pointer ${
                    settings.smartSuggestionsEnabled !== false
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                      : 'bg-[#0c081a] border-purple-400/30 text-purple-200'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    Smart Suggestions: {settings.smartSuggestionsEnabled !== false ? 'Enabled' : 'Disabled'}
                  </span>
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-purple-200">Quick Topic Starters (Tap to Open in Chat)</div>
                <div className="flex flex-wrap gap-2">
                  {[
                    'Summarize today’s top global tech developments with sources',
                    'Create a 4-week study plan for Nepali & English fluency',
                    'Compare React state management approaches with trade-offs',
                    'Help me outline a balanced 2026 career roadmap',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => onSendPromptToChat(prompt)}
                      className="px-3.5 py-2 rounded-xl bg-purple-950/65 hover:bg-purple-900/70 border border-purple-400/30 text-xs font-semibold text-purple-100 cursor-pointer text-left"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {scannerOpen && (
        <Suspense fallback={null}>
          <CameraScannerModal
            isOpen={scannerOpen}
            mode="scanner"
            onClose={() => setScannerOpen(false)}
            onCapture={(dataUrl, mimeType) => {
              setScannerOpen(false);
              setReaderImages((prev) =>
                [...prev, { name: `camera-${Date.now()}.jpg`, dataUrl, mimeType: mimeType || 'image/jpeg' }].slice(0, 4)
              );
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
