import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Flame,
  RefreshCw,
  Wifi,
  WifiOff,
  Server,
  Sparkles,
  AlertTriangle,
  Clock,
  ChevronDown,
  User as UserIcon,
  Settings as SettingsIcon,
  LogOut,
  FlaskConical,
  CheckCircle2,
  ShieldCheck,
  Timer,
  Play,
  Pause,
  RotateCcw,
  Coffee,
  GraduationCap,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AIConnectionHealth, AppTab, UserProfile } from '../types';
import {
  AIProviderId,
  AIProviderStatusInfo,
} from '../utils/aiProviders';
import {
  applyPomodoroPreset,
  formatCompactSessionBadge,
  formatCountdown,
  formatSessionDuration,
  getActiveChatFocusSeconds,
  loadPomodoroState,
  playPomodoroChime,
  POMODORO_PRESETS,
  PomodoroPhase,
  PomodoroState,
  resetActiveChatFocusTime,
  resetPomodoroTimer,
  savePomodoroState,
  setPomodoroActiveSubject,
  markFocusSessionLogged,
  switchPomodoroPhase,
  tickPomodoroState,
  togglePomodoroStartPause,
} from '../utils/pomodoroTimer';
import {
  BUILT_IN_STUDY_SUBJECTS,
  loadCustomStudySubjects,
} from '../utils/studyMode';
import {
  buildLiveAIMonitoringSnapshot,
  formatLiveConnectionTimestamp,
} from './LiveAIControlCenter';
import { generateThemeTokensFromColor } from '../utils/avatarTheme';
import { BrandLogo } from './BrandLogo';
import { SUPPORTED_LANGUAGES } from '../data/languages';

interface HeaderProps {
  user: UserProfile;
  isStreakLoading?: boolean;
  aiHealth: AIConnectionHealth;
  providersStatus?: Partial<Record<AIProviderId, AIProviderStatusInfo>> | null;
  isNetworkOnline: boolean;
  testingProviderId?: AIProviderId | null;
  aiResponseLanguage?: string;
  secondaryLanguage?: string;
  onToggleLanguage?: () => void;
  onSelectLanguage?: (code: string) => void;
  onRetryHealth: () => void;
  onTestProvider?: (
    providerId: AIProviderId,
    modelId?: string
  ) => Promise<{ ok: boolean; message: string; modelUsed?: string; latencyMs?: number }>;
  onSelectProvider?: (providerId: AIProviderId, modelId?: string) => void;
  onLogoClick: () => void;
  onProfileClick: () => void;
  onOpenSettings?: () => void;
  onStreakClick?: () => void;
  onSignOut?: () => void;
  isOwnerAdmin?: boolean;
  onOpenAdmin?: () => void;
  activeTab?: AppTab;
  activeChatSessionId?: string;
  activeChatSessionTitle?: string;
  pomodoroState?: PomodoroState;
  onTogglePomodoro?: () => void;
  onResetPomodoro?: () => void;
  onSwitchPomodoroPhase?: (phase: PomodoroPhase) => void;
  onSelectPomodoroPreset?: (focusMinutes: number, breakMinutes: number) => void;
  onTogglePomodoroSound?: () => void;
  onResetActiveChatFocus?: () => void;
  onOpenStudyMode?: () => void;
  availableStudySubjects?: string[];
  onSelectPomodoroSubject?: (subject: string) => void;
  onCreateFocusSession?: (input: {
    subject: string;
    topic?: string;
    durationSeconds: number;
    phase?: 'focus' | 'break';
    completedPomodoros?: number;
    startedAt?: number;
    endedAt?: number;
  }) => Promise<void> | void;
  dailyGoalMinutes?: number;
}

export const Header: React.FC<HeaderProps> = ({
  user,
  isStreakLoading = false,
  aiHealth,
  providersStatus = null,
  isNetworkOnline,
  testingProviderId = null,
  aiResponseLanguage,
  secondaryLanguage,
  onToggleLanguage,
  onSelectLanguage,
  onRetryHealth,
  onTestProvider,
  onSelectProvider,
  onLogoClick,
  onProfileClick,
  onOpenSettings,
  onStreakClick,
  onSignOut,
  isOwnerAdmin = false,
  onOpenAdmin,
  activeTab,
  activeChatSessionId,
  activeChatSessionTitle,
  pomodoroState,
  onTogglePomodoro,
  onResetPomodoro,
  onSwitchPomodoroPhase,
  onSelectPomodoroPreset,
  onTogglePomodoroSound,
  onResetActiveChatFocus,
  onOpenStudyMode,
  availableStudySubjects,
  onSelectPomodoroSubject,
  onCreateFocusSession,
  dailyGoalMinutes = 120,
}) => {
  const [statusOpen, setStatusOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [pomodoroOpen, setPomodoroOpen] = useState(false);
  const [focusTopicNote, setFocusTopicNote] = useState('');
  const [manualLogMinutes, setManualLogMinutes] = useState<number>(25);
  const [isLoggingFocus, setIsLoggingFocus] = useState(false);
  const [focusLogFeedback, setFocusLogFeedback] = useState<string | null>(null);
  const [headerTestFeedback, setHeaderTestFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const statusContainerRef = useRef<HTMLDivElement>(null);
  const profileContainerRef = useRef<HTMLDivElement>(null);
  const pomodoroContainerRef = useRef<HTMLDivElement>(null);

  const isPomodoroControlled = Boolean(pomodoroState);
  const [localPomodoroState, setLocalPomodoroState] = useState<PomodoroState>(() =>
    loadPomodoroState(user.id)
  );
  const localPomodoroSoundRef = useRef<PomodoroPhase | null>(null);

  useEffect(() => {
    if (isPomodoroControlled) return;
    setLocalPomodoroState(loadPomodoroState(user.id));
  }, [isPomodoroControlled, user.id]);

  useEffect(() => {
    if (isPomodoroControlled) return;
    savePomodoroState(localPomodoroState, user.id);
  }, [isPomodoroControlled, localPomodoroState, user.id]);

  useEffect(() => {
    if (isPomodoroControlled || localPomodoroState.status !== 'running') return;
    const interval = window.setInterval(() => {
      setLocalPomodoroState((prev) => {
        const { nextState, phaseCompleted } = tickPomodoroState(prev, {
          activeSessionId: activeChatSessionId,
          elapsedSeconds: 1,
        });
        if (phaseCompleted && prev.soundEnabled) {
          localPomodoroSoundRef.current = phaseCompleted;
        }
        return nextState;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isPomodoroControlled, localPomodoroState.status, activeChatSessionId]);

  useEffect(() => {
    if (isPomodoroControlled || !localPomodoroSoundRef.current) return;
    const completed = localPomodoroSoundRef.current;
    localPomodoroSoundRef.current = null;
    playPomodoroChime(completed);
  }, [isPomodoroControlled, localPomodoroState.completedPomodoros, localPomodoroState.phase]);

  const effectivePomodoro = pomodoroState ?? localPomodoroState;
  const activeChatFocusSeconds = getActiveChatFocusSeconds(
    effectivePomodoro,
    activeChatSessionId
  );
  const isTimerRunning = effectivePomodoro.status === 'running';
  const isBreakPhase = effectivePomodoro.phase === 'break';
  const phaseDurationSeconds =
    (isBreakPhase ? effectivePomodoro.breakMinutes : effectivePomodoro.focusMinutes) * 60;
  const isTimerDirty =
    effectivePomodoro.status !== 'idle' ||
    effectivePomodoro.remainingSeconds !== phaseDurationSeconds;

  const handleTogglePomodoro = () => {
    if (onTogglePomodoro) {
      onTogglePomodoro();
    } else {
      setLocalPomodoroState((prev) => togglePomodoroStartPause(prev));
    }
  };

  const handleResetPomodoro = () => {
    if (onResetPomodoro) {
      onResetPomodoro();
    } else {
      setLocalPomodoroState((prev) => resetPomodoroTimer(prev));
    }
  };

  const handleSwitchPomodoroPhase = (phase: PomodoroPhase) => {
    if (onSwitchPomodoroPhase) {
      onSwitchPomodoroPhase(phase);
    } else {
      setLocalPomodoroState((prev) => switchPomodoroPhase(prev, phase));
    }
  };

  const handleSelectPomodoroPreset = (focusMinutes: number, breakMinutes: number) => {
    if (onSelectPomodoroPreset) {
      onSelectPomodoroPreset(focusMinutes, breakMinutes);
    } else {
      setLocalPomodoroState((prev) =>
        applyPomodoroPreset(prev, focusMinutes, breakMinutes)
      );
    }
  };

  const handleTogglePomodoroSound = () => {
    if (onTogglePomodoroSound) {
      onTogglePomodoroSound();
    } else {
      setLocalPomodoroState((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }));
    }
  };

  const handleResetActiveChatFocus = () => {
    if (onResetActiveChatFocus) {
      onResetActiveChatFocus();
    } else {
      setLocalPomodoroState((prev) =>
        resetActiveChatFocusTime(prev, activeChatSessionId)
      );
    }
  };

  const goalSeconds = Math.max(60, (dailyGoalMinutes || 120) * 60);
  const todayFocus = effectivePomodoro.todayFocusSeconds || 0;
  const goalRatio = Math.min(1, Math.max(0, todayFocus / goalSeconds));
  const goalPercent = Math.round(goalRatio * 100);
  const remainingGoalSeconds = Math.max(0, goalSeconds - todayFocus);

  const subjectChoices = React.useMemo(() => {
    const names = new Set<string>(['General Study']);
    if (Array.isArray(availableStudySubjects)) {
      for (const s of availableStudySubjects) {
        if (s && s.trim()) names.add(s.trim());
      }
    }
    for (const s of BUILT_IN_STUDY_SUBJECTS) {
      names.add(s.name);
    }
    for (const custom of loadCustomStudySubjects(user.id)) {
      if (custom.name) names.add(custom.name);
    }
    if (effectivePomodoro.activeSubject) {
      names.add(effectivePomodoro.activeSubject);
    }
    return Array.from(names);
  }, [availableStudySubjects, user.id, effectivePomodoro.activeSubject]);

  const handleSelectSubject = (subject: string) => {
    if (onSelectPomodoroSubject) {
      onSelectPomodoroSubject(subject);
    } else {
      setLocalPomodoroState((prev) => setPomodoroActiveSubject(prev, subject));
    }
  };

  const loggableSeconds =
    effectivePomodoro.unloggedFocusSeconds > 0
      ? effectivePomodoro.unloggedFocusSeconds
      : activeChatFocusSeconds > 0
      ? activeChatFocusSeconds
      : Math.max(60, Math.round(manualLogMinutes * 60));

  const isUsingActiveTrackedSeconds =
    effectivePomodoro.unloggedFocusSeconds > 0 || activeChatFocusSeconds > 0;

  const handleLogFocusSession = async () => {
    if (isLoggingFocus) return;
    const targetDuration = Math.max(1, Math.floor(loggableSeconds));
    const subjectName = effectivePomodoro.activeSubject || 'General Study';
    const noteText = focusTopicNote.trim() || activeChatSessionTitle || '';
    const endedAt = Date.now();
    const startedAt =
      effectivePomodoro.focusSessionStartedAt || endedAt - targetDuration * 1000;

    setIsLoggingFocus(true);
    setFocusLogFeedback(null);
    try {
      if (onCreateFocusSession) {
        await onCreateFocusSession({
          subject: subjectName,
          topic: noteText || undefined,
          durationSeconds: targetDuration,
          phase: effectivePomodoro.phase,
          completedPomodoros: effectivePomodoro.completedPomodoros,
          startedAt,
          endedAt,
        });
      }
      if (!isPomodoroControlled) {
        setLocalPomodoroState((prev) => markFocusSessionLogged(prev));
      }
      setFocusTopicNote('');
      setFocusLogFeedback(
        `Saved ${formatSessionDuration(targetDuration)} to ${subjectName}`
      );
      window.setTimeout(() => setFocusLogFeedback(null), 3500);
    } catch {
      setFocusLogFeedback('Could not sync focus session right now.');
    } finally {
      setIsLoggingFocus(false);
    }
  };

  useEffect(() => {
    if (!statusOpen && !profileMenuOpen && !pomodoroOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        statusOpen &&
        statusContainerRef.current &&
        !statusContainerRef.current.contains(target)
      ) {
        setStatusOpen(false);
      }
      if (
        profileMenuOpen &&
        profileContainerRef.current &&
        !profileContainerRef.current.contains(target)
      ) {
        setProfileMenuOpen(false);
      }
      if (
        pomodoroOpen &&
        pomodoroContainerRef.current &&
        !pomodoroContainerRef.current.contains(target)
      ) {
        setPomodoroOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStatusOpen(false);
        setProfileMenuOpen(false);
        setPomodoroOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [statusOpen, profileMenuOpen, pomodoroOpen]);

  const avatarTokens = generateThemeTokensFromColor(user.avatarColor);
  const displayName = user.name?.trim() || 'User';
  const flagEmoji = user.countryFlag || '🌐';
  const countryName = user.country || 'Global';
  const streakCount = Math.max(0, user.currentStreak ?? user.streakDays ?? 0);

  const [isLoginLighting, setIsLoginLighting] = useState<boolean>(false);
  const [isStreakCelebrating, setIsStreakCelebrating] = useState<boolean>(false);
  const [streakDelta, setStreakDelta] = useState<number>(0);
  const prevLoggedInRef = useRef<boolean>(false);
  const prevUserIdRef = useRef<string | null>(null);
  const prevStreakRef = useRef<number | null>(null);

  useEffect(() => {
    // Trigger the blue-purple glow and fire-lighting animation on genuine login (once per session, not every refresh)
    if (user.isLoggedIn && user.id && user.id !== 'guest' && user.id !== 'unauthenticated') {
      const isNewLoginTransition = !prevLoggedInRef.current || prevUserIdRef.current !== user.id;
      prevLoggedInRef.current = true;
      prevUserIdRef.current = user.id;

      let alreadyLitThisSession = false;
      try {
        alreadyLitThisSession = sessionStorage.getItem('aadesh_login_glow_uid') === user.id;
      } catch {}

      if (isNewLoginTransition && !alreadyLitThisSession) {
        try {
          sessionStorage.setItem('aadesh_login_glow_uid', user.id);
        } catch {}
        setIsLoginLighting(true);
        const timer = window.setTimeout(() => {
          setIsLoginLighting(false);
        }, 3600);
        return () => window.clearTimeout(timer);
      }
    } else {
      prevLoggedInRef.current = false;
      prevUserIdRef.current = null;
      prevStreakRef.current = null;
    }
  }, [user.isLoggedIn, user.id]);

  useEffect(() => {
    // Animate streak number transition & short celebration burst ONLY when streak genuinely increases (never replays on refresh)
    if (!user.isLoggedIn || !user.id || user.id === 'guest' || user.id === 'unauthenticated') {
      return;
    }
    const storageKey = `aadesh_last_celebrated_streak_${user.id}`;
    const currentDateKey = user.lastActiveDate || '';
    let stored: { date?: string; streak?: number } | null = null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) stored = JSON.parse(raw);
    } catch {}

    const prevInMemory = prevStreakRef.current;
    prevStreakRef.current = streakCount;

    const increasedInSession =
      prevInMemory !== null && streakCount > prevInMemory && streakCount > 0;
    const increasedAcrossDays =
      stored !== null &&
      typeof stored.streak === 'number' &&
      streakCount > stored.streak &&
      currentDateKey !== '' &&
      stored.date !== currentDateKey;

    if (increasedInSession || increasedAcrossDays) {
      const basePrev =
        increasedInSession && prevInMemory !== null
          ? prevInMemory
          : typeof stored?.streak === 'number'
          ? stored.streak
          : Math.max(0, streakCount - 1);
      const delta = Math.max(1, streakCount - basePrev);
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ date: currentDateKey, streak: streakCount })
        );
      } catch {}
      setStreakDelta(delta);
      setIsStreakCelebrating(true);
      const timer = window.setTimeout(() => {
        setIsStreakCelebrating(false);
        setStreakDelta(0);
      }, 2800);
      return () => window.clearTimeout(timer);
    }

    // Initialize or sync baseline without replaying celebration on page refresh
    if (!stored || stored.streak !== streakCount || stored.date !== currentDateKey) {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ date: currentDateKey, streak: streakCount })
        );
      } catch {}
    }
  }, [user.isLoggedIn, user.id, streakCount, user.lastActiveDate]);

  const langCode = (aiResponseLanguage || 'en').toLowerCase().slice(0, 2);
  const langOption = SUPPORTED_LANGUAGES.find((l) => l.code === langCode);
  const currentFlag = langOption?.flag || (langCode === 'ne' ? '🇳🇵' : '🇺🇸');
  const currentLangCode = langCode;
  const currentLangName = langOption?.name || (langCode === 'ne' ? 'Nepali' : 'English');

  const snapshot = buildLiveAIMonitoringSnapshot({
    aiHealth,
    providersStatus,
    settings: aiResponseLanguage ? { aiResponseLanguage } : undefined,
    isNetworkOnline,
    isRefreshing: aiHealth.state === 'connecting',
    testingProviderId,
  });

  const statusMeta = (() => {
    const tone = snapshot.providerIndicator.tone;
    if (tone === 'green') {
      return {
        label: `${snapshot.providerName} · ${snapshot.providerIndicator.label}`,
        dotClass: snapshot.providerIndicator.dotClass,
        badgeClass:
          'bg-emerald-950/55 border-emerald-400/40 text-emerald-200 hover:border-emerald-300/70 shadow-[0_0_12px_rgba(16,185,129,0.2)]',
        isWarningIcon: false,
      };
    }
    if (tone === 'yellow') {
      return {
        label: `${snapshot.providerName} · ${snapshot.providerIndicator.label}`,
        dotClass: snapshot.providerIndicator.dotClass,
        badgeClass:
          'bg-amber-950/55 border-amber-400/45 text-amber-200 hover:border-amber-300/70 shadow-[0_0_12px_rgba(245,158,11,0.2)]',
        isWarningIcon: false,
      };
    }
    if (tone === 'red') {
      return {
        label: !snapshot.effectiveOnline
          ? 'System Offline'
          : `${snapshot.providerName} · ${snapshot.providerIndicator.label}`,
        dotClass: snapshot.providerIndicator.dotClass,
        badgeClass:
          'bg-rose-950/60 border-rose-400/45 text-rose-200 hover:border-rose-300/70 shadow-[0_0_12px_rgba(244,63,94,0.22)]',
        isWarningIcon: snapshot.effectiveOnline,
      };
    }
    return {
      label: `${snapshot.providerName} · ${snapshot.providerIndicator.label}`,
      dotClass: snapshot.providerIndicator.dotClass,
      badgeClass:
        'bg-slate-900/65 border-slate-400/40 text-slate-200 hover:border-slate-300/65',
      isWarningIcon: false,
    };
  })();

  const handleHeaderTest = async (pid: AIProviderId) => {
    if (!onTestProvider || testingProviderId) return;
    setHeaderTestFeedback(null);
    const res = await onTestProvider(pid, snapshot.currentModel);
    setHeaderTestFeedback({ ok: res.ok, message: res.message });
  };

  return (
    <header className="sticky top-0 z-30 w-full safe-top glass-nav border-b border-purple-400/20 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 shadow-[0_8px_32px_rgba(8,5,20,0.45)] max-w-full shrink-0">
      {/* LEFT: Animated Aadesh AI Logo + App Name with Live AI underneath */}
      <div className="flex items-center gap-2.5 min-w-0 shrink">
        <button
          type="button"
          onClick={onLogoClick}
          className="cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 rounded-xl shrink-0"
          aria-label="Aadesh AI Home"
        >
          <BrandLogo
            size="md"
            animated={true}
            className="transition-transform duration-200 group-hover:scale-105 shrink-0"
          />
        </button>

        <div className="flex flex-col items-start min-w-0">
          <button
            type="button"
            onClick={onLogoClick}
            className="cursor-pointer group text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 rounded-md"
            aria-label="Aadesh AI Home"
          >
            <span className="text-sm sm:text-base font-black tracking-tight text-white group-hover:text-purple-200 transition-colors whitespace-nowrap leading-none block">
              Aadesh AI
            </span>
          </button>

          {/* Compact Live AI Status Button & Quick Language Toggle */}
          <div className="flex items-center gap-1.5 mt-0.5">
            <div className="relative" ref={statusContainerRef}>
              <button
                type="button"
                onClick={() => setStatusOpen((prev) => !prev)}
                aria-expanded={statusOpen}
                aria-label={`Live AI status: ${statusMeta.label}. Click for details`}
                className={`min-h-[20px] px-2 py-0.5 rounded-lg border text-[10px] font-bold flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 ${statusMeta.badgeClass}`}
              >
                {statusMeta.isWarningIcon ? (
                  <AlertTriangle className="w-2.5 h-2.5 text-rose-300 shrink-0" aria-hidden="true" />
                ) : (
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClass}`}
                    aria-hidden="true"
                  />
                )}
                <span>Live AI</span>
                <ChevronDown
                  className={`w-2.5 h-2.5 opacity-75 transition-transform duration-150 shrink-0 ${
                    statusOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {statusOpen && (
              <div
                role="dialog"
                aria-label="Live AI Real-Time Monitoring Dashboard"
                className="absolute left-0 top-full mt-2 w-[315px] sm:w-[365px] max-w-[92vw] z-50 rounded-2xl glass-card border border-purple-400/40 p-4 shadow-[0_18px_48px_rgba(4,2,14,0.88)] space-y-3"
              >
                {/* Dialog Header */}
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-purple-400/20">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${snapshot.providerIndicator.dotClass}`} />
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-white truncate">
                        Live AI Monitor
                      </div>
                      <div className="text-[10px] text-purple-200/70 truncate">
                        Real-time system &amp; connection telemetry
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[9.5px] font-bold uppercase tracking-wider shrink-0 ${snapshot.providerIndicator.badgeClass}`}
                  >
                    {snapshot.providerIndicator.label}
                  </span>
                </div>

                {/* Exact 7 Live AI Monitoring Fields */}
                <div className="space-y-2 text-[11px]">
                  {/* 1. Internet Network */}
                  <div className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-purple-200/80 flex items-center gap-1.5">
                      {snapshot.effectiveOnline ? (
                        <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <WifiOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      )}
                      <span>Internet Network</span>
                    </span>
                    <span className={`font-semibold inline-flex items-center gap-1.5 ${snapshot.networkIndicator.textClass}`}>
                      <span className={`w-2 h-2 rounded-full ${snapshot.networkIndicator.dotClass}`} />
                      <span>{snapshot.networkIndicator.label}</span>
                    </span>
                  </div>

                  {/* 2. Backend API */}
                  <div className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-purple-200/80 flex items-center gap-1.5">
                      <Server className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                      <span>Backend API</span>
                    </span>
                    <span className={`font-semibold inline-flex items-center gap-1.5 ${snapshot.backendIndicator.textClass}`}>
                      <span className={`w-2 h-2 rounded-full ${snapshot.backendIndicator.dotClass}`} />
                      <span>{snapshot.backendIndicator.label}</span>
                    </span>
                  </div>

                  {/* 3. AI Provider API */}
                  <div className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-purple-200/80 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                      <span>AI Provider API</span>
                    </span>
                    <span className={`font-semibold inline-flex items-center gap-1.5 ${snapshot.providerIndicator.textClass}`}>
                      <span className={`w-2 h-2 rounded-full ${snapshot.providerIndicator.dotClass}`} />
                      <span>{snapshot.providerIndicator.label}</span>
                    </span>
                  </div>

                  {/* 4. Current Provider */}
                  <div className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-purple-200/80 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                      <span>Current Provider</span>
                    </span>
                    <span className="font-bold text-white truncate">
                      {snapshot.providerName}
                    </span>
                  </div>

                  {/* 5. Current Model */}
                  <div className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-purple-200/80 shrink-0">Current Model</span>
                    <span
                      className="font-mono text-[10.5px] font-semibold text-sky-300 truncate max-w-[185px]"
                      title={snapshot.currentModel}
                    >
                      {snapshot.currentModel}
                    </span>
                  </div>

                  {/* 6. API Connection Latency */}
                  <div className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-purple-200/80 shrink-0">API Connection Latency</span>
                    <span className="font-mono font-bold text-white tabular-nums">
                      {snapshot.measuredLatency !== null ? `${snapshot.measuredLatency} ms` : 'Not tested'}
                    </span>
                  </div>

                  {/* 7. Last Successful Connection */}
                  <div className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-purple-200/80 flex items-center gap-1 shrink-0">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>Last Successful Connection</span>
                    </span>
                    <span className="font-mono text-[10px] text-purple-100 tabular-nums text-right truncate">
                      {formatLiveConnectionTimestamp(snapshot.lastConnectedTimestamp)}
                    </span>
                  </div>

                  {/* 8. Selected Response Language */}
                  <div className="flex items-center justify-between gap-2 py-1 border-b border-white/5">
                    <span className="text-purple-200/80 shrink-0">Selected Response Language</span>
                    <span className="font-semibold text-white truncate text-right">
                      {snapshot.selectedResponseLanguage}
                    </span>
                  </div>

                  {/* 9. Actual AI Generation Status */}
                  <div className="flex items-center justify-between gap-2 py-1">
                    <span className="text-purple-200/80 shrink-0">Actual AI Generation Status</span>
                    <span
                      className={`font-bold text-right ${
                        snapshot.actualGenerationStatus === 'Verified'
                          ? 'text-emerald-300'
                          : snapshot.actualGenerationStatus === 'Failed'
                          ? 'text-rose-300'
                          : snapshot.actualGenerationStatus === 'Testing AI...'
                          ? 'text-amber-300'
                          : 'text-slate-300'
                      }`}
                    >
                      {snapshot.actualGenerationStatus}
                    </span>
                  </div>
                </div>

                {/* Action Buttons: Refresh Status & Test Connection */}
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-purple-400/20">
                  <button
                    type="button"
                    onClick={() => {
                      setHeaderTestFeedback(null);
                      onRetryHealth();
                    }}
                    disabled={snapshot.isChecking}
                    className="min-h-[34px] px-2.5 py-1.5 rounded-xl bg-purple-600/25 hover:bg-purple-600/45 border border-purple-400/35 text-[11px] font-bold text-purple-100 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-sky-300 ${snapshot.isChecking ? 'animate-spin' : ''}`}
                    />
                    <span>{snapshot.isChecking ? 'Checking...' : 'Refresh Status'}</span>
                  </button>

                  {onTestProvider && (
                    <button
                      type="button"
                      onClick={() => void handleHeaderTest(snapshot.activeProvider)}
                      disabled={Boolean(testingProviderId) || !snapshot.effectiveOnline}
                      className="min-h-[34px] px-2.5 py-1.5 rounded-xl electric-purple-btn text-[11px] font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55 transition-all"
                    >
                      <FlaskConical
                        className={`w-3.5 h-3.5 ${snapshot.isTestingActive ? 'animate-pulse' : ''}`}
                      />
                      <span>{snapshot.isTestingActive ? 'Testing...' : 'Test Connection'}</span>
                    </button>
                  )}
                </div>

                {headerTestFeedback && (
                  <div
                    role="status"
                    className={`rounded-xl px-2.5 py-2 text-[10.5px] leading-snug border flex items-start gap-1.5 ${
                      headerTestFeedback.ok
                        ? 'bg-emerald-950/60 border-emerald-400/35 text-emerald-200'
                        : 'bg-rose-950/60 border-rose-400/40 text-rose-200'
                    }`}
                  >
                    {headerTestFeedback.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <span>{headerTestFeedback.message}</span>
                  </div>
                )}

                {snapshot.lastErrorText && !headerTestFeedback && (
                  <div
                    role="alert"
                    className="rounded-xl bg-rose-950/55 border border-rose-400/35 px-2.5 py-2 text-[10.5px] text-rose-200 leading-snug flex items-start gap-1.5"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    <span>{snapshot.lastErrorText}</span>
                  </div>
                )}
              </div>
            )}
          </div>

            {/* Quick-Access Language Toggle Button */}
            <button
              type="button"
              onClick={() => {
                if (onToggleLanguage) onToggleLanguage();
              }}
              title={`Current Language: ${currentLangName} (${currentLangCode.toUpperCase()}). Click to toggle between primary and secondary language.`}
              aria-label={`Current language: ${currentLangName}. Click to toggle language`}
              className="min-h-[20px] px-2 py-0.5 rounded-lg border border-purple-400/35 bg-purple-950/40 hover:bg-purple-900/70 text-[10px] font-bold text-white flex items-center gap-1 cursor-pointer transition-all shadow-sm shrink-0"
            >
              <span>{currentFlag}</span>
              <span className="uppercase">{currentLangCode}</span>
            </button>

            {/* Quick-Access Owner Button (Strictly for aadeshjaisi6@gmail.com) */}
            {isOwnerAdmin && onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                title="Platform Owner Dashboard (aadeshjaisi6@gmail.com)"
                aria-label="Open Owner Admin Dashboard"
                className="min-h-[20px] px-2 py-0.5 rounded-lg border border-amber-400/60 bg-gradient-to-r from-amber-950/90 to-yellow-950/80 hover:from-amber-900 hover:to-yellow-900 text-[10px] font-extrabold text-amber-200 flex items-center gap-1 cursor-pointer transition-all shadow-[0_0_12px_rgba(245,158,11,0.3)] shrink-0 hover:scale-[1.03]"
              >
                <ShieldCheck className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                <span className="uppercase tracking-tight">Owner</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* RIGHT: Pomodoro Study Timer + Animated Unified Rectangular Profile Panel */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 shrink">
        <div className="relative shrink-0" ref={pomodoroContainerRef}>
          <div
            className={`pomodoro-timer-shell relative min-h-[40px] sm:min-h-[44px] flex items-center gap-1 rounded-2xl glass-card border px-1.5 sm:px-2 py-1 overflow-hidden ${
              isBreakPhase ? 'pomodoro-phase-break' : 'pomodoro-phase-focus'
            } ${isTimerRunning ? 'pomodoro-breathing-active' : ''}`}
          >
            <button
              type="button"
              onClick={handleTogglePomodoro}
              aria-label={
                isTimerRunning
                  ? 'Pause Pomodoro study timer'
                  : 'Start Pomodoro study timer'
              }
              title={
                isTimerRunning
                  ? 'Pause study timer'
                  : effectivePomodoro.status === 'paused'
                  ? 'Resume study timer'
                  : 'Start study focus timer'
              }
              className={`relative z-10 w-7 h-7 sm:w-8 sm:h-8 rounded-xl flex items-center justify-center cursor-pointer transition-colors duration-500 shrink-0 ${
                isBreakPhase
                  ? isTimerRunning
                    ? 'bg-emerald-500/30 text-emerald-200 hover:bg-emerald-500/40'
                    : 'bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/30'
                  : isTimerRunning
                  ? 'bg-purple-500/35 text-purple-100 hover:bg-purple-500/45'
                  : 'bg-purple-600/25 text-purple-200 hover:bg-purple-600/45'
              }`}
            >
              {isTimerRunning ? (
                <Pause className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Play className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setPomodoroOpen((prev) => !prev)}
              aria-expanded={pomodoroOpen}
              aria-label={`Pomodoro study timer ${formatCountdown(
                effectivePomodoro.remainingSeconds
              )}, session focus ${formatSessionDuration(
                activeChatFocusSeconds
              )}. Click to open timer controls`}
              title={`Pomodoro ${isBreakPhase ? 'Break' : 'Focus'} (${
                effectivePomodoro.activeSubject
              }) · Active session duration: ${formatSessionDuration(
                activeChatFocusSeconds
              )}`}
              className="relative z-10 flex flex-col items-start px-1 py-0.5 cursor-pointer text-left focus:outline-none whitespace-nowrap"
            >
              <span className="flex items-center gap-1 text-[11px] sm:text-xs font-black text-white tabular-nums leading-none">
                <span className="relative flex items-center justify-center shrink-0">
                  {isBreakPhase ? (
                    <Coffee className="w-3 h-3 text-emerald-300 transition-colors duration-500" />
                  ) : (
                    <Timer className="w-3 h-3 text-purple-300 transition-colors duration-500" />
                  )}
                  {isTimerRunning && (
                    <span
                      aria-hidden="true"
                      className={`ml-1 w-1.5 h-1.5 rounded-full animate-pulse transition-colors duration-500 ${
                        isBreakPhase ? 'bg-emerald-400' : 'bg-purple-400'
                      }`}
                    />
                  )}
                </span>
                <span>{formatCountdown(effectivePomodoro.remainingSeconds)}</span>
              </span>
              <span
                className={`text-[8.5px] sm:text-[9px] font-semibold leading-tight mt-0.5 tabular-nums transition-colors duration-500 ${
                  isBreakPhase ? 'text-emerald-200/90' : 'text-purple-200/90'
                }`}
              >
                {isBreakPhase ? 'Break' : 'Focus'} ·{' '}
                {formatCompactSessionBadge(activeChatFocusSeconds)}
              </span>
            </button>

            {(isTimerDirty || activeChatFocusSeconds > 0) && (
              <button
                type="button"
                onClick={handleResetPomodoro}
                aria-label="Reset Pomodoro study timer"
                title="Reset active timer"
                className="relative z-10 w-6 h-6 sm:w-7 sm:h-7 rounded-lg hidden sm:flex items-center justify-center text-purple-200/80 hover:text-white hover:bg-white/10 cursor-pointer transition-colors shrink-0"
              >
                <RotateCcw className="w-3 h-3 shrink-0" />
              </button>
            )}
          </div>

          <AnimatePresence>
            {pomodoroOpen && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.97 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                role="dialog"
                aria-label="Pomodoro Study Timer"
                className={`absolute right-0 top-full mt-2 w-[315px] sm:w-[350px] max-w-[92vw] z-50 rounded-2xl glass-card border p-4 shadow-[0_18px_48px_rgba(4,2,14,0.9)] space-y-3 transition-colors duration-500 max-h-[82vh] overflow-y-auto scroll-pane ${
                  isBreakPhase ? 'border-emerald-400/50' : 'border-purple-400/45'
                }`}
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-white flex items-center gap-1.5">
                      <Timer
                        className={`w-3.5 h-3.5 shrink-0 transition-colors duration-500 ${
                          isBreakPhase ? 'text-emerald-300' : 'text-purple-300'
                        }`}
                      />
                      <span>Pomodoro Study Timer</span>
                      {isTimerRunning && (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider transition-colors duration-500 ${
                            isBreakPhase
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-purple-500/25 text-purple-200'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                              isBreakPhase ? 'bg-emerald-400' : 'bg-purple-400'
                            }`}
                          />
                          Live
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-[11px] truncate transition-colors duration-500 ${
                        isBreakPhase ? 'text-emerald-300/90' : 'text-purple-200/80'
                      }`}
                    >
                      {isBreakPhase ? 'Rest & Recharge Break' : 'Deep Focus Session'}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleTogglePomodoroSound}
                    aria-label={
                      effectivePomodoro.soundEnabled
                        ? 'Mute completion chime'
                        : 'Enable completion chime'
                    }
                    title={
                      effectivePomodoro.soundEnabled ? 'Sound chime ON' : 'Sound chime OFF'
                    }
                    className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-purple-200 cursor-pointer shrink-0"
                  >
                    {effectivePomodoro.soundEnabled ? (
                      <Volume2
                        className={`w-3.5 h-3.5 transition-colors duration-500 ${
                          isBreakPhase ? 'text-emerald-300' : 'text-purple-300'
                        }`}
                      />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-purple-300/60" />
                    )}
                  </button>
                </div>

                {/* Phase Switcher */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0c081a] border border-purple-400/20">
                  {(['focus', 'break'] as const).map((ph) => {
                    const active = effectivePomodoro.phase === ph;
                    return (
                      <button
                        key={ph}
                        type="button"
                        onClick={() => handleSwitchPomodoroPhase(ph)}
                        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold capitalize cursor-pointer transition-all duration-500 ${
                          active
                            ? ph === 'break'
                              ? 'bg-gradient-to-r from-emerald-600 to-teal-500 text-white shadow-[0_4px_14px_rgba(16,185,129,0.35)]'
                              : 'electric-purple-btn text-white'
                            : 'text-purple-200/80 hover:text-white'
                        }`}
                      >
                        {ph === 'focus'
                          ? `Focus (${effectivePomodoro.focusMinutes}m)`
                          : `Break (${effectivePomodoro.breakMinutes}m)`}
                      </button>
                    );
                  })}
                </div>

                {/* Main Countdown + Progress */}
                <div
                  className={`p-3.5 rounded-2xl v2-neu-inset border text-center space-y-2.5 transition-colors duration-500 ${
                    isBreakPhase ? 'border-emerald-400/35' : 'border-purple-400/30'
                  }`}
                >
                  <div
                    className={`text-3xl font-black tracking-tight tabular-nums transition-colors duration-500 ${
                      isBreakPhase ? 'text-emerald-200' : 'text-white'
                    }`}
                  >
                    {formatCountdown(effectivePomodoro.remainingSeconds)}
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-500 ${
                        isBreakPhase
                          ? 'bg-gradient-to-r from-emerald-500 to-teal-300'
                          : 'bg-gradient-to-r from-purple-600 to-fuchsia-400'
                      }`}
                      style={{
                        width: `${Math.max(
                          0,
                          Math.min(
                            100,
                            Math.round(
                              (1 -
                                effectivePomodoro.remainingSeconds /
                                  Math.max(60, phaseDurationSeconds)) *
                                100
                            )
                          )
                        )}%`,
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleTogglePomodoro}
                      className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-500 ${
                        isBreakPhase
                          ? 'bg-gradient-to-r from-emerald-600 to-teal-500 hover:brightness-110 shadow-[0_4px_14px_rgba(16,185,129,0.3)]'
                          : 'electric-purple-btn'
                      }`}
                    >
                      {isTimerRunning ? (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          <span>
                            {effectivePomodoro.status === 'paused' ? 'Resume' : 'Start Focus'}
                          </span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleResetPomodoro}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-purple-100 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>

                {/* Log Distinct Focus Session to Firestore */}
                <div className="p-3 rounded-xl bg-[#0c081a] border border-purple-400/25 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">Log Focus Session</span>
                    <span className="text-[10.5px] font-semibold text-purple-300 tabular-nums">
                      {isUsingActiveTrackedSeconds
                        ? `Ready: ${formatSessionDuration(loggableSeconds)}`
                        : `Manual: ${manualLogMinutes}m`}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-1.5">
                    <select
                      aria-label="Study subject for focus session"
                      value={effectivePomodoro.activeSubject}
                      onChange={(e) => handleSelectSubject(e.target.value)}
                      className="w-full min-h-[34px] px-2.5 py-1 rounded-lg bg-[#16102b] border border-purple-400/25 text-xs text-white focus:outline-none focus:border-purple-400"
                    >
                      {subjectChoices.map((subj) => (
                        <option key={subj} value={subj}>
                          {subj}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      value={focusTopicNote}
                      onChange={(e) => setFocusTopicNote(e.target.value)}
                      maxLength={120}
                      placeholder={
                        activeChatSessionTitle
                          ? `Topic (default: ${activeChatSessionTitle})`
                          : 'Optional topic or chapter...'
                      }
                      aria-label="Focus session topic note"
                      className="w-full min-h-[32px] px-2.5 py-1 rounded-lg bg-[#16102b] border border-purple-400/20 text-[11px] text-white placeholder-purple-300/45 focus:outline-none focus:border-purple-400"
                    />
                  </div>

                  {!isUsingActiveTrackedSeconds && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10.5px] text-purple-200/70 shrink-0">Duration:</span>
                      {[15, 25, 45].map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setManualLogMinutes(mins)}
                          className={`flex-1 py-1 rounded-md text-[10.5px] font-bold border cursor-pointer tabular-nums ${
                            manualLogMinutes === mins
                              ? 'bg-purple-500/30 border-purple-400/60 text-purple-100'
                              : 'bg-white/5 border-white/10 text-purple-200/75 hover:border-purple-400/40'
                          }`}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isLoggingFocus}
                    onClick={() => void handleLogFocusSession()}
                    className={`w-full min-h-[34px] px-3 py-1.5 rounded-lg text-[11.5px] font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors duration-300 ${
                      isBreakPhase
                        ? 'bg-emerald-600/85 hover:bg-emerald-500'
                        : 'bg-purple-600/85 hover:bg-purple-500'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isLoggingFocus
                        ? 'Saving Focus Session...'
                        : `Log Focus Session (${formatSessionDuration(loggableSeconds)})`}
                    </span>
                  </button>

                  {focusLogFeedback && (
                    <div
                      role="status"
                      className="text-[10.5px] font-semibold text-emerald-300 text-center pt-0.5"
                    >
                      {focusLogFeedback}
                    </div>
                  )}
                </div>

                {/* Active Chat Session Focus Tracking */}
                <div className="p-3 rounded-xl bg-[#0c081a] border border-purple-400/20 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-purple-200/75 truncate">
                      Chat: {activeChatSessionTitle || 'Current Session'}
                    </span>
                    {activeChatFocusSeconds > 0 && (
                      <button
                        type="button"
                        onClick={handleResetActiveChatFocus}
                        className="text-[10px] font-semibold text-rose-300 hover:text-rose-200 cursor-pointer shrink-0"
                      >
                        Reset Session
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-purple-100 font-semibold">Time in this chat</span>
                    <span className="font-bold text-purple-300 tabular-nums">
                      {formatSessionDuration(activeChatFocusSeconds)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-purple-200/75">
                    <span>
                      Today total · {effectivePomodoro.completedPomodoros} cycles
                    </span>
                    <span className="font-semibold text-emerald-300 tabular-nums">
                      {formatSessionDuration(effectivePomodoro.todayFocusSeconds)}
                    </span>
                  </div>
                </div>

                {/* Presets */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-purple-200/75">
                    Focus / Break Presets (min)
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {POMODORO_PRESETS.map((preset) => {
                      const active =
                        effectivePomodoro.focusMinutes === preset.focusMinutes &&
                        effectivePomodoro.breakMinutes === preset.breakMinutes;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            handleSelectPomodoroPreset(
                              preset.focusMinutes,
                              preset.breakMinutes
                            )
                          }
                          className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer tabular-nums transition-colors duration-300 ${
                            active
                              ? isBreakPhase
                                ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                                : 'bg-purple-500/30 border-purple-400/60 text-purple-100'
                              : 'bg-white/5 border-white/10 text-purple-200 hover:border-purple-400/40'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {onOpenStudyMode && activeTab !== 'study' && (
                  <button
                    type="button"
                    onClick={() => {
                      setPomodoroOpen(false);
                      onOpenStudyMode();
                    }}
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-purple-600/25 hover:bg-purple-600/40 border border-purple-400/40 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <GraduationCap className="w-4 h-4 text-purple-300 shrink-0" />
                    <span>Open AI Study Mode</span>
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

      <div className="relative min-w-0 shrink" ref={profileContainerRef}>
        <motion.div
          whileHover={{ scale: 1.015 }}
          className={`min-h-[44px] flex items-center p-1 sm:p-1.5 rounded-2xl glass-card border transition-all cursor-pointer group min-w-0 max-w-[275px] sm:max-w-[420px] relative overflow-hidden select-none ${
            isLoginLighting
              ? 'border-purple-400/90 shadow-[0_0_30px_rgba(59,130,246,0.65),0_0_55px_rgba(147,51,234,0.55),0_0_75px_rgba(245,158,11,0.35)]'
              : 'border-purple-400/40 hover:border-sky-400/70 shadow-[0_0_24px_rgba(139,92,246,0.22)]'
          }`}
        >
          {/* Ambient Blue-Purple Background Glow Sweep */}
          <motion.div
            aria-hidden="true"
            animate={
              isLoginLighting
                ? {
                    opacity: [0.35, 0.85, 0.45, 0.9, 0.35],
                    background: [
                      'radial-gradient(circle at 15% 50%, rgba(59,130,246,0.45), rgba(147,51,234,0.35), transparent 70%)',
                      'radial-gradient(circle at 50% 50%, rgba(147,51,234,0.55), rgba(59,130,246,0.45), transparent 70%)',
                      'radial-gradient(circle at 85% 50%, rgba(59,130,246,0.45), rgba(245,158,11,0.35), transparent 70%)',
                    ],
                  }
                : {
                    opacity: [0.25, 0.5, 0.25],
                    scale: [1, 1.04, 1],
                  }
            }
            transition={{
              duration: isLoginLighting ? 1.8 : 3.8,
              repeat: isLoginLighting ? 2 : Infinity,
              ease: 'easeInOut',
            }}
            className="absolute inset-0 bg-gradient-to-r from-blue-600/15 via-purple-600/20 to-amber-500/15 pointer-events-none rounded-2xl"
          />

          {/* Shimmer sweep line on login */}
          {isLoginLighting && (
            <motion.div
              aria-hidden="true"
              initial={{ x: '-120%' }}
              animate={{ x: '180%' }}
              transition={{ duration: 1.4, repeat: 2, ease: 'easeInOut' }}
              className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-sky-300/35 to-transparent pointer-events-none z-10"
            />
          )}

          {/* 1. PREMIUM ROUNDED-RECTANGLE STREAK BADGE */}
          <motion.button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (onStreakClick) {
                onStreakClick();
              } else {
                setProfileMenuOpen((prev) => !prev);
              }
            }}
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.96 }}
            aria-label={`${streakCount} Day Streak. Click to view streak tracker and gamification`}
            title={`${streakCount}-Day Activity Streak (Click to view)`}
            className={`flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-xl border transition-all cursor-pointer relative shrink-0 overflow-hidden ${
              isLoginLighting || isStreakCelebrating
                ? 'bg-gradient-to-r from-amber-500/40 via-orange-500/35 to-purple-600/35 border-amber-300/85 shadow-[0_0_24px_rgba(251,191,36,0.65)]'
                : 'bg-gradient-to-r from-amber-500/20 via-orange-500/20 to-purple-600/20 border-amber-400/40 hover:border-amber-300/70 shadow-[0_0_12px_rgba(251,191,36,0.25)]'
            }`}
          >
            {/* Fire Ignition & Celebration Aura */}
            <div className="relative flex items-center justify-center shrink-0">
              {(isLoginLighting || isStreakCelebrating) && (
                <motion.span
                  aria-hidden="true"
                  initial={{ scale: 0.6, opacity: 0.95 }}
                  animate={{ scale: [0.6, 2.1, 1.2], opacity: [0.95, 0.45, 0] }}
                  transition={{ duration: 1.15, repeat: 2, ease: 'easeOut' }}
                  className="absolute inset-0 rounded-full bg-gradient-to-r from-blue-400 via-amber-400 to-purple-500 blur-sm pointer-events-none"
                />
              )}

              {/* Glowing Fire Icon with Login Flame Ignition & Streak Increment Celebration */}
              <motion.div
                animate={
                  isLoginLighting || isStreakCelebrating
                    ? {
                        scale: [0.65, 1.45, 0.95, 1.25, 1],
                        rotate: [0, -12, 10, -5, 0],
                        filter: [
                          'drop-shadow(0 0 4px #3b82f6)',
                          'drop-shadow(0 0 18px #f59e0b) drop-shadow(0 0 28px #9333ea)',
                          'drop-shadow(0 0 10px #f59e0b)',
                        ],
                      }
                    : {
                        scale: [1, 1.12, 1],
                        rotate: [0, 3, -3, 0],
                      }
                }
                transition={{
                  duration: isLoginLighting || isStreakCelebrating ? 1.4 : 2.6,
                  repeat: isLoginLighting || isStreakCelebrating ? 2 : Infinity,
                  ease: 'easeInOut',
                }}
                className="flex items-center justify-center text-amber-400 leading-none drop-shadow-[0_0_10px_rgba(251,191,36,0.95)]"
                aria-hidden="true"
              >
                <Flame className="w-4 h-4 sm:w-4.5 sm:h-4.5 fill-amber-400 text-amber-300 drop-shadow-[0_0_10px_rgba(245,158,11,0.95)]" />
              </motion.div>
            </div>

            {/* Streak Count (animated roll on increment) & Uppercase DAY STREAK Label */}
            <div className="flex flex-col items-start leading-none pr-0.5 relative">
              <div className="flex items-center gap-1">
                <AnimatePresence mode="popLayout" initial={false}>
                  {isStreakLoading && streakCount === 0 ? (
                    <motion.span
                      key="streak-loading"
                      initial={{ opacity: 0.4 }}
                      animate={{ opacity: [0.4, 1, 0.4] }}
                      transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
                      aria-label="Loading saved streak"
                      className="text-xs sm:text-sm font-black text-amber-200/80 leading-none tracking-tight inline-block"
                    >
                      …
                    </motion.span>
                  ) : (
                    <motion.span
                      key={streakCount}
                      initial={
                        isStreakCelebrating
                          ? { y: 10, opacity: 0, scale: 0.75 }
                          : false
                      }
                      animate={
                        isLoginLighting || isStreakCelebrating
                          ? {
                              y: 0,
                              opacity: 1,
                              scale: [0.85, 1.28, 1],
                              color: ['#fbbf24', '#ffffff', '#fde68a'],
                              textShadow: [
                                '0 0 4px rgba(59,130,246,0.8)',
                                '0 0 16px rgba(251,191,36,1)',
                                '0 0 8px rgba(251,191,36,0.6)',
                              ],
                            }
                          : { y: 0, opacity: 1, scale: 1 }
                      }
                      exit={{ y: -10, opacity: 0, scale: 0.75 }}
                      transition={{ duration: 0.45, ease: 'easeOut' }}
                      className="text-xs sm:text-sm font-black text-amber-300 tabular-nums leading-none tracking-tight inline-block"
                    >
                      {streakCount}
                    </motion.span>
                  )}
                </AnimatePresence>

                <AnimatePresence>
                  {isStreakCelebrating && streakDelta > 0 && (
                    <motion.span
                      initial={{ opacity: 0, y: 4, scale: 0.7 }}
                      animate={{ opacity: [0, 1, 1, 0], y: [4, -4, -6, -10], scale: [0.7, 1.15, 1, 0.9] }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 2.2, ease: 'easeOut' }}
                      className="text-[9px] font-black text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.9)] leading-none"
                    >
                      +{streakDelta}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
              <span className="text-[8px] sm:text-[8.5px] font-black text-amber-200/90 uppercase tracking-tight leading-tight mt-0.5 whitespace-nowrap">
                Day Streak
              </span>
            </div>
          </motion.button>

          {/* Luminous Vertical Divider Transitioning into User Profile Area */}
          <div
            aria-hidden="true"
            className="h-6 w-[1px] bg-gradient-to-b from-transparent via-purple-400/40 to-transparent mx-1 sm:mx-1.5 shrink-0"
          />

          {/* 2. USER PROFILE INTERACTIVE AREA (Photo + Full Name + Country + Dropdown Chevron) */}
          <button
            type="button"
            onClick={() => setProfileMenuOpen((prev) => !prev)}
            aria-expanded={profileMenuOpen}
            aria-haspopup="menu"
            aria-label={`Open account menu for ${displayName}`}
            title={`${displayName} • ${countryName} • ${streakCount}-Day Streak`}
            className="flex items-center gap-2 min-w-0 flex-1 px-1 py-0.5 cursor-pointer text-left focus:outline-none"
          >
            {/* Circular Profile Photo with Glowing Theme Border */}
            <div
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-full p-[1.5px] shrink-0 transition-transform duration-200 group-hover:scale-105"
              style={{
                background: `linear-gradient(135deg, ${avatarTokens.primaryHex}, ${avatarTokens.lightHex})`,
                boxShadow: isLoginLighting
                  ? `0 0 18px rgba(147,51,234,0.85), 0 0 25px rgba(59,130,246,0.6)`
                  : `0 0 12px rgba(${avatarTokens.primaryRgb}, 0.5)`,
              }}
            >
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover rounded-full bg-[#120e24]"
                />
              ) : (
                <div
                  className="w-full h-full rounded-full flex items-center justify-center text-white text-[11px] font-black"
                  style={{
                    background: `linear-gradient(135deg, ${avatarTokens.deepHex}, #16102b)`,
                  }}
                >
                  {displayName.charAt(0).toUpperCase()}
                </div>
              )}
            </div>

            {/* Full Display Name + Country Flag & Name */}
            <div className="flex flex-col items-start min-w-0 leading-tight">
              <span className="flex items-center gap-1 text-xs sm:text-sm font-extrabold text-white group-hover:text-purple-200 transition-colors truncate max-w-[95px] sm:max-w-[155px]">
                <span className="truncate">{displayName}</span>
                {isOwnerAdmin && (
                  <span className="px-1 py-0.2 rounded-full bg-amber-500/25 border border-amber-400/50 text-[8.5px] font-black text-amber-300 uppercase tracking-wider shrink-0">
                    👑 Owner
                  </span>
                )}
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] sm:text-[10.5px] text-purple-200/80 font-medium truncate max-w-[85px] sm:max-w-[145px]">
                <span aria-hidden="true">{flagEmoji}</span>
                <span className="truncate">{countryName}</span>
              </span>
            </div>

            {/* Dropdown Chevron */}
            <ChevronDown
              className={`w-3.5 h-3.5 text-purple-300/80 transition-transform duration-150 shrink-0 ml-auto ${
                profileMenuOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        </motion.div>

        {/* Animated Profile Dropdown Menu */}
        <AnimatePresence>
          {profileMenuOpen && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.97 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              role="menu"
              aria-label="Account menu"
              className="absolute right-0 top-full mt-2 w-60 z-50 rounded-2xl glass-card border border-purple-400/40 p-2 shadow-[0_18px_48px_rgba(4,2,14,0.88)] space-y-1"
            >
              <div className="px-3 py-2 border-b border-white/10 mb-1">
                <div className="text-xs font-extrabold text-white truncate">{displayName}</div>
                {user.email && (
                  <div className="text-[11px] text-purple-200/75 truncate">{user.email}</div>
                )}
              </div>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false);
                  onProfileClick();
                }}
                className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-gray-100 hover:bg-purple-600/25 flex items-center gap-2.5 cursor-pointer transition-colors"
              >
                <UserIcon className="w-3.5 h-3.5 text-purple-300 shrink-0" />
                <span>Profile Settings</span>
              </button>

              {onOpenSettings && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenSettings();
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-gray-100 hover:bg-purple-600/25 flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <SettingsIcon className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                  <span>App Settings &amp; Theme</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false);
                  (onStreakClick || onProfileClick)();
                }}
                className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-gray-100 hover:bg-amber-500/20 flex items-center justify-between gap-2.5 cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Daily Streak</span>
                </span>
                <span className="text-[11px] font-bold text-amber-300 tabular-nums">
                  🔥 {streakCount}
                </span>
              </button>

              {isOwnerAdmin && onOpenAdmin && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenAdmin();
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-amber-200 hover:bg-amber-500/20 flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Owner Admin Console</span>
                </button>
              )}

              {onSignOut && (
                <div className="pt-1 mt-1 border-t border-white/10">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-rose-300 hover:bg-rose-500/20 hover:text-rose-200 flex items-center gap-2.5 cursor-pointer transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      </div>
    </header>
  );
};
