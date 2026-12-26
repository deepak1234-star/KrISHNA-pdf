import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  ScanText,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { formatBytes, formatDate } from '../utils/formatters.js';

const METHOD_BADGE = {
  native: { label: 'Native Text', classes: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  ocr: { label: 'Tesseract OCR', classes: 'bg-sky-50 text-sky-700 border-sky-200' },
  ai_vision: { label: 'AI Vision', classes: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  gemini_vision: { label: 'AI Vision', classes: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  failed: { label: 'Needs Review', classes: 'bg-amber-50 text-amber-800 border-amber-200' },
};

export default function PdfLibraryView({
  pdfs,
  onUploadPdf,
  onDeletePdf,
  onGenerateFromPdf,
  extractingState,
  uploadError,
  clearUploadError,
  aiConfigured = false,
}) {
  const fileInputRef = useRef(null);
  const [dragActive, setDragActive] = useState(false);
  const [enableOcr, setEnableOcr] = useState(true);
  const [useAiVision, setUseAiVision] = useState(false);
  const [previewPdf, setPreviewPdf] = useState(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');

  const handleFiles = async (fileList) => {
    if (!fileList || fileList.length === 0) return;
    clearUploadError();
    for (const file of Array.from(fileList)) {
      await onUploadPdf(file, { enableOcr, useAiVision });
    }
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    await handleFiles(e.dataTransfer.files);
  };

  const openPreview = (pdf) => {
    setPreviewPdf(pdf);
    setPreviewPage(1);
    setSearchQuery('');
  };

  const currentPageObj =
    previewPdf?.pages?.find((p) => p.pageNumber === previewPage) || previewPdf?.pages?.[0];
  const currentPageStatus = previewPdf?.pageStatuses?.find(
    (s) => s.pageNumber === (currentPageObj?.pageNumber || previewPage)
  );
  const filteredPages = previewPdf?.pages?.filter((p) =>
    searchQuery.trim()
      ? p.text.toLowerCase().includes(searchQuery.trim().toLowerCase())
      : true
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold text-slate-900">PDF Library</h1>
          <p className="text-sm text-slate-600">
            Layout-aware PDF.js extraction, automatic Tesseract.js OCR for scanned pages, and optional Groq AI Vision for visual tables &amp; diagrams.
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={extractingState.active}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          <Upload className="h-4 w-4" />
          Upload PDF
        </button>
      </div>

      {/* Extraction Options */}
      <div className="flex flex-wrap items-center gap-5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700">
        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={enableOcr}
            onChange={(e) => setEnableOcr(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-indigo-600"
          />
          <ScanText className="h-4 w-4 text-sky-600" />
          <span>Run Tesseract.js OCR automatically on scanned pages</span>
        </label>

        <label className="flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={useAiVision}
            disabled={!aiConfigured}
            onChange={(e) => setUseAiVision(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-indigo-600 disabled:opacity-50"
          />
          <Sparkles className="h-4 w-4 text-indigo-600" />
          <span>
            Use Groq Vision on low-text/visual pages {!aiConfigured && '(Server Key Needed)'}
          </span>
        </label>
      </div>

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        onClick={() => !extractingState.active && fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
        }}
        className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
          dragActive
            ? 'border-indigo-500 bg-indigo-50/70'
            : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/70'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          multiple
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />

        {extractingState.active ? (
          <div className="mx-auto max-w-md space-y-3">
            <div className="text-sm font-semibold text-indigo-700">
              {extractingState.message || `Processing "${extractingState.fileName}"...`}
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-indigo-600 transition-all"
                style={{
                  width: `${
                    extractingState.totalPages > 0
                      ? Math.round((extractingState.currentPage / extractingState.totalPages) * 100)
                      : 20
                  }%`,
                }}
              />
            </div>
            <div className="text-xs text-slate-500">
              Page {extractingState.currentPage} of {extractingState.totalPages || '?'}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-lg">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
              <Upload className="h-6 w-6" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-900">
              Drop PDF study materials here, or click to browse
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Supports native text, multi-column layouts, tables, scanned pages (OCR), and mixed PDFs.
            </p>
          </div>
        )}
      </div>

      {/* Clear Error / Extraction Warning Banner */}
      {uploadError && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div className="flex-1">
            <div className="font-semibold">{uploadError.title || 'PDF Processing Notice'}</div>
            <p className="mt-1 text-xs leading-relaxed text-amber-800">{uploadError.message}</p>
          </div>
          <button
            type="button"
            onClick={clearUploadError}
            className="rounded p-1 text-amber-700 hover:bg-amber-100"
            aria-label="Dismiss error"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Saved PDFs List */}
      {pdfs.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <FileText className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">Your PDF Library is empty</h2>
          <p className="mt-1 text-sm text-slate-500">
            Upload a PDF above to extract its text and generate Groq AI quizzes.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {pdfs.map((pdf) => {
            const statuses = pdf.pageStatuses || [];
            const ocrCount = statuses.filter((s) => s.method === 'ocr').length;
            const visionCount = statuses.filter(
              (s) => s.method === 'ai_vision' || s.method === 'gemini_vision'
            ).length;
            const failedCount =
              pdf.failedPagesCount ?? statuses.filter((s) => s.method === 'failed').length;
            const okCount = pdf.processedPagesCount ?? Math.max(0, pdf.pageCount - failedCount);

            return (
              <div
                key={pdf.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-2xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                        <FileText className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-slate-900" title={pdf.name}>
                          {pdf.name}
                        </h3>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {pdf.pageCount} page(s) • {pdf.wordCount.toLocaleString()} words •{' '}
                          {formatBytes(pdf.fileSize)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Page Extraction Status Badges */}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" />
                      {okCount}/{pdf.pageCount} page(s) extracted
                    </span>
                    {ocrCount > 0 && (
                      <span className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
                        {ocrCount} OCR page(s)
                      </span>
                    )}
                    {visionCount > 0 && (
                      <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                        {visionCount} AI Vision page(s)
                      </span>
                    )}
                    {failedCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        <AlertTriangle className="h-3 w-3" />
                        {failedCount} page(s) need OCR/review
                      </span>
                    )}
                  </div>

                  <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-slate-600">
                    {pdf.fullText.slice(0, 220)}
                    {pdf.fullText.length > 220 ? '…' : ''}
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <span className="text-[11px] text-slate-400">Added {formatDate(pdf.uploadedAt)}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openPreview(pdf)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview Text
                    </button>
                    <button
                      type="button"
                      onClick={() => onGenerateFromPdf(pdf.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Generate Quiz
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePdf(pdf.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title="Delete PDF"
                      aria-label={`Delete ${pdf.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Extracted Text Preview Modal */}
      {previewPdf && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-slate-900">{previewPdf.name}</h2>
                <p className="text-xs text-slate-500">
                  Extracted Text Preview • {previewPdf.pageCount} page(s) •{' '}
                  {previewPdf.wordCount.toLocaleString()} words
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPdf(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close text preview"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-5 py-2.5">
              <div className="relative min-w-[180px] flex-1">
                <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search extracted text..."
                  className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              {!searchQuery.trim() && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={previewPage <= 1}
                    onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="text-xs font-medium text-slate-700">
                    Page {previewPage} / {previewPdf.pageCount}
                  </span>
                  <button
                    type="button"
                    disabled={previewPage >= previewPdf.pageCount}
                    onClick={() => setPreviewPage((p) => Math.min(previewPdf.pageCount, p + 1))}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {!searchQuery.trim() && currentPageStatus && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-2 text-xs">
                <span
                  className={`rounded-md border px-2 py-0.5 font-semibold ${
                    (METHOD_BADGE[currentPageStatus.method] || METHOD_BADGE.native).classes
                  }`}
                >
                  {(METHOD_BADGE[currentPageStatus.method] || METHOD_BADGE.native).label}
                </span>
                <span className="text-slate-600">{currentPageStatus.message}</span>
              </div>
            )}

            <div className="custom-scrollbar flex-1 overflow-y-auto p-5">
              {searchQuery.trim() ? (
                filteredPages && filteredPages.length > 0 ? (
                  <div className="space-y-4">
                    {filteredPages.map((p) => (
                      <div key={p.pageNumber} className="rounded-lg border border-slate-200 p-4">
                        <div className="mb-2 text-xs font-semibold text-indigo-600">
                          Page {p.pageNumber}
                        </div>
                        <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap text-slate-700">
                          {p.text}
                        </pre>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-center text-sm text-slate-500">
                    No pages match &quot;{searchQuery}&quot;.
                  </p>
                )
              ) : (
                <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap text-slate-700">
                  {currentPageObj?.text || '(No extractable text on this page — requires OCR or manual review)'}
                </pre>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setPreviewPdf(null)}
                className="rounded-lg border border-slate-300 px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = previewPdf.id;
                  setPreviewPdf(null);
                  onGenerateFromPdf(id);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Generate Quiz from This PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
