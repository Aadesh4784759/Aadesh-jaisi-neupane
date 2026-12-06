import type { FocusSessionLog } from '../types';

export type PomodoroPhase = 'focus' | 'break';
export type PomodoroStatus = 'idle' | 'running' | 'paused';

export interface PomodoroPreset {
  id: string;
  label: string;
  focusMinutes: number;
  breakMinutes: number;
}

export const POMODORO_PRESETS: PomodoroPreset[] = [
  { id: 'sprint', label: '15 / 3', focusMinutes: 15, breakMinutes: 3 },
  { id: 'classic', label: '25 / 5', focusMinutes: 25, breakMinutes: 5 },
  { id: 'deep', label: '45 / 10', focusMinutes: 45, breakMinutes: 10 },
  { id: 'extended', label: '50 / 10', focusMinutes: 50, breakMinutes: 10 },
];

export interface PomodoroState {
  phase: PomodoroPhase;
  status: PomodoroStatus;
  focusMinutes: number;
  breakMinutes: number;
  remainingSeconds: number;
  completedPomodoros: number;
  todayDateKey: string;
  todayFocusSeconds: number;
  sessionFocusSeconds: Record<string, number>;
  activeSubject: string;
  unloggedFocusSeconds: number;
  focusSessionStartedAt: number | null;
  soundEnabled: boolean;
  lastCompletedPhase?: PomodoroPhase | null;
}

export interface SubjectStudyTotal {
  subject: string;
  totalSeconds: number;
  sessionCount: number;
  percentage: number;
  lastStudiedAt: number;
}

export function getLocalTodayDateKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function clampPomodoroMinutes(value: number, min: number = 1, max: number = 120): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function createInitialPomodoroState(
  overrides: Partial<PomodoroState> = {},
  nowMs: number = Date.now()
): PomodoroState {
  const focusMinutes = clampPomodoroMinutes(overrides.focusMinutes ?? 25, 1, 90);
  const breakMinutes = clampPomodoroMinutes(overrides.breakMinutes ?? 5, 1, 45);
  const phase: PomodoroPhase = overrides.phase === 'break' ? 'break' : 'focus';
  const defaultRemaining = (phase === 'focus' ? focusMinutes : breakMinutes) * 60;
  const remainingSeconds =
    typeof overrides.remainingSeconds === 'number' &&
    Number.isFinite(overrides.remainingSeconds) &&
    overrides.remainingSeconds >= 0
      ? Math.min(90 * 60, Math.floor(overrides.remainingSeconds))
      : defaultRemaining;

  const todayKey = getLocalTodayDateKey(nowMs);
  const storedDateKey = typeof overrides.todayDateKey === 'string' ? overrides.todayDateKey : todayKey;

  const sanitizedSessionMap: Record<string, number> = {};
  if (overrides.sessionFocusSeconds && typeof overrides.sessionFocusSeconds === 'object') {
    for (const [sid, secs] of Object.entries(overrides.sessionFocusSeconds)) {
      if (sid && typeof secs === 'number' && Number.isFinite(secs) && secs >= 0) {
        sanitizedSessionMap[sid] = Math.floor(secs);
      }
    }
  }

  const activeSubject =
    typeof overrides.activeSubject === 'string' && overrides.activeSubject.trim()
      ? overrides.activeSubject.trim().slice(0, 120)
      : 'General Study';

  const unloggedFocusSeconds =
    typeof overrides.unloggedFocusSeconds === 'number' &&
    Number.isFinite(overrides.unloggedFocusSeconds) &&
    overrides.unloggedFocusSeconds >= 0
      ? Math.floor(overrides.unloggedFocusSeconds)
      : 0;

  const focusSessionStartedAt =
    typeof overrides.focusSessionStartedAt === 'number' &&
    Number.isFinite(overrides.focusSessionStartedAt) &&
    overrides.focusSessionStartedAt > 0
      ? overrides.focusSessionStartedAt
      : null;

  return {
    phase,
    status: overrides.status === 'paused' || overrides.status === 'running' ? overrides.status : 'idle',
    focusMinutes,
    breakMinutes,
    remainingSeconds,
    completedPomodoros:
      typeof overrides.completedPomodoros === 'number' && Number.isFinite(overrides.completedPomodoros)
        ? Math.max(0, Math.floor(overrides.completedPomodoros))
        : 0,
    todayDateKey: todayKey,
    todayFocusSeconds:
      storedDateKey === todayKey &&
      typeof overrides.todayFocusSeconds === 'number' &&
      Number.isFinite(overrides.todayFocusSeconds)
        ? Math.max(0, Math.floor(overrides.todayFocusSeconds))
        : 0,
    sessionFocusSeconds: sanitizedSessionMap,
    activeSubject,
    unloggedFocusSeconds,
    focusSessionStartedAt,
    soundEnabled: overrides.soundEnabled !== false,
    lastCompletedPhase: null,
  };
}

export function getActiveChatFocusSeconds(state: PomodoroState, sessionId?: string | null): number {
  if (!sessionId) return 0;
  return Math.max(0, Math.floor(state.sessionFocusSeconds[sessionId] || 0));
}

export function togglePomodoroStartPause(
  state: PomodoroState,
  nowMs: number = Date.now()
): PomodoroState {
  if (state.status === 'running') {
    return { ...state, status: 'paused', lastCompletedPhase: null };
  }
  const safeRemaining =
    state.remainingSeconds > 0
      ? state.remainingSeconds
      : (state.phase === 'focus' ? state.focusMinutes : state.breakMinutes) * 60;
  return {
    ...state,
    status: 'running',
    remainingSeconds: safeRemaining,
    focusSessionStartedAt:
      state.phase === 'focus'
        ? state.focusSessionStartedAt ?? nowMs
        : state.focusSessionStartedAt,
    lastCompletedPhase: null,
  };
}

export function resetPomodoroTimer(state: PomodoroState): PomodoroState {
  const durationSeconds = (state.phase === 'focus' ? state.focusMinutes : state.breakMinutes) * 60;
  return {
    ...state,
    status: 'idle',
    remainingSeconds: durationSeconds,
    unloggedFocusSeconds: state.phase === 'focus' ? 0 : state.unloggedFocusSeconds,
    focusSessionStartedAt: state.phase === 'focus' ? null : state.focusSessionStartedAt,
    lastCompletedPhase: null,
  };
}

export function setPomodoroActiveSubject(state: PomodoroState, subject: string): PomodoroState {
  const cleaned = subject.trim().slice(0, 120) || 'General Study';
  return {
    ...state,
    activeSubject: cleaned,
  };
}

export function markFocusSessionLogged(state: PomodoroState): PomodoroState {
  return {
    ...state,
    unloggedFocusSeconds: 0,
    focusSessionStartedAt: state.status === 'running' && state.phase === 'focus' ? Date.now() : null,
  };
}

export function switchPomodoroPhase(
  state: PomodoroState,
  targetPhase?: PomodoroPhase,
  autoStart: boolean = false
): PomodoroState {
  const nextPhase: PomodoroPhase =
    targetPhase ?? (state.phase === 'focus' ? 'break' : 'focus');
  const nextRemaining = (nextPhase === 'focus' ? state.focusMinutes : state.breakMinutes) * 60;
  return {
    ...state,
    phase: nextPhase,
    status: autoStart ? 'running' : 'idle',
    remainingSeconds: nextRemaining,
    lastCompletedPhase: null,
  };
}

export function applyPomodoroPreset(
  state: PomodoroState,
  focusMinutes: number,
  breakMinutes: number
): PomodoroState {
  const safeFocus = clampPomodoroMinutes(focusMinutes, 1, 90);
  const safeBreak = clampPomodoroMinutes(breakMinutes, 1, 45);
  const nextRemaining = (state.phase === 'focus' ? safeFocus : safeBreak) * 60;
  return {
    ...state,
    focusMinutes: safeFocus,
    breakMinutes: safeBreak,
    status: 'idle',
    remainingSeconds: nextRemaining,
    lastCompletedPhase: null,
  };
}

export function resetActiveChatFocusTime(
  state: PomodoroState,
  sessionId?: string | null
): PomodoroState {
  if (!sessionId) return state;
  const nextSessions = { ...state.sessionFocusSeconds };
  delete nextSessions[sessionId];
  return {
    ...state,
    sessionFocusSeconds: nextSessions,
  };
}

export interface PomodoroTickOptions {
  activeSessionId?: string | null;
  elapsedSeconds?: number;
  nowMs?: number;
}

export interface PomodoroTickResult {
  nextState: PomodoroState;
  phaseCompleted: PomodoroPhase | null;
}

/**
 * Advances a running Pomodoro timer by `elapsedSeconds` (default 1s)
 * and accrues focus time to both today's total and the active chat session.
 */
export function tickPomodoroState(
  state: PomodoroState,
  options: PomodoroTickOptions = {}
): PomodoroTickResult {
  if (state.status !== 'running') {
    return { nextState: state, phaseCompleted: null };
  }

  const delta = Math.max(1, Math.min(300, Math.floor(options.elapsedSeconds ?? 1)));
  const todayKey = getLocalTodayDateKey(options.nowMs);
  const baseTodayFocus = state.todayDateKey === todayKey ? state.todayFocusSeconds : 0;

  let nextSessionFocus = state.sessionFocusSeconds;
  let nextTodayFocus = baseTodayFocus;
  let nextUnloggedFocus = state.unloggedFocusSeconds;
  let nextStartedAt = state.focusSessionStartedAt;
  const nowTimestamp = options.nowMs ?? Date.now();

  if (state.phase === 'focus') {
    const accruedSeconds = Math.min(delta, Math.max(1, state.remainingSeconds));
    nextTodayFocus += accruedSeconds;
    nextUnloggedFocus += accruedSeconds;
    if (!nextStartedAt) {
      nextStartedAt = nowTimestamp - accruedSeconds * 1000;
    }
    if (options.activeSessionId) {
      nextSessionFocus = {
        ...state.sessionFocusSeconds,
        [options.activeSessionId]:
          (state.sessionFocusSeconds[options.activeSessionId] || 0) + accruedSeconds,
      };
    }
  }

  if (state.remainingSeconds > delta) {
    return {
      nextState: {
        ...state,
        todayDateKey: todayKey,
        todayFocusSeconds: nextTodayFocus,
        sessionFocusSeconds: nextSessionFocus,
        unloggedFocusSeconds: nextUnloggedFocus,
        focusSessionStartedAt: nextStartedAt,
        remainingSeconds: state.remainingSeconds - delta,
        lastCompletedPhase: null,
      },
      phaseCompleted: null,
    };
  }

  // Current phase finished -> transition smoothly to next phase (paused/ready or auto-ready)
  const completedPhase = state.phase;
  const nextPhase: PomodoroPhase = completedPhase === 'focus' ? 'break' : 'focus';
  const nextRemaining = (nextPhase === 'focus' ? state.focusMinutes : state.breakMinutes) * 60;

  return {
    nextState: {
      ...state,
      phase: nextPhase,
      status: 'idle',
      remainingSeconds: nextRemaining,
      completedPomodoros:
        completedPhase === 'focus' ? state.completedPomodoros + 1 : state.completedPomodoros,
      todayDateKey: todayKey,
      todayFocusSeconds: nextTodayFocus,
      sessionFocusSeconds: nextSessionFocus,
      unloggedFocusSeconds: nextUnloggedFocus,
      focusSessionStartedAt: nextStartedAt,
      lastCompletedPhase: completedPhase,
    },
    phaseCompleted: completedPhase,
  };
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSessionDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${secs}s`;
}

export function formatCompactSessionBadge(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe < 60) return `${safe}s`;
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function getStorageKey(userId?: string | null): string {
  const safeUid = (userId || 'guest_explorer').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `aadesh_ai_pomodoro_v1_${safeUid}`;
}

export function loadPomodoroState(userId?: string | null): PomodoroState {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return createInitialPomodoroState();
  }
  try {
    const raw = localStorage.getItem(getStorageKey(userId));
    if (!raw) return createInitialPomodoroState();
    const parsed = JSON.parse(raw) as Partial<PomodoroState>;
    // Never auto-resume countdown across hard browser reload; preserve accumulated seconds & pause cleanly if running
    const restoredStatus: PomodoroStatus =
      parsed.status === 'running' ? 'paused' : parsed.status === 'paused' ? 'paused' : 'idle';
    return createInitialPomodoroState({ ...parsed, status: restoredStatus });
  } catch {
    return createInitialPomodoroState();
  }
}

export function savePomodoroState(state: PomodoroState, userId?: string | null): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getStorageKey(userId), JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function playPomodoroChime(phaseCompleted: PomodoroPhase): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = phaseCompleted === 'focus' ? [523.25, 659.25, 783.99] : [587.33, 440.0];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.3);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1200);
  } catch {
    // Ignore audio context restriction errors
  }
}

export function normalizeFocusSubject(raw?: string | null): string {
  const trimmed = (raw || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  return trimmed || 'General Study';
}

export function aggregateFocusSessionsBySubject(
  logs: FocusSessionLog[]
): SubjectStudyTotal[] {
  if (!Array.isArray(logs) || logs.length === 0) return [];
  const buckets = new Map<
    string,
    { subject: string; totalSeconds: number; sessionCount: number; lastStudiedAt: number }
  >();
  let grandTotal = 0;

  for (const log of logs) {
    const duration =
      typeof log.durationSeconds === 'number' && Number.isFinite(log.durationSeconds)
        ? Math.max(0, Math.floor(log.durationSeconds))
        : 0;
    if (duration <= 0) continue;
    const subjectLabel = normalizeFocusSubject(log.subject);
    const key = subjectLabel.toLowerCase();
    const endedAt =
      typeof log.endedAt === 'number' && Number.isFinite(log.endedAt)
        ? log.endedAt
        : log.createdAt || 0;
    grandTotal += duration;

    const existing = buckets.get(key);
    if (existing) {
      existing.totalSeconds += duration;
      existing.sessionCount += 1;
      existing.lastStudiedAt = Math.max(existing.lastStudiedAt, endedAt);
    } else {
      buckets.set(key, {
        subject: subjectLabel,
        totalSeconds: duration,
        sessionCount: 1,
        lastStudiedAt: endedAt,
      });
    }
  }

  if (grandTotal <= 0) return [];
  return Array.from(buckets.values())
    .map((entry) => ({
      ...entry,
      percentage: Math.max(1, Math.round((entry.totalSeconds / grandTotal) * 100)),
    }))
    .sort((a, b) => b.totalSeconds - a.totalSeconds || b.lastStudiedAt - a.lastStudiedAt);
}

function getFocusSessionsStorageKey(userId?: string | null): string {
  const safeUid = (userId || 'guest_explorer').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `aadesh_ai_focus_sessions_v1_${safeUid}`;
}

export function loadLocalFocusSessions(userId?: string | null): FocusSessionLog[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getFocusSessionsStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is FocusSessionLog => Boolean(item && item.id && item.subject))
      .slice(0, 150);
  } catch {
    return [];
  }
}

export function saveLocalFocusSessions(
  logs: FocusSessionLog[],
  userId?: string | null
): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getFocusSessionsStorageKey(userId), JSON.stringify(logs.slice(0, 150)));
  } catch {
    // Ignore storage quota errors
  }
}

