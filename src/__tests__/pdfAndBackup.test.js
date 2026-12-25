import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import { describe, expect, it } from 'vitest';
import { generateQuizFromPages } from '../engine/questionGenerator.js';
import { validateBackupPayload } from '../services/db.js';
import { extractPdfFromBuffer } from '../services/pdfExtractor.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  path.resolve('node_modules/pdfjs-dist/build/pdf.worker.min.mjs')
).href;

async function createSampleEducationalPdf() {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page1 = pdfDoc.addPage([600, 800]);
  const lines1 = [
    'Modern World History Study Guide',
    '',
    'The Industrial Revolution began in Great Britain during the 18th century.',
    'James Watt improved the steam engine in 1769, transforming manufacturing and transport.',
    'The French Revolution started in 1789 and reshaped European politics.',
    'Democracy refers to a system of government where citizens exercise power by voting.',
    'Feudalism was a medieval social system based on land ownership and mutual obligations.',
    'Capitalism is an economic system characterized by private ownership of production.',
    'The United Nations was founded in 1945 after the end of World War II.',
    'The headquarters of the United Nations is located in New York City.',
  ];

  let y = 740;
  for (const line of lines1) {
    if (line) {
      page1.drawText(line, { x: 50, y, size: 11, font });
    }
    y -= 24;
  }

  const page2 = pdfDoc.addPage([600, 800]);
  const lines2 = [
    'Key Figures and Milestones',
    '',
    'Johannes Gutenberg invented the movable-type printing press around 1440.',
    'Isaac Newton formulated the laws of motion and universal gravitation in 1687.',
    'Charles Darwin proposed the theory of evolution by natural selection in 1859.',
    'Ada Lovelace wrote the first algorithm intended for a computing machine.',
    'The capital of Japan is Tokyo.',
    'The capital of Germany is Berlin.',
    'The capital of Italy is Rome.',
    'The Constitution of India was adopted in 1949 and came into effect in 1950.',
  ];

  y = 740;
  for (const line of lines2) {
    if (line) {
      page2.drawText(line, { x: 50, y, size: 11, font });
    }
    y -= 24;
  }

  const bytes = await pdfDoc.save();
  return bytes.buffer;
}

async function createScannedLikeEmptyPdf() {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([600, 800]);
  // Draw vector rectangle simulating an image-only scanned page with zero text
  page.drawRectangle({ x: 50, y: 100, width: 500, height: 600 });
  const bytes = await pdfDoc.save();
  return bytes.buffer;
}

describe('Real PDF Extraction & End-to-End Quiz Generation', () => {
  it('extracts multi-page educational PDF text and generates quality exam questions', async () => {
    const buffer = await createSampleEducationalPdf();
    const extracted = await extractPdfFromBuffer(buffer, 'World_History.pdf');

    expect(extracted.pageCount).toBe(2);
    expect(extracted.isScanned).toBe(false);
    expect(extracted.wordCount).toBeGreaterThan(100);
    expect(extracted.pages[0].text).toContain('Industrial Revolution');
    expect(extracted.pages[1].text).toContain('Johannes Gutenberg');

    const quizOutput = generateQuizFromPages(extracted.pages, {
      questionCount: 15,
      questionTypes: ['mcq', 'fill_blank', 'true_false', 'direct', 'match'],
      difficulty: 'medium',
      pdfName: extracted.name,
      seed: 2026,
    });

    expect(quizOutput.questions.length).toBeGreaterThanOrEqual(10);

    // Log generated questions so we inspect their wording quality directly in test output
    console.log('\n--- SAMPLE GENERATED QUESTIONS FROM REAL PDF ---');
    for (const q of quizOutput.questions) {
      console.log(`[${q.type}] (${q.difficulty}) Q: ${q.question}`);
      if (q.options) console.log(`   Options: ${q.options.join(' | ')}`);
      console.log(`   Answer: ${typeof q.correctAnswer === 'object' ? JSON.stringify(q.correctAnswer) : q.correctAnswer}`);
    }
  });

  it('detects image-only / scanned PDFs with no extractable text', async () => {
    const buffer = await createScannedLikeEmptyPdf();
    const extracted = await extractPdfFromBuffer(buffer, 'Scanned_Book.pdf');

    expect(extracted.pageCount).toBe(1);
    expect(extracted.isScanned).toBe(true);
    expect(extracted.wordCount).toBe(0);
  });

  it('rejects corrupted or non-PDF buffers with a clear error', async () => {
    const corrupted = new TextEncoder().encode('NOT_A_VALID_PDF_FILE_CONTENT').buffer;
    await expect(extractPdfFromBuffer(corrupted, 'Corrupted.pdf')).rejects.toThrow(
      /Could not read "Corrupted\.pdf"/i
    );
  });

  it('handles PDFs with technical concepts and tabular numbers cleanly', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([600, 800]);
    const rows = [
      'HTTP Status Codes & Network Latency Table',
      'Status 200 OK indicates a successful HTTP response.',
      'Status 429 Too Many Requests indicates the client exceeded the rate limit.',
      'TCP uses a three-way handshake to establish a reliable connection.',
      'DNS translates human-readable domain names into IP addresses.',
    ];
    let y = 740;
    for (const r of rows) {
      page.drawText(r, { x: 40, y, size: 11, font });
      y -= 26;
    }
    const bytes = await pdfDoc.save();
    const extracted = await extractPdfFromBuffer(bytes.buffer, 'Networking_Table.pdf');
    expect(extracted.isScanned).toBe(false);
    expect(extracted.fullText).toContain('429');
    const quiz = generateQuizFromPages(extracted.pages, {
      questionCount: 5,
      questionTypes: ['mcq', 'fill_blank', 'true_false', 'direct'],
      seed: 99,
    });
    expect(quiz.questions.length).toBeGreaterThanOrEqual(2);
  });

  it('validates JSON backup import/export schema', () => {
    const valid = {
      app: 'QuizForgePDF',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      data: {
        pdfs: [{ id: 'p1', name: 'Notes.pdf', pages: [{ pageNumber: 1, text: 'Hello' }] }],
        quizzes: [{ id: 'q1', title: 'Quiz 1', questions: [] }],
        attempts: [{ id: 'a1', quizId: 'q1', total: 5, score: 4 }],
      },
    };
    const parsed = validateBackupPayload(valid);
    expect(parsed.pdfs).toHaveLength(1);
    expect(() => validateBackupPayload({ app: 'OtherApp' })).toThrow();
  });
});
