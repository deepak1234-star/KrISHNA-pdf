const ACTIVE_SESSION_KEY = 'quizforge_active_exam_session_v1';

export function createActiveSession({ quiz, mode = 'exam', timeLimitMinutes = null }) {
  const startedAtMs = Date.now();
  const parsedMins = Number.parseInt(timeLimitMinutes, 10);
  const hasLimit = mode === 'exam' && Number.isInteger(parsedMins) && parsedMins > 0;
  const deadlineMs = hasLimit ? startedAtMs + parsedMins * 60 * 1000 : null;

  return {
    sessionId: `sess_${startedAtMs}_${Math.random().toString(36).slice(2, 8)}`,
    quiz,
    mode,
    timeLimitMinutes: hasLimit ? parsedMins : null,
    startedAtMs,
    deadlineMs,
    answers: {},
    flagged: {},
    currentIndex: 0,
  };
}

export function saveActiveSession(session) {
  if (typeof localStorage === 'undefined' || !session) return;
  try {
    localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore quota/storage restrictions safely
  }
}

export function loadActiveSession() {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.quiz || !Array.isArray(parsed.quiz.questions)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearActiveSession() {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(ACTIVE_SESSION_KEY);
  } catch {
    // Ignore safely
  }
}
