import { Check, Copy, Download, Laptop, RefreshCw } from 'lucide-react';
import { useState } from 'react';

const LOCAL_DEFAULT_URL = 'http://127.0.0.1:47290';

const ARCHIVER_SNIPPET = `import { RelayBrowserClient } from './relaybrowser-client.js';

const relay = new RelayBrowserClient({ baseUrl: '${LOCAL_DEFAULT_URL}' });

async function fetchChapter(chapterUrl) {
  const status = await relay.ping();
  if (!status.online) {
    throw new Error('Open RelayBrowser Desktop on your computer first.');
  }

  // First time only: prompts user inside RelayBrowser Desktop to approve your web origin
  if (!relay.appId) {
    const paired = await relay.pair({
      name: 'StoryVault Archiver',
      description: 'Save chapters from sites behind login or Cloudflare',
      initialUrl: chapterUrl,
    });
    // Store paired.appId & paired.apiKey in your web app state/storage
  }

  // Scrapes through the user's isolated local browser partition.
  // If blocked by CAPTCHA or sign-in, pauses until user clicks "Mark Fixed & Signal Retry".
  return relay.scrapeWithHumanLoop({
    url: chapterUrl,
    extractSelector: '#chapter-content',
    onFlagged: () => {
      alertUser('Please solve the check or sign in inside RelayBrowser Desktop.');
    },
  });
}`;

const BUILD_COMMANDS = `unzip relaybrowser-desktop.zip
cd relaybrowser-desktop
npm install
npm start          # Launch locally on http://127.0.0.1:47290
npm run dist       # Build installer (.dmg / .exe / .AppImage)`;

export function DesktopView() {
  const [probeState, setProbeState] = useState<'idle' | 'checking' | 'online' | 'offline'>('idle');
  const [probeMessage, setProbeMessage] = useState('');
  const [copiedKey, setCopiedKey] = useState<'commands' | 'sdk' | null>(null);

  async function handleProbeLocal() {
    setProbeState('checking');
    setProbeMessage('');
    try {
      const res = await fetch(`${LOCAL_DEFAULT_URL}/api/health`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setProbeState('online');
      setProbeMessage(`Connected to ${data.service || 'RelayBrowser'} (${data.mode || 'local'}) on port ${data.port || 47290}.`);
    } catch {
      setProbeState('offline');
      setProbeMessage('No local RelayBrowser Desktop app detected on 127.0.0.1:47290 yet.');
    }
  }

  async function handleCopy(text: string, which: 'commands' | 'sdk') {
    await navigator.clipboard.writeText(text);
    setCopiedKey(which);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 max-w-5xl w-full mx-auto space-y-6">
      <div className="border-b border-slate-200 pb-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-xl font-bold text-slate-900">
            RelayBrowser Desktop (Local Companion)
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Downloadable Electron app that lets web apps (like a web-novel or fanfic archiver) send requests through a user&apos;s own browser and IP.
          </p>
        </div>

        <a
          href="/api/v1/desktop/bundle"
          download="relaybrowser-desktop.zip"
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Download Desktop Bundle (.zip)</span>
        </a>
      </div>

      {/* Live local companion probe + architecture summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 bg-slate-100 rounded-lg shrink-0">
            <Laptop className="w-5 h-5 text-slate-700" aria-hidden="true" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900">Local Bridge Status</div>
            <p className="text-xs text-slate-600 mt-0.5 font-mono">
              {LOCAL_DEFAULT_URL}
            </p>
            {probeMessage && (
              <p
                className={`text-xs mt-1.5 font-medium ${
                  probeState === 'online' ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {probeMessage}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleProbeLocal}
          disabled={probeState === 'checking'}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${probeState === 'checking' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{probeState === 'checking' ? 'Checking...' : 'Check Local App'}</span>
        </button>
      </div>

      {/* Run & Package commands */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-4">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Run Locally or Build Installers
          </h2>
          <button
            type="button"
            onClick={() => handleCopy(BUILD_COMMANDS, 'commands')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            {copiedKey === 'commands' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedKey === 'commands' ? 'Copied' : 'Copy Commands'}</span>
          </button>
        </div>
        <pre className="p-4 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto">
          <code>{BUILD_COMMANDS}</code>
        </pre>
      </div>

      {/* External web app integration snippet */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Web App Pairing Example (Story / Fanfic Archiver)
            </h2>
            <p className="text-xs text-slate-500">
              Uses the included <code className="font-mono">relaybrowser-client.js</code> and requires explicit user approval inside RelayBrowser Desktop.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(ARCHIVER_SNIPPET, 'sdk')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer shrink-0"
          >
            {copiedKey === 'sdk' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedKey === 'sdk' ? 'Copied' : 'Copy Example'}</span>
          </button>
        </div>
        <pre className="p-4 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto">
          <code>{ARCHIVER_SNIPPET}</code>
        </pre>
      </div>

      {/* Security & pairing notes */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
        <div>
          <div className="font-semibold text-slate-900">Loopback Only</div>
          <p className="text-slate-600 mt-1 leading-relaxed">
            Binds strictly to <code className="font-mono">127.0.0.1:47290</code> so other devices on the network cannot reach it.
          </p>
        </div>
        <div>
          <div className="font-semibold text-slate-900">Origin Approval</div>
          <p className="text-slate-600 mt-1 leading-relaxed">
            Every web app must call <code className="font-mono">POST /api/v1/pair</code> and be explicitly approved by the user before receiving a scoped key.
          </p>
        </div>
        <div>
          <div className="font-semibold text-slate-900">Isolated Partitions</div>
          <p className="text-slate-600 mt-1 leading-relaxed">
            Uses separate Electron persistent sessions (<code className="font-mono">persist:rb_*</code>) with real interactive windows for CAPTCHAs and logins.
          </p>
        </div>
      </div>
    </div>
  );
}
