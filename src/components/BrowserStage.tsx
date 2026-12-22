import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CornerDownLeft,
  Eraser,
  Globe,
  RotateCw,
  Send,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type WheelEvent,
} from 'react';
import { normalizeCoordinate } from '../lib/validation';
import type { BrowserApp, InterventionFlag } from '../types';

interface BrowserStageProps {
  app: BrowserApp;
  activeFlag: InterventionFlag | null;
  frameDataUrl: string | null;
  streaming: boolean;
  onNavigate: (url: string) => Promise<void>;
  onControl: (action: 'back' | 'forward' | 'reload' | 'clear-cookies') => Promise<void>;
  onResolveApp: (status: 'resolved' | 'dismissed', note?: string) => Promise<void>;
  onSendMouse: (payload: {
    action: 'move' | 'down' | 'up' | 'click' | 'dblclick' | 'wheel';
    x: number;
    y: number;
    button?: 'left' | 'right' | 'middle';
    deltaX?: number;
    deltaY?: number;
  }) => void;
  onSendKey: (key: string) => void;
  onSendText: (text: string) => void;
}

const SPECIAL_KEYS = new Set([
  'Enter',
  'Backspace',
  'Tab',
  'Escape',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

export function BrowserStage({
  app,
  activeFlag,
  frameDataUrl,
  streaming,
  onNavigate,
  onControl,
  onResolveApp,
  onSendMouse,
  onSendKey,
  onSendText,
}: BrowserStageProps) {
  const [urlInput, setUrlInput] = useState(app.currentUrl || app.initialUrl);
  const [navError, setNavError] = useState('');
  const [navBusy, setNavBusy] = useState(false);
  const [resolveBusy, setResolveBusy] = useState(false);
  const [typeInput, setTypeInput] = useState('');
  const [viewportFocused, setViewportFocused] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const lastMoveRef = useRef<number>(0);

  useEffect(() => {
    setUrlInput(app.currentUrl || app.initialUrl);
  }, [app.id, app.currentUrl, app.initialUrl]);

  async function handleUrlSubmit(e: FormEvent) {
    e.preventDefault();
    setNavError('');
    setNavBusy(true);
    try {
      await onNavigate(urlInput);
    } catch (err) {
      setNavError(err instanceof Error ? err.message : 'Failed to navigate');
    } finally {
      setNavBusy(false);
    }
  }

  async function handleMarkFixed(status: 'resolved' | 'dismissed') {
    setResolveBusy(true);
    try {
      await onResolveApp(status);
    } finally {
      setResolveBusy(false);
    }
  }

  function getBrowserCoords(clientX: number, clientY: number) {
    const el = imgRef.current;
    if (!el) return { x: 0, y: 0 };
    return normalizeCoordinate(clientX, clientY, el.getBoundingClientRect(), 1280, 800);
  }

  function handleMouseDown(e: MouseEvent<HTMLDivElement>) {
    e.currentTarget.focus();
    const { x, y } = getBrowserCoords(e.clientX, e.clientY);
    const button = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
    onSendMouse({ action: 'down', x, y, button });
  }

  function handleMouseUp(e: MouseEvent<HTMLDivElement>) {
    const { x, y } = getBrowserCoords(e.clientX, e.clientY);
    const button = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
    onSendMouse({ action: 'up', x, y, button });
  }

  function handleMouseMove(e: MouseEvent<HTMLDivElement>) {
    const now = Date.now();
    if (now - lastMoveRef.current < 40) return;
    lastMoveRef.current = now;
    const { x, y } = getBrowserCoords(e.clientX, e.clientY);
    onSendMouse({ action: 'move', x, y });
  }

  function handleWheel(e: WheelEvent<HTMLDivElement>) {
    const { x, y } = getBrowserCoords(e.clientX, e.clientY);
    onSendMouse({ action: 'wheel', x, y, deltaX: e.deltaX, deltaY: e.deltaY });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.metaKey || e.ctrlKey) return;
    if (SPECIAL_KEYS.has(e.key)) {
      e.preventDefault();
      onSendKey(e.key);
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      onSendText(' ');
      return;
    }
    if (e.key.length === 1) {
      e.preventDefault();
      onSendText(e.key);
    }
  }

  function handleQuickTextSubmit(e: FormEvent) {
    e.preventDefault();
    if (!typeInput) return;
    onSendText(typeInput);
    setTypeInput('');
  }

  return (
    <section className="flex-1 min-w-0 flex flex-col bg-slate-50 p-4 lg:p-5 gap-4 overflow-y-auto">
      {app.status === 'flagged' && (
        <div
          className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
          role="alert"
        >
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              <span>Human Intervention Required</span>
              {activeFlag?.expectedSelector && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-amber-800 truncate">
                    Missing {activeFlag.expectedSelector}
                  </span>
                </>
              )}
            </div>
            <p className="text-sm text-amber-950 font-medium">
              {activeFlag?.reason || 'Remote program flagged this session for manual inspection.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={resolveBusy}
              onClick={() => handleMarkFixed('dismissed')}
              className="px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100 rounded-lg cursor-pointer whitespace-nowrap"
            >
              Dismiss
            </button>
            <button
              type="button"
              disabled={resolveBusy}
              onClick={() => handleMarkFixed('resolved')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg cursor-pointer whitespace-nowrap shadow-xs"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{resolveBusy ? 'Signaling...' : 'Mark Fixed & Signal Retry'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Browser Stage Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
        {/* Browser Navigation Bar */}
        <div className="px-3 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onControl('back')}
              aria-label="Browser Back"
              title="Back"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onControl('forward')}
              aria-label="Browser Forward"
              title="Forward"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onControl('reload')}
              aria-label="Reload Page"
              title="Reload"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md cursor-pointer"
            >
              <RotateCw className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <form onSubmit={handleUrlSubmit} className="order-last sm:order-none w-full sm:w-auto sm:flex-1 min-w-[200px] flex items-center gap-1.5">
            <div className="relative flex-1">
              <Globe
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                aria-label="Browser address bar"
                placeholder="https://... or /sandbox/captcha-gate"
                className="w-full pl-8 pr-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>
            <button
              type="submit"
              disabled={navBusy}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
            >
              {navBusy ? 'Loading...' : 'Go'}
            </button>
          </form>

          <div className="flex items-center gap-3 shrink-0 text-xs text-slate-500">
            <button
              type="button"
              onClick={() => onControl('clear-cookies')}
              title="Clear isolated cookies and storage for this app"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Session</span>
            </button>

            <span className="hidden sm:inline-flex items-center gap-1.5 font-mono tabular-nums">
              <span
                className={`w-2 h-2 rounded-full ${
                  streaming ? 'bg-emerald-500' : 'bg-slate-300'
                }`}
                aria-hidden="true"
              />
              <span>{streaming ? 'Live Feed' : 'Connecting'}</span>
              <span aria-hidden="true">·</span>
              <span>1280×800</span>
            </span>
          </div>
        </div>

        {navError && (
          <div className="px-4 py-2 text-xs text-red-700 bg-red-50 border-b border-red-200" role="alert">
            {navError}
          </div>
        )}

        {/* Interactive Chromium Viewport */}
        <div
          tabIndex={0}
          role="application"
          data-testid="live-browser-viewport"
          aria-label={`Interactive live browser feed for ${app.name}. Click inside to interact and type.`}
          onFocus={() => setViewportFocused(true)}
          onBlur={() => setViewportFocused(false)}
          onMouseDown={handleMouseDown}
          onMouseUp={handleMouseUp}
          onMouseMove={handleMouseMove}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          onContextMenu={(e) => e.preventDefault()}
          className={`relative w-full aspect-[16/10] bg-slate-950 select-none overflow-hidden focus:outline-none ${
            viewportFocused ? 'ring-2 ring-inset ring-blue-500' : ''
          }`}
        >
          {frameDataUrl ? (
            <img
              ref={imgRef}
              src={frameDataUrl}
              alt={`Live view of ${app.currentUrl || app.initialUrl}`}
              draggable={false}
              className="w-full h-full object-contain block cursor-crosshair"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 gap-2 p-6 text-center">
              <div className="w-6 h-6 border-2 border-slate-600 border-t-blue-500 rounded-full animate-spin" />
              <p className="text-xs font-medium text-slate-300">
                Starting isolated Chromium context for {app.name}...
              </p>
            </div>
          )}
        </div>

        {/* Keyboard Input Helper Bar */}
        <div className="px-3 py-2 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <form onSubmit={handleQuickTextSubmit} className="flex-1 min-w-[220px] flex items-center gap-1.5">
            <input
              type="text"
              value={typeInput}
              onChange={(e) => setTypeInput(e.target.value)}
              aria-label="Send text to focused browser field"
              placeholder="Click an input above and type directly, or send text here..."
              className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              <Send className="w-3 h-3" aria-hidden="true" />
              <span>Send</span>
            </button>
          </form>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onSendKey('Tab')}
              className="px-2.5 py-1 text-xs font-mono text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
            >
              Tab
            </button>
            <button
              type="button"
              onClick={() => onSendKey('Enter')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
            >
              <CornerDownLeft className="w-3 h-3" aria-hidden="true" />
              <span>Enter</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
