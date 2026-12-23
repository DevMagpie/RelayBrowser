'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { generateApiKey, normalizeOrigin, verifyApiKeyHash } = require('./security.cjs');

const DEFAULT_STATE = {
  apps: [],
  flags: [],
  logs: [],
};

class DesktopStore {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.filePath = path.join(this.dataDir, 'relaybrowser-desktop-store.json');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.state = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
        return {
          apps: Array.isArray(parsed.apps) ? parsed.apps : [],
          flags: Array.isArray(parsed.flags) ? parsed.flags : [],
          logs: Array.isArray(parsed.logs) ? parsed.logs : [],
        };
      }
    } catch {
      // Fallback to empty state if file is unreadable
    }
    return structuredClone(DEFAULT_STATE);
  }

  _save() {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf-8');
    fs.renameSync(tmp, this.filePath);
  }

  _sanitizeApp(record) {
    if (!record) return null;
    const { apiKeyHash: _omit, ...rest } = record;
    return rest;
  }

  listApps() {
    return [...this.state.apps]
      .sort((a, b) => {
        if (a.status === 'flagged' && b.status !== 'flagged') return -1;
        if (a.status !== 'flagged' && b.status === 'flagged') return 1;
        return String(a.createdAt).localeCompare(String(b.createdAt));
      })
      .map((a) => this._sanitizeApp(a));
  }

  getAppById(appId) {
    const found = this.state.apps.find((a) => a.id === appId);
    return found ? this._sanitizeApp(found) : null;
  }

  getRawAppById(appId) {
    return this.state.apps.find((a) => a.id === appId) || null;
  }

  listAllowedOrigins() {
    const set = new Set();
    for (const app of this.state.apps) {
      if (Array.isArray(app.allowedOrigins)) {
        for (const origin of app.allowedOrigins) {
          set.add(origin);
        }
      }
    }
    return [...set];
  }

  createApp({ name, description = '', initialUrl = 'about:blank', allowedOrigin = null }) {
    const id = `app_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const { rawKey, prefix, hash } = generateApiKey();
    const normalizedOrigin = allowedOrigin ? normalizeOrigin(allowedOrigin) : null;

    const record = {
      id,
      name: String(name || 'Untitled App').trim().slice(0, 80),
      description: String(description || '').trim().slice(0, 240),
      initialUrl: String(initialUrl || 'about:blank').trim(),
      allowedOrigins: normalizedOrigin ? [normalizedOrigin] : [],
      apiKeyPrefix: prefix,
      apiKeyHash: hash,
      status: 'idle',
      currentUrl: String(initialUrl || 'about:blank').trim(),
      pageTitle: '',
      activeFlagId: null,
      cookiesCount: 0,
      lastFrameUrl: null,
      createdAt: now,
      updatedAt: now,
    };

    this.state.apps.push(record);
    this._save();
    return { app: this._sanitizeApp(record), rawApiKey: rawKey };
  }

  rotateAppApiKey(appId) {
    const record = this.getRawAppById(appId);
    if (!record) return null;
    const { rawKey, prefix, hash } = generateApiKey();
    record.apiKeyPrefix = prefix;
    record.apiKeyHash = hash;
    record.updatedAt = new Date().toISOString();
    this._save();
    return { app: this._sanitizeApp(record), rawApiKey: rawKey };
  }

  verifyAppApiKey(appId, providedKey) {
    const record = this.getRawAppById(appId);
    if (!record) return false;
    return verifyApiKeyHash(record.apiKeyHash, providedKey);
  }

  updateAppState(appId, patch) {
    const record = this.getRawAppById(appId);
    if (!record) return null;
    const allowedFields = [
      'status',
      'currentUrl',
      'pageTitle',
      'activeFlagId',
      'cookiesCount',
      'lastFrameUrl',
      'allowedOrigins',
    ];
    for (const key of allowedFields) {
      if (patch[key] !== undefined) {
        record[key] = patch[key];
      }
    }
    record.updatedAt = new Date().toISOString();
    this._save();
    return this._sanitizeApp(record);
  }

  deleteApp(appId) {
    const before = this.state.apps.length;
    this.state.apps = this.state.apps.filter((a) => a.id !== appId);
    this.state.flags = this.state.flags.filter((f) => f.appId !== appId);
    this.state.logs = this.state.logs.filter((l) => l.appId !== appId);
    if (this.state.apps.length === before) return false;
    this._save();
    return true;
  }

  createFlag({
    appId,
    reason,
    expectedSelector = '',
    expectedText = '',
    targetUrl = '',
    snapshotText = '',
    screenshotDataUrl = null,
  }) {
    const id = `flg_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const app = this.getRawAppById(appId);

    const flag = {
      id,
      appId,
      appName: app ? app.name : appId,
      reason: String(reason || 'Remote app requested human intervention.').trim(),
      expectedSelector: String(expectedSelector || '').trim(),
      expectedText: String(expectedText || '').trim(),
      targetUrl: String(targetUrl || (app ? app.currentUrl : '')),
      snapshotText: String(snapshotText || '').slice(0, 2000),
      screenshotDataUrl: screenshotDataUrl || null,
      status: 'open',
      resolutionNote: null,
      createdAt: now,
      resolvedAt: null,
    };

    this.state.flags.unshift(flag);
    if (this.state.flags.length > 200) {
      this.state.flags.length = 200;
    }

    if (app) {
      app.status = 'flagged';
      app.activeFlagId = id;
      if (targetUrl) app.currentUrl = targetUrl;
      app.updatedAt = now;
    }

    this._save();
    return flag;
  }

  getFlagById(flagId) {
    return this.state.flags.find((f) => f.id === flagId) || null;
  }

  listFlags(statusFilter) {
    const list = statusFilter
      ? this.state.flags.filter((f) => f.status === statusFilter)
      : this.state.flags;
    return [...list];
  }

  resolveFlag(flagId, status = 'resolved', resolutionNote = '') {
    const flag = this.getFlagById(flagId);
    if (!flag) return null;
    const now = new Date().toISOString();
    flag.status = status === 'dismissed' ? 'dismissed' : 'resolved';
    flag.resolutionNote = String(resolutionNote || '').trim() || null;
    flag.resolvedAt = now;

    const app = this.getRawAppById(flag.appId);
    if (app && app.activeFlagId === flagId) {
      app.status = flag.status === 'resolved' ? 'resolved' : 'idle';
      app.activeFlagId = null;
      app.updatedAt = now;
    }

    this._save();
    return flag;
  }

  resolveOpenFlagsForApp(appId, status = 'resolved', resolutionNote = '') {
    const open = this.state.flags.filter((f) => f.appId === appId && f.status === 'open');
    return open.map((f) => this.resolveFlag(f.id, status, resolutionNote)).filter(Boolean);
  }

  addLog({ appId, level = 'info', action, url = '', details = '', durationMs = null }) {
    const entry = {
      id: `log_${crypto.randomBytes(6).toString('hex')}`,
      appId,
      level,
      action,
      url,
      details,
      durationMs,
      createdAt: new Date().toISOString(),
    };
    this.state.logs.unshift(entry);
    if (this.state.logs.length > 250) {
      this.state.logs.length = 250;
    }
    this._save();
    return entry;
  }

  listLogs(appId, limit = 80) {
    const filtered = appId ? this.state.logs.filter((l) => l.appId === appId) : this.state.logs;
    return filtered.slice(0, limit);
  }
}

module.exports = { DesktopStore };
