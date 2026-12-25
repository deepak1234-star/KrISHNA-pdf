import { jaccardSimilarity, normalizeForCompare, tokenizeContent } from '../src/engine/textAnalysis.js';

export const ALL_AI_QUESTION_TYPES = [
  'mcq',
  'fill_blank',
  'true_false',
  'direct',
  'match',
  'conceptual',
  'application',
  'assertion_reason',
];

const OPTION_BASED_TYPES = new Set(['mcq', 'conceptual', 'application', 'assertion_reason']);

function cleanStr(val) {
  return typeof val === 'string' ? val.replace(/\s+/g, ' ').trim() : '';
}

function shuffleDeterministic(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = (i * 7 + 3) % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Verify that the cited sourceExcerpt actually exists (or shares strong verbatim overlap)
 * in the provided PDF pages, catching fabricated quotes.
 */
export function isExcerptGrounded(sourceExcerpt, sourcePage, pages = []) {
  const excerpt = cleanStr(sourceExcerpt);
  if (excerpt.length < 10) return false;

  const excerptNorm = normalizeForCompare(excerpt);
  if (!excerptNorm) return false;

  const pageNumsToCheck = new Set([sourcePage, sourcePage - 1, sourcePage + 1]);
  const targetPages = pages.filter((p) => pageNumsToCheck.has(p.pageNumber));
  const searchPages = targetPages.length > 0 ? targetPages : pages;

  for (const p of searchPages) {
    const pageNorm = normalizeForCompare(p.text || '');
    if (!pageNorm) continue;
    if (pageNorm.includes(excerptNorm)) return true;

    // Sliding-window / content-token overlap check (>= 60% of excerpt content tokens present in page)
    const excerptTokens = tokenizeContent(excerpt);
    if (excerptTokens.length >= 3) {
      const pageTokenSet = new Set(tokenizeContent(p.text || ''));
      const hits = excerptTokens.filter((t) => pageTokenSet.has(t)).length;
      if (hits / excerptTokens.length >= 0.6) return true;
    }
  }

  return false;
}

/**
 * Validate and normalize a single candidate question produced by Gemini.
 * Returns { valid: true, question } or { valid: false, reason }.
 */
export function validateQuestionCandidate(raw, pages = []) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Candidate is not an object.' };
  }

  const type = cleanStr(raw.type).toLowerCase();
  if (!ALL_AI_QUESTION_TYPES.includes(type)) {
    return { valid: false, reason: `Unsupported question type: ${type}` };
  }

  let questionText = cleanStr(raw.question);
  const explanation = cleanStr(raw.explanation);
  const sourceExcerpt = cleanStr(raw.sourceExcerpt);
  const difficultyRaw = cleanStr(raw.difficulty).toLowerCase();
  const difficulty = ['easy', 'medium', 'hard'].includes(difficultyRaw) ? difficultyRaw : 'medium';

  const maxPage = pages.length > 0 ? Math.max(...pages.map((p) => p.pageNumber || 1)) : 9999;
  const minPage = pages.length > 0 ? Math.min(...pages.map((p) => p.pageNumber || 1)) : 1;
  let sourcePage = Number(raw.sourcePage);
  if (!Number.isInteger(sourcePage) || sourcePage < minPage || sourcePage > maxPage) {
    return { valid: false, reason: `Invalid sourcePage: ${raw.sourcePage}` };
  }

  if (!questionText || questionText.length < 10) {
    return { valid: false, reason: 'Question stem is missing or too short.' };
  }
  if (!explanation || explanation.length < 10) {
    return { valid: false, reason: 'Explanation is missing or too short.' };
  }
  if (!sourceExcerpt || !isExcerptGrounded(sourceExcerpt, sourcePage, pages)) {
    return { valid: false, reason: 'Source excerpt is missing or not grounded in the PDF text.' };
  }

  const base = {
    type,
    category: cleanStr(raw.category) || type,
    difficulty,
    question: questionText,
    explanation,
    sourcePage,
    sourceExcerpt,
    generatedBy: 'gemini',
  };

  if (OPTION_BASED_TYPES.has(type)) {
    const rawOptions = Array.isArray(raw.options) ? raw.options.map(cleanStr).filter(Boolean) : [];
    const uniqueOpts = [];
    const seenOpts = new Set();
    for (const opt of rawOptions) {
      const norm = normalizeForCompare(opt);
      if (norm && !seenOpts.has(norm)) {
        seenOpts.add(norm);
        uniqueOpts.push(opt);
      }
    }

    // Allow conceptual & application questions to fall back to short-answer evaluation if Gemini omitted options
    if (uniqueOpts.length === 0 && (type === 'conceptual' || type === 'application')) {
      const ans = cleanStr(raw.correctAnswer);
      if (!ans || ans.length < 2) {
        return { valid: false, reason: `${type} question missing options and correctAnswer.` };
      }
      base.correctAnswer = ans;
      base.factSignature = `ai:${type}:${normalizeForCompare(questionText)}`;
      return { valid: true, question: base };
    }

    if (uniqueOpts.length !== 4) {
      return { valid: false, reason: `Expected 4 unique options, got ${uniqueOpts.length}.` };
    }

    const rawAnswer = cleanStr(raw.correctAnswer);
    const answerNorm = normalizeForCompare(rawAnswer);
    let matchedOption = uniqueOpts.find((opt) => opt === rawAnswer);
    if (!matchedOption) {
      matchedOption = uniqueOpts.find((opt) => normalizeForCompare(opt) === answerNorm);
    }

    if (!matchedOption) {
      return { valid: false, reason: 'correctAnswer does not match any of the 4 options.' };
    }

    if (type === 'assertion_reason') {
      const assertion = cleanStr(raw.assertion);
      const reason = cleanStr(raw.reason);
      if (!assertion || !reason) {
        return { valid: false, reason: 'Assertion/Reason question missing assertion or reason.' };
      }
      base.assertion = assertion;
      base.reason = reason;
    }

    base.options = uniqueOpts;
    base.correctAnswer = matchedOption;
    base.factSignature = `ai:${type}:${normalizeForCompare(questionText)}`;
    return { valid: true, question: base };
  }

  if (type === 'true_false') {
    const ans = cleanStr(raw.correctAnswer).toLowerCase();
    if (ans !== 'true' && ans !== 'false') {
      return { valid: false, reason: 'True/False correctAnswer must be True or False.' };
    }
    base.options = ['True', 'False'];
    base.correctAnswer = ans === 'true' ? 'True' : 'False';
    base.factSignature = `ai:tf:${normalizeForCompare(questionText)}`;
    return { valid: true, question: base };
  }

  if (type === 'fill_blank') {
    // Normalize runs of underscores to 8 underscores
    questionText = questionText.replace(/_{3,}/g, '________');
    if (!questionText.includes('________')) {
      return { valid: false, reason: 'Fill-in-the-blank question missing blank placeholder ________.' };
    }
    const ans = cleanStr(raw.correctAnswer);
    if (!ans || ans.length > 90) {
      return { valid: false, reason: 'Fill-in-the-blank correctAnswer invalid.' };
    }
    base.question = questionText;
    base.correctAnswer = ans;
    base.acceptedAnswers = Array.isArray(raw.acceptedAnswers) && raw.acceptedAnswers.length > 0
      ? Array.from(new Set([ans, ...raw.acceptedAnswers.map(cleanStr).filter(Boolean)]))
      : [ans];
    base.factSignature = `ai:fb:${normalizeForCompare(questionText)}:${normalizeForCompare(ans)}`;
    return { valid: true, question: base };
  }

  if (type === 'direct') {
    const ans = cleanStr(raw.correctAnswer);
    if (!ans || ans.length < 1) {
      return { valid: false, reason: 'Direct factual question missing correctAnswer.' };
    }
    base.correctAnswer = ans;
    base.factSignature = `ai:direct:${normalizeForCompare(questionText)}`;
    return { valid: true, question: base };
  }

  if (type === 'match') {
    const rawPairs = Array.isArray(raw.pairs) ? raw.pairs : [];
    const cleanPairs = [];
    const seenLeft = new Set();
    const seenRight = new Set();

    for (const p of rawPairs) {
      const left = cleanStr(p?.left);
      const right = cleanStr(p?.right);
      const lNorm = normalizeForCompare(left);
      const rNorm = normalizeForCompare(right);
      if (!lNorm || !rNorm || seenLeft.has(lNorm) || seenRight.has(rNorm)) continue;
      seenLeft.add(lNorm);
      seenRight.add(rNorm);
      cleanPairs.push({
        id: `pair_${cleanPairs.length + 1}`,
        left,
        right,
        sourcePage,
        sourceExcerpt,
      });
    }

    if (cleanPairs.length < 3 || cleanPairs.length > 5) {
      return { valid: false, reason: `Match question requires 3-5 unique pairs, got ${cleanPairs.length}.` };
    }

    let rightOptions = shuffleDeterministic(cleanPairs.map((p) => p.right));
    if (rightOptions.every((r, idx) => r === cleanPairs[idx].right)) {
      rightOptions = [...rightOptions.slice(1), rightOptions[0]];
    }

    base.pairs = cleanPairs;
    base.rightOptions = rightOptions;
    base.correctAnswer = cleanPairs.reduce((acc, p) => {
      acc[p.left] = p.right;
      return acc;
    }, {});
    base.factSignature = `ai:match:${cleanPairs.map((p) => normalizeForCompare(p.left)).sort().join('|')}`;
    return { valid: true, question: base };
  }

  return { valid: false, reason: 'Unhandled question type.' };
}

/**
 * Validate a batch of raw Gemini questions and deduplicate against existing/excluded signatures.
 */
export function validateAndDeduplicateQuestions(rawQuestions, pages = [], excludeSignatures = []) {
  const rejected = [];
  const accepted = [];
  const seenSignatures = new Set(excludeSignatures || []);
  const seenTokenSets = [];

  for (const raw of rawQuestions || []) {
    const check = validateQuestionCandidate(raw, pages);
    if (!check.valid) {
      rejected.push({ reason: check.reason, question: raw?.question || '' });
      continue;
    }

    const q = check.question;
    if (seenSignatures.has(q.factSignature)) {
      rejected.push({ reason: 'Duplicate factSignature', question: q.question });
      continue;
    }

    const qTokens = tokenizeContent(`${q.question} ${q.assertion || ''}`);
    const isNearDuplicate = seenTokenSets.some(
      (existing) => jaccardSimilarity(existing, qTokens) > 0.62
    );
    if (isNearDuplicate) {
      rejected.push({ reason: 'Near-duplicate question stem', question: q.question });
      continue;
    }

    seenSignatures.add(q.factSignature);
    seenTokenSets.push(qTokens);
    accepted.push(q);
  }

  return { accepted, rejected };
}
