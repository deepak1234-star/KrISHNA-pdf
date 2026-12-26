import { jaccardSimilarity, normalizeForCompare, tokenizeContent } from '../src/engine/textAnalysis.js';

export const ALLOWED_QUESTION_TYPES = ['mcq', 'match', 'true_false'];
export const DIFFICULTY_LEVELS = ['easy', 'medium', 'hard', 'very_hard'];

function cleanStr(val) {
  return typeof val === 'string'
    ? val.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    : '';
}

function formatMultiStatementQuestion(text) {
  if (!/consider the following statements|assertion\s*\(a\)/i.test(text)) return text;
  return text
    .replace(/\s+(?=[1-4]\.\s)/g, '\n')
    .replace(/\s+(?=Reason\s*\(R\):)/i, '\n')
    .replace(/\s+(?=Which of the statements|Select the correct)/i, '\n\n')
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
 * Deterministic difficulty validator across the 3 supported question types
 * (mcq, match, true_false) at all 4 difficulty levels.
 */
export function meetsDifficultyStandard(question, targetDifficulty) {
  if (!targetDifficulty || targetDifficulty === 'easy' || targetDifficulty === 'medium') {
    return { ok: true };
  }

  const text = (question.question || '').trim();
  const wordCount = text.split(/\s+/).filter(Boolean).length;

  const hasMultiStatement =
    /(?:consider the following statements|assertion\s*\(a\)|\b1\.\s|\bI\.\s|\(i\))/i.test(text) ||
    (text.match(/\n/g) || []).length >= 2;

  const hasAnalyticalCue =
    /\b(why|how|infer|inference|implication|exception|not correct|incorrect|neither|both|only|compare|contrast|distinguish|evaluate|scenario|suppose|if\b|whereas|consequently|because|unless|despite|except|relationship|pairs|correctly matched|direct result)\b/i.test(
      text
    );

  if (targetDifficulty === 'hard') {
    if (question.type === 'true_false' && wordCount < 11 && !hasAnalyticalCue) {
      return { ok: false, reason: 'True/False statement is too basic for Hard difficulty.' };
    }
    if (question.type === 'mcq' && wordCount < 10 && !hasAnalyticalCue && !hasMultiStatement) {
      return { ok: false, reason: 'Simple recall MCQ does not meet Hard complexity.' };
    }
    if ((question.explanation || '').length < 20) {
      return { ok: false, reason: 'Hard questions require a clear analytical explanation.' };
    }
    return { ok: true };
  }

  if (targetDifficulty === 'very_hard') {
    if (question.type === 'mcq') {
      if (!hasMultiStatement && !hasAnalyticalCue && wordCount < 16) {
        return {
          ok: false,
          reason:
            'MCQ lacks multi-statement, assertion-reason, inference, or analytical complexity required for Very Hard.',
        };
      }
    } else if (question.type === 'true_false') {
      if (wordCount < 11 && !hasAnalyticalCue) {
        return {
          ok: false,
          reason:
            'True/False statement is too simplistic for Very Hard competitive exam standard.',
        };
      }
    } else if (question.type === 'match') {
      if (!Array.isArray(question.pairs) || question.pairs.length < 3) {
        return { ok: false, reason: 'Very Hard Match requires at least 3 conceptual pairs.' };
      }
    }

    if ((question.explanation || '').length < 35) {
      return {
        ok: false,
        reason: 'Very Hard requires a clear explanation justifying the correct answer.',
      };
    }
  }

  return { ok: true };
}

/**
 * Validate and normalize a single candidate question produced by Groq AI.
 * Strictly supports only: mcq, match, true_false.
 */
export function validateQuestionCandidate(raw, pages = [], targetDifficulty = null, pdfId = null) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Candidate is not an object.' };
  }

  const type = cleanStr(raw.type).toLowerCase();
  if (!ALLOWED_QUESTION_TYPES.includes(type)) {
    return {
      valid: false,
      reason: `Unsupported question type "${type}". Only mcq, match, and true_false are allowed.`,
    };
  }

  const questionText = formatMultiStatementQuestion(cleanStr(raw.question));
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
    pdfId: pdfId || raw.pdfId || null,
    sourcePage,
    sourceExcerpt,
    generatedBy: 'groq',
  };

  if (type === 'mcq') {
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

    if (uniqueOpts.length !== 4) {
      return { valid: false, reason: `Expected 4 unique MCQ options, got ${uniqueOpts.length}.` };
    }

    const rawAnswer = cleanStr(raw.correctAnswer);
    const answerNorm = normalizeForCompare(rawAnswer);
    let matchedOption = uniqueOpts.find((opt) => opt === rawAnswer);
    if (!matchedOption) {
      matchedOption = uniqueOpts.find((opt) => normalizeForCompare(opt) === answerNorm);
    }

    if (!matchedOption) {
      return { valid: false, reason: 'correctAnswer does not match any of the 4 MCQ options.' };
    }

    base.options = uniqueOpts;
    base.correctAnswer = matchedOption;

    const diffCheck = meetsDifficultyStandard(base, targetDifficulty);
    if (!diffCheck.ok) return { valid: false, reason: diffCheck.reason };

    base.factSignature = `ai:mcq:${normalizeForCompare(questionText)}`;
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
      return {
        valid: false,
        reason: `Match question requires 3-5 unique pairs, got ${cleanPairs.length}.`,
      };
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
 * Validate a batch of raw Groq AI questions and deduplicate against existing/excluded signatures.
 */
export function validateAndDeduplicateQuestions(
  rawQuestions,
  pages = [],
  excludeSignatures = [],
  targetDifficulty = null,
  pdfId = null
) {
  const rejected = [];
  const accepted = [];
  const seenSignatures = new Set(excludeSignatures || []);
  const seenTokenSets = [];

  for (const raw of rawQuestions || []) {
    const check = validateQuestionCandidate(raw, pages, targetDifficulty, pdfId);
    if (!check.valid) {
      rejected.push({ reason: check.reason, question: raw?.question || '' });
      continue;
    }

    const q = check.question;
    if (seenSignatures.has(q.factSignature)) {
      rejected.push({ reason: 'Duplicate factSignature', question: q.question });
      continue;
    }

    const qTokens = tokenizeContent(q.question);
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
