import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  aggregateFocusSessionsBySubject,
  applyPomodoroPreset,
  createInitialPomodoroState,
  formatCompactSessionBadge,
  formatCountdown,
  formatSessionDuration,
  getActiveChatFocusSeconds,
  markFocusSessionLogged,
  resetActiveChatFocusTime,
  resetPomodoroTimer,
  setPomodoroActiveSubject,
  switchPomodoroPhase,
  tickPomodoroState,
  togglePomodoroStartPause,
} from '../utils/pomodoroTimer';
import {
  BUILT_IN_STUDY_SUBJECTS,
  buildStudyTutorSystemInstruction,
  filterStudySubjects,
  validateCustomSubjectName,
} from '../utils/studyMode';

test('Pomodoro timer tracks focus time per active chat session independently', () => {
  const fixedNow = new Date('2026-12-06T10:00:00.000Z').getTime();
  let state = createInitialPomodoroState({ focusMinutes: 25, breakMinutes: 5 }, fixedNow);
  assert.equal(state.status, 'idle');
  assert.equal(state.remainingSeconds, 25 * 60);

  state = togglePomodoroStartPause(state);
  assert.equal(state.status, 'running');

  // Focus 45 seconds in chat session A
  let tickRes = tickPomodoroState(state, {
    activeSessionId: 'chat-session-alpha',
    elapsedSeconds: 45,
    nowMs: fixedNow,
  });
  state = tickRes.nextState;
  assert.equal(tickRes.phaseCompleted, null);
  assert.equal(state.remainingSeconds, 25 * 60 - 45);
  assert.equal(getActiveChatFocusSeconds(state, 'chat-session-alpha'), 45);
  assert.equal(getActiveChatFocusSeconds(state, 'chat-session-beta'), 0);
  assert.equal(state.todayFocusSeconds, 45);

  // Switch active chat session to B and focus 30 seconds
  tickRes = tickPomodoroState(state, {
    activeSessionId: 'chat-session-beta',
    elapsedSeconds: 30,
    nowMs: fixedNow,
  });
  state = tickRes.nextState;
  assert.equal(getActiveChatFocusSeconds(state, 'chat-session-alpha'), 45);
  assert.equal(getActiveChatFocusSeconds(state, 'chat-session-beta'), 30);
  assert.equal(state.todayFocusSeconds, 75);

  // Resetting active chat focus time only clears the targeted session
  const clearedAlpha = resetActiveChatFocusTime(state, 'chat-session-alpha');
  assert.equal(getActiveChatFocusSeconds(clearedAlpha, 'chat-session-alpha'), 0);
  assert.equal(getActiveChatFocusSeconds(clearedAlpha, 'chat-session-beta'), 30);
});

test('Pomodoro timer completes focus -> break -> focus transitions accurately', () => {
  const fixedNow = new Date('2026-12-06T11:00:00.000Z').getTime();
  let state = createInitialPomodoroState(
    { focusMinutes: 1, breakMinutes: 1, remainingSeconds: 5, status: 'running' },
    fixedNow
  );

  // Complete focus phase
  const focusDone = tickPomodoroState(state, {
    activeSessionId: 'chat-1',
    elapsedSeconds: 5,
    nowMs: fixedNow,
  });
  state = focusDone.nextState;
  assert.equal(focusDone.phaseCompleted, 'focus');
  assert.equal(state.phase, 'break');
  assert.equal(state.status, 'idle');
  assert.equal(state.remainingSeconds, 60);
  assert.equal(state.completedPomodoros, 1);
  assert.equal(getActiveChatFocusSeconds(state, 'chat-1'), 5);

  // Start break and complete it — break should NOT add to focus seconds or completedPomodoros
  state = togglePomodoroStartPause(state);
  const breakDone = tickPomodoroState(state, {
    activeSessionId: 'chat-1',
    elapsedSeconds: 60,
    nowMs: fixedNow,
  });
  state = breakDone.nextState;
  assert.equal(breakDone.phaseCompleted, 'break');
  assert.equal(state.phase, 'focus');
  assert.equal(state.completedPomodoros, 1);
  assert.equal(getActiveChatFocusSeconds(state, 'chat-1'), 5);
});

test('Pomodoro presets, phase switch, reset, and formatters behave deterministically', () => {
  let state = createInitialPomodoroState();
  state = applyPomodoroPreset(state, 45, 10);
  assert.equal(state.focusMinutes, 45);
  assert.equal(state.breakMinutes, 10);
  assert.equal(state.remainingSeconds, 45 * 60);

  state = switchPomodoroPhase(state, 'break', true);
  assert.equal(state.phase, 'break');
  assert.equal(state.status, 'running');
  assert.equal(state.remainingSeconds, 10 * 60);

  state = resetPomodoroTimer(state);
  assert.equal(state.status, 'idle');
  assert.equal(state.remainingSeconds, 10 * 60);

  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(125), '02:05');
  assert.equal(formatSessionDuration(42), '42s');
  assert.equal(formatSessionDuration(185), '3m 05s');
  assert.equal(formatSessionDuration(3720), '1h 02m');
  assert.equal(formatCompactSessionBadge(45), '45s');
  assert.equal(formatCompactSessionBadge(600), '10m');
});

test('Study Mode Phase 1 includes 21 built-in subjects, category filtering, and custom validation', () => {
  assert.equal(BUILT_IN_STUDY_SUBJECTS.length, 21);

  const requiredNames = [
    'Mathematics',
    'Physics',
    'Computer Science',
    'Nepali',
    'English',
    'Exam Preparation',
  ];
  for (const name of requiredNames) {
    assert.ok(
      BUILT_IN_STUDY_SUBJECTS.some((s) => s.name === name),
      `Expected subject "${name}"`
    );
  }

  const mathMatches = filterStudySubjects(BUILT_IN_STUDY_SUBJECTS, 'calculus', 'STEM');
  assert.ok(mathMatches.some((s) => s.id === 'mathematics'));

  const dupCheck = validateCustomSubjectName('Mathematics', BUILT_IN_STUDY_SUBJECTS);
  assert.equal(dupCheck.ok, false);

  const shortCheck = validateCustomSubjectName('A', BUILT_IN_STUDY_SUBJECTS);
  assert.equal(shortCheck.ok, false);

  const validCheck = validateCustomSubjectName('Lok Sewa Aayog', BUILT_IN_STUDY_SUBJECTS);
  assert.equal(validCheck.ok, true);
});

test('Study Tutor prompt builder encodes Socratic vs Direct mode, levels, and languages', () => {
  const socraticPrompt = buildStudyTutorSystemInstruction({
    subject: 'Physics',
    level: 'Beginner',
    teachingStyle: 'Socratic',
    explanationLength: 'Short',
    guidanceMode: 'socratic_hint',
    languageName: 'English',
    languageCode: 'en',
    studyGoal: 'understand_concept',
  });
  assert.match(socraticPrompt, /Physics/);
  assert.match(socraticPrompt, /Beginner/);
  assert.match(socraticPrompt, /SOCRATIC HINT-FIRST MODE/);

  const bilingualPrompt = buildStudyTutorSystemInstruction({
    subject: 'Nepali',
    level: 'Advanced',
    teachingStyle: 'Exam-focused',
    explanationLength: 'Detailed',
    guidanceMode: 'direct_explain',
    languageName: 'English and Nepali',
    languageCode: 'bilingual',
    studyGoal: 'exam_prep',
  });
  assert.match(bilingualPrompt, /DIRECT EXPLANATION MODE/);
  assert.match(bilingualPrompt, /Nepali/);
});

test('Backend /api/study/tutor enforces auth guard and UI components are wired', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSource, /const requireActiveAiUser = \[\s*requireAuthenticatedUser/);
  assert.match(
    serverSource,
    /app\.post\('\/api\/study\/tutor',\s*(?:\.\.\.requireActiveAiUser|requireAuthenticatedUser),/
  );

  const headerSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Header.tsx'),
    'utf8'
  );
  assert.match(headerSource, /Pomodoro Study Timer/);
  assert.match(headerSource, /Time in this chat/);
  assert.match(headerSource, /loadPomodoroState/);
  assert.match(headerSource, /savePomodoroState/);
  assert.match(headerSource, /Reset Pomodoro study timer/);
  assert.match(headerSource, /pomodoro-timer-shell/);
  assert.match(headerSource, /pomodoro-phase-focus/);
  assert.match(headerSource, /pomodoro-phase-break/);
  assert.match(headerSource, /pomodoro-breathing-active/);
  assert.match(headerSource, /Log Focus Session/);

  const cssSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/index.css'),
    'utf8'
  );
  assert.match(cssSource, /@keyframes pomodoro-breathe-purple/);
  assert.match(cssSource, /@keyframes pomodoro-breathe-emerald/);
  assert.match(cssSource, /\.pomodoro-phase-focus/);
  assert.match(cssSource, /\.pomodoro-phase-break/);

  const rulesSource = fs.readFileSync(
    path.resolve(process.cwd(), 'firestore.rules'),
    'utf8'
  );
  assert.match(rulesSource, /function isValidFocusSessionDoc/);
  assert.match(rulesSource, /match \/focusSessions\/\{sessionLogId\}/);

  const blueprint = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
  );
  assert.ok(blueprint.entities.FocusSessionLog);
  assert.ok(blueprint.firestore['/users/{userId}/focusSessions/{sessionLogId}']);

  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(appSource, /activeTab === 'explore'/);
  assert.match(appSource, /activeTab === 'study'/);
  assert.match(appSource, /tickPomodoroState/);
  assert.match(appSource, /saveFocusSessionToFirestore/);
});

test('Focus session logs track unlogged duration, clear on log, and aggregate by subject', () => {
  const fixedNow = new Date('2026-12-06T12:00:00.000Z').getTime();
  let state = createInitialPomodoroState({ focusMinutes: 25, breakMinutes: 5 }, fixedNow);
  state = setPomodoroActiveSubject(state, 'Physics');
  assert.equal(state.activeSubject, 'Physics');

  state = togglePomodoroStartPause(state, fixedNow);
  const ticked = tickPomodoroState(state, {
    activeSessionId: 'chat-phys-1',
    elapsedSeconds: 120,
    nowMs: fixedNow + 120_000,
  });
  state = ticked.nextState;
  assert.equal(state.unloggedFocusSeconds, 120);

  state = markFocusSessionLogged(state);
  assert.equal(state.unloggedFocusSeconds, 0);

  const aggregated = aggregateFocusSessionsBySubject([
    {
      id: 'f1',
      subject: 'Mathematics',
      durationSeconds: 1500,
      phase: 'focus',
      completedPomodoros: 1,
      startedAt: fixedNow,
      endedAt: fixedNow + 1500_000,
      createdAt: fixedNow + 1500_000,
    },
    {
      id: 'f2',
      subject: 'mathematics',
      durationSeconds: 900,
      phase: 'focus',
      completedPomodoros: 2,
      startedAt: fixedNow + 2000_000,
      endedAt: fixedNow + 2900_000,
      createdAt: fixedNow + 2900_000,
    },
    {
      id: 'f3',
      subject: 'Physics',
      durationSeconds: 600,
      phase: 'focus',
      completedPomodoros: 3,
      startedAt: fixedNow + 3000_000,
      endedAt: fixedNow + 3600_000,
      createdAt: fixedNow + 3600_000,
    },
  ]);

  assert.equal(aggregated.length, 2);
  assert.equal(aggregated[0].subject, 'Mathematics');
  assert.equal(aggregated[0].totalSeconds, 2400);
  assert.equal(aggregated[0].sessionCount, 2);
  assert.equal(aggregated[0].percentage, 80);
  assert.equal(aggregated[1].subject, 'Physics');
  assert.equal(aggregated[1].totalSeconds, 600);
  assert.equal(aggregated[1].percentage, 20);
});
