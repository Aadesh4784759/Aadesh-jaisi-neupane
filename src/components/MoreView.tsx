import React, { useState, useRef, useEffect, lazy, Suspense } from 'react';
import {
  Wand2,
  Image as ImageIcon,
  Clock,
  Video,
  Languages,
  FileText,
  Mail,
  Inbox,
  PenTool,
  SpellCheck,
  AlignLeft,
  Sparkles,
  ArrowLeft,
  Upload,
  RefreshCw,
  AlertCircle,
  Send,
  Copy,
  Check,
  LayoutGrid,
  History,
  Brain,
  UserCheck,
  HelpCircle,
  Info,
  Search,
  Trash2,
  Plus,
  MessageSquare,
  ShieldCheck,
  ExternalLink,
  Edit3,
  X,
  ArrowLeftRight,
  GraduationCap,
  Timer,
  Play,
  Pause,
  RotateCcw,
  Coffee,
  Volume2,
  Zap,
  Target,
  BookOpen,
} from 'lucide-react';
import {
  AIMemoryItem,
  AppSettings,
  ChatSession,
  FocusSessionLog,
  GeotaggedMedia,
  MemoryCategory,
  UserProfile,
} from '../types';
import { SUPPORTED_LANGUAGES } from '../data/languages';
import {
  getAuthHeaders,
  loadMemoriesFromFirestore,
  saveMemoryToFirestore,
  deleteMemoryFromFirestore,
  clearAllMemoriesFromFirestore,
} from '../utils/firebase';
import { getStoredMemories, saveStoredMemories } from '../utils/storage';
import { buildApiUrl } from '../utils/apiConfig';
import { containsSecretOrCredential, extractMemoryKeywords } from '../utils/powerMemory';
import {
  POMODORO_PRESETS,
  PomodoroPhase,
  PomodoroState,
  applyPomodoroPreset,
  createInitialPomodoroState,
  formatCountdown,
  formatSessionDuration,
  resetPomodoroTimer,
  setPomodoroActiveSubject,
  switchPomodoroPhase,
  togglePomodoroStartPause,
} from '../utils/pomodoroTimer';
import type { MoreWorkspaceToolId } from './MoreToolWorkspace';
import { MarkdownRenderer } from './MarkdownRenderer';
import { PowerMemorySection } from './PowerMemorySection';

const ImageStudioView = lazy(() =>
  import('./ImageStudioView').then((m) => ({ default: m.ImageStudioView }))
);
const WorldClockView = lazy(() =>
  import('./WorldClockView').then((m) => ({ default: m.WorldClockView }))
);
const InterpreterView = lazy(() =>
  import('./InterpreterView').then((m) => ({ default: m.InterpreterView }))
);
const GeotagGalleryView = lazy(() =>
  import('./GeotagGalleryView').then((m) => ({ default: m.GeotagGalleryView }))
);
const MoreToolWorkspace = lazy(() =>
  import('./MoreToolWorkspace').then((m) => ({ default: m.MoreToolWorkspace }))
);
const CameraScannerModal = lazy(() =>
  import('./CameraScannerModal').then((m) => ({ default: m.CameraScannerModal }))
);
const TermsPrivacyModal = lazy(() =>
  import('./TermsPrivacyModal').then((m) => ({ default: m.TermsPrivacyModal }))
);
const TransferView = lazy(() =>
  import('./TransferView').then((m) => ({ default: m.TransferView }))
);

export type MorePageToolId =
  | 'conversation-log'
  | 'personal-memory'
  | 'profile-shortcut'
  | 'transfer-hub'
  | 'owner-admin'
  | 'image-gen'
  | 'gallery'
  | 'world-time'
  | 'video-upload'
  | 'translation'
  | 'help-support'
  | 'about-v2'
  | 'study-mode'
  | 'focus-timer'
  | MoreWorkspaceToolId;

interface MoreViewProps {
  user: UserProfile;
  settings: AppSettings;
  isOnline: boolean;
  mediaItems: GeotaggedMedia[];
  sessions?: ChatSession[];
  currentSessionId?: string;
  onSelectSession?: (id: string) => void;
  onDeleteSession?: (id: string) => void;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onAddMedia: (media: GeotaggedMedia) => void;
  onDeleteMedia: (id: string) => void;
  onImageGenerated: (latencyMs: number) => void;
  onRecordTranslationMetric: (langA: string, langB: string, latencyMs: number) => void;
  onSendToChat: (text: string) => void;
  onAttachPhotoToChat: (file: File) => void;
  onAttachVideoToChat: (params: {
    name: string;
    content: string;
    frameBase64?: string;
  }) => void;
  onAskAboutCountry: (countryName: string, city: string, formattedTime: string) => void;
  onOpenScannerToChat: (dataUrl: string, mimeType: string) => void;
  onOpenSettings: () => void;
  onOpenProfile?: () => void;
  memories?: AIMemoryItem[];
  onAddMemory?: (input: {
    category: MemoryCategory;
    content: string;
    source?: AIMemoryItem['source'];
  }) => { ok: boolean; error?: string };
  onUpdateMemory?: (id: string, patch: { category?: MemoryCategory; content?: string }) => {
    ok: boolean;
    error?: string;
  };
  onToggleMemoryApproved?: (id: string) => void;
  onDeleteMemory?: (id: string) => void;
  onClearAllMemories?: () => Promise<void> | void;
  initialTool?: MorePageToolId | null;
  isOwnerAdmin?: boolean;
  onOpenAdmin?: () => void;
  onAttachTransferredFileToChat?: (file: {
    name: string;
    mimeType: string;
    dataUrl?: string;
    textContent?: string;
  }) => void;
  onOpenStudyMode?: () => void;
  pomodoroState?: PomodoroState;
  onTogglePomodoro?: () => void;
  onResetPomodoro?: () => void;
  onSwitchPomodoroPhase?: (phase: PomodoroPhase) => void;
  onSelectPomodoroPreset?: (focusMinutes: number, breakMinutes: number) => void;
  onTogglePomodoroSound?: () => void;
  availableStudySubjects?: string[];
  onSelectPomodoroSubject?: (subject: string) => void;
  focusSessions?: FocusSessionLog[];
  onCreateFocusSession?: (input: {
    subject: string;
    topic?: string;
    durationSeconds: number;
    phase?: 'focus' | 'break';
    completedPomodoros?: number;
    startedAt?: number;
    endedAt?: number;
  }) => Promise<void> | void;
  onDeleteFocusSession?: (logId: string) => Promise<void> | void;
  dailyGoalMinutes?: number;
  activeChatSessionTitle?: string;
}

type ToolCategoryGroup =
  | 'Workspace & Identity'
  | 'Creative & Media'
  | 'Language & Communication'
  | 'Writing & Productivity'
  | 'Support & Info';

const TOOL_ITEMS: Array<{
  id: MorePageToolId;
  title: string;
  description: string;
  category: ToolCategoryGroup;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
}> = [
  {
    id: 'conversation-log',
    title: 'Conversation Log',
    description: 'Search, resume, or clean up saved AI chat sessions across topics.',
    category: 'Workspace & Identity',
    icon: History,
    accentClass: 'text-sky-300 bg-sky-500/20 border-sky-400/35',
  },
  {
    id: 'personal-memory',
    title: 'Power Memory',
    description: 'Manage persistent AI facts, goals, comedy preferences, and instructions.',
    category: 'Workspace & Identity',
    icon: Brain,
    accentClass: 'text-violet-300 bg-violet-500/20 border-violet-400/35',
  },
  {
    id: 'profile-shortcut',
    title: 'Profile & Country',
    description: 'Inspect your identity card, streak XP, and country detection.',
    category: 'Workspace & Identity',
    icon: UserCheck,
    accentClass: 'text-cyan-300 bg-cyan-500/20 border-cyan-400/35',
  },
  {
    id: 'image-gen',
    title: 'AI Image Generation',
    description: 'Create high-detail artwork and visuals with Gemini.',
    category: 'Creative & Media',
    icon: Wand2,
    accentClass: 'text-fuchsia-300 bg-fuchsia-500/20 border-fuchsia-400/35',
  },
  {
    id: 'gallery',
    title: 'Gallery',
    description: 'Browse geotagged media or attach device photos to chat.',
    category: 'Creative & Media',
    icon: ImageIcon,
    accentClass: 'text-violet-300 bg-violet-500/20 border-violet-400/35',
  },
  {
    id: 'world-time',
    title: 'World Time',
    description: 'Live global clocks across 190+ countries and zones.',
    category: 'Creative & Media',
    icon: Clock,
    accentClass: 'text-amber-300 bg-amber-500/20 border-amber-400/35',
  },
  {
    id: 'video-upload',
    title: 'Video Upload',
    description: 'Upload clips to summarize scenes, generate SRT, or attach.',
    category: 'Creative & Media',
    icon: Video,
    accentClass: 'text-rose-300 bg-rose-500/20 border-rose-400/35',
  },
  {
    id: 'transfer-hub',
    title: 'Transfer & Quick Share',
    description: 'Translate phrases, swap languages, or transfer encrypted local files.',
    category: 'Language & Communication',
    icon: ArrowLeftRight,
    accentClass: 'text-sky-300 bg-sky-500/20 border-sky-400/35',
  },
  {
    id: 'translation',
    title: 'Translation',
    description: 'Live multilingual interpreter with pronunciation playback.',
    category: 'Language & Communication',
    icon: Languages,
    accentClass: 'text-teal-300 bg-teal-500/20 border-teal-400/35',
  },
  {
    id: 'doc-translate',
    title: 'Document Translation',
    description: 'Translate PDF, DOCX, TXT, or Markdown files cleanly.',
    category: 'Language & Communication',
    icon: FileText,
    accentClass: 'text-cyan-300 bg-cyan-500/20 border-cyan-400/35',
  },
  {
    id: 'email-write',
    title: 'Email Writing',
    description: 'Compose complete professional or personal emails fast.',
    category: 'Language & Communication',
    icon: Mail,
    accentClass: 'text-sky-300 bg-sky-500/20 border-sky-400/35',
  },
  {
    id: 'email-assist',
    title: 'Email Assistant',
    description: 'Generate smart replies, thread summaries, and tasks.',
    category: 'Language & Communication',
    icon: Inbox,
    accentClass: 'text-indigo-300 bg-indigo-500/20 border-indigo-400/35',
  },
  {
    id: 'writing-assist',
    title: 'AI Writing Assistant',
    description: 'Draft articles, social posts, proposals, and reports.',
    category: 'Writing & Productivity',
    icon: PenTool,
    accentClass: 'text-purple-300 bg-purple-500/20 border-purple-400/35',
  },
  {
    id: 'grammar',
    title: 'Grammar Correction',
    description: 'Fix grammar, spelling, clarity, and sentence flow.',
    category: 'Writing & Productivity',
    icon: SpellCheck,
    accentClass: 'text-emerald-300 bg-emerald-500/20 border-emerald-400/35',
  },
  {
    id: 'summarizer',
    title: 'Text Summarizer',
    description: 'Condense long articles and notes into clear takeaways.',
    category: 'Writing & Productivity',
    icon: AlignLeft,
    accentClass: 'text-pink-300 bg-pink-500/20 border-pink-400/35',
  },
  {
    id: 'study-mode',
    title: 'AI Study Mode',
    description: 'Guided Socratic tutor across 21+ subjects with adaptive levels.',
    category: 'Writing & Productivity',
    icon: GraduationCap,
    accentClass: 'text-sky-300 bg-sky-500/20 border-sky-400/40',
  },
  {
    id: 'focus-timer',
    title: 'Focus Timer & Pomodoro',
    description: '25:00 Pomodoro study timer, Focus/Break presets, daily goal & session log.',
    category: 'Writing & Productivity',
    icon: Timer,
    accentClass: 'text-purple-200 bg-purple-500/25 border-purple-400/45',
  },
  {
    id: 'extra-tools',
    title: 'Other Useful AI Tools',
    description: 'Code helper, study tutor, web research, and OCR scanner.',
    category: 'Writing & Productivity',
    icon: Sparkles,
    accentClass: 'text-purple-200 bg-purple-600/25 border-purple-400/40',
  },
  {
    id: 'help-support',
    title: 'Help & Support',
    description: 'Interactive feature guides for Chat, Analysis, Transfer & Voice.',
    category: 'Support & Info',
    icon: HelpCircle,
    accentClass: 'text-blue-300 bg-blue-500/20 border-blue-400/35',
  },
  {
    id: 'about-v2',
    title: 'About Aadesh AI',
    description: 'Architecture details, active model specs, and legal policies.',
    category: 'Support & Info',
    icon: Info,
    accentClass: 'text-indigo-300 bg-indigo-500/20 border-indigo-400/35',
  },
];

const HELP_GUIDES = [
  {
    title: 'Chat UI & Stop Generation',
    badge: 'Chat',
    body: 'Stream Gemini replies token-by-token, switch conversations effortlessly, attach photos or documents, and press Stop anytime to cancel in-flight generation while keeping partial text.',
  },
  {
    title: 'Deep Analysis & Problem Solver',
    badge: 'Analysis',
    body: 'Switch between Usage Analytics and Deep Problem Solver to analyze complex topics with numbered step-by-step reasoning, summary takeaways, or import your latest Chat session.',
  },
  {
    title: 'Transfer AI Translator & File Share',
    badge: 'Transfer',
    body: 'Auto-detect languages, swap source and target languages, speak phrases aloud via mic, hear pronunciation guides, save translation history, or send encrypted P2P/local files.',
  },
  {
    title: 'Voice Assistant & Voice Reader Toggle',
    badge: 'Voice',
    body: 'Control whether AI replies are read aloud with the instant Voice Reader ON/OFF pill, switch between 4 voice personas, and speak naturally across supported speech locales.',
  },
  {
    title: 'Personal Memory & Offline Mode',
    badge: 'Privacy',
    body: 'Store explicit preferences in Personal Memory so Gemini tailors future replies cleanly. Toggle Offline Local Mode in Setting anytime to pause external API calls.',
  },
];

export const MoreView: React.FC<MoreViewProps> = ({
  user,
  settings,
  isOnline,
  mediaItems,
  sessions = [],
  currentSessionId,
  onSelectSession,
  onDeleteSession,
  onUpdateSettings,
  onAddMedia,
  onDeleteMedia,
  onImageGenerated,
  onRecordTranslationMetric,
  onSendToChat,
  onAttachPhotoToChat,
  onAttachVideoToChat,
  onAskAboutCountry,
  onOpenScannerToChat,
  onOpenSettings,
  onOpenProfile,
  memories: propMemories,
  onAddMemory: propOnAddMemory,
  onUpdateMemory: propOnUpdateMemory,
  onToggleMemoryApproved: propOnToggleMemoryApproved,
  onDeleteMemory: propOnDeleteMemory,
  onClearAllMemories: propOnClearAllMemories,
  initialTool = null,
  isOwnerAdmin = false,
  onOpenAdmin,
  onAttachTransferredFileToChat,
  onOpenStudyMode,
  pomodoroState,
  onTogglePomodoro,
  onResetPomodoro,
  onSwitchPomodoroPhase,
  onSelectPomodoroPreset,
  onTogglePomodoroSound,
  availableStudySubjects = ['General Study', 'Mathematics', 'Science', 'Programming', 'Languages'],
  onSelectPomodoroSubject,
  focusSessions = [],
  onCreateFocusSession,
  onDeleteFocusSession,
  dailyGoalMinutes = 30,
  activeChatSessionTitle,
}) => {
  const [selectedTool, setSelectedTool] = useState<MorePageToolId | null>(initialTool);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [isTermsOpen, setIsTermsOpen] = useState(false);
  const [localPomodoro, setLocalPomodoro] = useState<PomodoroState>(() => createInitialPomodoroState());
  const [focusTopicNote, setFocusTopicNote] = useState('');
  const [loggingFocus, setLoggingFocus] = useState(false);
  const [focusFeedback, setFocusFeedback] = useState<string | null>(null);

  const effectivePomodoro = pomodoroState || localPomodoro;

  useEffect(() => {
    if (initialTool) {
      setSelectedTool(initialTool);
    }
  }, [initialTool]);

  // Conversation Log state
  const [logSearch, setLogSearch] = useState('');

  // Power Memory state (synced with lifted App.tsx state when provided)
  const [localMemories, setLocalMemories] = useState<AIMemoryItem[]>(() => getStoredMemories(user.id));
  const memories = propMemories ?? localMemories;

  // Help & Support filter
  const [helpQuery, setHelpQuery] = useState('');

  const isMemoryConsentAgreed = settings.memoryConsent === 'agreed';

  useEffect(() => {
    if (propMemories) return;
    const localMems = getStoredMemories(user.id);
    setLocalMemories(localMems);
    if (user.isLoggedIn && user.id && isMemoryConsentAgreed) {
      let active = true;
      void loadMemoriesFromFirestore(user.id).then((cloudMems) => {
        if (!active || cloudMems.length === 0) return;
        const map = new Map<string, AIMemoryItem>();
        for (const m of localMems) map.set(m.id, m);
        for (const cm of cloudMems) {
          const existing = map.get(cm.id);
          if (!existing || cm.updatedAt >= existing.updatedAt) {
            map.set(cm.id, cm);
          }
        }
        const merged = Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        setLocalMemories(merged);
        saveStoredMemories(merged, user.id);
      });
      return () => {
        active = false;
      };
    }
  }, [user.id, user.isLoggedIn, isMemoryConsentAgreed, propMemories]);

  // Gallery device photo picker
  const galleryFileRef = useRef<HTMLInputElement>(null);

  // Video Upload & Analyzer state
  const videoFileInputRef = useRef<HTMLInputElement>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoFileMeta, setVideoFileMeta] = useState<{
    name: string;
    size: number;
    mimeType: string;
    duration?: number;
    dataUrl?: string;
    frameBase64?: string;
  } | null>(null);
  const [videoTask, setVideoTask] = useState<'summarize' | 'transcribe' | 'subtitles' | 'script'>('summarize');
  const [videoPrompt, setVideoPrompt] = useState('');
  const [videoTargetLang, setVideoTargetLang] = useState(settings.defaultTargetLanguage || 'en');
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoResult, setVideoResult] = useState<{
    summary?: string;
    transcript?: string;
    subtitlesSrt?: string;
    script?: string;
    highlights?: string[];
  } | null>(null);
  const [videoCopied, setVideoCopied] = useState(false);

  const activeMeta = TOOL_ITEMS.find((t) => t.id === selectedTool) || null;

  const fallbackAddMemory = (input: {
    category: MemoryCategory;
    content: string;
    source?: AIMemoryItem['source'];
  }) => {
    if (!isMemoryConsentAgreed) return { ok: false, error: 'Enable Power Memory first.' };
    const text = input.content.trim();
    if (!text) return { ok: false, error: 'Please write a memory before saving.' };
    if (containsSecretOrCredential(text)) {
      return { ok: false, error: 'Blocked: passwords, tokens, and API keys cannot be saved.' };
    }
    const now = Date.now();
    const item: AIMemoryItem = {
      id: `mem-${now}`,
      userId: user.id,
      category: input.category,
      content: text,
      approved: true,
      source: input.source || 'manual',
      keywords: extractMemoryKeywords(text),
      createdAt: now,
      updatedAt: now,
    };
    const next = [item, ...memories];
    setLocalMemories(next);
    saveStoredMemories(next, user.id);
    if (user.isLoggedIn) {
      void saveMemoryToFirestore(user.id, item);
    }
    return { ok: true };
  };

  const fallbackUpdateMemory = (id: string, patch: { category?: MemoryCategory; content?: string }) => {
    if (!isMemoryConsentAgreed) return { ok: false, error: 'Enable Power Memory first.' };
    const cleanText = patch.content?.trim();
    if (patch.content !== undefined && !cleanText) {
      return { ok: false, error: 'Memory text cannot be empty.' };
    }
    if (cleanText && containsSecretOrCredential(cleanText)) {
      return { ok: false, error: 'Blocked: passwords, tokens, and API keys cannot be saved.' };
    }
    const now = Date.now();
    let updatedItem: AIMemoryItem | undefined;
    const next = memories.map((m) => {
      if (m.id !== id) return m;
      updatedItem = {
        ...m,
        ...(patch.category ? { category: patch.category } : {}),
        ...(cleanText ? { content: cleanText, keywords: extractMemoryKeywords(cleanText) } : {}),
        updatedAt: now,
      };
      return updatedItem;
    });
    setLocalMemories(next);
    saveStoredMemories(next, user.id);
    if (user.isLoggedIn && updatedItem) {
      void saveMemoryToFirestore(user.id, updatedItem);
    }
    return { ok: true };
  };

  const fallbackToggleMemoryApproved = (id: string) => {
    if (!isMemoryConsentAgreed) return;
    let updatedItem: AIMemoryItem | undefined;
    const next = memories.map((m) => {
      if (m.id !== id) return m;
      updatedItem = { ...m, approved: !m.approved, updatedAt: Date.now() };
      return updatedItem;
    });
    setLocalMemories(next);
    saveStoredMemories(next, user.id);
    if (user.isLoggedIn && updatedItem) {
      void saveMemoryToFirestore(user.id, updatedItem);
    }
  };

  const fallbackDeleteMemory = (id: string) => {
    const next = memories.filter((m) => m.id !== id);
    setLocalMemories(next);
    saveStoredMemories(next, user.id);
    if (user.isLoggedIn) {
      void deleteMemoryFromFirestore(user.id, id);
    }
  };

  const fallbackClearAllMemories = async () => {
    setLocalMemories([]);
    saveStoredMemories([], user.id);
    if (user.isLoggedIn) {
      await clearAllMemoriesFromFirestore(user.id);
    }
  };

  const handleVideoFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVideoError(null);
    setVideoResult(null);
    const objectUrl = URL.createObjectURL(file);
    setVideoPreviewUrl(objectUrl);

    const tempVideo = document.createElement('video');
    tempVideo.preload = 'metadata';
    tempVideo.muted = true;
    tempVideo.playsInline = true;
    tempVideo.src = objectUrl;

    tempVideo.onloadeddata = () => {
      const duration = Number.isFinite(tempVideo.duration) ? tempVideo.duration : undefined;
      setVideoFileMeta({
        name: file.name,
        size: file.size,
        mimeType: file.type || 'video/mp4',
        duration,
      });
      try {
        tempVideo.currentTime = Math.min(0.5, (tempVideo.duration || 1) / 2);
      } catch {}
    };

    tempVideo.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(960, tempVideo.videoWidth || 640);
        canvas.height = Math.min(540, tempVideo.videoHeight || 360);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(tempVideo, 0, 0, canvas.width, canvas.height);
          const frame = canvas.toDataURL('image/jpeg', 0.85);
          setVideoFileMeta((prev) => (prev ? { ...prev, frameBase64: frame } : prev));
        }
      } catch {}
    };

    if (file.size <= 14 * 1024 * 1024) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const dataUrl = String(ev.target?.result || '');
        setVideoFileMeta((prev) =>
          prev
            ? { ...prev, dataUrl }
            : { name: file.name, size: file.size, mimeType: file.type || 'video/mp4', dataUrl }
        );
      };
      reader.readAsDataURL(file);
    }

    e.target.value = '';
  };

  const handleAnalyzeVideo = async () => {
    if (!videoFileMeta && !videoPrompt.trim()) {
      setVideoError('Upload a video clip or enter a prompt / script instructions first.');
      return;
    }
    if (!isOnline) {
      setVideoError('Video analysis with Gemini requires an internet connection.');
      return;
    }

    setVideoLoading(true);
    setVideoError(null);
    try {
      const headers = await getAuthHeaders({
        'Content-Type': 'application/json',
      });
      const res = await fetch(buildApiUrl('/api/video'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          task: videoTask,
          prompt:
            videoPrompt.trim() ||
            `Analyze "${videoFileMeta?.name || 'uploaded video'}" and generate ${videoTask}.`,
          videoData: videoFileMeta?.dataUrl || '',
          videoMimeType: videoFileMeta?.mimeType || 'video/mp4',
          targetLanguage: videoTargetLang,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Video analysis failed (${res.status})`);
      }
      setVideoResult(data);
    } catch (err: any) {
      setVideoError(err?.message || 'Unable to analyze video right now.');
    } finally {
      setVideoLoading(false);
    }
  };

  const isMoreWorkspaceTool =
    selectedTool === 'doc-translate' ||
    selectedTool === 'email-write' ||
    selectedTool === 'email-assist' ||
    selectedTool === 'writing-assist' ||
    selectedTool === 'grammar' ||
    selectedTool === 'summarizer' ||
    selectedTool === 'extra-tools';

  const filteredSessions = sessions
    .slice()
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
    .filter((s) => {
      if (!logSearch.trim()) return true;
      const q = logSearch.toLowerCase();
      return (
        s.title.toLowerCase().includes(q) ||
        (s.category || '').toLowerCase().includes(q) ||
        s.messages.some((m) => m.content.toLowerCase().includes(q))
      );
    });

  const filteredGuides = HELP_GUIDES.filter((g) => {
    if (!helpQuery.trim()) return true;
    const q = helpQuery.toLowerCase();
    return (
      g.title.toLowerCase().includes(q) ||
      g.body.toLowerCase().includes(q) ||
      g.badge.toLowerCase().includes(q)
    );
  });

  const categoryOrder: ToolCategoryGroup[] = [
    'Workspace & Identity',
    'Creative & Media',
    'Language & Communication',
    'Writing & Productivity',
    'Support & Info',
  ];

  return (
    <div className="max-w-5xl mx-auto w-full px-3 sm:px-6 py-5 pb-32 space-y-5">
      {!selectedTool ? (
        <>
          {/* v2.0 Hub Header */}
          <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-sky-400/25 space-y-2 relative overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
                  <LayoutGrid className="w-4 h-4 text-sky-400" />
                  <span>Aadesh AI Suite</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-black text-white">More AI Tools &amp; Workspace</h1>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="px-3 py-1 rounded-full v2-neu-inset text-purple-200 font-semibold tabular-nums">
                  {sessions.length} Chats
                </span>
                <span className="px-3 py-1 rounded-full v2-neu-inset text-sky-200 font-semibold tabular-nums">
                  {memories.filter((m) => m.approved).length} Memories
                </span>
              </div>
            </div>
            <p className="text-xs sm:text-sm text-purple-200/75 max-w-2xl">
              Manage conversation logs, AI memory, profile preferences, creative image &amp; video studios, live world clocks, document translation, writing helpers, and documentation.
            </p>
          </div>

          {/* Dedicated Owner Admin Console Card (Exclusively for aadeshjaisi6@gmail.com) */}
          {isOwnerAdmin && onOpenAdmin && (
            <section className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-amber-300/90 px-1 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                <span>Platform Owner Administration</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="v2-neu-card glass-card-hover rounded-2xl p-4 border border-amber-400/40 hover:border-amber-300 bg-gradient-to-br from-amber-950/40 to-yellow-950/30 flex flex-col justify-between gap-3 text-left cursor-pointer min-h-[128px] group transition-all shadow-[0_0_20px_rgba(245,158,11,0.15)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="w-10 h-10 rounded-xl border border-amber-400/50 bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0 transition-transform group-hover:scale-105">
                      <ShieldCheck className="w-5 h-5 text-amber-400" />
                    </span>
                    <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/30">
                      👑 Owner
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-bold text-amber-200 group-hover:text-amber-100 transition-colors">
                      Owner Admin Console
                    </div>
                    <p className="text-xs text-amber-200/70 leading-relaxed">
                      Control center for aadeshjaisi6@gmail.com: conversation inspection, user profiles, streaks, and diagnostics.
                    </p>
                  </div>
                </button>
              </div>
            </section>
          )}

          {categoryOrder.map((groupName) => {
            const items = TOOL_ITEMS.filter((item) => item.category === groupName);
            return (
              <section key={groupName} className="space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-purple-300/90 px-1">
                  {groupName}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {items.map((tool) => {
                    const ToolIcon = tool.icon;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => {
                          if (tool.id === 'study-mode' && onOpenStudyMode) {
                            onOpenStudyMode();
                            return;
                          }
                          if (tool.id === 'profile-shortcut') {
                            if (onOpenProfile) {
                              onOpenProfile();
                            } else {
                              onOpenSettings();
                            }
                            return;
                          }
                          setSelectedTool(tool.id);
                        }}
                        className="v2-neu-card glass-card-hover rounded-2xl p-4 border border-purple-400/20 hover:border-sky-400/55 flex flex-col justify-between gap-3 text-left cursor-pointer min-h-[128px] group transition-all"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${tool.accentClass}`}
                          >
                            <ToolIcon className="w-5 h-5" />
                          </span>
                          {tool.id === 'conversation-log' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-200 tabular-nums">
                              {sessions.length}
                            </span>
                          )}
                          {tool.id === 'personal-memory' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-200 tabular-nums">
                              {memories.length}
                            </span>
                          )}
                          {tool.id === 'focus-timer' && (
                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-purple-500/25 text-purple-100 border border-purple-400/35 tabular-nums">
                              {formatCountdown(effectivePomodoro.remainingSeconds)}
                            </span>
                          )}
                        </div>
                        <div className="space-y-1">
                          <div className="text-sm font-bold text-white group-hover:text-sky-200 transition-colors">
                            {tool.title}
                          </div>
                          <p className="text-xs text-purple-200/70 leading-relaxed">
                            {tool.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </>
      ) : (
        <div className="space-y-4">
          {/* Active Tool Back Bar */}
          <div className="v2-neu-card rounded-2xl px-4 py-3 border border-sky-400/30 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setSelectedTool(null)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-purple-950/70 hover:bg-purple-900/70 border border-purple-400/35 text-xs font-bold text-purple-100 flex items-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>All Tools</span>
            </button>
            {activeMeta && (
              <div className="text-right min-w-0">
                <div className="text-sm font-bold text-white truncate">{activeMeta.title}</div>
                <div className="text-[11px] text-purple-200/70 truncate hidden sm:block">
                  {activeMeta.description}
                </div>
              </div>
            )}
          </div>

          {selectedTool === 'conversation-log' && (
            <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-sky-400/30 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <History className="w-5 h-5 text-sky-400" />
                    <span>Conversation Log ({filteredSessions.length})</span>
                  </h2>
                  <p className="text-xs text-purple-200/75">
                    Jump back into any saved thread or remove old chats from your workspace.
                  </p>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-purple-300/70 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Search title, category, message..."
                    className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl v2-neu-inset text-xs text-white placeholder-purple-300/45 outline-none"
                  />
                </div>
              </div>

              {filteredSessions.length === 0 ? (
                <div className="p-8 text-center rounded-2xl v2-neu-inset text-xs text-purple-200/70">
                  No conversations matched your search.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredSessions.map((session) => {
                    const isCurrent = session.id === currentSessionId;
                    const msgCount = session.messages.length;
                    const updatedStr = new Date(session.updatedAt || session.createdAt).toLocaleString();
                    return (
                      <div
                        key={session.id}
                        className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                          isCurrent
                            ? 'bg-sky-500/10 border-sky-400/50'
                            : 'v2-neu-inset border-white/10 hover:border-purple-400/35'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <MessageSquare className="w-4 h-4 text-sky-400 shrink-0" />
                            <span className="text-sm font-bold text-white truncate max-w-md">
                              {session.title || 'New Conversation'}
                            </span>
                            {isCurrent && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/35">
                                Active
                              </span>
                            )}
                            {session.category && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-200">
                                {session.category}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-purple-200/65 flex items-center gap-3 tabular-nums">
                            <span>{msgCount} messages</span>
                            <span>Updated {updatedStr}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {onSelectSession && (
                            <button
                              type="button"
                              onClick={() => onSelectSession(session.id)}
                              className="electric-purple-btn min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-bold text-white cursor-pointer"
                            >
                              Open in Chat
                            </button>
                          )}
                          {onDeleteSession && sessions.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onDeleteSession(session.id)}
                              aria-label={`Delete ${session.title}`}
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-950/50 hover:bg-rose-900/60 border border-rose-400/30 text-rose-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {selectedTool === 'personal-memory' && (
            <PowerMemorySection
              user={user}
              settings={settings}
              memories={memories}
              onUpdateSettings={onUpdateSettings || (() => {})}
              onAddMemory={propOnAddMemory || fallbackAddMemory}
              onUpdateMemory={propOnUpdateMemory || fallbackUpdateMemory}
              onToggleMemoryApproved={propOnToggleMemoryApproved || fallbackToggleMemoryApproved}
              onDeleteMemory={propOnDeleteMemory || fallbackDeleteMemory}
              onClearAllMemories={propOnClearAllMemories || fallbackClearAllMemories}
            />
          )}

          {selectedTool === 'focus-timer' && (() => {
            const isRunning = effectivePomodoro.status === 'running';
            const isFocusPhase = effectivePomodoro.phase === 'focus';
            const activeGoalMins = settings.dailyGoalMinutes ?? dailyGoalMinutes;
            const goalSeconds = Math.max(60, activeGoalMins * 60);
            const goalProgressPct = Math.min(
              100,
              Math.round((effectivePomodoro.todayFocusSeconds / goalSeconds) * 100)
            );

            const handleToggleStartPause = () => {
              if (onTogglePomodoro) onTogglePomodoro();
              else setLocalPomodoro((prev) => togglePomodoroStartPause(prev));
            };
            const handleReset = () => {
              if (onResetPomodoro) onResetPomodoro();
              else setLocalPomodoro((prev) => resetPomodoroTimer(prev));
            };
            const handlePhaseSwitch = (phase: PomodoroPhase) => {
              if (onSwitchPomodoroPhase) onSwitchPomodoroPhase(phase);
              else setLocalPomodoro((prev) => switchPomodoroPhase(prev, phase));
            };
            const handlePresetPick = (focusMin: number, breakMin: number) => {
              if (onSelectPomodoroPreset) onSelectPomodoroPreset(focusMin, breakMin);
              else setLocalPomodoro((prev) => applyPomodoroPreset(prev, focusMin, breakMin));
            };
            const handleSoundToggle = () => {
              if (onTogglePomodoroSound) onTogglePomodoroSound();
              else setLocalPomodoro((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }));
            };
            const handleSubjectPick = (subj: string) => {
              if (onSelectPomodoroSubject) onSelectPomodoroSubject(subj);
              else setLocalPomodoro((prev) => setPomodoroActiveSubject(prev, subj));
            };
            const handleManualLogSession = async () => {
              if (!onCreateFocusSession || loggingFocus) return;
              setLoggingFocus(true);
              setFocusFeedback(null);
              try {
                const durationToLog = Math.max(
                  60,
                  effectivePomodoro.unloggedFocusSeconds || effectivePomodoro.focusMinutes * 60
                );
                await onCreateFocusSession({
                  subject: effectivePomodoro.activeSubject || 'General Study',
                  topic: focusTopicNote.trim() || activeChatSessionTitle || undefined,
                  durationSeconds: durationToLog,
                  phase: effectivePomodoro.phase,
                  completedPomodoros: effectivePomodoro.completedPomodoros,
                });
                setFocusTopicNote('');
                setFocusFeedback(`Logged ${formatSessionDuration(durationToLog)} to ${effectivePomodoro.activeSubject}.`);
                window.setTimeout(() => setFocusFeedback(null), 3000);
              } finally {
                setLoggingFocus(false);
              }
            };

            return (
              <div
                aria-label="More Focus Timer Workspace"
                className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-purple-400/30 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2">
                    <Timer className="w-5 h-5 text-sky-400" />
                    <h2 className="text-lg font-black text-white">Focus Timer &amp; Pomodoro</h2>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                        isFocusPhase
                          ? 'bg-purple-500/25 border-purple-400/40 text-purple-100'
                          : 'bg-emerald-500/25 border-emerald-400/40 text-emerald-100'
                      }`}
                    >
                      {isFocusPhase ? 'Focus' : 'Break'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-purple-200/80 tabular-nums">
                      {effectivePomodoro.completedPomodoros} completed · Today{' '}
                      {formatSessionDuration(effectivePomodoro.todayFocusSeconds)}
                    </span>
                    {onOpenStudyMode && (
                      <button
                        type="button"
                        onClick={onOpenStudyMode}
                        className="px-2.5 py-1 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-[11px] font-bold text-sky-100 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <BookOpen className="w-3 h-3" />
                        <span>Study Mode</span>
                      </button>
                    )}
                  </div>
                </div>

                {focusFeedback && (
                  <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-xs font-semibold text-emerald-200">
                    {focusFeedback}
                  </div>
                )}

                <div className="p-4 rounded-2xl v2-neu-inset border border-purple-400/25 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="px-4 py-2.5 rounded-2xl bg-[#0e091f]/90 border border-purple-400/40 text-center min-w-[116px]">
                        <div className="text-[10px] uppercase tracking-wider font-bold text-purple-300/80">
                          {isFocusPhase ? 'Focus Session' : 'Break Time'}
                        </div>
                        <div
                          data-testid="more-pomodoro-countdown"
                          className="text-2xl sm:text-3xl font-black font-mono text-white tabular-nums tracking-tight"
                        >
                          {formatCountdown(effectivePomodoro.remainingSeconds)}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="inline-flex p-1 rounded-xl bg-white/5 border border-white/10">
                          <button
                            type="button"
                            onClick={() => handlePhaseSwitch('focus')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                              isFocusPhase ? 'electric-purple-btn text-white' : 'text-purple-200/75'
                            }`}
                          >
                            <Zap className="w-3 h-3" />
                            <span>Focus</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePhaseSwitch('break')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                              !isFocusPhase ? 'bg-emerald-600 text-white' : 'text-purple-200/75'
                            }`}
                          >
                            <Coffee className="w-3 h-3" />
                            <span>Break</span>
                          </button>
                        </div>
                        <div className="text-[11px] text-purple-200/70">
                          Subject: <strong className="text-white">{effectivePomodoro.activeSubject}</strong>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleToggleStartPause}
                        className="min-h-[38px] px-4 py-1.5 rounded-xl electric-purple-btn text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        <span>
                          {isRunning ? 'Pause' : effectivePomodoro.status === 'paused' ? 'Resume' : 'Start'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={handleReset}
                        aria-label="Reset Pomodoro timer"
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold text-purple-100 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleSoundToggle}
                        aria-label="Toggle Pomodoro chime sound"
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          effectivePomodoro.soundEnabled
                            ? 'bg-sky-500/20 border-sky-400/40 text-sky-100'
                            : 'bg-white/5 border-white/10 text-purple-200/65'
                        }`}
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>{effectivePomodoro.soundEnabled ? 'Chime On' : 'Muted'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/10">
                    <span className="text-[11px] font-bold text-purple-200/80">Timer Presets:</span>
                    {POMODORO_PRESETS.map((preset) => {
                      const selected =
                        effectivePomodoro.focusMinutes === preset.focusMinutes &&
                        effectivePomodoro.breakMinutes === preset.breakMinutes;
                      return (
                        <button
                          key={`more-preset-${preset.id}`}
                          type="button"
                          onClick={() => handlePresetPick(preset.focusMinutes, preset.breakMinutes)}
                          className={`px-2.5 py-1 rounded-xl border text-xs font-mono font-bold cursor-pointer ${
                            selected
                              ? 'bg-purple-500/30 border-purple-400 text-white'
                              : 'bg-white/5 border-white/10 text-purple-200/75 hover:text-white'
                          }`}
                        >
                          {preset.label}m
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1">
                    <select
                      aria-label="Focus timer study subject"
                      value={effectivePomodoro.activeSubject}
                      onChange={(e) => handleSubjectPick(e.target.value)}
                      className="sm:col-span-4 min-h-[38px] px-3 py-1.5 rounded-xl bg-[#140e2a] border border-purple-400/30 text-xs text-white outline-none"
                    >
                      {availableStudySubjects.map((subj) => (
                        <option key={`more-subj-${subj}`} value={subj}>
                          {subj}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={focusTopicNote}
                      onChange={(e) => setFocusTopicNote(e.target.value)}
                      placeholder="Optional topic or study note..."
                      aria-label="Focus session topic note"
                      className="sm:col-span-5 min-h-[38px] px-3 py-1.5 rounded-xl bg-[#140e2a] border border-purple-400/30 text-xs text-white placeholder-purple-300/50 outline-none"
                    />
                    {onCreateFocusSession && (
                      <button
                        type="button"
                        disabled={loggingFocus}
                        onClick={() => void handleManualLogSession()}
                        className="sm:col-span-3 min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-bold text-emerald-100 cursor-pointer disabled:opacity-50"
                      >
                        {loggingFocus ? 'Logging...' : 'Log Focus Session'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-2xl v2-neu-inset border border-sky-400/20 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Target className="w-4 h-4 text-sky-300" />
                      <div>
                        <div className="text-xs font-bold text-white">Daily Study Goal</div>
                        <div className="text-[11px] text-purple-200/70">
                          {formatSessionDuration(effectivePomodoro.todayFocusSeconds)} logged today ({goalProgressPct}%)
                        </div>
                      </div>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/35 text-xs font-mono font-bold text-sky-200 tabular-nums">
                      {activeGoalMins} min / day
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-sky-400 to-purple-500 transition-all duration-300"
                      style={{ width: `${goalProgressPct}%` }}
                    />
                  </div>
                </div>

                {focusSessions.length > 0 && (
                  <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-2.5">
                    <div className="text-xs font-bold text-white flex items-center justify-between">
                      <span>Recent Focus Sessions ({focusSessions.length})</span>
                      <span className="text-[11px] text-purple-200/65">Synced across More, Settings &amp; Study</span>
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1 scroll-pane">
                      {focusSessions.slice(0, 8).map((log) => (
                        <div
                          key={`more-focus-${log.id}`}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-white">{log.subject}</span>
                            {log.topic && <span className="text-purple-200/75 ml-1.5">· {log.topic}</span>}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-bold text-sky-300 tabular-nums">
                              {formatSessionDuration(log.durationSeconds)}
                            </span>
                            {onDeleteFocusSession && (
                              <button
                                type="button"
                                onClick={() => void onDeleteFocusSession(log.id)}
                                aria-label="Delete focus session"
                                className="text-purple-200/60 hover:text-rose-300 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {selectedTool === 'help-support' && (
            <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-sky-400/30 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <HelpCircle className="w-5 h-5 text-sky-400" />
                    <span>Help &amp; Quick Start Guide</span>
                  </h2>
                  <p className="text-xs text-purple-200/75">
                    Explore how each tab of Aadesh AI works together seamlessly.
                  </p>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-purple-300/70 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={helpQuery}
                    onChange={(e) => setHelpQuery(e.target.value)}
                    placeholder="Filter guides..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl v2-neu-inset text-xs text-white placeholder-purple-300/45 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredGuides.map((guide) => (
                  <div
                    key={guide.title}
                    className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">{guide.title}</h3>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300">
                        {guide.badge}
                      </span>
                    </div>
                    <p className="text-xs text-purple-200/80 leading-relaxed">{guide.body}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {selectedTool === 'about-v2' && (
            <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-indigo-400/30 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-4">
                <div className="flex items-center gap-3.5">
                  <img
                    src="/logo-512.png"
                    alt="Aadesh AI Global official emblem"
                    width="56"
                    height="56"
                    decoding="async"
                    className="w-14 h-14 rounded-2xl border border-purple-400/35 object-cover shrink-0"
                  />
                  <div className="space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                      Aadesh AI Global · One AI. Endless Possibilities.
                    </p>
                    <h2 className="text-xl font-black text-white">Multilingual AI Assistant</h2>
                    <p className="text-xs text-purple-200/75">
                      Created by Aadesh Jaisi · Official Site:{' '}
                      <a
                        href="https://aadesh-ai-global.web.app/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-purple-200 underline underline-offset-4 hover:text-white"
                      >
                        https://aadesh-ai-global.web.app/
                      </a>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsTermsOpen(true)}
                  className="electric-purple-btn min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold text-white flex items-center gap-2 cursor-pointer self-start sm:self-center shrink-0"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Terms &amp; Privacy</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-purple-100/85 leading-relaxed">
                <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1.5">
                  <div className="font-bold text-white text-sm">What is Aadesh AI Global?</div>
                  <p>
                    Built by Aadesh Jaisi for students and everyday users worldwide, Aadesh AI Global brings AI chat, Study Mode, two-way live translation, document analysis, voice chat, and Image Studio together across 19 supported languages including Nepali (नेपाली).
                  </p>
                </div>
                <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1.5">
                  <div className="font-bold text-white text-sm">Mission &amp; Principles</div>
                  <p>
                    Deliver helpful, transparent multilingual AI tools backed by verified authentication and fair-use safeguards, supporting independent learning without replacing teachers or textbooks.
                  </p>
                  <div className="flex flex-wrap gap-3 pt-1 font-semibold">
                    <a href="/about" target="_blank" rel="noopener noreferrer" className="text-purple-300 hover:text-white underline underline-offset-4">
                      Public About Page
                    </a>
                    <a href="/ai-assistant-for-students" target="_blank" rel="noopener noreferrer" className="text-purple-300 hover:text-white underline underline-offset-4">
                      Students Guide
                    </a>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1">
                  <div className="text-purple-300/75">Active AI Model</div>
                  <div className="text-sm font-black text-white">
                    {(settings.aiProvider === 'openrouter'
                      ? settings.openRouterModel || settings.aiModel
                      : settings.aiModel) ||
                      (settings.aiProvider === 'groq'
                        ? 'llama-3.3-70b-versatile'
                        : settings.aiProvider === 'openrouter'
                        ? 'openrouter/free'
                        : 'gemini-3.1-flash-lite')}
                  </div>
                </div>
                <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1">
                  <div className="text-purple-300/75">Response Mode</div>
                  <div className="text-sm font-black text-white capitalize">
                    {settings.aiResponseMode || 'balanced'}
                  </div>
                </div>
                <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 space-y-1">
                  <div className="text-purple-300/75">Supported Languages</div>
                  <div className="text-sm font-black text-white">
                    19 Languages (incl. Nepali)
                  </div>
                </div>
              </div>
            </div>
          )}

          {selectedTool === 'image-gen' && (
            <Suspense fallback={<div className="p-6 text-xs text-purple-200">Loading Image Studio...</div>}>
              <ImageStudioView
                settings={settings}
                user={user}
                isOnline={isOnline}
                onOpenSettings={onOpenSettings}
                onImageGenerated={(latencyMs) => onImageGenerated(latencyMs ?? 0)}
              />
            </Suspense>
          )}

          {selectedTool === 'world-time' && (
            <Suspense fallback={<div className="p-6 text-xs text-purple-200">Loading World Clock...</div>}>
              <WorldClockView
                onAskAboutCountry={(country, formattedTime) => {
                  onAskAboutCountry(country.country, country.city, formattedTime);
                }}
              />
            </Suspense>
          )}

          {selectedTool === 'translation' && (
            <Suspense fallback={<div className="p-6 text-xs text-purple-200">Loading Interpreter...</div>}>
              <InterpreterView
                settings={settings}
                isOnline={isOnline}
                onRecordTranslationMetric={onRecordTranslationMetric}
              />
            </Suspense>
          )}

          {selectedTool === 'transfer-hub' && (
            <Suspense fallback={<div className="p-6 text-xs text-purple-200">Loading Transfer Hub...</div>}>
              <TransferView
                userId={user.id}
                userName={user.name}
                settings={settings}
                isOnline={isOnline}
                onUpdateSettings={onUpdateSettings || (() => {})}
                onRecordTranslationMetric={onRecordTranslationMetric}
                onOpenInChat={(text) => onSendToChat(text)}
                onAttachFileToChat={(file) => {
                  if (onAttachTransferredFileToChat) {
                    onAttachTransferredFileToChat(file);
                  } else if (file.textContent) {
                    onSendToChat(`Analyze transferred file (${file.name}):\n\n${file.textContent}`);
                  }
                }}
              />
            </Suspense>
          )}

          {selectedTool === 'gallery' && (
            <div className="space-y-4">
              <div className="v2-neu-card rounded-2xl p-4 border border-purple-400/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-white">Attach Photo from Device</div>
                  <p className="text-xs text-purple-200/75">
                    Select a photo from your device to analyze directly in Chat, or explore geotagged media below.
                  </p>
                </div>
                <input
                  ref={galleryFileRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      onAttachPhotoToChat(file);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => galleryFileRef.current?.click()}
                  className="electric-purple-btn min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold text-white flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-4 h-4" />
                  <span>Attach Photo to Chat</span>
                </button>
              </div>

              <Suspense fallback={<div className="p-6 text-xs text-purple-200">Loading Geotag Gallery...</div>}>
                <GeotagGalleryView
                  mediaItems={mediaItems}
                  onAddMedia={onAddMedia}
                  onDeleteMedia={onDeleteMedia}
                  isOnline={isOnline}
                />
              </Suspense>
            </div>
          )}

          {selectedTool === 'video-upload' && (
            <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-purple-400/30 space-y-4">
              <input
                ref={videoFileInputRef}
                type="file"
                accept="video/*"
                onChange={handleVideoFileSelected}
                className="hidden"
              />

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <Video className="w-5 h-5 text-rose-300" />
                    <span>Video Upload &amp; AI Analysis</span>
                  </h2>
                  <p className="text-xs text-purple-200/75">
                    Upload a video clip (up to 14 MB for direct Gemini video inspection) or attach its frame and metadata to Chat.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => videoFileInputRef.current?.click()}
                  className="electric-purple-btn min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold text-white flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-4 h-4" />
                  <span>Select Video File</span>
                </button>
              </div>

              {videoPreviewUrl && videoFileMeta && (
                <div className="p-3.5 rounded-2xl v2-neu-inset border border-purple-400/30 space-y-3">
                  <video
                    src={videoPreviewUrl}
                    controls
                    className="w-full max-h-64 rounded-xl bg-black border border-white/10"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-purple-200">
                    <span className="font-mono truncate max-w-xs">{videoFileMeta.name}</span>
                    <span className="tabular-nums text-purple-300">
                      {(videoFileMeta.size / (1024 * 1024)).toFixed(2)} MB
                      {videoFileMeta.duration ? ` · ${videoFileMeta.duration.toFixed(1)}s` : ''}
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-purple-200">Analysis Task</label>
                  <select
                    value={videoTask}
                    onChange={(e) => setVideoTask(e.target.value as any)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl v2-neu-inset border border-purple-400/30 text-xs text-white outline-none"
                  >
                    <option value="summarize">Summarize Video &amp; Highlights</option>
                    <option value="transcribe">Transcribe Spoken Audio</option>
                    <option value="subtitles">Generate SRT Subtitles</option>
                    <option value="script">Write Narration / Script</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-purple-200">Output Language</label>
                  <select
                    value={videoTargetLang}
                    onChange={(e) => setVideoTargetLang(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl v2-neu-inset border border-purple-400/30 text-xs text-white outline-none"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.flag} {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <textarea
                rows={3}
                value={videoPrompt}
                onChange={(e) => setVideoPrompt(e.target.value)}
                placeholder="Optional: ask specific questions about the video, describe what to extract, or paste a topic for a video script..."
                className="w-full p-3 rounded-2xl v2-neu-inset border border-purple-400/30 focus:border-sky-400 text-sm text-white placeholder-purple-300/45 outline-none"
              />

              {videoError && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-400/40 text-xs text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{videoError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleAnalyzeVideo}
                  disabled={videoLoading}
                  className="electric-purple-btn min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-white flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {videoLoading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>{videoLoading ? 'Analyzing...' : 'Analyze with Gemini'}</span>
                </button>

                {videoFileMeta && (
                  <button
                    type="button"
                    onClick={() =>
                      onAttachVideoToChat({
                        name: videoFileMeta.name,
                        content: `Uploaded Video: ${videoFileMeta.name} (${(videoFileMeta.size / (1024 * 1024)).toFixed(2)} MB)${videoFileMeta.duration ? `, Duration: ${videoFileMeta.duration.toFixed(1)}s` : ''}`,
                        frameBase64: videoFileMeta.frameBase64,
                      })
                    }
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-purple-950/70 hover:bg-purple-900/70 border border-purple-400/40 text-xs font-bold text-purple-100 flex items-center gap-2 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>Attach Video Frame to Chat</span>
                  </button>
                )}
              </div>

              {videoResult && (
                <div className="p-4 rounded-2xl v2-neu-inset border border-purple-400/35 space-y-3">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <span className="text-xs font-bold text-purple-200 uppercase tracking-wider">
                      Video Analysis Result
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const text = [
                          videoResult.summary,
                          videoResult.transcript && `Transcript:\n${videoResult.transcript}`,
                          videoResult.subtitlesSrt && `Subtitles (SRT):\n${videoResult.subtitlesSrt}`,
                          videoResult.script && `Script:\n${videoResult.script}`,
                        ]
                          .filter(Boolean)
                          .join('\n\n');
                        navigator.clipboard.writeText(text);
                        setVideoCopied(true);
                        setTimeout(() => setVideoCopied(false), 1800);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-purple-100 flex items-center gap-1 cursor-pointer"
                    >
                      {videoCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{videoCopied ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  {videoResult.summary && <MarkdownRenderer content={videoResult.summary} />}
                  {videoResult.highlights && videoResult.highlights.length > 0 && (
                    <ul className="list-disc pl-5 text-xs text-purple-100 space-y-1">
                      {videoResult.highlights.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  )}
                  {videoResult.transcript && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-bold text-purple-300">Transcript</div>
                      <pre className="p-3 rounded-xl bg-black/40 text-xs text-gray-200 whitespace-pre-wrap">
                        {videoResult.transcript}
                      </pre>
                    </div>
                  )}
                  {videoResult.subtitlesSrt && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-bold text-purple-300">Subtitles (.srt)</div>
                      <pre className="p-3 rounded-xl bg-black/40 text-xs text-gray-200 whitespace-pre-wrap font-mono">
                        {videoResult.subtitlesSrt}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {isMoreWorkspaceTool && (
            <div className="v2-neu-card rounded-3xl p-4 sm:p-6 border border-purple-400/30">
              <Suspense fallback={<div className="p-6 text-xs text-purple-200">Loading AI tool workspace...</div>}>
                <MoreToolWorkspace
                  toolId={selectedTool}
                  settings={settings}
                  isOnline={isOnline}
                  onRecordTranslationMetric={onRecordTranslationMetric}
                  onSendToChat={(text) => onSendToChat(text)}
                  onOpenScanner={() => setScannerOpen(true)}
                />
              </Suspense>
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
              onOpenScannerToChat(dataUrl, mimeType);
            }}
          />
        </Suspense>
      )}

      {isTermsOpen && (
        <Suspense fallback={null}>
          <TermsPrivacyModal
            isOpen={isTermsOpen}
            onClose={() => setIsTermsOpen(false)}
            initialTab="terms"
          />
        </Suspense>
      )}
    </div>
  );
};
