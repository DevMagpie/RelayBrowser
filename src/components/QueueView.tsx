import { AlertTriangle, ArrowUpRight, Bell, CheckCircle2, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { InterventionFlag } from '../types';

interface QueueViewProps {
  flags: InterventionFlag[];
  onInspectApp: (appId: string) => void;
  onResolveFlag: (flagId: string, status: 'resolved' | 'dismissed', note?: string) => Promise<void>;
}

export function QueueView({ flags, onInspectApp, onResolveFlag }: QueueViewProps) {
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const visibleFlags = filter === 'open' ? flags.filter((f) => f.status === 'open') : flags;

  async function handleAction(flagId: string, status: 'resolved' | 'dismissed') {
    setBusyId(flagId);
    try {
      await onResolveFlag(flagId, status);
    } finally {
      setBusyId(null);
    }
  }

  async function handleEnableAlerts() {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 max-w-6xl w-full mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900">Human Attention Queue</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Remote programs flag sessions here when CAPTCHAs, login walls, or missing selectors block extraction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {notifPermission === 'default' && (
            <button
              type="button"
              onClick={handleEnableAlerts}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Enable Desktop Alerts</span>
            </button>
          )}

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setFilter('open')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              filter === 'open' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Open Flags ({flags.filter((f) => f.status === 'open').length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              filter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All History ({flags.length})
          </button>
          </div>
        </div>
      </div>

      {visibleFlags.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-3" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-slate-900">
            {filter === 'open' ? 'No open interventions' : 'No intervention history yet'}
          </h2>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            When a connected scraper cannot locate expected page content, its flag and failure snapshot appear here for manual recovery.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleFlags.map((flag) => (
            <article
              key={flag.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row gap-5"
            >
              {flag.screenshotDataUrl && (
                <div className="w-full md:w-64 aspect-[16/10] bg-slate-950 rounded-lg overflow-hidden border border-slate-200 shrink-0">
                  <img
                    src={flag.screenshotDataUrl}
                    alt={`Failure snapshot for ${flag.appName || flag.appId}`}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div className="flex-1 min-w-0 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    {flag.status === 'open' ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Needs Human Fix</span>
                      </span>
                    ) : flag.status === 'resolved' ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Resolved</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Dismissed</span>
                      </span>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-slate-900">{flag.appName || flag.appId}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {new Date(flag.createdAt).toLocaleTimeString()}
                    </span>
                  </div>

                  <h3 className="mt-1.5 text-base font-semibold text-slate-900">{flag.reason}</h3>

                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 font-mono">
                    <span className="truncate max-w-full">URL: {flag.targetUrl}</span>
                    {flag.expectedSelector && <span>Selector: {flag.expectedSelector}</span>}
                    {flag.expectedText && <span>Text: {flag.expectedText}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onInspectApp(flag.appId)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    <span>Open Browser Feed</span>
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>

                  {flag.status === 'open' && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === flag.id}
                        onClick={() => handleAction(flag.id, 'resolved')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Mark Fixed & Signal Retry</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyId === flag.id}
                        onClick={() => handleAction(flag.id, 'dismissed')}
                        className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
