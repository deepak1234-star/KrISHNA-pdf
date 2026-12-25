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

export const DIFFICULTY_LEVELS = ['easy', 'medium', 'hard', 'very_hard'];

const OPTION_BASED_TYPES = new Set(['mcq', 'conceptual', 'application', 'assertion_reason']);

function cleanStr(val) {
  return typeof val === 'string' ? val.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : '';
}

function formatMultiStatementQuestion(text) {
  if (!/consider the following statements/i.test(text)) return text;
  return text
    .replace(/\s+(?=[1-4]\.\s)/g, '\n')
    .replace(/\s+(?=Which of the statements)/i, '\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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

    const excerptTokens = tokenizeContent(excerpt);
    if (excerptTokens.length >= 3) {
      const pageTokenSet = new Set(tokenizeContent(p.text || ''));
      const hits = excerptTokens.filter((t) => pageTokenSet.has(t)).length;
      if (hits / excerptTokens.length >= 0.55) return true;
    }
  }

  return false;
}

/**
 * Deterministic difficulty validator: rejects questions whose actual reasoning complexity
 * clearly falls below the requested targetDifficulty.
 */
export function meetsDifficultyStandard(question, targetDifficulty) {
  if (!targetDifficulty || targetDifficulty === 'easy' || targetDifficulty === 'medium') {
    return { ok: true };
  }

  const text = `${question.question || ''} ${question.assertion || ''} ${question.reason || ''}`.trim();
  const hasMultiStatement =
    /(?:statement|consider the following|\b1\.\s|\bI\.\s|\(i\))/i.test(text) ||
    (text.match(/\n/g) || []).length >= 2;
  const hasAnalyticalCue =
    /\b(why|how|infer|inference|implication|exception|not correct|incorrect|neither|both|compare|contrast|distinguish|evaluate|scenario|suppose|if\b|whereas|consequently|because|relationship|pairs|correctly matched)\b/i.test(
      text
    );
  const wordCount = text.split(/\s+/).filter(Boolean).length;

  if (targetDifficulty === 'hard') {
    if (question.type === 'true_false' && wordCount < 14 && !hasAnalyticalCue) {
      return { ok: false, reason: 'Question is too basic for Hard difficulty.' };
    }
    if (
      (question.type === 'mcq' || question.type === 'direct') &&
      wordCount < 11 &&
      !hasAnalyticalCue &&
      !hasMultiStatement
    ) {
      return { ok: false, reason: 'Simple recall stem does not meet Hard complexity.' };
    }
    return { ok: true };
  }

  if (targetDifficulty === 'very_hard') {
    // Reject simple surface recall formats in Very Hard mode
    if (question.type === 'fill_blank' || question.type === 'true_false') {
      return {
        ok: false,
        reason: `Type "${question.type}" is too simple for Very Hard competitive exam standard.`,
      };
    }

    if (question.type === 'direct' && wordCount < 16 && !hasAnalyticalCue) {
      return {
        ok: false,
        reason: 'Direct recall question lacks multi-step analytical depth for Very Hard.',
      };
    }

    const isComplexType =
      question.type === 'assertion_reason' ||
      question.type === 'application' ||
      question.type === 'conceptual' ||
      question.type === 'match';

    if (question.type === 'mcq' && !hasMultiStatement && !hasAnalyticalCue && wordCount < 18) {
      return {
        ok: false,
        reason: 'MCQ lacks multi-statement, inference, or analytical complexity required for Very Hard.',
      };
    }

    if (!isComplexType && wordCount < 15 && !hasMultiStatement && !hasAnalyticalCue) {
      return {
        ok: false,
        reason: 'Insufficient reasoning complexity for Very Hard.',
      };
    }

    if ((question.explanation || '').length < 35) {
      return {
        ok: false,
        reason: 'Very Hard requires a detailed reasoning explanation.',
      };
    }
  }

  return { ok: true };
}

/**
 * Validate and normalize a single candidate question produced by Gemini.
 */
export function validateQuestionCandidate(raw, pages = [], targetDifficulty = null) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Candidate is not an object.' };
  }

  const type = cleanStr(raw.type).toLowerCase();
  if (!ALL_AI_QUESTION_TYPES.includes(type)) {
    return { valid: false, reason: `Unsupported question type: ${type}` };
  }

  let questionText = formatMultiStatementQuestion(cleanStr(raw.question));
  const explanation = cleanStr(raw.explanation);
  const sourceExcerpt = cleanStr(raw.sourceExcerpt);
  const rawDiff = cleanStr(raw.difficulty).toLowerCase().replace(/\s+/g, '_');
  const difficulty = DIFFICULTY_LEVELS.includes(rawDiff)
    ? rawDiff
    : DIFFICULTY_LEVELS.includes(targetDifficulty)
    ? targetDifficulty
    : 'medium';

  const maxPage = pages.length > 0 ? Math.max(...pages.map((p) => p.pageNumber || 1)) : 9999;
  const minPage = pages.length > 0 ? Math.min(...pages.map((p) => p.pageNumber || 1)) : 1;
  const sourcePage = Number(raw.sourcePage);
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
    difficulty: targetDifficulty || difficulty,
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

    if (
      uniqueOpts.length === 0 &&
      (type === 'conceptual' || type === 'application') &&
      targetDifficulty !== 'very_hard'
    ) {
      const ans = cleanStr(raw.correctAnswer);
      if (!ans || ans.length < 2) {
        return { valid: false, reason: `${type} question missing options and correctAnswer.` };
      }
      base.correctAnswer = ans;
      const diffCheck = meetsDifficultyStandard(base, targetDifficulty);
      if (!diffCheck.ok) return { valid: false, reason: diffCheck.reason };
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

    const diffCheck = meetsDifficultyStandard(base, targetDifficulty);
    if (!diffCheck.ok) return { valid: false, reason: diffCheck.reason };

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
    const diffCheck = meetsDifficultyStandard(base, targetDifficulty);
    if (!diffCheck.ok) return { valid: false, reason: diffCheck.reason };
    base.factSignature = `ai:tf:${normalizeForCompare(questionText)}`;
    return { valid: true, question: base };
  }

  if (type === 'fill_blank') {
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
    base.acceptedAnswers =
      Array.isArray(raw.acceptedAnswers) && raw.acceptedAnswers.length > 0
        ? Array.from(new Set([ans, ...raw.acceptedAnswers.map(cleanStr).filter(Boolean)]))
        : [ans];
    const diffCheck = meetsDifficultyStandard(base, targetDifficulty);
    if (!diffCheck.ok) return { valid: false, reason: diffCheck.reason };
    base.factSignature = `ai:fb:${normalizeForCompare(questionText)}:${normalizeForCompare(ans)}`;
    return { valid: true, question: base };
  }

  if (type === 'direct') {
    const ans = cleanStr(raw.correctAnswer);
    if (!ans || ans.length < 1) {
      return { valid: false, reason: 'Direct factual question missing correctAnswer.' };
    }
    base.correctAnswer = ans;
    const diffCheck = meetsDifficultyStandard(base, targetDifficulty);
    if (!diffCheck.ok) return { valid: false, reason: diffCheck.reason };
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
    const diffCheck = meetsDifficultyStandard(base, targetDifficulty);
    if (!diffCheck.ok) return { valid: false, reason: diffCheck.reason };
    base.factSignature = `ai:match:${cleanPairs.map((p) => normalizeForCompare(p.left)).sort().join('|')}`;
    return { valid: true, question: base };
  }

  return { valid: false, reason: 'Unhandled question type.' };
}

/**
 * Validate a batch of raw Gemini questions and deduplicate against existing/excluded signatures.
 */
export function validateAndDeduplicateQuestions(
  rawQuestions,
  pages = [],
  excludeSignatures = [],
  targetDifficulty = null
) {
  const rejected = [];
  const accepted = [];
  const seenSignatures = new Set(excludeSignatures || []);
  const seenTokenSets = [];

  for (const raw of rawQuestions || []) {
    const check = validateQuestionCandidate(raw, pages, targetDifficulty);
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
