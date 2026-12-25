export const ACTIVE_QUESTION_TYPES = ['mcq', 'match', 'true_false'];

export const QUESTION_TYPE_LABELS = {
  mcq: 'Multiple Choice (MCQ)',
  match: 'Match the Following',
  true_false: 'True / False',
  // Legacy labels retained solely for rendering historical saved IndexedDB attempts
  fill_blank: 'Fill in the Blank (Legacy)',
  direct: 'Direct Factual (Legacy)',
  conceptual: 'Conceptual (Legacy)',
  application: 'Application-Based (Legacy)',
  assertion_reason: 'Assertion & Reason (Legacy)',
};

export const QUESTION_TYPE_SHORT = {
  mcq: 'MCQ',
  fill_blank: 'Fill Blank',
  true_false: 'True / False',
  direct: 'Direct',
  match: 'Match',
  conceptual: 'Conceptual',
  application: 'Application',
  assertion_reason: 'Assertion/Reason',
};

export const DIFFICULTY_STYLES = {
  easy: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  medium: 'bg-amber-50 text-amber-700 border-amber-200',
  hard: 'bg-rose-50 text-rose-700 border-rose-200',
  very_hard: 'bg-purple-50 text-purple-800 border-purple-300',
};

export const DIFFICULTY_LABELS = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  very_hard: 'Very Hard',
};

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(totalSeconds) {
  const secs = Math.max(0, Math.round(totalSeconds || 0));
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatDate(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function downloadJsonFile(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
