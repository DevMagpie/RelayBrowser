import { AlertTriangle, CheckCircle2, CircleDot, PauseCircle, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { extractDomainLabel } from '../lib/validation';
import type { AppStatus, BrowserApp } from '../types';

interface SidebarProps {
  apps: BrowserApp[];
  selectedAppId: string | null;
  onSelectApp: (appId: string) => void;
  onDeleteApp: (appId: string) => void;
  loading: boolean;
}

function StatusLabel({ status }: { status: AppStatus }) {
  switch (status) {
    case 'flagged':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Flagged</span>
        </span>
      );
    case 'resolved':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Fixed</span>
        </span>
      );
    case 'active':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700">
          <CircleDot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Active</span>
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Error</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
          <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Idle</span>
        </span>
      );
  }
}

export function Sidebar({
  apps,
  selectedAppId,
  onSelectApp,
  onDeleteApp,
  loading,
}: SidebarProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'flagged' | 'active'>('all');

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return apps.filter((app) => {
      if (statusFilter === 'flagged' && app.status !== 'flagged') return false;
      if (statusFilter === 'active' && app.status !== 'active' && app.status !== 'resolved') {
        return false;
      }
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.currentUrl.toLowerCase().includes(q) ||
        app.id.toLowerCase().includes(q)
      );
    });
  }, [apps, query, statusFilter]);

  return (
    <aside
      className="w-full lg:w-[272px] border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col shrink-0"
      aria-label="Isolated Browser Apps"
    >
      <div className="p-4 border-b border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-slate-900">Isolated Apps</h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">{apps.length}</span>
        </div>

        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter apps..."
            aria-label="Filter isolated apps"
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:bg-white"
          />
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="Filter by status">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('flagged')}
            className={`px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'flagged'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Flagged
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('active')}
            className={`px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'active'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Active
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 max-h-[260px] lg:max-h-none">
        {loading ? (
          <div className="p-4 space-y-3">
            {[1, 2].map((idx) => (
              <div key={idx} className="h-14 rounded-lg bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : filteredApps.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No isolated apps match this filter.
          </div>
        ) : (
          filteredApps.map((app) => {
            const selected = app.id === selectedAppId;
            return (
              <div
                key={app.id}
                className={`group flex items-start justify-between gap-2 px-4 py-3 transition-colors ${
                  selected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectApp(app.id)}
                  className="flex-1 min-w-0 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 truncate">
                      {app.name}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                    <StatusLabel status={app.status} />
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums truncate">
                      {app.cookiesCount} {app.cookiesCount === 1 ? 'cookie' : 'cookies'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs font-mono text-slate-500 truncate">
                    {extractDomainLabel(app.currentUrl || app.initialUrl)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onDeleteApp(app.id)}
                  aria-label={`Delete app ${app.name}`}
                  title={`Delete ${app.name}`}
                  className="p-1.5 text-slate-400 hover:text-red-600 rounded opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
