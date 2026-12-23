import { Plus } from 'lucide-react';

export type WorkspaceTab = 'control' | 'queue' | 'integration' | 'desktop';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  openFlagsCount: number;
  onOpenNewApp: () => void;
}

export function TopBar({
  activeTab,
  onSelectTab,
  openFlagsCount,
  onOpenNewApp,
}: TopBarProps) {
  const navItems: { id: WorkspaceTab; label: string; count?: number }[] = [
    { id: 'control', label: 'Browser Control' },
    { id: 'queue', label: 'Attention Queue', count: openFlagsCount },
    { id: 'integration', label: 'API & Integration' },
    { id: 'desktop', label: 'Desktop App' },
  ];

  return (
    <header className="border-b border-slate-200 bg-white shrink-0">
      <div className="h-14 px-4 lg:px-6 flex items-center justify-between gap-4 md:gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('control');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
        >
          RelayBrowser
        </a>

        <nav className="hidden md:flex items-center gap-6" aria-label="Workspace views">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                activeTab === item.id
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>{item.label}</span>
              {item.count !== undefined && item.count > 0 && (
                <span className="tabular-nums font-mono text-xs font-semibold text-amber-700">
                  ({item.count})
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={onOpenNewApp}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New App</span>
          </button>
        </div>
      </div>

      {/* Mobile navigation strip so labels never clip at 390px */}
      <nav
        className="flex md:hidden items-center justify-start gap-2 overflow-x-auto border-t border-slate-100 px-3"
        aria-label="Mobile workspace views"
      >
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            className={`py-2.5 px-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1 ${
              activeTab === item.id
                ? 'border-blue-600 text-slate-900'
                : 'border-transparent text-slate-600'
            }`}
          >
            <span>{item.label}</span>
            {item.count !== undefined && item.count > 0 && (
              <span className="tabular-nums font-mono text-[11px] font-semibold text-amber-700">
                ({item.count})
              </span>
            )}
          </button>
        ))}
      </nav>
    </header>
  );
}
