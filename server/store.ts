import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ActivityLog,
  AppStatus,
  BrowserApp,
  FlagStatus,
  InterventionFlag,
  LogLevel,
  UserAgentPreset,
} from '../src/types';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PROFILES_DIR = path.join(DATA_DIR, 'profiles');
const DB_PATH = path.join(DATA_DIR, 'relaybrowser.db');

fs.mkdirSync(PROFILES_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS apps (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    initial_url TEXT NOT NULL,
    user_agent_preset TEXT NOT NULL DEFAULT 'chrome-mac',
    api_key_prefix TEXT NOT NULL,
    api_key_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    current_url TEXT NOT NULL DEFAULT '',
    page_title TEXT NOT NULL DEFAULT '',
    active_flag_id TEXT,
    cookies_count INTEGER NOT NULL DEFAULT 0,
    last_frame_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS flags (
    id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    expected_selector TEXT NOT NULL DEFAULT '',
    expected_text TEXT NOT NULL DEFAULT '',
    target_url TEXT NOT NULL,
    snapshot_text TEXT NOT NULL DEFAULT '',
    screenshot_data_url TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    resolution_note TEXT,
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS logs (
    id TEXT PRIMARY KEY,
    app_id TEXT NOT NULL,
    level TEXT NOT NULL,
    action TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER,
    created_at TEXT NOT NULL,
    FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
  );
`);

export function getProfileStatePath(appId: string): string {
  const safeId = appId.replace(/[^a-zA-Z0-9_-]/g, '');
  const resolved = path.resolve(PROFILES_DIR, `${safeId}.json`);
  if (!resolved.startsWith(PROFILES_DIR + path.sep)) {
    throw new Error('Invalid profile path');
  }
  return resolved;
}

export function generateApiKey(): { rawKey: string; prefix: string; hash: string } {
  const rawToken = crypto.randomBytes(24).toString('base64url');
  const rawKey = `rb_live_${rawToken}`;
  const prefix = rawKey.slice(0, 15);
  const hash = hashApiKey(rawKey);
  return { rawKey, prefix, hash };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function mapAppRow(row: Record<string, unknown>): BrowserApp {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    initialUrl: String(row.initial_url),
    userAgentPreset: (row.user_agent_preset as UserAgentPreset) || 'chrome-mac',
    apiKeyPrefix: String(row.api_key_prefix),
    status: (row.status as AppStatus) || 'idle',
    currentUrl: String(row.current_url ?? ''),
    pageTitle: String(row.page_title ?? ''),
    activeFlagId: row.active_flag_id ? String(row.active_flag_id) : null,
    cookiesCount: Number(row.cookies_count ?? 0),
    lastFrameUrl: row.last_frame_url ? String(row.last_frame_url) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapFlagRow(row: Record<string, unknown>): InterventionFlag {
  return {
    id: String(row.id),
    appId: String(row.app_id),
    appName: row.app_name ? String(row.app_name) : undefined,
    reason: String(row.reason),
    expectedSelector: String(row.expected_selector ?? ''),
    expectedText: String(row.expected_text ?? ''),
    targetUrl: String(row.target_url),
    snapshotText: String(row.snapshot_text ?? ''),
    screenshotDataUrl: row.screenshot_data_url ? String(row.screenshot_data_url) : null,
    status: (row.status as FlagStatus) || 'open',
    resolutionNote: row.resolution_note ? String(row.resolution_note) : null,
    createdAt: String(row.created_at),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
  };
}

function mapLogRow(row: Record<string, unknown>): ActivityLog {
  return {
    id: String(row.id),
    appId: String(row.app_id),
    level: (row.level as LogLevel) || 'info',
    action: String(row.action),
    url: String(row.url ?? ''),
    details: String(row.details ?? ''),
    durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
    createdAt: String(row.created_at),
  };
}

export function listApps(): BrowserApp[] {
  const rows = db
    .prepare('SELECT * FROM apps ORDER BY CASE WHEN status = \'flagged\' THEN 0 ELSE 1 END, created_at ASC')
    .all() as Record<string, unknown>[];
  return rows.map(mapAppRow);
}

export function getAppById(id: string): BrowserApp | null {
  const row = db.prepare('SELECT * FROM apps WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapAppRow(row) : null;
}

export function verifyAppApiKey(appId: string, providedKey: string): boolean {
  const row = db
    .prepare('SELECT api_key_hash FROM apps WHERE id = ?')
    .get(appId) as { api_key_hash?: string } | undefined;
  if (!row?.api_key_hash || !providedKey) return false;

  const providedHash = hashApiKey(providedKey);
  const a = Buffer.from(row.api_key_hash, 'hex');
  const b = Buffer.from(providedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createApp(input: {
  id?: string;
  name: string;
  description?: string;
  initialUrl: string;
  userAgentPreset?: UserAgentPreset;
}): { app: BrowserApp; rawApiKey: string } {
  const id = input.id || `app_${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();
  const { rawKey, prefix, hash } = generateApiKey();

  db.prepare(
    `INSERT INTO apps (
      id, name, description, initial_url, user_agent_preset,
      api_key_prefix, api_key_hash, status, current_url, page_title,
      active_flag_id, cookies_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', ?, '', NULL, 0, ?, ?)`
  ).run(
    id,
    input.name.trim(),
    (input.description ?? '').trim(),
    input.initialUrl,
    input.userAgentPreset ?? 'chrome-mac',
    prefix,
    hash,
    input.initialUrl,
    now,
    now
  );

  const app = getAppById(id)!;
  return { app, rawApiKey: rawKey };
}

export function rotateAppApiKey(appId: string): { app: BrowserApp; rawApiKey: string } | null {
  const existing = getAppById(appId);
  if (!existing) return null;
  const { rawKey, prefix, hash } = generateApiKey();
  const now = new Date().toISOString();
  db.prepare('UPDATE apps SET api_key_prefix = ?, api_key_hash = ?, updated_at = ? WHERE id = ?').run(
    prefix,
    hash,
    now,
    appId
  );
  return { app: getAppById(appId)!, rawApiKey: rawKey };
}

export function updateAppState(
  appId: string,
  patch: Partial<{
    status: AppStatus;
    currentUrl: string;
    pageTitle: string;
    activeFlagId: string | null;
    cookiesCount: number;
    lastFrameUrl: string | null;
  }>
): BrowserApp | null {
  const existing = getAppById(appId);
  if (!existing) return null;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE apps SET
      status = ?,
      current_url = ?,
      page_title = ?,
      active_flag_id = ?,
      cookies_count = ?,
      last_frame_url = ?,
      updated_at = ?
    WHERE id = ?`
  ).run(
    patch.status ?? existing.status,
    patch.currentUrl ?? existing.currentUrl,
    patch.pageTitle ?? existing.pageTitle,
    patch.activeFlagId !== undefined ? patch.activeFlagId : existing.activeFlagId,
    patch.cookiesCount !== undefined ? patch.cookiesCount : existing.cookiesCount,
    patch.lastFrameUrl !== undefined ? patch.lastFrameUrl : existing.lastFrameUrl,
    now,
    appId
  );

  return getAppById(appId);
}

export function deleteApp(appId: string): boolean {
  const res = db.prepare('DELETE FROM apps WHERE id = ?').run(appId);
  const statePath = getProfileStatePath(appId);
  if (fs.existsSync(statePath)) {
    fs.unlinkSync(statePath);
  }
  return res.changes > 0;
}

export function createFlag(input: {
  appId: string;
  reason: string;
  expectedSelector?: string;
  expectedText?: string;
  targetUrl: string;
  snapshotText?: string;
  screenshotDataUrl?: string | null;
}): InterventionFlag {
  const id = `flg_${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO flags (
      id, app_id, reason, expected_selector, expected_text, target_url,
      snapshot_text, screenshot_data_url, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
  ).run(
    id,
    input.appId,
    input.reason.trim(),
    (input.expectedSelector ?? '').trim(),
    (input.expectedText ?? '').trim(),
    input.targetUrl,
    (input.snapshotText ?? '').slice(0, 2000),
    input.screenshotDataUrl ?? null,
    now
  );

  updateAppState(input.appId, {
    status: 'flagged',
    activeFlagId: id,
    currentUrl: input.targetUrl,
  });

  return getFlagById(id)!;
}

export function getFlagById(flagId: string): InterventionFlag | null {
  const row = db
    .prepare(
      `SELECT f.*, a.name as app_name
       FROM flags f
       LEFT JOIN apps a ON a.id = f.app_id
       WHERE f.id = ?`
    )
    .get(flagId) as Record<string, unknown> | undefined;
  return row ? mapFlagRow(row) : null;
}

export function listFlags(statusFilter?: FlagStatus): InterventionFlag[] {
  const sql = statusFilter
    ? `SELECT f.*, a.name as app_name FROM flags f LEFT JOIN apps a ON a.id = f.app_id WHERE f.status = ? ORDER BY f.created_at DESC LIMIT 100`
    : `SELECT f.*, a.name as app_name FROM flags f LEFT JOIN apps a ON a.id = f.app_id ORDER BY CASE WHEN f.status = 'open' THEN 0 ELSE 1 END, f.created_at DESC LIMIT 100`;

  const rows = (
    statusFilter ? db.prepare(sql).all(statusFilter) : db.prepare(sql).all()
  ) as Record<string, unknown>[];
  return rows.map(mapFlagRow);
}

export function resolveFlag(
  flagId: string,
  status: 'resolved' | 'dismissed',
  resolutionNote?: string
): InterventionFlag | null {
  const existing = getFlagById(flagId);
  if (!existing) return null;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE flags SET status = ?, resolution_note = ?, resolved_at = ? WHERE id = ?`
  ).run(status, resolutionNote?.trim() || null, now, flagId);

  const app = getAppById(existing.appId);
  if (app && app.activeFlagId === flagId) {
    updateAppState(existing.appId, {
      status: status === 'resolved' ? 'resolved' : 'idle',
      activeFlagId: null,
    });
  }

  return getFlagById(flagId);
}

export function resolveOpenFlagsForApp(
  appId: string,
  status: 'resolved' | 'dismissed',
  resolutionNote?: string
): InterventionFlag[] {
  const openFlags = db
    .prepare("SELECT id FROM flags WHERE app_id = ? AND status = 'open'")
    .all(appId) as { id: string }[];

  const updated: InterventionFlag[] = [];
  for (const row of openFlags) {
    const res = resolveFlag(row.id, status, resolutionNote);
    if (res) updated.push(res);
  }
  return updated;
}

export function addLog(input: {
  appId: string;
  level: LogLevel;
  action: string;
  url?: string;
  details?: string;
  durationMs?: number | null;
}): ActivityLog {
  const id = `log_${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO logs (id, app_id, level, action, url, details, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.appId,
    input.level,
    input.action,
    input.url ?? '',
    input.details ?? '',
    input.durationMs ?? null,
    now
  );

  const row = db.prepare('SELECT * FROM logs WHERE id = ?').get(id) as Record<string, unknown>;
  return mapLogRow(row);
}

export function listLogs(appId?: string, limit = 60): ActivityLog[] {
  const rows = appId
    ? (db
        .prepare('SELECT * FROM logs WHERE app_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(appId, limit) as Record<string, unknown>[])
    : (db
        .prepare('SELECT * FROM logs ORDER BY created_at DESC LIMIT ?')
        .all(limit) as Record<string, unknown>[]);
  return rows.map(mapLogRow);
}

export function seedInitialApps(localOrigin: string): void {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM apps').get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const { app: cloudGate } = createApp({
    id: 'app_cloudgate_demo',
    name: 'CloudGate Research',
    description: 'Isolated crawler for Cloudflare-gated market intelligence feeds.',
    initialUrl: `${localOrigin}/sandbox/captcha-gate`,
    userAgentPreset: 'chrome-mac',
  });

  const { app: acmePortal } = createApp({
    id: 'app_acme_portal',
    name: 'Acme Partner Portal',
    description: 'Authenticated session scraper for partner account ledger exports.',
    initialUrl: `${localOrigin}/sandbox/member-portal`,
    userAgentPreset: 'chrome-win',
  });

  addLog({
    appId: cloudGate.id,
    level: 'info',
    action: 'app.provisioned',
    url: cloudGate.initialUrl,
    details: 'Isolated Chromium context initialized with dedicated storage state.',
  });

  addLog({
    appId: acmePortal.id,
    level: 'info',
    action: 'app.provisioned',
    url: acmePortal.initialUrl,
    details: 'Isolated Chromium context initialized with dedicated storage state.',
  });
}
