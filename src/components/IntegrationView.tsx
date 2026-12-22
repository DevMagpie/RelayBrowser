import { Check, Copy, KeyRound, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { buildClientSnippets } from '../lib/validation';
import type { BrowserApp } from '../types';

interface IntegrationViewProps {
  app: BrowserApp;
  onRotateKey: (appId: string) => Promise<string | null>;
}

export function IntegrationView({ app, onRotateKey }: IntegrationViewProps) {
  const [lang, setLang] = useState<'node' | 'python' | 'curl'>('node');
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const snippets = buildClientSnippets(origin, app.id, freshKey || `${app.apiKeyPrefix}...`);

  async function handleRotate() {
    setRotating(true);
    try {
      const key = await onRotateKey(app.id);
      if (key) setFreshKey(key);
    } finally {
      setRotating(false);
    }
  }

  async function handleCopyCode() {
    await navigator.clipboard.writeText(snippets[lang]);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  }

  async function handleCopyKey() {
    if (!freshKey) return;
    await navigator.clipboard.writeText(freshKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 max-w-5xl w-full mx-auto space-y-6">
      <div className="border-b border-slate-200 pb-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900">
            API &amp; Remote Integration · {app.name}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Connect external scripts to this app&apos;s isolated browser profile using its scoped Bearer token.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRotate}
          disabled={rotating}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{rotating ? 'Rotating...' : 'Rotate API Key'}</span>
        </button>
      </div>

      {/* Credentials Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-5">
        <div>
          <div className="text-xs font-medium text-slate-500">Isolated App ID</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-900">{app.id}</div>
        </div>
        <div>
          <div className="text-xs font-medium text-slate-500">Active Key Prefix</div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>{app.apiKeyPrefix}••••••••••••</span>
          </div>
        </div>
        <div>
          <div className="text-xs font-medium text-slate-500">Profile Isolation</div>
          <div className="mt-1 text-sm font-semibold text-slate-900 tabular-nums">
            Dedicated context · {app.cookiesCount} {app.cookiesCount === 1 ? 'cookie' : 'cookies'}
          </div>
        </div>
      </div>

      {freshKey && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-2">
          <div className="text-xs font-semibold text-blue-900">
            New API Key Issued (copy now — stored hashed on server)
          </div>
          <div className="p-3 bg-slate-950 text-slate-100 rounded-lg flex items-center justify-between gap-3">
            <code className="text-xs font-mono break-all">{freshKey}</code>
            <button
              type="button"
              onClick={handleCopyKey}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white rounded flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copiedKey ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Code Examples */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['node', 'python', 'curl'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setLang(item)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize cursor-pointer ${
                  lang === item ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item === 'node' ? 'Node.js' : item === 'python' ? 'Python' : 'cURL'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleCopyCode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedCode ? 'Copied' : 'Copy Snippet'}</span>
          </button>
        </div>

        <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto">
          <code>{snippets[lang]}</code>
        </pre>
      </div>

      {/* Endpoint Reference */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="font-display text-sm font-semibold text-slate-900">Human-in-the-Loop Endpoints</h2>
        </div>
        <div className="divide-y divide-slate-100 text-xs">
          <div className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <code className="font-mono font-semibold text-blue-700">
              POST /api/v1/apps/{app.id}/scrape
            </code>
            <span className="text-slate-600">
              Navigate &amp; extract selector; auto-flags session if missing.
            </span>
          </div>
          <div className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <code className="font-mono font-semibold text-blue-700">
              POST /api/v1/apps/{app.id}/flag
            </code>
            <span className="text-slate-600">
              Explicitly flag session &amp; alert human operator with reason.
            </span>
          </div>
          <div className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
            <code className="font-mono font-semibold text-blue-700">
              GET /api/v1/apps/{app.id}/flags/:flagId/wait
            </code>
            <span className="text-slate-600">
              Long-poll until human clicks Mark Fixed &amp; Signal Retry.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
