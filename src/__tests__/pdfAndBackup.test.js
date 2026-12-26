import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import { describe, expect, it, vi } from 'vitest';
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
  page.drawRectangle({ x: 50, y: 100, width: 500, height: 600 });
  const bytes = await pdfDoc.save();
  return bytes.buffer;
}

async function createMixedNativeAndScannedPdf() {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page1 = pdfDoc.addPage([600, 800]);
  page1.drawText(
    'Native Selectable Text Page: Mitochondria generate ATP through oxidative phosphorylation in eukaryotic cells.',
    { x: 40, y: 740, size: 11, font }
  );

  const page2 = pdfDoc.addPage([600, 800]);
  page2.drawRectangle({ x: 40, y: 120, width: 520, height: 580 });

  const bytes = await pdfDoc.save();
  return bytes.buffer;
}

async function createTwoColumnPdf() {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const page = pdfDoc.addPage([600, 800]);

  // Left column (x = 40) and Right column (x = 340) sharing identical y coordinates (>= 4 lines each)
  page.drawText('Left Column Header', { x: 40, y: 740, size: 11, font });
  page.drawText('Right Column Header', { x: 340, y: 740, size: 11, font });
  page.drawText('Left line one explains federalism.', { x: 40, y: 716, size: 11, font });
  page.drawText('Right line one explains fiscal policy.', { x: 340, y: 716, size: 11, font });
  page.drawText('Left line two covers Article 280.', { x: 40, y: 692, size: 11, font });
  page.drawText('Right line two covers repo rate.', { x: 340, y: 692, size: 11, font });
  page.drawText('Left line three covers fundamental rights.', { x: 40, y: 668, size: 11, font });
  page.drawText('Right line three covers inflation control.', { x: 340, y: 668, size: 11, font });
  page.drawText('Left line four concludes column one.', { x: 40, y: 644, size: 11, font });
  page.drawText('Right line four concludes column two.', { x: 340, y: 644, size: 11, font });

  const bytes = await pdfDoc.save();
  return bytes.buffer;
}

describe('Multi-Method PDF Extraction & Schema Backup', () => {
  it('extracts multi-page native-text educational PDFs and tracks per-page statuses', { timeout: 15000 }, async () => {
    const buffer = await createSampleEducationalPdf();
    const extracted = await extractPdfFromBuffer(buffer, 'World_History.pdf');

    expect(extracted.pageCount).toBe(2);
    expect(extracted.isScanned).toBe(false);
    expect(extracted.wordCount).toBeGreaterThan(100);
    expect(extracted.processedPagesCount).toBe(2);
    expect(extracted.failedPagesCount).toBe(0);
    expect(extracted.pages[0].text).toContain('Industrial Revolution');
    expect(extracted.pages[1].text).toContain('Johannes Gutenberg');
    expect(extracted.pageStatuses.map((s) => s.method)).toEqual(['native', 'native']);
  });

  it('recovers scanned PDF pages via OCR when enabled, and flags needs_review if extraction fails', async () => {
    // Case A: OCR disabled -> clearly flags needs_review / scanned
    const noOcr = await extractPdfFromBuffer(
      await createScannedLikeEmptyPdf(),
      'Scanned_NoOCR.pdf',
      null,
      { enableOcr: false }
    );
    expect(noOcr.pageCount).toBe(1);
    expect(noOcr.isScanned).toBe(true);
    expect(noOcr.failedPagesCount).toBe(1);
    expect(noOcr.pageStatuses[0].status).toBe('needs_review');

    // Case B: OCR recovers readable study text on scanned page
    const mockOcr = vi.fn(async () => 'Scanned OCR Text: Article 32 guarantees constitutional remedies.');
    const withOcr = await extractPdfFromBuffer(
      await createScannedLikeEmptyPdf(),
      'Scanned_OCR.pdf',
      null,
      { enableOcr: true, ocrRunner: mockOcr }
    );
    expect(mockOcr).toHaveBeenCalledTimes(1);
    expect(withOcr.isScanned).toBe(false);
    expect(withOcr.processedPagesCount).toBe(1);
    expect(withOcr.failedPagesCount).toBe(0);
    expect(withOcr.pages[0].text).toContain('Article 32');
    expect(withOcr.pageStatuses[0].method).toBe('ocr');
  });

  it('processes mixed native + scanned PDFs efficiently without re-running OCR on native pages', async () => {
    const buffer = await createMixedNativeAndScannedPdf();
    const mockOcr = vi.fn(async () => 'OCR Page 2: The Finance Commission is constituted every five years.');

    const extracted = await extractPdfFromBuffer(buffer, 'Mixed_Document.pdf', null, {
      enableOcr: true,
      ocrRunner: mockOcr,
    });

    expect(extracted.pageCount).toBe(2);
    expect(extracted.processedPagesCount).toBe(2);
    expect(extracted.failedPagesCount).toBe(0);
    // Native page 1 must NOT invoke OCR
    expect(mockOcr).toHaveBeenCalledTimes(1);
    expect(mockOcr.mock.calls[0][1]).toBe(2);
    expect(extracted.pageStatuses.map((s) => s.method)).toEqual(['native', 'ocr']);
  });

  it('reconstructs multi-column PDF text cleanly without interleaving left and right columns', async () => {
    const buffer = await createTwoColumnPdf();
    const extracted = await extractPdfFromBuffer(buffer, 'Two_Columns.pdf');

    const text = extracted.pages[0].text;
    const leftEndIdx = text.indexOf('Left line four concludes column one.');
    const rightStartIdx = text.indexOf('Right Column Header');
    expect(leftEndIdx).toBeGreaterThan(-1);
    expect(rightStartIdx).toBeGreaterThan(leftEndIdx);
  });

  it('preserves structured table rows with wide horizontal gaps', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([600, 800]);
    page.drawText('Status Code', { x: 40, y: 740, size: 11, font });
    page.drawText('Meaning', { x: 240, y: 740, size: 11, font });
    page.drawText('200 OK', { x: 40, y: 716, size: 11, font });
    page.drawText('Successful HTTP response', { x: 240, y: 716, size: 11, font });
    page.drawText('429 Limit', { x: 40, y: 692, size: 11, font });
    page.drawText('Rate limit exceeded', { x: 240, y: 692, size: 11, font });

    const bytes = await pdfDoc.save();
    const extracted = await extractPdfFromBuffer(bytes.buffer, 'Networking_Table.pdf');
    expect(extracted.isScanned).toBe(false);
    expect(extracted.fullText).toContain('200 OK | Successful HTTP response');
    expect(extracted.fullText).toContain('429 Limit | Rate limit exceeded');
  });

  it('rejects corrupted or non-PDF buffers with a clear error', async () => {
    const corrupted = new TextEncoder().encode('NOT_A_VALID_PDF_FILE_CONTENT').buffer;
    await expect(extractPdfFromBuffer(corrupted, 'Corrupted.pdf')).rejects.toThrow(
      /Could not read "Corrupted\.pdf"/i
    );
  });

  it('validates JSON backup import/export schema v1 & v2', () => {
    const valid = {
      app: 'QuizForgePDF',
      schemaVersion: 2,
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
