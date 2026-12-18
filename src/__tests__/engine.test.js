import { describe, expect, it } from 'vitest';
import { gradeQuestion, gradeQuizAttempt } from '../engine/grader.js';
import { generateQuizFromPages } from '../engine/questionGenerator.js';
import { extractKnowledgeBase, isQualitySentence, splitIntoSentences } from '../engine/textAnalysis.js';

const BIOLOGY_PAGES = [
  {
    pageNumber: 1,
    text: `Chapter 1: Cell Structure and Function

Photosynthesis is the process by which green plants convert light energy into chemical energy.
Mitochondria are double-membrane organelles that generate most of the cell's supply of adenosine triphosphate.
Ribosomes are molecular machines responsible for protein synthesis inside living cells.
Osmosis refers to the net movement of water molecules across a semipermeable membrane from a region of lower solute concentration to higher solute concentration.
Robert Hooke discovered biological cells in 1665 while examining thin slices of cork.
The primary function of the cell nucleus is to store genetic material and coordinate cellular activities.
It is very important to study.
See Figure 1.2 for more details.`,
  },
  {
    pageNumber: 2,
    text: `Human Anatomy and Physiology

The human body consists of 206 bones in an adult skeleton.
The human heart has 4 chambers that pump oxygenated and deoxygenated blood throughout the body.
Nitrogen accounts for 78% of the Earth's atmosphere by volume.
Alexander Fleming discovered penicillin in 1928 at St. Mary's Hospital.
Marie Curie discovered polonium and radium during her pioneering research on radioactivity.
Louis Pasteur developed the process of pasteurization to eliminate harmful microbes in milk and wine.
The Amazon Rainforest is located in South America and produces a significant fraction of terrestrial oxygen.
The capital of France is Paris.`,
  },
];

describe('Text Analysis & Quality Filtering', () => {
  it('splits sentences cleanly while preserving abbreviations and decimals', () => {
    const text =
      'Dr. Fleming worked at St. Mary Hospital in 1928. Water boils at 100.0 degrees Celsius under standard pressure. It is important.';
    const sentences = splitIntoSentences(text);
    expect(sentences).toHaveLength(3);
    expect(sentences[0]).toContain('Dr. Fleming');
    expect(sentences[1]).toContain('100.0');
  });

  it('rejects unresolved leading pronouns and imperative fragments', () => {
    expect(isQualitySentence('It is very important to study.')).toBe(false);
    expect(isQualitySentence('See Figure 1.2 for more details.')).toBe(false);
    expect(isQualitySentence('Too short.')).toBe(false);
    expect(
      isQualitySentence(
        'Photosynthesis is the process by which green plants convert light energy into chemical energy.'
      )
    ).toBe(true);
  });

  it('extracts definitions, dates, people, places, functions, and quantities', () => {
    const kb = extractKnowledgeBase(BIOLOGY_PAGES);
    expect(kb.facts.definitions.length).toBeGreaterThanOrEqual(3);
    expect(kb.facts.dates.length).toBeGreaterThanOrEqual(2);
    expect(kb.facts.people.length).toBeGreaterThanOrEqual(3);
    expect(kb.facts.places.length).toBeGreaterThanOrEqual(2);
    expect(kb.facts.functions.length).toBeGreaterThanOrEqual(1);
    expect(kb.facts.quantities.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Rule-Based Question Generation Engine', () => {
  it('generates all 5 question types with valid structure and source citations', () => {
    const result = generateQuizFromPages(BIOLOGY_PAGES, {
      questionCount: 20,
      questionTypes: ['mcq', 'fill_blank', 'true_false', 'direct', 'match'],
      difficulty: 'medium',
      pdfName: 'Biology_Notes.pdf',
      seed: 42,
    });

    expect(result.questions.length).toBeGreaterThanOrEqual(8);

    const typesFound = new Set(result.questions.map((q) => q.type));
    expect(typesFound.has('mcq')).toBe(true);
    expect(typesFound.has('fill_blank')).toBe(true);
    expect(typesFound.has('true_false')).toBe(true);
    expect(typesFound.has('direct')).toBe(true);
    expect(typesFound.has('match')).toBe(true);

    for (const q of result.questions) {
      expect(q.question).toBeTruthy();
      expect(q.explanation).toBeTruthy();
      expect(q.sourcePage).toBeGreaterThanOrEqual(1);
      expect(q.sourceExcerpt).toBeTruthy();

      if (q.type === 'mcq') {
        expect(q.options).toHaveLength(4);
        // No duplicate options
        const normalizedOpts = new Set(q.options.map((o) => o.toLowerCase().trim()));
        expect(normalizedOpts.size).toBe(4);
        expect(q.options).toContain(q.correctAnswer);
      }

      if (q.type === 'fill_blank') {
        expect(q.question).toContain('________');
        expect(q.correctAnswer.length).toBeGreaterThanOrEqual(2);
      }

      if (q.type === 'true_false') {
        expect(['True', 'False']).toContain(q.correctAnswer);
        expect(q.options).toEqual(['True', 'False']);
      }

      if (q.type === 'match') {
        expect(q.pairs.length).toBeGreaterThanOrEqual(3);
        expect(q.rightOptions.length).toBe(q.pairs.length);
      }
    }
  });

  it('prevents duplicate and near-identical questions in a single quiz', () => {
    const result = generateQuizFromPages(BIOLOGY_PAGES, {
      questionCount: 15,
      questionTypes: ['mcq', 'direct', 'true_false'],
      seed: 101,
    });

    const signatures = result.questions.map((q) => q.factSignature);
    expect(new Set(signatures).size).toBe(signatures.length);

    const stems = result.questions.map((q) => q.question.toLowerCase());
    expect(new Set(stems).size).toBe(stems.length);
  });

  it('generates fewer questions rather than junk when PDF content is minimal', () => {
    const tinyPages = [
      {
        pageNumber: 1,
        text: 'Photosynthesis is the process by which plants convert sunlight into glucose. Robert Hooke discovered cells in 1665.',
      },
    ];
    const result = generateQuizFromPages(tinyPages, {
      questionCount: 20,
      questionTypes: ['mcq', 'fill_blank', 'true_false'],
      seed: 7,
    });

    expect(result.questions.length).toBeLessThan(20);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('generates fresh question sets when excluding prior signatures', () => {
    const first = generateQuizFromPages(BIOLOGY_PAGES, {
      questionCount: 5,
      questionTypes: ['mcq', 'fill_blank', 'true_false', 'direct'],
      seed: 1,
    });
    const used = first.questions.map((q) => q.factSignature);

    const second = generateQuizFromPages(BIOLOGY_PAGES, {
      questionCount: 5,
      questionTypes: ['mcq', 'fill_blank', 'true_false', 'direct'],
      seed: 2,
      excludeSignatures: used,
    });

    expect(second.questions.length).toBeGreaterThan(0);
    for (const q of second.questions) {
      expect(used).not.toContain(q.factSignature);
    }
  });
});

describe('Grader & Answer Checking', () => {
  it('grades all 5 question types accurately including fuzzy fill-in-blank and direct answers', () => {
    const questions = [
      {
        id: 'q1',
        number: 1,
        type: 'mcq',
        question: 'Who discovered penicillin?',
        options: ['Alexander Fleming', 'Louis Pasteur', 'Marie Curie', 'Robert Hooke'],
        correctAnswer: 'Alexander Fleming',
      },
      {
        id: 'q2',
        number: 2,
        type: 'fill_blank',
        question: 'The human body consists of ________ in an adult skeleton.',
        correctAnswer: '206 bones',
        acceptedAnswers: ['206 bones'],
      },
      {
        id: 'q3',
        number: 3,
        type: 'true_false',
        question: 'Nitrogen accounts for 78% of the Earth atmosphere.',
        correctAnswer: 'True',
      },
      {
        id: 'q4',
        number: 4,
        type: 'direct',
        question: 'What is osmosis?',
        correctAnswer: 'the net movement of water molecules across a semipermeable membrane',
      },
      {
        id: 'q5',
        number: 5,
        type: 'match',
        question: 'Match scientists:',
        pairs: [
          { left: 'Fleming', right: 'Penicillin' },
          { left: 'Curie', right: 'Radium' },
          { left: 'Pasteur', right: 'Pasteurization' },
        ],
        correctAnswer: { Fleming: 'Penicillin', Curie: 'Radium', Pasteur: 'Pasteurization' },
      },
    ];

    const attempt = gradeQuizAttempt(
      questions,
      {
        q1: 'Alexander Fleming',
        q2: '206 bones',
        q3: 'False',
        q4: 'net movement of water molecules through semipermeable membrane',
        q5: { Fleming: 'Penicillin', Curie: 'Radium', Pasteur: 'Pasteurization' },
      },
      95
    );

    expect(attempt.total).toBe(5);
    expect(attempt.correct).toBe(4);
    expect(attempt.incorrect).toBe(1);
    expect(attempt.unattempted).toBe(0);
    expect(attempt.accuracy).toBe(80);
    expect(attempt.timeTakenSeconds).toBe(95);

    const partialMatch = gradeQuestion(questions[4], {
      Fleming: 'Penicillin',
      Curie: 'Pasteurization',
      Pasteur: 'Radium',
    });
    expect(partialMatch.isCorrect).toBe(false);
    expect(partialMatch.correctPairs).toBe(1);
  });
});
