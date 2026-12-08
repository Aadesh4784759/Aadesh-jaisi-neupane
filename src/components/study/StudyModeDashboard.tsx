import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Clock,
  GraduationCap,
  History,
  Play,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { AppSettings, FocusSessionLog, StudyProgressItem, UserProfile } from '../../types';
import {
  BUILT_IN_STUDY_SUBJECTS,
  loadCustomStudySubjects,
  loadStudySettings,
  loadStudyTutorSessions,
  saveCustomStudySubjects,
  saveStudySettings,
  saveStudyTutorSessions,
  StudySettingsConfig,
  StudySubjectItem,
  StudyTutorSession,
} from '../../utils/studyMode';
import {
  aggregateFocusSessionsBySubject,
  formatSessionDuration,
} from '../../utils/pomodoroTimer';
import { SubjectSelector } from './SubjectSelector';
import { StudyTutorChat } from './StudyTutorChat';
import { StudySettingsPanel } from './StudySettingsPanel';
import { loadStudyProgressFromFirestore } from '../../utils/firebase';

export type StudyDashboardTab = 'overview' | 'tutor' | 'subjects' | 'settings';

interface StudyModeDashboardProps {
  user: UserProfile;
  settings: AppSettings;
  isOnline: boolean;
  todayFocusSeconds: number;
  completedPomodoros: number;
  focusSessions?: FocusSessionLog[];
  onDeleteFocusSession?: (logId: string) => Promise<void> | void;
  onBackToChat: () => void;
  onOpenQuickStudyNotes?: () => void;
  dailyGoalMinutes?: number;
}

export const StudyModeDashboard: React.FC<StudyModeDashboardProps> = ({
  user,
  settings,
  isOnline,
  todayFocusSeconds,
  completedPomodoros,
  focusSessions = [],
  onDeleteFocusSession,
  onBackToChat,
  onOpenQuickStudyNotes,
  dailyGoalMinutes,
}) => {
  const [activeView, setActiveView] = useState<StudyDashboardTab>('overview');
  const [studySettings, setStudySettings] = useState<StudySettingsConfig>(() =>
    loadStudySettings(user.id)
  );
  const [customSubjects, setCustomSubjects] = useState<StudySubjectItem[]>(() =>
    loadCustomStudySubjects(user.id)
  );
  const [tutorSessions, setTutorSessions] = useState<StudyTutorSession[]>(() =>
    loadStudyTutorSessions(user.id)
  );
  const [progressItems, setProgressItems] = useState<StudyProgressItem[]>([]);

  useEffect(() => {
    setStudySettings(loadStudySettings(user.id));
    setCustomSubjects(loadCustomStudySubjects(user.id));
    setTutorSessions(loadStudyTutorSessions(user.id));
  }, [user.id]);

  useEffect(() => {
    if (!user.isLoggedIn || !user.id || user.id === 'guest_explorer') return;
    let active = true;
    void loadStudyProgressFromFirestore(user.id).then((items) => {
      if (active) setProgressItems(items);
    });
    return () => {
      active = false;
    };
  }, [user.id, user.isLoggedIn]);

  const allSubjects = useMemo(
    () => [...BUILT_IN_STUDY_SUBJECTS, ...customSubjects],
    [customSubjects]
  );

  const defaultSubject =
    allSubjects.find((s) => s.id === studySettings.defaultSubjectId) ||
    BUILT_IN_STUDY_SUBJECTS[0];

  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const existing = loadStudyTutorSessions(user.id);
    if (existing.length > 0) return existing[0].id;
    return `study-session-${Date.now()}`;
  });

  const activeSession: StudyTutorSession = useMemo(() => {
    const found = tutorSessions.find((s) => s.id === activeSessionId);
    if (found) return found;
    return {
      id: activeSessionId,
      subjectId: defaultSubject.id,
      subjectName: defaultSubject.name,
      topic: '',
      level: studySettings.level,
      teachingStyle: studySettings.teachingStyle,
      language: studySettings.language,
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  }, [tutorSessions, activeSessionId, defaultSubject, studySettings]);

  const handleUpdateStudySettings = (patch: Partial<StudySettingsConfig>) => {
    setStudySettings((prev) => {
      const next = { ...prev, ...patch };
      saveStudySettings(next, user.id);
      return next;
    });
  };

  const handleAddCustomSubject = (subject: StudySubjectItem) => {
    setCustomSubjects((prev) => {
      const next = [subject, ...prev];
      saveCustomStudySubjects(next, user.id);
      return next;
    });
  };

  const handleDeleteCustomSubject = (subjectId: string) => {
    setCustomSubjects((prev) => {
      const next = prev.filter((s) => s.id !== subjectId);
      saveCustomStudySubjects(next, user.id);
      return next;
    });
  };

  const handleUpdateTutorSession = (updated: StudyTutorSession) => {
    setTutorSessions((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      const next = exists
        ? prev.map((s) => (s.id === updated.id ? updated : s))
        : [updated, ...prev];
      const sorted = [...next].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);
      saveStudyTutorSessions(sorted, user.id);
      return sorted;
    });
  };

  const handleStartNewSession = (subject?: StudySubjectItem, initialTopic?: string) => {
    const targetSubj = subject || defaultSubject;
    const newId = `study-session-${Date.now()}`;
    const created: StudyTutorSession = {
      id: newId,
      subjectId: targetSubj.id,
      subjectName: targetSubj.name,
      topic: initialTopic || '',
      level: studySettings.level,
      teachingStyle: studySettings.teachingStyle,
      language: studySettings.language,
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    handleUpdateTutorSession(created);
    setActiveSessionId(newId);
    setActiveView('tutor');
  };

  const handleDeleteTutorSession = (sessionId: string) => {
    setTutorSessions((prev) => {
      const next = prev.filter((s) => s.id !== sessionId);
      saveStudyTutorSessions(next, user.id);
      if (activeSessionId === sessionId) {
        if (next.length > 0) {
          setActiveSessionId(next[0].id);
        } else {
          setActiveSessionId(`study-session-${Date.now()}`);
        }
      }
      return next;
    });
  };

  const mostRecentSession = tutorSessions[0] || null;
  const effectiveDailyGoalMinutes = dailyGoalMinutes ?? studySettings.dailyGoalMinutes;
  const focusGoalPercent = Math.min(
    100,
    Math.round((todayFocusSeconds / Math.max(60, effectiveDailyGoalMinutes * 60)) * 100)
  );

  const subjectFocusTotals = useMemo(
    () => aggregateFocusSessionsBySubject(focusSessions),
    [focusSessions]
  );

  const [chartSubjectFilter, setChartSubjectFilter] = useState<string>('all');
  const [chartSearchQuery, setChartSearchQuery] = useState<string>('');

  const filteredChartData = useMemo(() => {
    const raw = subjectFocusTotals.map(item => ({
      subject: item.subject,
      minutes: Math.round(item.totalSeconds / 60),
      sessions: item.sessionCount,
    }));
    let res = raw;
    if (chartSubjectFilter !== 'all') {
      res = res.filter(item => item.subject.toLowerCase() === chartSubjectFilter.toLowerCase());
    }
    if (chartSearchQuery.trim()) {
      const q = chartSearchQuery.toLowerCase().trim();
      res = res.filter(item => item.subject.toLowerCase().includes(q));
    }
    return res;
  }, [subjectFocusTotals, chartSubjectFilter, chartSearchQuery]);
  const totalLoggedFocusSeconds = useMemo(
    () => subjectFocusTotals.reduce((acc, item) => acc + item.totalSeconds, 0),
    [subjectFocusTotals]
  );

  return (
    <div className="max-w-5xl mx-auto w-full px-3 sm:px-6 py-5 pb-28 space-y-5">
      {/* Top Study Mode Header & Navigation */}
      <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-purple-400/35 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-sky-300">
              <GraduationCap className="w-4 h-4 text-sky-400 shrink-0" />
              <span>Aadesh AI Study Mode · Guided Learning</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-white">
              Welcome to Study Mode
            </h1>
            <p className="text-xs sm:text-sm text-purple-200/75 max-w-2xl">
              Learn concepts step by step with Socratic hints, adaptive teaching levels, multilingual support, and integrated Pomodoro focus tracking.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleStartNewSession(defaultSubject)}
              className="min-h-[42px] px-4 py-2 rounded-xl electric-purple-btn text-xs sm:text-sm font-bold text-white flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Play className="w-4 h-4 shrink-0" />
              <span>Start Learning</span>
            </button>

            {mostRecentSession && (
              <button
                type="button"
                onClick={() => {
                  setActiveSessionId(mostRecentSession.id);
                  setActiveView('tutor');
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/45 text-xs sm:text-sm font-bold text-sky-100 flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <span>Continue Learning</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            )}

            <button
              type="button"
              onClick={onBackToChat}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-purple-950/75 hover:bg-purple-900/75 border border-purple-400/30 text-xs font-bold text-purple-100 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>Back to Chat</span>
            </button>
          </div>
        </div>

        {/* Segmented Sub-Navigation */}
        <div
          role="tablist"
          aria-label="Study Mode sections"
          className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-white/10"
        >
          {[
            { id: 'overview' as const, label: 'Dashboard', icon: GraduationCap },
            { id: 'tutor' as const, label: 'AI Tutor', icon: Sparkles },
            { id: 'subjects' as const, label: `Subjects (${allSubjects.length})`, icon: BookOpen },
            { id: 'settings' as const, label: 'Study Settings', icon: SlidersHorizontal },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveView(tab.id)}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                  isActive
                    ? 'electric-purple-btn text-white border-sky-300/60'
                    : 'bg-[#0c081a] border-purple-400/20 text-purple-200/80 hover:text-white hover:border-purple-400/45'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Overview View */}
      {activeView === 'overview' && (
        <div className="space-y-5">
          {/* 4-column Real Study Metrics Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="v2-neu-card rounded-2xl p-4 border border-purple-400/25 space-y-1">
              <div className="text-xs text-purple-200/75">Focus Logged Today</div>
              <div className="text-xl font-black text-white tabular-nums">
                {formatSessionDuration(todayFocusSeconds)}
              </div>
              <div className="text-[11px] text-sky-300 tabular-nums">
                {focusGoalPercent}% of {effectiveDailyGoalMinutes}m goal
              </div>
            </div>

            <div className="v2-neu-card rounded-2xl p-4 border border-purple-400/25 space-y-1">
              <div className="text-xs text-purple-200/75">Pomodoro Cycles</div>
              <div className="text-xl font-black text-white tabular-nums">
                {completedPomodoros}
              </div>
              <div className="text-[11px] text-purple-200/70">Header focus timer</div>
            </div>

            <div className="v2-neu-card rounded-2xl p-4 border border-purple-400/25 space-y-1">
              <div className="text-xs text-purple-200/75">Tutor Sessions</div>
              <div className="text-xl font-black text-white tabular-nums">
                {tutorSessions.length}
              </div>
              <div className="text-[11px] text-purple-200/70">Saved locally per account</div>
            </div>

            <div className="v2-neu-card rounded-2xl p-4 border border-purple-400/25 space-y-1">
              <div className="text-xs text-purple-200/75">Saved Checkpoints</div>
              <div className="text-xl font-black text-white tabular-nums">
                {progressItems.length}
              </div>
              <div className="text-[11px] text-purple-200/70">Synced with studyProgress</div>
            </div>
          </div>

          {/* Quick-Pick Subjects + Continue Recent */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
            <div className="lg:col-span-2 v2-neu-card rounded-3xl p-5 border border-purple-400/25 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-black text-white flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>Quick-Start Subjects</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveView('subjects')}
                  className="text-xs font-bold text-sky-300 hover:text-sky-200 cursor-pointer whitespace-nowrap"
                >
                  View all {allSubjects.length} subjects
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {allSubjects.slice(0, 6).map((subj) => (
                  <button
                    key={subj.id}
                    type="button"
                    onClick={() => handleStartNewSession(subj)}
                    className="p-3.5 rounded-2xl v2-neu-inset border border-purple-400/20 hover:border-sky-400/55 text-left space-y-1 cursor-pointer transition-all"
                  >
                    <div className="text-[11px] text-purple-300/75">{subj.category}</div>
                    <div className="text-sm font-bold text-white truncate">{subj.name}</div>
                  </button>
                ))}
              </div>

              {onOpenQuickStudyNotes && (
                <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-purple-200/75">
                    Need instant MCQ practice tests or bilingual summaries?
                  </span>
                  <button
                    type="button"
                    onClick={onOpenQuickStudyNotes}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-purple-950/70 hover:bg-purple-900/70 border border-purple-400/30 text-xs font-bold text-purple-100 cursor-pointer whitespace-nowrap"
                  >
                    Open Quick Study Notes
                  </button>
                </div>
              )}
            </div>

            <div className="v2-neu-card rounded-3xl p-5 border border-purple-400/25 space-y-3.5">
              <h2 className="text-base font-black text-white flex items-center gap-2">
                <History className="w-4 h-4 text-purple-300 shrink-0" />
                <span>Learning History</span>
              </h2>

              {tutorSessions.length === 0 ? (
                <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 text-xs text-purple-200/75 space-y-2">
                  <p>No guided tutor sessions yet.</p>
                  <button
                    type="button"
                    onClick={() => handleStartNewSession(defaultSubject)}
                    className="text-sky-300 font-bold hover:underline cursor-pointer"
                  >
                    Launch your first tutoring session
                  </button>
                </div>
              ) : (
                <div className="space-y-2 max-h-[260px] overflow-y-auto scroll-pane pr-1">
                  {tutorSessions.slice(0, 6).map((sess) => (
                    <div
                      key={sess.id}
                      className="p-3 rounded-xl v2-neu-inset border border-white/10 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSessionId(sess.id);
                          setActiveView('tutor');
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="text-xs font-bold text-white truncate">
                          {sess.topic || sess.subjectName}
                        </div>
                        <div className="text-[11px] text-purple-200/65 truncate tabular-nums">
                          {sess.subjectName} · {sess.level} · {sess.messages.length} msgs
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTutorSession(sess.id)}
                        aria-label={`Delete ${sess.topic || sess.subjectName}`}
                        className="p-1.5 rounded-lg text-rose-300/75 hover:text-rose-200 hover:bg-rose-500/15 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {progressItems.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-1.5">
                  <div className="text-[11px] font-bold text-purple-200/80 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-emerald-300" />
                    <span>Recent Cloud Checkpoints</span>
                  </div>
                  {progressItems.slice(0, 3).map((item) => (
                    <div key={item.id} className="text-[11px] text-purple-200/75 truncate">
                      {item.topic}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Study Time Aggregated by Subject (from Firestore Focus Session logs) */}
          <div className="v2-neu-card rounded-3xl p-5 border border-purple-400/25 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h2 className="text-base font-black text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-purple-300 shrink-0" />
                  <span>Study Time by Subject</span>
                </h2>
                <p className="text-xs text-purple-200/70">
                  Total focus time aggregated across your logged Pomodoro Focus Sessions
                </p>
              </div>
              <div className="text-right">
                <div className="text-sm font-black text-emerald-300 tabular-nums">
                  {formatSessionDuration(totalLoggedFocusSeconds)}
                </div>
                <div className="text-[11px] text-purple-200/70 tabular-nums">
                  {focusSessions.length} logged sessions
                </div>
              </div>
            </div>

            {subjectFocusTotals.length === 0 ? (
              <div className="p-4 rounded-2xl v2-neu-inset border border-white/10 text-xs text-purple-200/75">
                No focus sessions logged yet. Start the Pomodoro timer in the Header and click{' '}
                <strong className="text-white">Log Focus Session</strong> to track study time by subject.
              </div>
            ) : (
              <div className="space-y-5">
                 {/* Recharts Bar Chart Visualization with Subject Filter and Search */}
                <div className="p-4 rounded-2xl v2-neu-inset border border-purple-400/20 bg-[#090614]/60 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="text-xs font-bold text-purple-200/80">Focus Time Distribution (Minutes)</div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={chartSearchQuery}
                        onChange={(e) => setChartSearchQuery(e.target.value)}
                        placeholder="Search subject..."
                        className="bg-[#130d29] border border-purple-400/30 text-xs text-white placeholder-purple-300/40 rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-sky-400 w-36 sm:w-44"
                      />
                      <select
                        value={chartSubjectFilter}
                        onChange={(e) => setChartSubjectFilter(e.target.value)}
                        className="bg-[#130d29] border border-purple-400/30 text-xs text-purple-100 rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-sky-400 cursor-pointer"
                      >
                        <option value="all">All Subjects ({subjectFocusTotals.length})</option>
                        {subjectFocusTotals.map(item => (
                          <option key={item.subject} value={item.subject}>
                            {item.subject}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={filteredChartData}
                        margin={{ top: 10, right: 10, left: -20, bottom: 25 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#3b2d6b" opacity={0.4} />
                        <XAxis
                          dataKey="subject"
                          stroke="#c4b5fd"
                          fontSize={11}
                          interval={0}
                          angle={-15}
                          textAnchor="end"
                        />
                        <YAxis stroke="#c4b5fd" fontSize={11} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#130d29',
                            borderColor: '#8b5cf6',
                            borderRadius: '12px',
                            color: '#fff',
                            fontSize: '12px',
                          }}
                          formatter={(value: any, name: any, item: any) => [
                            `${value} minutes (${item?.payload?.sessions || 0} sessions)`,
                            'Focus Time'
                          ]}
                        />
                        <Bar
                          dataKey="minutes"
                          fill="#8b5cf6"
                          radius={[6, 6, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-2.5">
                    {subjectFocusTotals.map((entry) => (
                      <div key={entry.subject} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-bold text-white truncate">{entry.subject}</span>
                          <span className="text-purple-200 font-semibold tabular-nums shrink-0">
                            {formatSessionDuration(entry.totalSeconds)} · {entry.sessionCount}{' '}
                            {entry.sessionCount === 1 ? 'session' : 'sessions'} ({entry.percentage}%)
                          </span>
                        </div>
                        <div className="h-2 w-full bg-[#090614] rounded-full overflow-hidden border border-white/10">
                          <div
                            style={{ width: `${entry.percentage}%` }}
                            className="h-full rounded-full bg-gradient-to-r from-purple-500 via-fuchsia-500 to-emerald-400 transition-all duration-500"
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2 max-h-[220px] overflow-y-auto scroll-pane pr-1">
                    {focusSessions.slice(0, 8).map((log) => (
                      <div
                        key={log.id}
                        className="p-2.5 rounded-xl v2-neu-inset border border-white/10 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white truncate">
                            {log.subject}
                            {log.topic ? ` · ${log.topic}` : ''}
                          </div>
                          <div className="text-[11px] text-purple-200/70 tabular-nums">
                            {formatSessionDuration(log.durationSeconds)} ·{' '}
                            {new Date(log.endedAt || log.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        {onDeleteFocusSession && (
                          <button
                            type="button"
                            onClick={() => void onDeleteFocusSession(log.id)}
                            aria-label={`Delete focus session for ${log.subject}`}
                            className="p-1.5 rounded-lg text-rose-300/75 hover:text-rose-200 hover:bg-rose-500/15 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeView === 'tutor' && (
        <StudyTutorChat
          user={user}
          settings={settings}
          studySettings={studySettings}
          subjects={allSubjects}
          activeSession={activeSession}
          isOnline={isOnline}
          onUpdateSession={handleUpdateTutorSession}
          onNewSession={handleStartNewSession}
          onProgressRecorded={(item) => setProgressItems((prev) => [item, ...prev])}
        />
      )}

      {activeView === 'subjects' && (
        <SubjectSelector
          subjects={allSubjects}
          selectedSubjectId={activeSession.subjectId}
          onSelectSubject={(subj, initialTopic) =>
            handleStartNewSession(subj, initialTopic)
          }
          onAddCustomSubject={handleAddCustomSubject}
          onDeleteCustomSubject={handleDeleteCustomSubject}
        />
      )}

      {activeView === 'settings' && (
        <StudySettingsPanel
          studySettings={studySettings}
          subjects={allSubjects}
          todayFocusSeconds={todayFocusSeconds}
          onUpdateStudySettings={handleUpdateStudySettings}
        />
      )}
    </div>
  );
};
