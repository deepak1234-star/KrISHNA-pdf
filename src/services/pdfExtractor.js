import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions && !import.meta.env?.VITEST) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
}

/**
 * Group PDF.js text items into horizontal baseline lines while preserving cell gaps for table detection.
 */
function groupItemsIntoLines(items) {
  if (!items || items.length === 0) return [];

  const cleanItems = items
    .filter((item) => typeof item.str === 'string' && item.str.trim().length > 0)
    .map((item) => ({
      str: item.str,
      x: item.transform ? item.transform[4] : 0,
      y: item.transform ? item.transform[5] : 0,
      width: item.width || item.str.length * 4.5,
      height: item.height || (item.transform ? Math.abs(item.transform[0]) : 10) || 10,
      hasEOL: Boolean(item.hasEOL),
    }));

  if (cleanItems.length === 0) return [];

  // Sort top-to-bottom (descending PDF y), then left-to-right (ascending x)
  const sorted = [...cleanItems].sort((a, b) => {
    const yDiff = b.y - a.y;
    if (Math.abs(yDiff) > Math.max(3, Math.min(a.height, b.height) * 0.45)) {
      return yDiff;
    }
    return a.x - b.x;
  });

  const lines = [];
  let currentLine = [];
  let currentY = sorted[0].y;
  let currentHeight = sorted[0].height;

  for (const item of sorted) {
    const yTolerance = Math.max(3, Math.min(currentHeight, item.height) * 0.45);
    const sameLine = Math.abs(item.y - currentY) <= yTolerance;

    if (!sameLine && currentLine.length > 0) {
      lines.push({ y: currentY, height: currentHeight, items: currentLine });
      currentLine = [];
      currentY = item.y;
      currentHeight = item.height;
    }
    currentLine.push(item);
  }

  if (currentLine.length > 0) {
    lines.push({ y: currentY, height: currentHeight, items: currentLine });
  }

  return lines.map((line) => {
    const ordered = [...line.items].sort((a, b) => a.x - b.x);
    const segments = [];
    let currentSeg = '';
    let prevEndX = null;

    for (const item of ordered) {
      const chunk = item.str.replace(/\s+/g, ' ');
      if (!chunk.trim()) continue;

      if (prevEndX !== null && currentSeg.length > 0) {
        const gap = item.x - prevEndX;
        const tableColGap = Math.max(22, (item.height || 10) * 2.2);
        const spaceThreshold = Math.max(1.5, (item.height || 10) * 0.18);

        if (gap >= tableColGap) {
          segments.push(currentSeg.trim());
          currentSeg = chunk.trimStart();
        } else if (
          gap > spaceThreshold &&
          !currentSeg.endsWith(' ') &&
          !chunk.startsWith(' ') &&
          !/^[,.;:!?)\]]/.test(chunk)
        ) {
          currentSeg += ' ' + chunk.trimStart();
        } else {
          currentSeg += chunk;
        }
      } else {
        currentSeg = chunk.trimStart();
      }
      prevEndX = item.x + (item.width || chunk.length * 4.5);
    }

    if (currentSeg.trim()) {
      segments.push(currentSeg.trim());
    }

    const minX = ordered[0]?.x ?? 0;
    const last = ordered[ordered.length - 1];
    const maxX = last ? last.x + (last.width || 20) : minX;

    return {
      y: line.y,
      height: line.height,
      minX,
      maxX,
      segments,
      text: segments.join(' ').replace(/\s+/g, ' ').trim(),
    };
  }).filter((l) => l.text.length > 0);
}

/**
 * Detect whether a page uses a two-column layout and reorder items into
 * natural reading order (top headers -> left column -> right column).
 */
function reorderLayoutColumns(items, pageWidth) {
  if (!items || items.length < 10 || !pageWidth || pageWidth <= 0) {
    return items;
  }

  const gutterMin = pageWidth * 0.42;
  const gutterMax = pageWidth * 0.58;
  const midX = pageWidth * 0.5;

  const nonEmpty = items.filter((it) => typeof it.str === 'string' && it.str.trim().length > 0);
  const leftItems = [];
  const rightItems = [];
  const spanningItems = [];

  for (const it of nonEmpty) {
    const x = it.transform ? it.transform[4] : 0;
    const w = it.width || it.str.length * 4.5;
    const endX = x + w;

    if (x < gutterMin && endX > gutterMax) {
      spanningItems.push(it);
    } else if (endX <= gutterMax && x < midX) {
      leftItems.push(it);
    } else if (x >= gutterMin) {
      rightItems.push(it);
    } else {
      spanningItems.push(it);
    }
  }

  // Only apply column reordering when both columns carry significant independent lines
  const leftLines = groupItemsIntoLines(leftItems);
  const rightLines = groupItemsIntoLines(rightItems);
  if (leftLines.length < 4 || rightLines.length < 4) {
    return items;
  }

  // Verify vertical overlap between left and right columns (true side-by-side columns)
  const leftTop = Math.max(...leftLines.map((l) => l.y));
  const leftBottom = Math.min(...leftLines.map((l) => l.y));
  const rightTop = Math.max(...rightLines.map((l) => l.y));
  const rightBottom = Math.min(...rightLines.map((l) => l.y));
  const overlapY = Math.min(leftTop, rightTop) - Math.max(leftBottom, rightBottom);

  if (overlapY < 40) {
    return items;
  }

  const topSpan = [];
  const bottomSpan = [];
  const colTopMax = Math.max(leftTop, rightTop);
  const colBottomMin = Math.min(leftBottom, rightBottom);

  for (const it of spanningItems) {
    const y = it.transform ? it.transform[5] : 0;
    if (y >= colTopMax - 5) topSpan.push(it);
    else if (y <= colBottomMin + 5) bottomSpan.push(it);
    else leftItems.push(it);
  }

  return {
    isMultiColumn: true,
    regions: [
      groupItemsIntoLines(topSpan),
      groupItemsIntoLines(leftItems),
      groupItemsIntoLines(rightItems),
      groupItemsIntoLines(bottomSpan),
    ].filter((r) => r.length > 0),
  };
}

/**
 * Reconstruct lines for a page, handling multi-column regions and table rows.
 */
function reconstructPageLines(items, pageWidth) {
  const layout = reorderLayoutColumns(items, pageWidth);
  if (layout && layout.isMultiColumn) {
    // Flatten regions in reading order with explicit synthetic spacing between columns
    const combined = [];
    for (let rIdx = 0; rIdx < layout.regions.length; rIdx++) {
      const regionLines = layout.regions[rIdx];
      for (let i = 0; i < regionLines.length; i++) {
        combined.push({
          ...regionLines[i],
          forceBreakBefore: rIdx > 0 && i === 0,
        });
      }
    }
    return combined;
  }

  return groupItemsIntoLines(items);
}

/**
 * Remove standalone page numbers and repeated header/footer boilerplate across multi-page PDFs.
 */
function cleanRepeatedHeadersFooters(pagesLines) {
  if (pagesLines.length < 4) return pagesLines;

  const lineFrequency = new Map();
  for (const lines of pagesLines) {
    const edgeLines = new Set();
    if (lines.length > 0) edgeLines.add(lines[0].text);
    if (lines.length > 1) edgeLines.add(lines[1].text);
    if (lines.length > 2) edgeLines.add(lines[lines.length - 1].text);

    for (const text of edgeLines) {
      const normalized = text.replace(/\d+/g, '#').trim();
      if (normalized.length >= 3 && normalized.length <= 90) {
        lineFrequency.set(normalized, (lineFrequency.get(normalized) || 0) + 1);
      }
    }
  }

  const threshold = Math.max(3, Math.ceil(pagesLines.length * 0.45));
  const boilerplate = new Set();
  for (const [norm, count] of lineFrequency.entries()) {
    if (count >= threshold) boilerplate.add(norm);
  }

  return pagesLines.map((lines) =>
    lines.filter((line, idx) => {
      const isEdge = idx <= 1 || idx >= lines.length - 2;
      const norm = line.text.replace(/\d+/g, '#').trim();
      if (isEdge && boilerplate.has(norm)) return false;
      if (/^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(line.text)) return false;
      if (/^[-–—]\s*\d+\s*[-–—]$/.test(line.text)) return false;
      return true;
    })
  );
}

/**
 * Join lines into clean paragraphs, preserving tables (Col1 | Col2), headings, and de-hyphenation.
 */
function linesToStructuredText(lines) {
  if (!lines || lines.length === 0) return '';

  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].forceBreakBefore) continue;
    const g = Math.abs(lines[i - 1].y - lines[i].y);
    if (g > 0) gaps.push(g);
  }
  gaps.sort((a, b) => a - b);
  const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 16;

  const isHeadingLike = (text, height, nextHeight) => {
    if (!text) return false;
    if (height && nextHeight && height > nextHeight * 1.12) return true;
    if (/[.!?,;:\-–—]$/.test(text)) return false;
    const words = text.split(/\s+/);
    if (words.length > 9 || text.length > 75) return false;
    const capitalizedWords = words.filter((w) => /^[A-Z0-9]/.test(w)).length;
    return capitalizedWords / words.length >= 0.65;
  };

  // Mark consecutive multi-segment lines as table rows
  const isTableRow = lines.map((line, idx) => {
    if ((line.segments?.length || 0) < 2) return false;
    const prevMulti = idx > 0 && (lines[idx - 1].segments?.length || 0) >= 2;
    const nextMulti = idx < lines.length - 1 && (lines[idx + 1].segments?.length || 0) >= 2;
    return prevMulti || nextMulti;
  });

  const blocks = [];
  let current = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isTableRow[i]) {
      if (current.trim()) {
        blocks.push(current.trim());
        current = '';
      }
      blocks.push(line.segments.join(' | '));
      continue;
    }

    const prev = i > 0 && !isTableRow[i - 1] ? lines[i - 1] : null;
    const lineGap = prev ? Math.abs(prev.y - line.y) : 0;
    const isLargeGap = prev && lineGap > medianGap * 1.35;
    const isHeadingBreak = prev && isHeadingLike(prev.text, prev.height, line.height);
    const isSentenceBoundaryBreak =
      prev && /[.!?:"']$/.test(prev.text) && /^[A-Z0-9•\-*]/.test(line.text) && prev.text.length < 62;
    const isParagraphBreak = Boolean(
      line.forceBreakBefore || isLargeGap || isHeadingBreak || isSentenceBoundaryBreak
    );

    if (!current) {
      current = line.text;
    } else if (current.endsWith('-') && !current.endsWith(' -') && /^[a-z]/.test(line.text)) {
      current = current.slice(0, -1) + line.text;
    } else if (isParagraphBreak) {
      blocks.push(current.trim());
      current = line.text;
    } else {
      current += ' ' + line.text;
    }
  }

  if (current.trim()) {
    blocks.push(current.trim());
  }

  return blocks
    .map((b) => b.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

async function renderPdfPageToDataUrl(page, scale = 2.0) {
  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering is unavailable in this environment.');
  }
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not obtain 2D canvas context for page rendering.');
  }
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL('image/png');
}

async function runTesseractOcr(imageDataUrl) {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  try {
    const result = await worker.recognize(imageDataUrl);
    return (result?.data?.text || '').replace(/\r\n/g, '\n').trim();
  } finally {
    await worker.terminate();
  }
}

/**
 * Send a rendered page PNG to the server-side Gemini Vision endpoint for visual/table/diagram extraction.
 */
export async function extractPageWithGeminiVision(imageDataUrl, pageNumber) {
  const base64 = imageDataUrl.includes(',') ? imageDataUrl.split(',')[1] : imageDataUrl;
  const res = await fetch('/api/extract-visual', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pageNumber,
      imageBase64: base64,
      mimeType: 'image/png',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    throw new Error(data?.message || `Gemini Vision extraction failed (HTTP ${res.status}).`);
  }
  return (data.text || '').trim();
}

/**
 * Multi-method PDF extraction:
 * 1. PDF.js layout-aware native text extraction (columns, headings, tables).
 * 2. Tesseract.js OCR fallback per scanned/image-only page.
 * 3. Optional Gemini Vision extraction for scanned/visual/table pages.
 * Preserves per-page statuses so failures or OCR pages are never silently ignored.
 */
export async function extractPdfFromBuffer(
  arrayBuffer,
  fileName = 'document.pdf',
  onProgress = null,
  options = {}
) {
  const {
    enableOcr = true,
    useGeminiVision = false,
    ocrRunner = null,
    visionRunner = null,
  } = options;

  let pdfDoc;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      useSystemFonts: true,
      disableFontFace: true,
    });
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    if (err?.name === 'PasswordException') {
      throw new Error(
        'This PDF is password-protected. Please unlock or remove the password before uploading.'
      );
    }
    throw new Error(
      `Could not read "${fileName}". Make sure it is a valid, uncorrupted PDF file. (${err?.message || 'Unknown error'})`
    );
  }

  const pageCount = pdfDoc.numPages;
  const rawPageLines = [];
  const pdfPages = [];

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    pdfPages.push(page);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();
    const lines = reconstructPageLines(textContent.items || [], viewport.width);
    rawPageLines.push(lines);

    if (typeof onProgress === 'function') {
      onProgress({
        phase: 'native',
        currentPage: pageNum,
        totalPages: pageCount,
        message: `Extracting text from page ${pageNum} of ${pageCount}...`,
      });
    }
  }

  const cleanedPageLines = cleanRepeatedHeadersFooters(rawPageLines);
  const pages = [];
  const pageStatuses = [];
  const visualPageImages = {};

  for (let idx = 0; idx < pageCount; idx++) {
    const pageNumber = idx + 1;
    let text = linesToStructuredText(cleanedPageLines[idx]);
    let alphaCount = (text.match(/[a-zA-Z]/g) || []).length;

    if (alphaCount >= 35) {
      const words = text.split(/\s+/).filter(Boolean);
      pages.push({ pageNumber, text, method: 'native' });
      pageStatuses.push({
        pageNumber,
        method: 'native',
        status: 'ok',
        wordCount: words.length,
        charCount: text.length,
        message: 'Native selectable text extracted cleanly.',
      });
      continue;
    }

    // Scanned or image-heavy page: avoid re-processing native pages, handle low-text page
    let recovered = false;
    let pageImageUrl = null;

    if (enableOcr || useGeminiVision) {
      try {
        pageImageUrl = await renderPdfPageToDataUrl(pdfPages[idx], 2.0);
      } catch (renderErr) {
        if (!ocrRunner && !visionRunner) {
          pageStatuses.push({
            pageNumber,
            method: 'failed',
            status: 'needs_review',
            wordCount: 0,
            charCount: 0,
            message: `Scanned/image page could not be rendered for OCR (${renderErr.message}).`,
          });
          pages.push({ pageNumber, text: '', method: 'failed' });
          continue;
        }
      }
    }

    // Optional Gemini Vision extraction for scanned/visual pages
    if (useGeminiVision && (pageImageUrl || visionRunner)) {
      if (typeof onProgress === 'function') {
        onProgress({
          phase: 'vision',
          currentPage: pageNumber,
          totalPages: pageCount,
          message: `Analyzing scanned/visual page ${pageNumber} of ${pageCount} with Gemini Vision...`,
        });
      }
      try {
        const visionText = visionRunner
          ? await visionRunner(pageImageUrl, pageNumber)
          : await extractPageWithGeminiVision(pageImageUrl, pageNumber);
        const vAlpha = (visionText.match(/[a-zA-Z]/g) || []).length;
        if (vAlpha >= 20) {
          text = visionText;
          const words = text.split(/\s+/).filter(Boolean);
          pages.push({ pageNumber, text, method: 'gemini_vision' });
          pageStatuses.push({
            pageNumber,
            method: 'gemini_vision',
            status: 'vision_completed',
            wordCount: words.length,
            charCount: text.length,
            message: 'Extracted visual/table/scanned content using Gemini Vision.',
          });
          recovered = true;
        }
      } catch {
        // Fall through to Tesseract OCR if Gemini Vision failed
      }
    }

    // Tesseract.js OCR fallback
    if (!recovered && enableOcr && (pageImageUrl || ocrRunner)) {
      if (typeof onProgress === 'function') {
        onProgress({
          phase: 'ocr',
          currentPage: pageNumber,
          totalPages: pageCount,
          message: `Running Tesseract OCR on scanned page ${pageNumber} of ${pageCount}...`,
        });
      }
      try {
        const ocrText = ocrRunner
          ? await ocrRunner(pageImageUrl, pageNumber)
          : await runTesseractOcr(pageImageUrl);
        const oAlpha = (ocrText.match(/[a-zA-Z]/g) || []).length;
        if (oAlpha >= 20) {
          text = ocrText;
          const words = text.split(/\s+/).filter(Boolean);
          pages.push({ pageNumber, text, method: 'ocr' });
          pageStatuses.push({
            pageNumber,
            method: 'ocr',
            status: 'ocr_completed',
            wordCount: words.length,
            charCount: text.length,
            message: 'Scanned page text recovered via Tesseract.js OCR.',
          });
          recovered = true;
        }
      } catch (ocrErr) {
        if (pageImageUrl) visualPageImages[pageNumber] = pageImageUrl;
        pages.push({ pageNumber, text: '', method: 'failed' });
        pageStatuses.push({
          pageNumber,
          method: 'failed',
          status: 'failed',
          wordCount: 0,
          charCount: 0,
          message: `OCR failed on page ${pageNumber}: ${ocrErr?.message || 'Unknown error'}. Manual review required.`,
        });
        continue;
      }
    }

    if (!recovered) {
      if (pageImageUrl) visualPageImages[pageNumber] = pageImageUrl;
      pages.push({ pageNumber, text: text || '', method: 'failed' });
      pageStatuses.push({
        pageNumber,
        method: 'failed',
        status: 'needs_review',
        wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0,
        charCount: text.length,
        message:
          'No readable text recovered. This page may be blank, low-resolution, or diagram-only and requires OCR or manual review.',
      });
    }
  }

  const fullText = pages
    .map((p) => p.text)
    .filter(Boolean)
    .join('\n\n');

  const alphaChars = (fullText.match(/[a-zA-Z]/g) || []).length;
  const words = fullText
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  const wordCount = fullText.trim() ? words.length : 0;

  const processedPagesCount = pageStatuses.filter(
    (s) => s.status === 'ok' || s.status === 'ocr_completed' || s.status === 'vision_completed'
  ).length;
  const failedPagesCount = pageStatuses.length - processedPagesCount;

  const isScanned = processedPagesCount === 0 && alphaChars < 35;

  return {
    name: fileName,
    pageCount,
    pages,
    pageStatuses,
    processedPagesCount,
    failedPagesCount,
    visualPageImages,
    fullText,
    wordCount,
    charCount: fullText.length,
    isScanned,
  };
}

/**
 * Convenience wrapper for browser File objects.
 */
export async function extractPdfFromFile(file, onProgress = null, options = {}) {
  if (!file) throw new Error('No file provided.');
  const isPdfType =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdfType) {
    throw new Error(`"${file.name}" is not a PDF file. Please upload a .pdf document.`);
  }

  const buffer = await file.arrayBuffer();
  const extracted = await extractPdfFromBuffer(buffer, file.name, onProgress, options);

  return {
    ...extracted,
    fileSize: file.size,
  };
}
