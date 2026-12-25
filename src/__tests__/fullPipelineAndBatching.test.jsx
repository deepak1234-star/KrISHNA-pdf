import 'fake-indexeddb/auto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildFourSectionChunks,
  buildOverlappingPageChunks,
  generateAiQuizFromPages,
} from '../services/aiQuizClient.js';
import {
  getGenerationSession,
  getKnowledgeCache,
  importBackupData,
} from '../services/db.js';
import { extractPdfFromBuffer } from '../services/pdfExtractor.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  path.resolve('node_modules/pdfjs-dist/build/pdf.worker.min.mjs')
).href;

async function buildLargeMultiChapterPdf(numChapters = 14) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  for (let ch = 1; ch <= numChapters; ch++) {
    const page = pdfDoc.addPage([600, 800]);
    const lines = [
      `Chapter ${ch}: Topic Area ${ch} Fundamentals`,
      `Concept ${ch}A defines mechanism M${ch} operating at pressure ${100 + ch * 5} kPa during phase ${ch}.`,
      `Scientist S${ch} published Discovery D${ch} in the year ${1900 + ch * 3} after experiments in Laboratory L${ch}.`,
      `Table Header_${ch} | Value_${ch * 10} | Rate_${ch * 2}%`,
      `Comparison: Method A_${ch} achieves higher thermal yield than Method B_${ch} under dry conditions.`,
    ];
    let y = 740;
    for (const line of lines) {
      page.drawText(line, { x: 45, y, size: 11, font });
      y -= 28;
    }
  }
  const bytes = await pdfDoc.save();
  return bytes.buffer;
}

function makeMockFetchForPages(pages, options = {}) {
  const { failOnceOnBatch = null, capMaxFacts = 999 } = options;
  let globalFactCounter = 0;
  let failedOnce = false;
  const analyzedChunkPages = new Set();

  return {
    analyzedChunkPages,
    mockFetch: async (url, init) => {
      if (!String(url).includes('/api/generate-quiz')) {
        return new Response('Not found', { status: 404 });
      }
      const body = JSON.parse(init.body);

      if (body.action === 'analyze_chunk') {
        const facts = [];
        for (const p of body.pages) {
          analyzedChunkPages.add(p.pageNumber);
          facts.push({
            sectionTitle: `Chapter ${p.pageNumber}`,
            category: 'concept',
            fact: `Verified mechanism M${p.pageNumber} operates at ${100 + p.pageNumber * 5} kPa in Chapter ${p.pageNumber}.`,
            sourcePage: p.pageNumber,
            supportingPassage: p.text.slice(0, 100),
            keywords: [`M${p.pageNumber}`, `Chapter ${p.pageNumber}`],
          });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            model: 'gemini-3.5-flash',
            analyzedPages: body.pages.map((p) => p.pageNumber),
            sections: [
              {
                sectionTitle: `Section Pages ${body.pages[0].pageNumber}-${body.pages[body.pages.length - 1].pageNumber}`,
                startPage: body.pages[0].pageNumber,
                endPage: body.pages[body.pages.length - 1].pageNumber,
                connections: ['Cross-chapter link'],
                keyFacts: facts,
              },
            ],
            facts,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (body.action === 'verify') {
        return new Response(
          JSON.stringify({
            ok: true,
            model: 'gemini-3.5-flash',
            verified: body.questions.map((q) => ({
              ...q,
              verifiedByAI: true,
              verificationNote: 'Verified against source text.',
            })),
            discardedCount: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // action === 'generate_chunk' (iterative batches)
      if (failOnceOnBatch && body.batchNumber === failOnceOnBatch && !failedOnce) {
        failedOnce = true;
        return new Response(
          JSON.stringify({ ok: false, code: 'RATE_LIMIT', message: 'Simulated 429 rate limit' }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const targetCount = body.questionCount || 6;
      const chunkPages = body.pages || pages;
      const produced = [];

      for (let i = 0; i < targetCount; i++) {
        if (globalFactCounter >= capMaxFacts) break;
        globalFactCounter += 1;
        const page = chunkPages[(i + body.batchNumber) % chunkPages.length];
        const qNum = globalFactCounter;
        const typeIdx = qNum % 3;

        if (typeIdx === 0) {
          produced.push({
            pdfId: body.pdfId || 'large_pdf',
            type: 'mcq',
            difficulty: body.difficulty || 'medium',
            question: `Question #${qNum}: What operating pressure is documented in Chapter ${page.pageNumber} for mechanism M${page.pageNumber}?`,
            options: [
              `${100 + page.pageNumber * 5} kPa`,
              `${200 + page.pageNumber * 5} kPa`,
              `${300 + page.pageNumber * 5} kPa`,
              `${400 + page.pageNumber * 5} kPa`,
            ],
            correctAnswer: `${100 + page.pageNumber * 5} kPa`,
            explanation: `Page ${page.pageNumber} documents ${100 + page.pageNumber * 5} kPa for M${page.pageNumber}.`,
            sourcePage: page.pageNumber,
            sourceExcerpt: page.text.slice(0, 90),
            factSignature: `uniq:mcq:${qNum}:p${page.pageNumber}`,
          });
        } else if (typeIdx === 1) {
          produced.push({
            pdfId: body.pdfId || 'large_pdf',
            type: 'true_false',
            difficulty: body.difficulty || 'medium',
            question: `Statement #${qNum}: Scientist S${page.pageNumber} published Discovery D${page.pageNumber} in ${1900 + page.pageNumber * 3} (Case ${qNum}).`,
            options: ['True', 'False'],
            correctAnswer: 'True',
            explanation: `Directly documented in Chapter ${page.pageNumber} on Page ${page.pageNumber}.`,
            sourcePage: page.pageNumber,
            sourceExcerpt: page.text.slice(0, 90),
            factSignature: `uniq:tf:${qNum}:p${page.pageNumber}`,
          });
        } else {
          produced.push({
            pdfId: body.pdfId || 'large_pdf',
            type: 'match',
            difficulty: body.difficulty || 'medium',
            question: `Match Set #${qNum} for Chapter ${page.pageNumber} entities:`,
            pairs: [
              { left: `Mechanism M${page.pageNumber}-${qNum}`, right: `${100 + page.pageNumber * 5} kPa` },
              { left: `Scientist S${page.pageNumber}-${qNum}`, right: `Year ${1900 + page.pageNumber * 3}` },
              { left: `Rate Metric ${qNum}`, right: `${page.pageNumber * 2}%` },
            ],
            rightOptions: [
              `${page.pageNumber * 2}%`,
              `${100 + page.pageNumber * 5} kPa`,
              `Year ${1900 + page.pageNumber * 3}`,
            ],
            correctAnswer: {
              [`Mechanism M${page.pageNumber}-${qNum}`]: `${100 + page.pageNumber * 5} kPa`,
              [`Scientist S${page.pageNumber}-${qNum}`]: `Year ${1900 + page.pageNumber * 3}`,
              [`Rate Metric ${qNum}`]: `${page.pageNumber * 2}%`,
            },
            explanation: `Derived from Chapter ${page.pageNumber} concepts and table metrics.`,
            sourcePage: page.pageNumber,
            sourceExcerpt: page.text.slice(0, 90),
            factSignature: `uniq:match:${qNum}:p${page.pageNumber}`,
          });
        }
      }

      return new Response(
        JSON.stringify({ ok: true, model: 'gemini-3.5-flash', questions: produced }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  };
}

describe('Full Document Coverage, Exact Question Counts (10/20/40/50) & Batch Recovery', () => {
  beforeEach(async () => {
    await importBackupData(
      {
        app: 'QuizForgePDF',
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        data: { pdfs: [], quizzes: [], attempts: [] },
      },
      'replace'
    );
  });

  it('builds overlapping multi-chunk coverage without dropping any readable page even on long PDFs', () => {
    const pages = Array.from({ length: 18 }, (_, i) => ({
      pageNumber: i + 1,
      text: `Chapter ${i + 1} `.repeat(350),
    }));
    const chunks = buildOverlappingPageChunks(pages, 8000);
    expect(chunks.length).toBeGreaterThan(2);

    const coveredPages = new Set(chunks.flat().map((p) => p.pageNumber));
    expect(coveredPages.size).toBe(18);
    // Overlap carries border page across adjacent chunks
    const firstEnd = chunks[0][chunks[0].length - 1].pageNumber;
    const secondStart = chunks[1][0].pageNumber;
    expect(secondStart).toBe(firstEnd);
  });

  it('analyzes all chapters of a real 14-page PDF and generates exact counts of 10, 20, 40, and 50 unique questions', { timeout: 15000 }, async () => {
    const buffer = await buildLargeMultiChapterPdf(14);
    const extracted = await extractPdfFromBuffer(buffer, 'Large_14_Chapters.pdf');

    expect(extracted.pageCount).toBe(14);
    expect(extracted.manifest.totalPages).toBe(14);
    expect(extracted.manifest.processedPagesCount).toBe(14);
    expect(extracted.manifest.coveragePercent).toBe(100);

    const origFetch = globalThis.fetch;
    try {
      for (const requestedCount of [10, 20, 40, 50]) {
        const { mockFetch, analyzedChunkPages } = makeMockFetchForPages(extracted.pages);
        globalThis.fetch = mockFetch;

        const progressEvents = [];
        const res = await generateAiQuizFromPages(
          extracted.pages,
          {
            pdfId: `pdf_exact_${requestedCount}`,
            pdfName: extracted.name,
            totalPdfPages: extracted.pageCount,
            pageStatuses: extracted.pageStatuses,
            questionCount: requestedCount,
            questionTypes: ['mcq', 'match', 'true_false'],
            difficulty: 'hard',
            retryDelayMs: 5,
          },
          (prog) => progressEvents.push(prog)
        );

        // Stage B/D analyzed ALL 14 pages regardless of whether requestedCount was 10 or 50
        expect(analyzedChunkPages.size).toBe(14);
        expect(res.coverageManifest.analyzedPagesCount).toBe(14);
        expect(res.coverageManifest.analysisComplete).toBe(true);

        // Exact requested count reached with zero duplicates and all 3 types represented
        expect(res.questions).toHaveLength(requestedCount);
        expect(res.isPartial).toBe(false);
        expect(new Set(res.questions.map((q) => q.factSignature)).size).toBe(requestedCount);
        expect(res.questions.some((q) => q.type === 'mcq')).toBe(true);
        expect(res.questions.some((q) => q.type === 'true_false')).toBe(true);
        expect(res.questions.some((q) => q.type === 'match')).toBe(true);

        // Real Knowledge Index cached in IndexedDB
        const cache = await getKnowledgeCache(`pdf_exact_${requestedCount}`);
        expect(cache?.facts?.length).toBeGreaterThanOrEqual(14);

        // Progress tracked real requested vs valid vs remaining counts
        const finalProg = progressEvents[progressEvents.length - 1];
        expect(finalProg.requestedCount).toBe(requestedCount);
        expect(finalProg.validCount).toBe(requestedCount);
        expect(finalProg.remainingCount).toBe(0);
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('recovers automatically from mid-generation API failures and supports resuming persisted partial batch sessions', async () => {
    const buffer = await buildLargeMultiChapterPdf(8);
    const extracted = await extractPdfFromBuffer(buffer, 'Recovery_Test.pdf');
    const origFetch = globalThis.fetch;

    try {
      // Transient 429 on Batch #2 retries smoothly and finishes exact 25 questions
      const { mockFetch } = makeMockFetchForPages(extracted.pages, { failOnceOnBatch: 2 });
      globalThis.fetch = mockFetch;

      const recoveredRes = await generateAiQuizFromPages(extracted.pages, {
        pdfId: 'pdf_recover_1',
        totalPdfPages: 8,
        pageStatuses: extracted.pageStatuses,
        questionCount: 25,
        questionTypes: ['mcq', 'match', 'true_false'],
        difficulty: 'medium',
        retryDelayMs: 5,
      });
      expect(recoveredRes.questions).toHaveLength(25);
      expect(recoveredRes.isPartial).toBe(false);

      // Source exhaustion / insufficient distinct questions -> persists partial session without fabricating filler
      const exhausted = makeMockFetchForPages(extracted.pages, { capMaxFacts: 6 });
      globalThis.fetch = exhausted.mockFetch;

      const partialRes = await generateAiQuizFromPages(extracted.pages, {
        pdfId: 'pdf_partial_resume',
        totalPdfPages: 8,
        pageStatuses: extracted.pageStatuses,
        questionCount: 40,
        questionTypes: ['mcq', 'match', 'true_false'],
        difficulty: 'very_hard',
        retryDelayMs: 5,
      });

      expect(partialRes.questions).toHaveLength(6);
      expect(partialRes.isPartial).toBe(true);
      expect(partialRes.shortfallReason).toBeTruthy();

      const savedSession = await getGenerationSession(partialRes.sessionId);
      expect(savedSession).not.toBeNull();
      expect(savedSession.collectedQuestions).toHaveLength(6);

      // Resume persisted session cleanly to finish all 40 without losing the 6 already validated questions
      const unrestricted = makeMockFetchForPages(extracted.pages, { capMaxFacts: 100 });
      globalThis.fetch = unrestricted.mockFetch;

      const resumed = await generateAiQuizFromPages(extracted.pages, {
        pdfId: 'pdf_partial_resume',
        totalPdfPages: 8,
        pageStatuses: extracted.pageStatuses,
        questionCount: 40,
        questionTypes: ['mcq', 'match', 'true_false'],
        difficulty: 'very_hard',
        resumeSession: savedSession,
        retryDelayMs: 5,
      });

      expect(resumed.questions).toHaveLength(40);
      expect(resumed.isPartial).toBe(false);
      // Verify the initial 6 persisted questions are preserved at the front without regeneration loss
      expect(resumed.questions.slice(0, 6).map((q) => q.factSignature)).toEqual(
        partialRes.questions.map((q) => q.factSignature)
      );
      expect(await getGenerationSession(partialRes.sessionId)).toBeUndefined();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('halts immediately on permanent QUOTA_EXHAUSTED_DAILY or BILLING_QUOTA_ERROR without infinite retries while preserving validated batches', async () => {
    const buffer = await buildLargeMultiChapterPdf(4);
    const extracted = await extractPdfFromBuffer(buffer, 'Daily_Quota_Stop.pdf');
    const origFetch = globalThis.fetch;

    try {
      const { mockFetch } = makeMockFetchForPages(extracted.pages);
      let generateCalls = 0;

      globalThis.fetch = async (url, init) => {
        const body = JSON.parse(init.body);
        if (body.action === 'generate_chunk') {
          generateCalls += 1;
          if (generateCalls >= 2) {
            return new Response(
              JSON.stringify({
                ok: false,
                code: 'QUOTA_EXHAUSTED_DAILY',
                retryable: false,
                message: 'Gemini API daily request quota exhausted (20 requests/day limit).',
              }),
              { status: 429, headers: { 'Content-Type': 'application/json' } }
            );
          }
        }
        return mockFetch(url, init);
      };

      const partial = await generateAiQuizFromPages(extracted.pages, {
        pdfId: 'pdf_daily_stop',
        totalPdfPages: 4,
        pageStatuses: extracted.pageStatuses,
        questionCount: 20,
        questionTypes: ['mcq', 'match', 'true_false'],
        difficulty: 'very_hard',
        retryDelayMs: 5,
      });

      // Exactly 1 batch succeeded, Batch #2 stopped immediately on permanent failure (never retried 4x!)
      expect(generateCalls).toBe(2);
      expect(partial.questions.length).toBeGreaterThanOrEqual(5);
      expect(partial.isPartial).toBe(true);
      expect(partial.shortfallReason).toContain('daily request quota exhausted');
      const saved = await getGenerationSession(partial.sessionId);
      expect(saved?.collectedQuestions).toHaveLength(partial.questions.length);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('partitions multi-page PDFs into 4 balanced overlapping sections, blocks duplicate concurrent runs, and resumes only unfinished analysis sections', async () => {
    const pages = Array.from({ length: 12 }, (_, idx) => ({
      pageNumber: idx + 1,
      text: `Section content for page ${idx + 1}. `.repeat(100), // ~2,600 chars/page -> ~31,200 chars
    }));
    const sections = buildFourSectionChunks(pages);
    expect(sections.length).toBeGreaterThanOrEqual(3);
    expect(sections.length).toBeLessThanOrEqual(5);
    const covered = new Set(sections.flat().map((p) => p.pageNumber));
    expect(covered.size).toBe(12);

    const origFetch = globalThis.fetch;
    try {
      const { mockFetch } = makeMockFetchForPages(pages);
      const analyzedChunksHistory = [];
      let failChunk2 = true;

      globalThis.fetch = async (url, init) => {
        const body = JSON.parse(init.body);
        if (body.action === 'analyze_chunk') {
          analyzedChunksHistory.push(body.pages.map((p) => p.pageNumber));
          if (failChunk2 && body.chunkIndex === 2) {
            return new Response(
              JSON.stringify({
                ok: false,
                code: 'QUOTA_EXHAUSTED_DAILY',
                retryable: false,
                message: 'Simulated daily quota failure on section 2.',
              }),
              { status: 429, headers: { 'Content-Type': 'application/json' } }
            );
          }
        }
        return mockFetch(url, init);
      };

      // Concurrent session check on two simultaneous runs with identical PDF & config
      let interruptedSessionId = null;
      const slowFirstRun = generateAiQuizFromPages(pages, {
        pdfId: 'pdf_concurrent_test',
        totalPdfPages: 12,
        questionCount: 10,
        questionTypes: ['mcq'],
        difficulty: 'hard',
        retryDelayMs: 5,
      }).catch((err) => {
        interruptedSessionId = err.sessionId;
        return err;
      });

      await expect(
        generateAiQuizFromPages(pages, {
          pdfId: 'pdf_concurrent_test',
          totalPdfPages: 12,
          questionCount: 10,
          questionTypes: ['mcq'],
          difficulty: 'hard',
          retryDelayMs: 5,
        })
      ).rejects.toThrow(/already running/i);

      const firstOutcome = await slowFirstRun;
      expect(firstOutcome.code).toBe('QUOTA_EXHAUSTED_DAILY');
      expect(interruptedSessionId).toBeTruthy();

      // Resume after clearing fault -> Section 1 (already persisted in knowledge_index) MUST NOT be re-analyzed!
      const callsBeforeResume = analyzedChunksHistory.length;
      expect(callsBeforeResume).toBe(2); // Section 1 ok + Section 2 failed
      failChunk2 = false;

      const resumedSession = await getGenerationSession(interruptedSessionId);
      const finalOut = await generateAiQuizFromPages(pages, {
        pdfId: 'pdf_concurrent_test',
        totalPdfPages: 12,
        questionCount: 10,
        questionTypes: ['mcq'],
        difficulty: 'hard',
        resumeSession: resumedSession,
        retryDelayMs: 5,
      });

      expect(finalOut.questions).toHaveLength(10);
      // Total extra analyze_chunk calls = remaining unfinished sections only (Section 1 was skipped cleanly!)
      const extraAnalyzeCalls = analyzedChunksHistory.slice(callsBeforeResume);
      expect(extraAnalyzeCalls.length).toBe(sections.length - 1);
      expect(extraAnalyzeCalls[0]).not.toEqual(analyzedChunksHistory[0]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
