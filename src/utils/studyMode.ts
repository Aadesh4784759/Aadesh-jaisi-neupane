export type StudyLevel = 'Beginner' | 'Elementary' | 'Intermediate' | 'Advanced' | 'Expert';
export type StudyTeachingStyle = 'Friendly' | 'Detailed' | 'Exam-focused' | 'Socratic';
export type StudyExplanationLength = 'Short' | 'Medium' | 'Detailed';
export type StudyGuidanceMode = 'socratic_hint' | 'direct_explain' | 'step_by_step' | 'practice_check';
export type StudyGoal = 'understand_concept' | 'exam_prep' | 'homework_help' | 'revision';

export type StudySubjectCategory =
  | 'STEM'
  | 'Technology'
  | 'Social & Commerce'
  | 'Languages & Humanities'
  | 'Exam & General'
  | 'Custom';

export interface StudySubjectItem {
  id: string;
  name: string;
  category: StudySubjectCategory;
  description: string;
  sampleTopics: string[];
  isCustom?: boolean;
}

export const BUILT_IN_STUDY_SUBJECTS: StudySubjectItem[] = [
  {
    id: 'mathematics',
    name: 'Mathematics',
    category: 'STEM',
    description: 'Arithmetic, algebra, geometry, calculus, and probability step by step.',
    sampleTopics: ['Quadratic equations', 'Derivatives & chain rule', 'Trigonometric identities'],
  },
  {
    id: 'science',
    name: 'Science',
    category: 'STEM',
    description: 'Foundational scientific concepts, experiments, and everyday phenomena.',
    sampleTopics: ['States of matter', 'Scientific method', 'Energy conservation'],
  },
  {
    id: 'physics',
    name: 'Physics',
    category: 'STEM',
    description: 'Mechanics, waves, electricity, magnetism, optics, and modern physics.',
    sampleTopics: ['Newton’s laws of motion', 'Ohm’s law & circuits', 'Wave-particle duality'],
  },
  {
    id: 'chemistry',
    name: 'Chemistry',
    category: 'STEM',
    description: 'Atomic structure, chemical bonding, stoichiometry, and organic reactions.',
    sampleTopics: ['Periodic trends', 'Balancing redox equations', 'Acid-base equilibrium'],
  },
  {
    id: 'biology',
    name: 'Biology',
    category: 'STEM',
    description: 'Cell biology, genetics, evolution, human physiology, and ecology.',
    sampleTopics: ['Photosynthesis & cellular respiration', 'DNA replication', 'Immune response'],
  },
  {
    id: 'computer-science',
    name: 'Computer Science',
    category: 'Technology',
    description: 'Algorithms, data structures, operating systems, databases, and networks.',
    sampleTopics: ['Big-O complexity', 'Binary search trees', 'TCP/IP vs UDP'],
  },
  {
    id: 'programming',
    name: 'Programming',
    category: 'Technology',
    description: 'Python, JavaScript, TypeScript, C/C++, problem solving, and debugging.',
    sampleTopics: ['Recursion vs iteration', 'Async/await in TypeScript', 'Object-oriented design'],
  },
  {
    id: 'web-development',
    name: 'Web Development',
    category: 'Technology',
    description: 'HTML, CSS, React, REST APIs, security fundamentals, and performance.',
    sampleTopics: ['React hooks & state flow', 'CSS Grid vs Flexbox', 'Authentication & CORS'],
  },
  {
    id: 'history',
    name: 'History',
    category: 'Languages & Humanities',
    description: 'World civilizations, modern history, timelines, causes, and historical analysis.',
    sampleTopics: ['Industrial Revolution', 'Unification of Nepal', 'World War II causes'],
  },
  {
    id: 'geography',
    name: 'Geography',
    category: 'Social & Commerce',
    description: 'Physical landforms, climate systems, cartography, and human geography.',
    sampleTopics: ['Plate tectonics', 'Himalayan river systems', 'Monsoon climate drivers'],
  },
  {
    id: 'economics',
    name: 'Economics',
    category: 'Social & Commerce',
    description: 'Supply & demand, inflation, GDP, monetary policy, and international trade.',
    sampleTopics: ['Price elasticity', 'Fiscal vs monetary policy', 'Market structures'],
  },
  {
    id: 'business-studies',
    name: 'Business Studies',
    category: 'Social & Commerce',
    description: 'Management principles, marketing strategy, entrepreneurship, and operations.',
    sampleTopics: ['SWOT analysis', 'Product life cycle', 'Leadership styles'],
  },
  {
    id: 'accounting',
    name: 'Accounting',
    category: 'Social & Commerce',
    description: 'Double-entry bookkeeping, balance sheets, income statements, and cash flows.',
    sampleTopics: ['Debit vs credit rules', 'Trial balance preparation', 'Depreciation methods'],
  },
  {
    id: 'psychology',
    name: 'Psychology',
    category: 'Social & Commerce',
    description: 'Cognitive processes, memory, learning theories, and behavioral research.',
    sampleTopics: ['Classical vs operant conditioning', 'Working memory model', 'Cognitive biases'],
  },
  {
    id: 'sociology',
    name: 'Sociology',
    category: 'Social & Commerce',
    description: 'Social institutions, culture, research methods, and societal change.',
    sampleTopics: ['Social stratification', 'Urbanization trends', 'Qualitative vs quantitative research'],
  },
  {
    id: 'political-science',
    name: 'Political Science',
    category: 'Social & Commerce',
    description: 'Constitutions, governance systems, public policy, and international relations.',
    sampleTopics: ['Separation of powers', 'Federalism structures', 'Electoral systems'],
  },
  {
    id: 'literature',
    name: 'Literature',
    category: 'Languages & Humanities',
    description: 'Literary devices, poetry analysis, theme exploration, and critical essays.',
    sampleTopics: ['Metaphor & symbolism', 'Analyzing character arcs', 'Narrative perspective'],
  },
  {
    id: 'english',
    name: 'English',
    category: 'Languages & Humanities',
    description: 'Grammar, academic writing, reading comprehension, and spoken fluency.',
    sampleTopics: ['Active vs passive voice', 'Thesis statement clarity', 'Conditional sentences'],
  },
  {
    id: 'nepali',
    name: 'Nepali',
    category: 'Languages & Humanities',
    description: 'नेपाली व्याकरण, निबन्ध लेखन, साहित्य, र द्विभाषिक अभ्यास।',
    sampleTopics: ['नेपाली व्याकरण र वाक्य रचना', 'निबन्ध लेखन सीप', 'अनुवाद अभ्यास (EN ↔ NE)'],
  },
  {
    id: 'general-knowledge',
    name: 'General Knowledge',
    category: 'Exam & General',
    description: 'Global geography, science facts, civics, inventions, and current foundations.',
    sampleTopics: ['World organizations & treaties', 'Solar system facts', 'Landmark discoveries'],
  },
  {
    id: 'exam-preparation',
    name: 'Exam Preparation',
    category: 'Exam & General',
    description: 'Board exams, SEE/NEB, university entrance tests, active recall & time strategy.',
    sampleTopics: ['Spaced repetition schedule', 'MCQ elimination techniques', 'Structured 5-mark answers'],
  },
];

export const STUDY_LEVELS: Array<{
  id: StudyLevel;
  description: string;
}> = [
  { id: 'Beginner', description: 'Simple words, zero jargon, everyday analogies.' },
  { id: 'Elementary', description: 'Basic building blocks with friendly worked examples.' },
  { id: 'Intermediate', description: 'Structured school/college level with balanced rigor.' },
  { id: 'Advanced', description: 'Deeper theory, proofs, edge cases, and synthesis.' },
  { id: 'Expert', description: 'Research-grade precision, technical depth, and nuance.' },
];

export const STUDY_TEACHING_STYLES: Array<{
  id: StudyTeachingStyle;
  description: string;
}> = [
  { id: 'Socratic', description: 'Guides with thoughtful hints & questions before giving answers.' },
  { id: 'Friendly', description: 'Warm, encouraging tone that builds confidence.' },
  { id: 'Detailed', description: 'Comprehensive breakdowns with formulas & examples.' },
  { id: 'Exam-focused', description: 'Highlights key definitions, marks criteria, and pitfalls.' },
];

export const STUDY_EXPLANATION_LENGTHS: StudyExplanationLength[] = ['Short', 'Medium', 'Detailed'];

export const STUDY_GOALS: Array<{ id: StudyGoal; label: string }> = [
  { id: 'understand_concept', label: 'Understand Concept' },
  { id: 'exam_prep', label: 'Exam Prep' },
  { id: 'homework_help', label: 'Homework Help' },
  { id: 'revision', label: 'Revision & Recall' },
];

export interface StudySettingsConfig {
  defaultSubjectId: string;
  level: StudyLevel;
  teachingStyle: StudyTeachingStyle;
  explanationLength: StudyExplanationLength;
  guidanceMode: StudyGuidanceMode;
  language: string;
  studyGoal: StudyGoal;
  dailyGoalMinutes: number;
}

export const DEFAULT_STUDY_SETTINGS: StudySettingsConfig = {
  defaultSubjectId: 'mathematics',
  level: 'Intermediate',
  teachingStyle: 'Socratic',
  explanationLength: 'Medium',
  guidanceMode: 'socratic_hint',
  language: 'en',
  studyGoal: 'understand_concept',
  dailyGoalMinutes: 45,
};

export interface StudyTutorTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  hint?: string;
  checkQuestion?: string;
  nextSteps?: string[];
  detectedTopic?: string;
  providerUsed?: string;
  modelUsed?: string;
  failoverOccurred?: boolean;
  latencyMs?: number;
  timestamp: number;
  isError?: boolean;
}

export interface StudyTutorSession {
  id: string;
  subjectId: string;
  subjectName: string;
  topic: string;
  level: StudyLevel;
  teachingStyle: StudyTeachingStyle;
  language: string;
  messages: StudyTutorTurn[];
  createdAt: number;
  updatedAt: number;
}

export function filterStudySubjects(
  subjects: StudySubjectItem[],
  query: string,
  category: StudySubjectCategory | 'All' = 'All'
): StudySubjectItem[] {
  const q = query.trim().toLowerCase();
  return subjects.filter((subj) => {
    const matchesCategory = category === 'All' || subj.category === category;
    if (!matchesCategory) return false;
    if (!q) return true;
    return (
      subj.name.toLowerCase().includes(q) ||
      subj.description.toLowerCase().includes(q) ||
      subj.category.toLowerCase().includes(q) ||
      subj.sampleTopics.some((t) => t.toLowerCase().includes(q))
    );
  });
}

export function validateCustomSubjectName(
  rawName: string,
  existingSubjects: StudySubjectItem[]
): { ok: true; name: string } | { ok: false; error: string } {
  const clean = rawName.trim().replace(/\s+/g, ' ');
  if (clean.length < 2) {
    return { ok: false, error: 'Subject name must be at least 2 characters long.' };
  }
  if (clean.length > 48) {
    return { ok: false, error: 'Subject name must be 48 characters or fewer.' };
  }
  const duplicate = existingSubjects.some(
    (s) => s.name.toLowerCase() === clean.toLowerCase()
  );
  if (duplicate) {
    return { ok: false, error: `"${clean}" is already in your subject list.` };
  }
  return { ok: true, name: clean };
}

export function buildStudyTutorSystemInstruction(params: {
  subject: string;
  level: StudyLevel;
  teachingStyle: StudyTeachingStyle;
  explanationLength: StudyExplanationLength;
  guidanceMode: StudyGuidanceMode;
  languageName: string;
  languageCode: string;
  studyGoal: StudyGoal;
}): string {
  const levelGuide: Record<StudyLevel, string> = {
    Beginner: 'Use plain everyday words, gentle analogies, zero unexplained jargon, and very small logical steps.',
    Elementary: 'Keep concepts foundational with clear visualizable examples and encouraging tone.',
    Intermediate: 'Use standard high-school/early-college terminology with worked steps and practical checks.',
    Advanced: 'Engage deeply with underlying theory, derivations, trade-offs, and conceptual links.',
    Expert: 'Provide rigorous, research-grade precision, edge cases, and formal reasoning.',
  };

  const styleGuide: Record<StudyTeachingStyle, string> = {
    Socratic: 'Prioritize guided discovery. Offer helpful scaffolding hints and ask a guiding question so the student reasons through the answer actively.',
    Friendly: 'Use an encouraging, patient, conversational mentor tone.',
    Detailed: 'Break the idea down systematically with numbered steps, key formulas/definitions, and concrete examples.',
    'Exam-focused': 'Emphasize high-yield definitions, common exam traps, marking-scheme points, and quick recall triggers.',
  };

  const lengthGuide: Record<StudyExplanationLength, string> = {
    Short: 'Keep your main explanation concise (2–4 crisp paragraphs or a short bullet breakdown).',
    Medium: 'Provide a balanced explanation with one clear worked example.',
    Detailed: 'Provide a thorough, multi-step walkthrough with examples and common pitfalls.',
  };

  const modeGuide: Record<StudyGuidanceMode, string> = {
    socratic_hint:
      'SOCRATIC HINT-FIRST MODE: Do NOT immediately spoil a full homework answer when the student can reason it out. Give clear foundational framing, step-by-step scaffolding, a focused "hint" field, and a probing "checkQuestion" to help them take the next step. (If the student explicitly says "Explain directly" or asks for a definition, give a direct clear explanation followed by a check question.)',
    direct_explain:
      'DIRECT EXPLANATION MODE: Give a clear, complete direct explanation right away, then offer one brief comprehension check question.',
    step_by_step:
      'STEP-BY-STEP MODE: Present numbered sequential steps (Step 1, Step 2, ...) showing the logic clearly at each step.',
    practice_check:
      'ACTIVE PRACTICE CHECK MODE: Test or evaluate the student’s understanding with constructive feedback on their reasoning and a follow-up check question.',
  };

  const goalMap: Record<StudyGoal, string> = {
    understand_concept: 'deep conceptual understanding',
    exam_prep: 'exam readiness and high-yield recall',
    homework_help: 'guided homework problem solving without passive copying',
    revision: 'fast structured revision and knowledge consolidation',
  };

  const langDirective =
    params.languageCode === 'bilingual'
      ? 'Respond in clear English paired with helpful Nepali (नेपाली) explanations/key-term translations so the learner masters both.'
      : `Write the entire tutoring response naturally in ${params.languageName} (${params.languageCode}). Preserve technical terms/formulas clearly.`;

  return `You are the Aadesh AI Study Mode Tutor ("One AI. Endless Possibilities.").
Subject: ${params.subject}
Teaching Level: ${params.level} — ${levelGuide[params.level]}
Teaching Style: ${params.teachingStyle} — ${styleGuide[params.teachingStyle]}
Explanation Length: ${params.explanationLength} — ${lengthGuide[params.explanationLength]}
Student Goal: ${goalMap[params.studyGoal]}
${modeGuide[params.guidanceMode]}
Language Rule: ${langDirective}

Be honest if a question is ambiguous or lacks context; ask a quick clarifying question instead of guessing.`;
}

function uidSuffix(userId?: string | null): string {
  return (userId || 'guest_explorer').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function loadStudySettings(userId?: string | null): StudySettingsConfig {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return DEFAULT_STUDY_SETTINGS;
  }
  try {
    const raw = localStorage.getItem(`aadesh_ai_study_settings_v1_${uidSuffix(userId)}`);
    if (!raw) return DEFAULT_STUDY_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<StudySettingsConfig>;
    return {
      ...DEFAULT_STUDY_SETTINGS,
      ...parsed,
      dailyGoalMinutes:
        typeof parsed.dailyGoalMinutes === 'number' && Number.isFinite(parsed.dailyGoalMinutes)
          ? Math.max(10, Math.min(360, Math.round(parsed.dailyGoalMinutes)))
          : DEFAULT_STUDY_SETTINGS.dailyGoalMinutes,
    };
  } catch {
    return DEFAULT_STUDY_SETTINGS;
  }
}

export function saveStudySettings(config: StudySettingsConfig, userId?: string | null): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`aadesh_ai_study_settings_v1_${uidSuffix(userId)}`, JSON.stringify(config));
  } catch {}
}

export function loadCustomStudySubjects(userId?: string | null): StudySubjectItem[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`aadesh_ai_study_custom_subjects_v1_${uidSuffix(userId)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomStudySubjects(
  subjects: StudySubjectItem[],
  userId?: string | null
): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      `aadesh_ai_study_custom_subjects_v1_${uidSuffix(userId)}`,
      JSON.stringify(subjects)
    );
  } catch {}
}

export function loadStudyTutorSessions(userId?: string | null): StudyTutorSession[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`aadesh_ai_study_sessions_v1_${uidSuffix(userId)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStudyTutorSessions(
  sessions: StudyTutorSession[],
  userId?: string | null
): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      `aadesh_ai_study_sessions_v1_${uidSuffix(userId)}`,
      JSON.stringify(sessions.slice(0, 30))
    );
  } catch {}
}
