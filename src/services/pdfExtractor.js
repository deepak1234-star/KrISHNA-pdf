import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions && !import.meta.env?.VITEST) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
}

/**
 * Reconstruct clean lines from PDF.js text content items using baseline Y/X coordinates.
 */
function reconstructPageLines(items) {
  if (!items || items.length === 0) return [];

  const sorted = items
    .filter((item) => typeof item.str === 'string')
    .map((item) => ({
      str: item.str,
      x: item.transform ? item.transform[4] : 0,
      y: item.transform ? item.transform[5] : 0,
      width: item.width || 0,
      height: item.height || (item.transform ? Math.abs(item.transform[0]) : 10) || 10,
      hasEOL: Boolean(item.hasEOL),
    }));

  if (sorted.length === 0) return [];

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
    if (item.hasEOL) {
      lines.push({ y: currentY, height: currentHeight, items: currentLine });
      currentLine = [];
      currentY = item.y;
    }
  }

  if (currentLine.length > 0) {
    lines.push({ y: currentY, height: currentHeight, items: currentLine });
  }

  // Sort items within each line left-to-right and join cleanly
  return lines
    .map((line) => {
      const ordered = [...line.items].sort((a, b) => a.x - b.x);
      let lineText = '';
      let prevEndX = null;

      for (const item of ordered) {
        const chunk = item.str;
        if (!chunk) continue;

        if (prevEndX !== null && lineText.length > 0) {
          const gap = item.x - prevEndX;
          const spaceThreshold = Math.max(1.5, (item.height || 10) * 0.18);
          const needsSpace =
            gap > spaceThreshold &&
            !lineText.endsWith(' ') &&
            !chunk.startsWith(' ') &&
            !/^[,.;:!?)\]]/.test(chunk);
          if (needsSpace) {
            lineText += ' ';
          }
        }

        lineText += chunk;
        prevEndX = item.x + (item.width || chunk.length * 4);
      }

      return {
        y: line.y,
        height: line.height,
        text: lineText.replace(/\s+/g, ' ').trim(),
      };
    })
    .filter((line) => line.text.length > 0);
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
      // Standalone page markers
      if (/^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(line.text)) return false;
      if (/^[-–—]\s*\d+\s*[-–—]$/.test(line.text)) return false;
      return true;
    })
  );
}

/**
 * Join lines into clean paragraphs, fixing hyphenated line-wraps and preserving paragraph/heading breaks.
 */
function linesToParagraphText(lines) {
  if (!lines || lines.length === 0) return '';

  // Estimate typical body line spacing from consecutive lines
  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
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
    // Title-case or ALL-CAPS short line without ending punctuation
    const capitalizedWords = words.filter((w) => /^[A-Z0-9]/.test(w)).length;
    return capitalizedWords / words.length >= 0.65;
  };

  const paragraphs = [];
  let current = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prev = i > 0 ? lines[i - 1] : null;
    const lineGap = prev ? Math.abs(prev.y - line.y) : 0;
    const isLargeGap = prev && lineGap > medianGap * 1.35;
    const isHeadingBreak = prev && isHeadingLike(prev.text, prev.height, line.height);
    const isSentenceBoundaryBreak =
      prev && /[.!?:"']$/.test(prev.text) && /^[A-Z0-9•\-*]/.test(line.text) && prev.text.length < 62;
    const isParagraphBreak = Boolean(isLargeGap || isHeadingBreak || isSentenceBoundaryBreak);

    if (!current) {
      current = line.text;
    } else if (current.endsWith('-') && !current.endsWith(' -') && /^[a-z]/.test(line.text)) {
      // De-hyphenate word split across line break
      current = current.slice(0, -1) + line.text;
    } else if (isParagraphBreak) {
      paragraphs.push(current.trim());
      current = line.text;
    } else {
      current += ' ' + line.text;
    }
  }

  if (current.trim()) {
    paragraphs.push(current.trim());
  }

  return paragraphs
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Extract structured text from a PDF File or ArrayBuffer using PDF.js.
 * Detects scanned/image-only PDFs that lack a text layer.
 */
export async function extractPdfFromBuffer(arrayBuffer, fileName = 'document.pdf', onProgress = null) {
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

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const lines = reconstructPageLines(textContent.items || []);
    rawPageLines.push(lines);

    if (typeof onProgress === 'function') {
      onProgress(pageNum, pageCount);
    }
  }

  const cleanedPageLines = cleanRepeatedHeadersFooters(rawPageLines);
  const pages = cleanedPageLines.map((lines, index) => ({
    pageNumber: index + 1,
    text: linesToParagraphText(lines),
  }));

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

  // Detect scanned/image-only PDFs with no extractable text
  const avgAlphaPerPage = pageCount > 0 ? alphaChars / pageCount : 0;
  const isScanned = alphaChars < 40 || (pageCount >= 2 && avgAlphaPerPage < 15 && wordCount < 25);

  return {
    name: fileName,
    pageCount,
    pages,
    fullText,
    wordCount,
    charCount: fullText.length,
    isScanned,
  };
}

/**
 * Convenience wrapper for browser File objects.
 */
export async function extractPdfFromFile(file, onProgress = null) {
  if (!file) throw new Error('No file provided.');
  const isPdfType =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdfType) {
    throw new Error(`"${file.name}" is not a PDF file. Please upload a .pdf document.`);
  }

  const buffer = await file.arrayBuffer();
  const extracted = await extractPdfFromBuffer(buffer, file.name, onProgress);

  return {
    ...extracted,
    fileSize: file.size,
  };
}
