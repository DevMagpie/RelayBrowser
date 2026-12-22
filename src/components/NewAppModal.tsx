import { Check, Copy, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { BrowserApp, UserAgentPreset } from '../types';

interface NewAppModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (result: { app: BrowserApp; rawApiKey: string }) => void;
}

export function NewAppModal({ open, onClose, onCreated }: NewAppModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [initialUrl, setInitialUrl] = useState('/sandbox/captcha-gate');
  const [userAgentPreset, setUserAgentPreset] = useState<UserAgentPreset>('chrome-mac');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [createdKey, setCreatedKey] = useState<{ app: BrowserApp; rawApiKey: string } | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('App name is required.');
      return;
    }
    if (!initialUrl.trim()) {
      setError('Initial URL is required.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/console/apps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          initialUrl: initialUrl.trim(),
          userAgentPreset,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to create isolated app.');
        return;
      }
      setCreatedKey(data);
      onCreated(data);
    } catch {
      setError('Network error while creating app.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleDone() {
    setName('');
    setDescription('');
    setInitialUrl('/sandbox/captcha-gate');
    setUserAgentPreset('chrome-mac');
    setError('');
    setCreatedKey(null);
    setCopied(false);
    onClose();
  }

  async function handleCopyKey() {
    if (!createdKey) return;
    await navigator.clipboard.writeText(createdKey.rawApiKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-app-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 id="new-app-title" className="font-display text-base font-semibold text-slate-900">
            {createdKey ? 'Isolated App Provisioned' : 'Create Isolated Browser App'}
          </h2>
          <button
            type="button"
            onClick={handleDone}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {createdKey ? (
          <div className="p-6 space-y-4">
            <p className="text-sm text-slate-600">
              <strong>{createdKey.app.name}</strong> has its own isolated cookie jar and browser storage.
              Save this API key now — for security it is only shown once.
            </p>

            <div className="p-3 bg-slate-950 text-slate-100 rounded-lg border border-slate-800 flex items-center justify-between gap-3">
              <code className="text-xs font-mono break-all">{createdKey.rawApiKey}</code>
              <button
                type="button"
                onClick={handleCopyKey}
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white rounded flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={handleDone}
                className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
              >
                Open Browser Control
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            {error && (
              <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg" role="alert">
                {error}
              </div>
            )}

            <div>
              <label htmlFor="app-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                App Name
              </label>
              <input
                id="app-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Price Tracker Beta"
                required
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="app-url" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Initial Target URL
              </label>
              <input
                id="app-url"
                type="text"
                value={initialUrl}
                onChange={(e) => setInitialUrl(e.target.value)}
                placeholder="https://example.com or /sandbox/captcha-gate"
                required
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <p className="mt-1 text-xs text-slate-500">
                Built-in test targets: <code className="font-mono">/sandbox/captcha-gate</code> or{' '}
                <code className="font-mono">/sandbox/member-portal</code>
              </p>
            </div>

            <div>
              <label htmlFor="app-ua" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Browser Profile Preset
              </label>
              <select
                id="app-ua"
                value={userAgentPreset}
                onChange={(e) => setUserAgentPreset(e.target.value as UserAgentPreset)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-blue-600"
              >
                <option value="chrome-mac">Chrome 131 · macOS</option>
                <option value="chrome-win">Chrome 131 · Windows 11</option>
                <option value="chrome-linux">Chrome 131 · Linux</option>
              </select>
            </div>

            <div>
              <label htmlFor="app-desc" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Purpose (optional)
              </label>
              <input
                id="app-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What does this isolated scraper access?"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={handleDone}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {submitting ? 'Provisioning...' : 'Create Isolated App'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
