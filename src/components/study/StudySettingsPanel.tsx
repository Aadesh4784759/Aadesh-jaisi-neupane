import React from 'react';
import { SlidersHorizontal, CheckCircle2, Clock } from 'lucide-react';
import {
  DEFAULT_STUDY_SETTINGS,
  STUDY_EXPLANATION_LENGTHS,
  STUDY_GOALS,
  STUDY_LEVELS,
  STUDY_TEACHING_STYLES,
  StudyExplanationLength,
  StudyGoal,
  StudyGuidanceMode,
  StudyLevel,
  StudySettingsConfig,
  StudySubjectItem,
  StudyTeachingStyle,
} from '../../utils/studyMode';
import { SUPPORTED_LANGUAGES } from '../../data/languages';
import { formatSessionDuration } from '../../utils/pomodoroTimer';

interface StudySettingsPanelProps {
  studySettings: StudySettingsConfig;
  subjects: StudySubjectItem[];
  todayFocusSeconds: number;
  onUpdateStudySettings: (patch: Partial<StudySettingsConfig>) => void;
}

export const StudySettingsPanel: React.FC<StudySettingsPanelProps> = ({
  studySettings,
  subjects,
  todayFocusSeconds,
  onUpdateStudySettings,
}) => {
  const activeLevelMeta = STUDY_LEVELS.find((l) => l.id === studySettings.level);
  const activeStyleMeta = STUDY_TEACHING_STYLES.find((s) => s.id === studySettings.teachingStyle);

  return (
    <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-purple-400/25 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-black text-white flex items-center gap-2">
            <SlidersHorizontal className="w-5 h-5 text-sky-400 shrink-0" />
            <span>Study Personalization &amp; Tutor Defaults</span>
          </h2>
          <p className="text-xs sm:text-sm text-purple-200/75 mt-0.5">
            Customize how Aadesh AI adapts explanations, Socratic guidance, and daily study focus goals.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onUpdateStudySettings(DEFAULT_STUDY_SETTINGS)}
          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold text-purple-200 cursor-pointer whitespace-nowrap self-start sm:self-center"
        >
          Reset Defaults
        </button>
      </div>

      {/* Level Selection */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold text-purple-200">Default Teaching Level</label>
          {activeLevelMeta && (
            <span className="text-xs text-sky-300">{activeLevelMeta.description}</span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {STUDY_LEVELS.map((lvl) => {
            const active = studySettings.level === lvl.id;
            return (
              <button
                key={lvl.id}
                type="button"
                onClick={() => onUpdateStudySettings({ level: lvl.id as StudyLevel })}
                className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                  active
                    ? 'electric-purple-btn text-white border-sky-300/60'
                    : 'bg-[#0c081a] border-purple-400/25 text-purple-200 hover:border-purple-400/50'
                }`}
              >
                {lvl.id}
              </button>
            );
          })}
        </div>
      </div>

      {/* Teaching Style Selection */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold text-purple-200">Preferred Teaching Style</label>
          {activeStyleMeta && (
            <span className="text-xs text-purple-200/75">{activeStyleMeta.description}</span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {STUDY_TEACHING_STYLES.map((style) => {
            const active = studySettings.teachingStyle === style.id;
            return (
              <button
                key={style.id}
                type="button"
                onClick={() =>
                  onUpdateStudySettings({ teachingStyle: style.id as StudyTeachingStyle })
                }
                className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                  active
                    ? 'electric-purple-btn text-white border-sky-300/60'
                    : 'bg-[#0c081a] border-purple-400/25 text-purple-200 hover:border-purple-400/50'
                }`}
              >
                {style.id}
              </button>
            );
          })}
        </div>
      </div>

      {/* Dropdowns Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div>
          <label className="text-xs font-bold text-purple-200 block mb-1.5">
            Default Subject
          </label>
          <select
            value={studySettings.defaultSubjectId}
            onChange={(e) => onUpdateStudySettings({ defaultSubjectId: e.target.value })}
            aria-label="Default Subject"
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none focus:border-sky-400"
          >
            {subjects.map((subj) => (
              <option key={subj.id} value={subj.id}>
                {subj.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-xs font-bold text-purple-200 block mb-1.5">
            Explanation Length
          </label>
          <select
            value={studySettings.explanationLength}
            onChange={(e) =>
              onUpdateStudySettings({
                explanationLength: e.target.value as StudyExplanationLength,
              })
            }
            aria-label="Default Explanation Length"
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none focus:border-sky-400"
          >
            {STUDY_EXPLANATION_LENGTHS.map((len) => (
              <option key={len} value={len}>
                {len}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-xs font-bold text-purple-200 block mb-1.5">
            Default Guidance Mode
          </label>
          <select
            value={studySettings.guidanceMode}
            onChange={(e) =>
              onUpdateStudySettings({
                guidanceMode: e.target.value as StudyGuidanceMode,
              })
            }
            aria-label="Default Guidance Mode"
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none focus:border-sky-400"
          >
            <option value="socratic_hint">Hint First (Socratic)</option>
            <option value="direct_explain">Direct Explanation</option>
            <option value="step_by_step">Step-by-Step</option>
            <option value="practice_check">Practice Check</option>
          </select>
        </div>

        <div>
          <label className="text-xs font-bold text-purple-200 block mb-1.5">
            Study Language
          </label>
          <select
            value={studySettings.language}
            onChange={(e) => onUpdateStudySettings({ language: e.target.value })}
            aria-label="Default Study Language"
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white outline-none focus:border-sky-400"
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

      {/* Study Goal + Daily Focus Target */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-white/10">
        <div className="space-y-2">
          <label className="text-xs font-bold text-purple-200 block">Primary Learning Goal</label>
          <div className="grid grid-cols-2 gap-2">
            {STUDY_GOALS.map((g) => {
              const active = studySettings.studyGoal === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onUpdateStudySettings({ studyGoal: g.id as StudyGoal })}
                  className={`min-h-[40px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                      : 'bg-[#0c081a] border-purple-400/20 text-purple-200 hover:border-purple-400/45'
                  }`}
                >
                  {active && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  <span>{g.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 rounded-2xl v2-neu-inset border border-purple-400/20 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="daily-study-goal-slider"
              className="text-xs font-bold text-purple-200 flex items-center gap-1.5"
            >
              <Clock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              <span>Daily Focus Target: {studySettings.dailyGoalMinutes} min</span>
            </label>
            <span className="text-xs font-semibold text-emerald-300 tabular-nums">
              Logged today: {formatSessionDuration(todayFocusSeconds)}
            </span>
          </div>
          <input
            id="daily-study-goal-slider"
            type="range"
            min={15}
            max={180}
            step={15}
            value={studySettings.dailyGoalMinutes}
            onChange={(e) =>
              onUpdateStudySettings({ dailyGoalMinutes: Number(e.target.value) || 45 })
            }
            className="w-full accent-sky-400 cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-purple-300/70 tabular-nums">
            <span>15 min</span>
            <span>60 min</span>
            <span>120 min</span>
            <span>180 min</span>
          </div>
        </div>
      </div>
    </div>
  );
};
