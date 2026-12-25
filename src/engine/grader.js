import { levenshteinDistance, normalizeForCompare, tokenizeContent } from './textAnalysis.js';

/**
 * Grade a single question against the user's response.
 */
export function gradeQuestion(question, userAnswer) {
  if (question.type === 'match') {
    const pairs = question.pairs || [];
    const responseObj = userAnswer && typeof userAnswer === 'object' ? userAnswer : {};
    const answeredCount = pairs.filter((p) => Boolean(responseObj[p.left])).length;

    if (answeredCount === 0) {
      return {
        status: 'unattempted',
        isCorrect: false,
        pairResults: pairs.map((p) => ({
          left: p.left,
          expected: p.right,
          actual: null,
          isCorrect: false,
        })),
      };
    }

    const pairResults = pairs.map((p) => {
      const actual = responseObj[p.left] || null;
      return {
        left: p.left,
        expected: p.right,
        actual,
        isCorrect: actual === p.right,
      };
    });

    const allCorrect = pairResults.every((r) => r.isCorrect);
    return {
      status: allCorrect ? 'correct' : 'incorrect',
      isCorrect: allCorrect,
      correctPairs: pairResults.filter((r) => r.isCorrect).length,
      totalPairs: pairs.length,
      pairResults,
    };
  }

  const raw = typeof userAnswer === 'string' ? userAnswer.trim() : '';
  if (!raw) {
    return { status: 'unattempted', isCorrect: false };
  }

  if (
    question.type === 'mcq' ||
    question.type === 'assertion_reason' ||
    question.type === 'true_false' ||
    ((question.type === 'conceptual' || question.type === 'application') &&
      Array.isArray(question.options) &&
      question.options.length > 0)
  ) {
    const isCorrect = raw === question.correctAnswer;
    return { status: isCorrect ? 'correct' : 'incorrect', isCorrect };
  }

  if (question.type === 'fill_blank') {
    const userNorm = normalizeForCompare(raw);
    const accepted = question.acceptedAnswers || [question.correctAnswer];
    const isCorrect = accepted.some((ans) => {
      const ansNorm = normalizeForCompare(ans);
      if (userNorm === ansNorm) return true;
      // Allow 1-character minor spelling typo on words >= 6 chars (not for numbers)
      if (ansNorm.length >= 6 && !/\d/.test(ansNorm)) {
        return levenshteinDistance(userNorm, ansNorm) <= 1;
      }
      return false;
    });
    return { status: isCorrect ? 'correct' : 'incorrect', isCorrect };
  }

  if (
    question.type === 'direct' ||
    ((question.type === 'conceptual' || question.type === 'application') &&
      (!Array.isArray(question.options) || question.options.length === 0))
  ) {
    const userNorm = normalizeForCompare(raw);
    const expectedNorm = normalizeForCompare(question.correctAnswer);

    if (userNorm === expectedNorm) {
      return { status: 'correct', isCorrect: true };
    }

    // For short entity answers (<= 2 words, e.g., a year, person, place, or number)
    const expectedContent = tokenizeContent(question.correctAnswer);
    const userContent = tokenizeContent(raw);

    if (expectedContent.length <= 2) {
      const exactTokenMatch =
        expectedContent.length > 0 &&
        expectedContent.every((t) =>
          userContent.some((u) => u === t || (t.length >= 6 && !/\d/.test(t) && levenshteinDistance(u, t) <= 1))
        );
      return { status: exactTokenMatch ? 'correct' : 'incorrect', isCorrect: exactTokenMatch };
    }

    // For longer descriptive definitions/functions, require >= 60% key concept coverage
    let hits = 0;
    for (const token of expectedContent) {
      if (
        userContent.some(
          (u) => u === token || (token.length >= 6 && levenshteinDistance(u, token) <= 1)
        )
      ) {
        hits++;
      }
    }
    const coverage = expectedContent.length > 0 ? hits / expectedContent.length : 0;
    const isCorrect = coverage >= 0.6;
    return {
      status: isCorrect ? 'correct' : 'incorrect',
      isCorrect,
      conceptCoverage: Math.round(coverage * 100),
    };
  }

  return { status: 'incorrect', isCorrect: false };
}

/**
 * Grade a complete quiz attempt and compute analytics.
 */
export function gradeQuizAttempt(questions, answersMap = {}, timeTakenSeconds = 0) {
  let correct = 0;
  let incorrect = 0;
  let unattempted = 0;

  const questionResults = questions.map((q) => {
    const userAnswer = answersMap[q.id];
    const result = gradeQuestion(q, userAnswer);

    if (result.status === 'correct') correct++;
    else if (result.status === 'incorrect') incorrect++;
    else unattempted++;

    return {
      questionId: q.id,
      number: q.number,
      type: q.type,
      category: q.category,
      difficulty: q.difficulty,
      question: q.question,
      assertion: q.assertion || null,
      reason: q.reason || null,
      options: q.options || null,
      pairs: q.pairs || null,
      verifiedByAI: Boolean(q.verifiedByAI),
      userAnswer: userAnswer ?? null,
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      pdfId: q.pdfId || null,
      sourcePage: q.sourcePage,
      sourceExcerpt: q.sourceExcerpt,
      ...result,
    };
  });

  const total = questions.length;
  const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;
  const attemptedCount = correct + incorrect;
  const attemptedAccuracy =
    attemptedCount > 0 ? Math.round((correct / attemptedCount) * 100) : 0;

  return {
    total,
    correct,
    incorrect,
    unattempted,
    score: correct,
    accuracy,
    attemptedAccuracy,
    timeTakenSeconds,
    questionResults,
  };
}
