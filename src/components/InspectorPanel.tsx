import { CheckCircle2, Clock, Play, Terminal } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { ActivityLog, BrowserApp, ScrapeResult } from '../types';

interface InspectorPanelProps {
  app: BrowserApp;
  logs: ActivityLog[];
  onRefreshData: () => Promise<void>;
}

type RunnerPhase = 'idle' | 'scraping' | 'waiting_human' | 'retrying' | 'succeeded' | 'failed';

export function InspectorPanel({ app, logs, onRefreshData }: InspectorPanelProps) {
  const [tab, setTab] = useState<'runner' | 'logs'>('runner');
  const [targetUrl, setTargetUrl] = useState(app.initialUrl);
  const [extractSelector, setExtractSelector] = useState(
    app.initialUrl.includes('member-portal') ? '#account-ledger' : '#protected-report'
  );
  const [expectedText, setExpectedText] = useState('');
  const [autoFlag, setAutoFlag] = useState(true);
  const [phase, setPhase] = useState<RunnerPhase>('idle');
  const [lastResult, setLastResult] = useState<ScrapeResult | null>(null);
  const [activeWaitFlagId, setActiveWaitFlagId] = useState<string | null>(null);

  useEffect(() => {
    setTargetUrl(app.initialUrl);
    if (app.initialUrl.includes('member-portal')) {
      setExtractSelector('#account-ledger');
    } else if (app.initialUrl.includes('captcha-gate')) {
      setExtractSelector('#protected-report');
    } else {
      setExtractSelector('body');
    }
    setPhase('idle');
    setLastResult(null);
    setActiveWaitFlagId(null);
  }, [app.id, app.initialUrl]);

  async function runScrape(e?: FormEvent) {
    e?.preventDefault();
    setPhase('scraping');
    setLastResult(null);

    try {
      const res = await fetch(`/api/console/apps/${app.id}/simulate-scrape`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          extractSelector: extractSelector.trim() || undefined,
          expectedText: expectedText.trim() || undefined,
          timeoutMs: 2500,
          autoFlagOnMissing: autoFlag,
        }),
      });
      const data: ScrapeResult = await res.json();
      setLastResult(data);
      await onRefreshData();

      if (data.ok) {
        setPhase('succeeded');
        return;
      }

      if (data.flagged && data.flagId) {
        setActiveWaitFlagId(data.flagId);
        setPhase('waiting_human');

        // Long-poll wait for human fix, then automatically retry!
        const waitRes = await fetch(`/api/console/flags/${data.flagId}/wait?timeoutMs=180000`);
        const waitData = await waitRes.json();
        setActiveWaitFlagId(null);

        if (waitData.status === 'resolved') {
          setPhase('retrying');
          const retryRes = await fetch(`/api/console/apps/${app.id}/simulate-scrape`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: targetUrl,
              extractSelector: extractSelector.trim() || undefined,
              expectedText: expectedText.trim() || undefined,
              timeoutMs: 3500,
              autoFlagOnMissing: false,
            }),
          });
          const retryData: ScrapeResult = await retryRes.json();
          setLastResult(retryData);
          await onRefreshData();
          setPhase(retryData.ok ? 'succeeded' : 'failed');
        } else {
          setPhase('failed');
        }
      } else {
        setPhase('failed');
      }
    } catch (err) {
      setLastResult({
        ok: false,
        url: targetUrl,
        title: '',
        statusCode: null,
        extractedText: '',
        extractedHtml: '',
        cookiesCount: app.cookiesCount,
        durationMs: 0,
        error: err instanceof Error ? err.message : 'Request failed',
      });
      setPhase('failed');
    }
  }

  return (
    <aside className="w-full xl:w-[356px] border-t xl:border-t-0 xl:border-l border-slate-200 bg-white flex flex-col shrink-0">
      <div className="p-3 border-b border-slate-200">
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('runner')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'runner' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Remote Job Runner
          </button>
          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'logs' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Activity Log ({logs.length})
          </button>
        </div>
      </div>

      {tab === 'runner' ? (
        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Simulate Remote Scraper
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Runs a scrape job inside <strong>{app.name}</strong>. If the expected selector is blocked by CAPTCHA or login, it flags the session and waits until you click Mark Fixed.
            </p>
          </div>

          <form onSubmit={runScrape} className="space-y-3">
            <div>
              <label htmlFor="runner-preset" className="block text-xs font-semibold text-slate-700 mb-1">
                Quick Target Preset
              </label>
              <select
                id="runner-preset"
                value={
                  targetUrl.includes('/sandbox/captcha-gate')
                    ? 'captcha'
                    : targetUrl.includes('/sandbox/member-portal')
                    ? 'portal'
                    : 'custom'
                }
                onChange={(e) => {
                  if (e.target.value === 'captcha') {
                    setTargetUrl('/sandbox/captcha-gate');
                    setExtractSelector('#protected-report');
                    setExpectedText('Semiconductor');
                  } else if (e.target.value === 'portal') {
                    setTargetUrl('/sandbox/member-portal');
                    setExtractSelector('#account-ledger');
                    setExpectedText('INV-2026');
                  }
                }}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-blue-600"
              >
                <option value="captcha">CloudGate CAPTCHA Demo (/sandbox/captcha-gate)</option>
                <option value="portal">Acme Member Portal (/sandbox/member-portal)</option>
                <option value="custom">Custom URL</option>
              </select>
            </div>

            <div>
              <label htmlFor="runner-url" className="block text-xs font-semibold text-slate-700 mb-1">
                Target URL
              </label>
              <input
                id="runner-url"
                type="text"
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="runner-sel" className="block text-xs font-semibold text-slate-700 mb-1">
                  Extract Selector
                </label>
                <input
                  id="runner-sel"
                  type="text"
                  value={extractSelector}
                  onChange={(e) => setExtractSelector(e.target.value)}
                  placeholder="#protected-report"
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label htmlFor="runner-text" className="block text-xs font-semibold text-slate-700 mb-1">
                  Expected Text
                </label>
                <input
                  id="runner-text"
                  type="text"
                  value={expectedText}
                  onChange={(e) => setExpectedText(e.target.value)}
                  placeholder="Optional match"
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoFlag}
                onChange={(e) => setAutoFlag(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Auto-flag &amp; wait for human fix if missing</span>
            </label>

            <button
              type="submit"
              disabled={phase === 'scraping' || phase === 'waiting_human' || phase === 'retrying'}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {phase === 'scraping'
                  ? 'Scraping target...'
                  : phase === 'waiting_human'
                  ? 'Waiting for human fix...'
                  : phase === 'retrying'
                  ? 'Retrying after fix...'
                  : 'Run Scrape Job'}
              </span>
            </button>
          </form>

          {/* Job Lifecycle Feedback */}
          {phase !== 'idle' && (
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                  {phase === 'waiting_human' ? (
                    <>
                      <Clock className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                      <span className="text-amber-800">Paused — Waiting on Human</span>
                    </>
                  ) : phase === 'succeeded' ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      <span className="text-emerald-800">Extraction Succeeded</span>
                    </>
                  ) : (
                    <>
                      <Terminal className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                      <span className="capitalize">{phase.replace('_', ' ')}</span>
                    </>
                  )}
                </span>
                {lastResult?.durationMs !== undefined && (
                  <span className="font-mono tabular-nums text-slate-500">
                    {lastResult.durationMs}ms
                  </span>
                )}
              </div>

              {phase === 'waiting_human' && (
                <p className="text-xs text-slate-600 leading-relaxed">
                  Flag <code className="font-mono">{activeWaitFlagId}</code> is active. Solve the challenge or sign in inside the live browser viewport, then click <strong>Mark Fixed &amp; Signal Retry</strong>.
                </p>
              )}

              {lastResult?.error && phase !== 'succeeded' && (
                <p className="text-xs text-red-700 font-mono break-words">{lastResult.error}</p>
              )}

              {lastResult?.ok && lastResult.extractedText && (
                <div className="space-y-1">
                  <div className="text-xs font-medium text-slate-600">Extracted Content</div>
                  <pre className="p-2.5 bg-white border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap max-h-56 overflow-y-auto">
                    {lastResult.extractedText}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {logs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No activity recorded for this app yet.
            </div>
          ) : (
            logs.map((log) => (
              <div key={log.id} className="px-4 py-2.5 space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-mono font-semibold ${
                      log.level === 'error'
                        ? 'text-red-700'
                        : log.level === 'warn'
                        ? 'text-amber-700'
                        : log.level === 'success'
                        ? 'text-emerald-700'
                        : 'text-slate-700'
                    }`}
                  >
                    {log.action}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-400">
                    {new Date(log.createdAt).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-xs text-slate-600 break-words">{log.details}</p>
              </div>
            ))
          )}
        </div>
      )}
    </aside>
  );
}
