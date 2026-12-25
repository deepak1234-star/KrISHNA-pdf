import {
  BarChart3,
  BookOpen,
  FileText,
  FolderOpen,
  History,
  LayoutDashboard,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'library', label: 'PDF Library', icon: FolderOpen },
  { id: 'generator', label: 'Quiz Generator', icon: Sparkles },
  { id: 'quizzes', label: 'My Quizzes', icon: BookOpen },
  { id: 'history', label: 'Quiz History', icon: History },
  { id: 'analytics', label: 'Results & Performance', icon: BarChart3 },
];

export default function Sidebar({ activeView, onNavigate, mobileOpen, onCloseMobile, counts }) {
  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-slate-900">QuizForge PDF</div>
              <div className="text-[11px] font-medium text-slate-500">Rule-Based Exam Builder</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            const badge =
              item.id === 'library'
                ? counts.pdfs
                : item.id === 'quizzes'
                ? counts.quizzes
                : item.id === 'history'
                ? counts.attempts
                : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className={`h-4 w-4 ${isActive ? 'text-indigo-600' : 'text-slate-400'}`} />
                  {item.label}
                </span>
                {badge !== null && badge > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      isActive ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4">
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-indigo-900">
              <ShieldCheck className="h-4 w-4 shrink-0 text-indigo-600" />
              Gemini AI + Local Fallback
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-indigo-800">
              Server-side Gemini API keeps keys private, with offline rule-based generation &amp; IndexedDB built in.
            </p>
          </div>
        </div>
      </aside>
    </>
  );
}
