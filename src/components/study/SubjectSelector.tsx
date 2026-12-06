import React, { useMemo, useState } from 'react';
import { BookOpen, Plus, Search, Trash2, ArrowRight, AlertCircle } from 'lucide-react';
import {
  filterStudySubjects,
  StudySubjectCategory,
  StudySubjectItem,
  validateCustomSubjectName,
} from '../../utils/studyMode';

interface SubjectSelectorProps {
  subjects: StudySubjectItem[];
  selectedSubjectId: string;
  onSelectSubject: (subject: StudySubjectItem, initialTopic?: string) => void;
  onAddCustomSubject: (subject: StudySubjectItem) => void;
  onDeleteCustomSubject: (subjectId: string) => void;
}

const CATEGORIES: Array<StudySubjectCategory | 'All'> = [
  'All',
  'STEM',
  'Technology',
  'Social & Commerce',
  'Languages & Humanities',
  'Exam & General',
  'Custom',
];

export const SubjectSelector: React.FC<SubjectSelectorProps> = ({
  subjects,
  selectedSubjectId,
  onSelectSubject,
  onAddCustomSubject,
  onDeleteCustomSubject,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<StudySubjectCategory | 'All'>('All');
  const [customName, setCustomName] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [showCustomForm, setShowCustomForm] = useState(false);

  const filtered = useMemo(
    () => filterStudySubjects(subjects, searchQuery, activeCategory),
    [subjects, searchQuery, activeCategory]
  );

  const handleCreateCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateCustomSubjectName(customName, subjects);
    if (!check.ok) {
      setCustomError(check.error);
      return;
    }
    const newSubject: StudySubjectItem = {
      id: `custom-${Date.now()}`,
      name: check.name,
      category: 'Custom',
      description:
        customDesc.trim() || `Personal study workspace for ${check.name}.`,
      sampleTopics: [`Core concepts in ${check.name}`, `Key terms & practice`],
      isCustom: true,
    };
    onAddCustomSubject(newSubject);
    setCustomName('');
    setCustomDesc('');
    setCustomError(null);
    setShowCustomForm(false);
    setActiveCategory('All');
  };

  return (
    <div className="space-y-5">
      <div className="v2-neu-card rounded-3xl p-5 sm:p-6 border border-purple-400/25 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-black text-white flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-sky-400 shrink-0" />
              <span>Subjects &amp; Study Tracks</span>
            </h2>
            <p className="text-xs sm:text-sm text-purple-200/75 mt-0.5">
              Choose from {subjects.length} subjects or add your own custom topic track to start a guided tutoring session.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowCustomForm((prev) => !prev);
              setCustomError(null);
            }}
            className="min-h-[40px] px-4 py-2 rounded-xl electric-purple-btn text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>{showCustomForm ? 'Close Form' : 'Add Custom Subject'}</span>
          </button>
        </div>

        {showCustomForm && (
          <form
            onSubmit={handleCreateCustom}
            className="p-4 rounded-2xl v2-neu-inset border border-sky-400/30 space-y-3"
          >
            <div className="text-xs font-bold text-sky-200">Create Custom Study Subject</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={customName}
                onChange={(e) => {
                  setCustomName(e.target.value);
                  setCustomError(null);
                }}
                placeholder="Subject name (e.g. Organic Chemistry, Lok Sewa, Rust)"
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none focus:border-sky-400"
              />
              <input
                type="text"
                value={customDesc}
                onChange={(e) => setCustomDesc(e.target.value)}
                placeholder="Short focus description (optional)"
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0c081a] border border-purple-400/30 text-xs text-white placeholder-purple-300/45 outline-none focus:border-sky-400"
              />
            </div>
            {customError && (
              <div className="text-xs text-rose-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{customError}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-xs font-bold text-slate-950 cursor-pointer transition-colors"
              >
                Save Subject
              </button>
              <button
                type="button"
                onClick={() => setShowCustomForm(false)}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-purple-200 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-purple-300/70 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search subjects or topics (e.g. calculus, Nepali, Python, physics)..."
              aria-label="Search study subjects"
              className="w-full min-h-[42px] pl-9 pr-3.5 py-2 rounded-xl v2-neu-inset border border-purple-400/25 text-xs sm:text-sm text-white placeholder-purple-300/45 outline-none focus:border-sky-400"
            />
          </div>

          <div
            role="tablist"
            aria-label="Filter subjects by category"
            className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0"
          >
            {CATEGORIES.map((cat) => {
              const isActive = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveCategory(cat)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                    isActive
                      ? 'electric-purple-btn text-white border-sky-300/55'
                      : 'bg-[#0c081a] border-purple-400/20 text-purple-200/80 hover:text-white hover:border-purple-400/45'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="v2-neu-card rounded-2xl p-8 text-center border border-purple-400/20 space-y-2">
          <div className="text-sm font-bold text-white">No matching subjects found</div>
          <p className="text-xs text-purple-200/70">
            Try a different search keyword or create a custom subject above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filtered.map((subject) => {
            const isSelected = subject.id === selectedSubjectId;
            return (
              <div
                key={subject.id}
                className={`v2-neu-card rounded-2xl p-4 sm:p-5 border flex flex-col justify-between gap-3.5 transition-all ${
                  isSelected
                    ? 'border-sky-400/75 shadow-[0_0_24px_rgba(56,189,248,0.22)]'
                    : 'border-purple-400/20 hover:border-purple-300/50'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-purple-300/80 truncate">
                        {subject.category}
                        {subject.isCustom ? ' · Custom' : ''}
                      </div>
                      <h3 className="text-base font-extrabold text-white truncate">
                        {subject.name}
                      </h3>
                    </div>
                    {subject.isCustom && (
                      <button
                        type="button"
                        onClick={() => onDeleteCustomSubject(subject.id)}
                        aria-label={`Remove ${subject.name}`}
                        className="p-1.5 rounded-lg text-rose-300/80 hover:text-rose-200 hover:bg-rose-500/15 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <p className="text-xs text-purple-200/75 leading-relaxed">
                    {subject.description}
                  </p>

                  {subject.sampleTopics.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {subject.sampleTopics.slice(0, 3).map((topic) => (
                        <button
                          key={topic}
                          type="button"
                          onClick={() => onSelectSubject(subject, topic)}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-purple-500/25 border border-white/10 hover:border-sky-400/45 text-[11px] text-purple-100 cursor-pointer transition-colors text-left"
                        >
                          {topic}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onSelectSubject(subject)}
                  className={`min-h-[40px] w-full px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-all whitespace-nowrap ${
                    isSelected
                      ? 'electric-purple-btn text-white'
                      : 'bg-purple-950/60 hover:bg-purple-900/70 border border-purple-400/30 text-purple-100'
                  }`}
                >
                  <span>{isSelected ? 'Continue in Tutor' : `Study ${subject.name}`}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
