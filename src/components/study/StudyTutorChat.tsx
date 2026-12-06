import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  HelpCircle,
  Lightbulb,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { AppSettings, StudyProgressItem, UserProfile } from '../../types';
import {
  STUDY_EXPLANATION_LENGTHS,
  STUDY_LEVELS,
  STUDY_TEACHING_STYLES,
  StudyExplanationLength,
  StudyGuidanceMode,
  StudyLevel,
  StudySettingsConfig,
  StudySubjectItem,
  StudyTeachingStyle,
  StudyTutorSession,
  StudyTutorTurn,
} from '../../utils/studyMode';
import { SUPPORTED_LANGUAGES } from '../../data/languages';
import { getAuthHeaders, saveStudyProgressToFirestore } from '../../utils/firebase';
import { buildApiUrl } from '../../utils/apiConfig';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { voiceAssistant } from '../../utils/speech';

interface StudyTutorChatProps {
  user: UserProfile;
  settings: AppSettings;
  studySettings: StudySettingsConfig;
  subjects: StudySubjectItem[];
  activeSession: StudyTutorSession;
  isOnline: boolean;
  onUpdateSession: (session: StudyTutorSession) => void;
  onNewSession: (subject?: StudySubjectItem, initialTopic?: string) => void;
  onProgressRecorded?: (item: StudyProgressItem) => void;
}

export const StudyTutorChat: React.FC<StudyTutorChatProps> = ({
  user,
  settings,
  studySettings,
  subjects,
  activeSession,
  isOnline,
  onUpdateSession,
  onNewSession,
  onProgressRecorded,
}) => {
  const [topicInput, setTopicInput] = useState(activeSession.topic || '');
  const [questionInput, setQuestionInput] = useState('');
  const [level, setLevel] = useState<StudyLevel>(activeSession.level || studySettings.level);
  const [teachingStyle, setTeachingStyle] = useState<StudyTeachingStyle>(
    activeSession.teachingStyle || studySettings.teachingStyle
  );
  const [explanationLength, setExplanationLength] = useState<StudyExplanationLength>(
    studySettings.explanationLength
  );
  const [guidanceMode, setGuidanceMode] = useState<StudyGuidanceMode>(studySettings.guidanceMode);
  const [tutorLanguage, setTutorLanguage] = useState<string>(
    activeSession.language || studySettings.language || 'en'
  );
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(activeSession.subjectId);

  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [revealedHints, setRevealedHints] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedProgressToast, setSavedProgressToast] = useState<string | null>(null);

  const feedEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedSubjectId(activeSession.subjectId);
    setTopicInput(activeSession.topic || '');
    setLevel(activeSession.level || studySettings.level);
    setTeachingStyle(activeSession.teachingStyle || studySettings.teachingStyle);
    setTutorLanguage(activeSession.language || studySettings.language || 'en');
    setErrorMsg(null);
  }, [activeSession.id]);

  const currentSubject =
    subjects.find((s) => s.id === selectedSubjectId) || subjects[0];

  const handleAskTutor = async (
    overridePrompt?: string,
    overrideGuidance?: StudyGuidanceMode
  ) => {
    const cleanText = (overridePrompt ?? questionInput).trim();
    const cleanTopic = topicInput.trim();
    if (!cleanText && !cleanTopic) {
      setErrorMsg('Enter a topic or question to start learning with the AI Tutor.');
      return;
    }
    if (!isOnline) {
      setErrorMsg('AI Tutor requires an internet connection. Offline mode is currently active.');
      return;
    }

    const userPrompt = cleanText || `Teach me ${cleanTopic} in ${currentSubject.name}.`;
    const effectiveGuidance = overrideGuidance ?? guidanceMode;

    const userTurn: StudyTutorTurn = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: userPrompt,
      timestamp: Date.now(),
    };

    const nextMessages = [...activeSession.messages, userTurn];
    const updatedSession: StudyTutorSession = {
      ...activeSession,
      subjectId: currentSubject.id,
      subjectName: currentSubject.name,
      topic: cleanTopic || activeSession.topic || userPrompt.slice(0, 80),
      level,
      teachingStyle,
      language: tutorLanguage,
      messages: nextMessages,
      updatedAt: Date.now(),
    };
    onUpdateSession(updatedSession);
    if (!overridePrompt) setQuestionInput('');
    setErrorMsg(null);
    setIsSending(true);

    window.setTimeout(() => {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);

    try {
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const activeProvider = settings.aiProvider || 'gemini';
      const activeModel =
        activeProvider === 'openrouter'
          ? settings.openRouterModel || settings.aiModel
          : settings.aiModel;

      const res = await fetch(buildApiUrl('/api/study/tutor'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          subject: currentSubject.name,
          topic: cleanTopic,
          question: userPrompt,
          level,
          teachingStyle,
          explanationLength,
          guidanceMode: effectiveGuidance,
          language: tutorLanguage,
          studyGoal: studySettings.studyGoal,
          history: activeSession.messages.slice(-8).map((m) => ({
            role: m.role,
            content: m.content,
            isError: m.isError,
          })),
          aiProvider: activeProvider,
          aiModel: activeModel,
          autoFailover: settings.autoFailover !== false,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Tutor request failed (${res.status})`);
      }

      const assistantTurn: StudyTutorTurn = {
        id: `tutor-${Date.now()}`,
        role: 'assistant',
        content: data.reply || 'Let us explore this step by step.',
        hint: data.hint || undefined,
        checkQuestion: data.checkQuestion || undefined,
        nextSteps: Array.isArray(data.nextSteps) ? data.nextSteps : undefined,
        detectedTopic: data.detectedTopic || cleanTopic || currentSubject.name,
        providerUsed: data.providerUsed,
        modelUsed: data.modelUsed,
        failoverOccurred: Boolean(data.failoverOccurred),
        latencyMs: data.latencyMs,
        timestamp: Date.now(),
      };

      onUpdateSession({
        ...updatedSession,
        topic: assistantTurn.detectedTopic || updatedSession.topic,
        messages: [...nextMessages, assistantTurn],
        updatedAt: Date.now(),
      });
    } catch (err: any) {
      const msg = err?.message || 'Unable to reach AI Study Tutor right now.';
      setErrorMsg(msg);
      onUpdateSession({
        ...updatedSession,
        messages: [
          ...nextMessages,
          {
            id: `tutor-err-${Date.now()}`,
            role: 'assistant',
            content: `Could not complete response: ${msg}`,
            isError: true,
            timestamp: Date.now(),
          },
        ],
        updatedAt: Date.now(),
      });
    } finally {
      setIsSending(false);
      window.setTimeout(() => {
        feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }, 80);
    }
  };

  const handleSaveCheckIn = async () => {
    const topicLabel = `${currentSubject.name}: ${topicInput.trim() || activeSession.topic || 'Guided Session'}`.slice(0, 180);
    const progressItem: StudyProgressItem = {
      id: `study-${Date.now()}`,
      userId: user.id,
      topic: topicLabel,
      mode: tutorLanguage === 'ne' ? 'english_nepali' : 'notes',
      score: Math.max(1, activeSession.messages.filter((m) => m.role === 'user').length),
      totalQuestions: Math.max(1, activeSession.messages.filter((m) => m.role === 'user').length),
      language: tutorLanguage === 'ne' ? 'ne' : tutorLanguage === 'bilingual' ? 'bilingual' : 'en',
      completedAt: Date.now(),
    };

    onProgressRecorded?.(progressItem);
    if (user.isLoggedIn && user.id && user.id !== 'guest_explorer') {
      await saveStudyProgressToFirestore(user.id, progressItem);
    }
    setSavedProgressToast('Study session checkpoint saved to My Progress.');
    window.setTimeout(() => setSavedProgressToast(null), 2800);
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const handleSpeak = (text: string) => {
    const langObj = SUPPORTED_LANGUAGES.find((l) => l.code === tutorLanguage);
    voiceAssistant.speak(text, langObj?.speechCode || 'en-US');
  };

  return (
    <div className="space-y-4">
      {/* Control & Pedagogy Configuration Deck */}
      <div className="v2-neu-card rounded-3xl p-4 sm:p-5 border border-purple-400/25 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-semibold text-sky-300">
              AI Personal Tutor · {currentSubject.name}
            </div>
            <h2 className="text-base sm:text-lg font-black text-white truncate">
              {activeSession.topic || `Interactive ${currentSubject.name} Study Session`}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleSaveCheckIn()}
              disabled={activeSession.messages.length === 0}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-xs font-bold text-emerald-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Save Progress</span>
            </button>
            <button
              type="button"
              onClick={() => onNewSession(currentSubject, '')}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-purple-950/70 hover:bg-purple-900/70 border border-purple-400/30 text-xs font-bold text-purple-100 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>New Session</span>
            </button>
          </div>
        </div>

        {savedProgressToast && (
          <div
            role="status"
            className="px-3.5 py-2 rounded-xl bg-emerald-950/60 border border-emerald-400/40 text-xs text-emerald-200 font-semibold"
          >
            {savedProgressToast}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div>
            <label className="text-[11px] font-semibold text-purple-200/80 block mb-1">
              Subject
            </label>
            <select
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
              aria-label="Study Subject"
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none focus:border-sky-400"
            >
              {subjects.map((subj) => (
                <option key={subj.id} value={subj.id}>
                  {subj.name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="text-[11px] font-semibold text-purple-200/80 block mb-1">
              Topic or Chapter
            </label>
            <input
              type="text"
              value={topicInput}
              onChange={(e) => setTopicInput(e.target.value)}
              placeholder={`e.g. ${currentSubject.sampleTopics[0] || 'Core concepts'}`}
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none focus:border-sky-400"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-purple-200/80 block mb-1">
              Teaching Level
            </label>
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value as StudyLevel)}
              aria-label="Teaching Level"
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none focus:border-sky-400"
            >
              {STUDY_LEVELS.map((lvl) => (
                <option key={lvl.id} value={lvl.id}>
                  {lvl.id}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-purple-200/80 block mb-1">
              Tutor Language
            </label>
            <select
              value={tutorLanguage}
              onChange={(e) => setTutorLanguage(e.target.value)}
              aria-label="Tutor Language"
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none focus:border-sky-400"
            >
              <option value="bilingual">English + Nepali (Bilingual)</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.flag} {l.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Guidance Mode + Teaching Style + Explanation Length */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Guidance Mode">
            {[
              { id: 'socratic_hint' as const, label: 'Hint First (Socratic)' },
              { id: 'direct_explain' as const, label: 'Explain Directly' },
              { id: 'step_by_step' as const, label: 'Step by Step' },
              { id: 'practice_check' as const, label: 'Check My Answer' },
            ].map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setGuidanceMode(mode.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer border whitespace-nowrap shrink-0 transition-colors ${
                  guidanceMode === mode.id
                    ? 'electric-purple-btn text-white border-sky-300/60'
                    : 'bg-[#0c081a] border-purple-400/20 text-purple-200/85 hover:text-white'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={teachingStyle}
              onChange={(e) => setTeachingStyle(e.target.value as StudyTeachingStyle)}
              aria-label="Teaching Style"
              className="min-h-[36px] px-2.5 py-1 rounded-xl bg-[#0c081a] border border-purple-400/25 text-xs text-purple-100 outline-none"
            >
              {STUDY_TEACHING_STYLES.map((st) => (
                <option key={st.id} value={st.id}>
                  Style: {st.id}
                </option>
              ))}
            </select>

            <select
              value={explanationLength}
              onChange={(e) => setExplanationLength(e.target.value as StudyExplanationLength)}
              aria-label="Explanation Length"
              className="min-h-[36px] px-2.5 py-1 rounded-xl bg-[#0c081a] border border-purple-400/25 text-xs text-purple-100 outline-none"
            >
              {STUDY_EXPLANATION_LENGTHS.map((len) => (
                <option key={len} value={len}>
                  Length: {len}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Conversation Stage */}
      <div className="v2-neu-card rounded-3xl p-4 sm:p-5 border border-purple-400/25 space-y-4">
        {activeSession.messages.length === 0 ? (
          <div className="py-6 px-3 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center mx-auto text-sky-300">
              <Sparkles className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-lg mx-auto">
              <h3 className="text-base font-extrabold text-white">
                Ready to learn {currentSubject.name} at {level} level
              </h3>
              <p className="text-xs sm:text-sm text-purple-200/75 leading-relaxed">
                Ask any concept, paste a homework problem for guided hints, or pick a starter topic below.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 max-w-2xl mx-auto">
              {(currentSubject.sampleTopics.length > 0
                ? currentSubject.sampleTopics
                : ['Explain the core fundamentals', 'Give me a guided practice problem']
              ).map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setTopicInput(sample);
                    void handleAskTutor(`Guide me through "${sample}" in ${currentSubject.name}.`);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-purple-950/65 hover:bg-purple-900/70 border border-purple-400/30 text-xs font-semibold text-purple-100 cursor-pointer transition-colors"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4 max-h-[54vh] overflow-y-auto scroll-pane pr-1">
            {activeSession.messages.map((turn) => {
              const isUser = turn.role === 'user';
              const hintVisible = Boolean(revealedHints[turn.id]);

              return (
                <div
                  key={turn.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[85%] rounded-2xl p-4 space-y-3 border ${
                      isUser
                        ? 'bg-indigo-600/25 border-indigo-400/40 text-white'
                        : turn.isError
                        ? 'bg-rose-950/55 border-rose-400/40 text-rose-100'
                        : 'v2-neu-inset border-purple-400/25 text-gray-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[11px] text-purple-200/70">
                      <span className="font-semibold">
                        {isUser ? 'You' : `Study Tutor · ${turn.detectedTopic || currentSubject.name}`}
                      </span>
                      <span className="tabular-nums">
                        {new Date(turn.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {!isUser && turn.providerUsed ? ` · ${turn.providerUsed}` : ''}
                      </span>
                    </div>

                    <div className="text-xs sm:text-sm leading-relaxed">
                      <MarkdownRenderer content={turn.content} />
                    </div>

                    {!isUser && turn.hint && (
                      <div className="rounded-xl border border-amber-400/30 bg-amber-950/25 overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedHints((prev) => ({
                              ...prev,
                              [turn.id]: !prev[turn.id],
                            }))
                          }
                          className="w-full px-3 py-2 flex items-center justify-between text-xs font-bold text-amber-200 cursor-pointer hover:bg-amber-500/10"
                        >
                          <span className="flex items-center gap-1.5">
                            <Lightbulb className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                            <span>{hintVisible ? 'Hide Socratic Hint' : 'Need a Hint?'}</span>
                          </span>
                          {hintVisible ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {hintVisible && (
                          <div className="px-3 pb-2.5 text-xs text-amber-100/90 leading-relaxed">
                            {turn.hint}
                          </div>
                        )}
                      </div>
                    )}

                    {!isUser && turn.checkQuestion && (
                      <div className="p-3 rounded-xl bg-sky-950/35 border border-sky-400/30 space-y-1">
                        <div className="text-[11px] font-bold text-sky-300 flex items-center gap-1.5">
                          <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Check Your Understanding</span>
                        </div>
                        <p className="text-xs text-sky-100 leading-relaxed">{turn.checkQuestion}</p>
                      </div>
                    )}

                    {!isUser && !turn.isError && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap gap-1.5">
                          {(turn.nextSteps || []).map((step) => (
                            <button
                              key={step}
                              type="button"
                              disabled={isSending}
                              onClick={() => {
                                const wantsDirect = /full|direct/i.test(step);
                                void handleAskTutor(
                                  step,
                                  wantsDirect ? 'direct_explain' : undefined
                                );
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-purple-600/35 border border-white/10 text-[11px] font-semibold text-purple-100 cursor-pointer transition-colors disabled:opacity-50"
                            >
                              {step}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSpeak(turn.content)}
                            aria-label="Listen to explanation"
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-purple-200 cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopy(turn.id, turn.content)}
                            aria-label="Copy explanation"
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-purple-200 cursor-pointer"
                          >
                            {copiedId === turn.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={feedEndRef} />
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-400/40 text-xs text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Composer */}
        <div className="pt-2 border-t border-white/10 space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows={2}
              value={questionInput}
              onChange={(e) => setQuestionInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' && (e.ctrlKey || e.metaKey || !e.shiftKey))) {
                  e.preventDefault();
                  void handleAskTutor();
                }
              }}
              placeholder="Ask a question, try your own answer to the check question, or paste a problem..."
              className="flex-1 min-h-[56px] px-3.5 py-2.5 rounded-2xl bg-[#0c081a] border border-purple-400/30 text-xs sm:text-sm text-white placeholder-purple-300/45 outline-none focus:border-sky-400 resize-y"
            />
            <button
              type="button"
              disabled={isSending}
              onClick={() => void handleAskTutor()}
              className="min-h-[48px] px-5 py-2.5 rounded-2xl electric-purple-btn text-xs sm:text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 self-end sm:self-stretch"
            >
              {isSending ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>{isSending ? 'Thinking...' : 'Ask Tutor'}</span>
            </button>
          </div>
          <div className="flex items-center justify-between text-[11px] text-purple-200/65 px-1">
            <span>Press Enter or Ctrl+Enter to send · Shift+Enter for new line</span>
            <span className="hidden sm:inline">
              Mode: {guidanceMode === 'socratic_hint' ? 'Hint-first Socratic' : guidanceMode.replace(/_/g, ' ')}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
