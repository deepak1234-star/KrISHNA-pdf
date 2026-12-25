import { describe, expect, it } from 'vitest';
import { gradeQuestion, gradeQuizAttempt } from '../engine/grader.js';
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

describe('Grader & Answer Checking', () => {
  it('grades active question types (mcq, true_false, match) and preserves pdfId traceability', () => {
    const questions = [
      {
        id: 'q1',
        number: 1,
        pdfId: 'pdf_bio_1',
        type: 'mcq',
        question: 'Who discovered penicillin at St. Mary Hospital in 1928?',
        options: ['Alexander Fleming', 'Louis Pasteur', 'Marie Curie', 'Robert Hooke'],
        correctAnswer: 'Alexander Fleming',
        sourcePage: 2,
      },
      {
        id: 'q2',
        number: 2,
        pdfId: 'pdf_bio_1',
        type: 'true_false',
        question: 'Nitrogen accounts for 78% of the Earth atmosphere by volume.',
        options: ['True', 'False'],
        correctAnswer: 'True',
        sourcePage: 2,
      },
      {
        id: 'q3',
        number: 3,
        pdfId: 'pdf_bio_1',
        type: 'match',
        question: 'Match the scientists with their discoveries or breakthroughs:',
        pairs: [
          { left: 'Fleming', right: 'Penicillin' },
          { left: 'Curie', right: 'Polonium and radium' },
          { left: 'Pasteur', right: 'Pasteurization' },
        ],
        correctAnswer: {
          Fleming: 'Penicillin',
          Curie: 'Polonium and radium',
          Pasteur: 'Pasteurization',
        },
        sourcePage: 2,
      },
      {
        id: 'q4',
        number: 4,
        pdfId: 'pdf_bio_1',
        type: 'mcq',
        difficulty: 'very_hard',
        question:
          'Consider the following statements:\n1. Mitochondria synthesize ATP.\n2. Ribosomes synthesize proteins.\nWhich of the above is/are correct?',
        options: ['1 only', '2 only', 'Both 1 and 2', 'Neither 1 nor 2'],
        correctAnswer: 'Both 1 and 2',
        sourcePage: 1,
      },
    ];

    const attempt = gradeQuizAttempt(
      questions,
      {
        q1: 'Alexander Fleming',
        q2: 'False',
        q3: {
          Fleming: 'Penicillin',
          Curie: 'Polonium and radium',
          Pasteur: 'Pasteurization',
        },
        q4: 'Both 1 and 2',
      },
      95
    );

    expect(attempt.total).toBe(4);
    expect(attempt.correct).toBe(3);
    expect(attempt.incorrect).toBe(1);
    expect(attempt.unattempted).toBe(0);
    expect(attempt.accuracy).toBe(75);
    expect(attempt.timeTakenSeconds).toBe(95);
    expect(attempt.questionResults[0].pdfId).toBe('pdf_bio_1');

    const partialMatch = gradeQuestion(questions[2], {
      Fleming: 'Penicillin',
      Curie: 'Pasteurization',
      Pasteur: 'Polonium and radium',
    });
    expect(partialMatch.isCorrect).toBe(false);
    expect(partialMatch.correctPairs).toBe(1);
  });

  it('retains backward-compatible grading for legacy historical attempts', () => {
    expect(
      gradeQuestion(
        {
          type: 'fill_blank',
          correctAnswer: '206 bones',
          acceptedAnswers: ['206 bones'],
        },
        '206 bones'
      ).isCorrect
    ).toBe(true);

    expect(
      gradeQuestion(
        {
          type: 'direct',
          correctAnswer: 'the net movement of water molecules across a semipermeable membrane',
        },
        'net movement of water molecules through semipermeable membrane'
      ).isCorrect
    ).toBe(true);
  });
});
