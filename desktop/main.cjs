'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, Notification, session } = require('electron');
const {
  buildCorsHeaders,
  extractBearerToken,
  isOriginAllowedForApp,
  normalizeOrigin,
  validateTargetUrl,
} = require('./lib/security.cjs');
const { DesktopStore } = require('./lib/store.cjs');

const PORT = Number(process.env.RELAYBROWSER_PORT || 47290);
const HOST = '127.0.0.1';
const ALLOW_LOCAL_TARGETS = process.env.ALLOW_LOCAL_TARGETS === '1';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let store = null;
let mainWindow = null;
let apiServer = null;

// Map<appId, { win: BrowserWindow, opLock: Promise<unknown> }>
const appWindows = new Map();
// Map<flagId, Set<(flag) => void>>
const flagWaiters = new Map();
// Map<pairId, { id, name, description, initialUrl, origin, createdAt, resolve }>
const pendingPairings = new Map();

function broadcastToUi(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function getPartitionName(appId) {
  const safe = String(appId).replace(/[^a-zA-Z0-9_-]/g, '');
  return `persist:rb_${safe}`;
}

function notifyFlagWaiters(flag) {
  const set = flagWaiters.get(flag.id);
  if (!set) return;
  for (const cb of [...set]) cb(flag);
}

function waitForFlagResolution(flagId, timeoutMs) {
  const current = store.getFlagById(flagId);
  if (!current) return Promise.resolve({ status: 'not_found', flag: null });
  if (current.status === 'resolved' || current.status === 'dismissed') {
    return Promise.resolve({ status: current.status, flag: current });
  }

  return new Promise((resolve) => {
    const bounded = Math.max(1000, Math.min(Number(timeoutMs) || 60000, 180000));
    let settled = false;

    const cleanup = () => {
      const set = flagWaiters.get(flagId);
      if (set) {
        set.delete(onResolved);
        if (set.size === 0) flagWaiters.delete(flagId);
      }
      clearTimeout(timer);
    };

    const onResolved = (flag) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ status: flag.status === 'dismissed' ? 'dismissed' : 'resolved', flag });
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ status: 'timeout', flag: store.getFlagById(flagId) });
    }, bounded);

    if (!flagWaiters.has(flagId)) flagWaiters.set(flagId, new Set());
    flagWaiters.get(flagId).add(onResolved);
  });
}

function ensureAppWindow(appId, { show = false } = {}) {
  const appRecord = store.getAppById(appId);
  if (!appRecord) throw new Error('App not found');

  const existing = appWindows.get(appId);
  if (existing && !existing.win.isDestroyed()) {
    if (show) {
      existing.win.show();
      existing.win.focus();
    }
    return existing;
  }

  const partition = getPartitionName(appId);
  const isolatedSession = session.fromPartition(partition);

  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    show,
    title: `${appRecord.name} — RelayBrowser`,
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.on('close', (event) => {
    // Keep session alive in background when user closes the popup window
    if (!app.isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  const syncMeta = async () => {
    if (win.isDestroyed()) return;
    const url = win.webContents.getURL() || appRecord.currentUrl;
    const title = win.webContents.getTitle() || '';
    const cookies = await isolatedSession.cookies.get({}).catch(() => []);
    const current = store.getAppById(appId);
    if (!current) return;
    const updated = store.updateAppState(appId, {
      currentUrl: url,
      pageTitle: title,
      cookiesCount: cookies.length,
    });
    if (updated) broadcastToUi('app:updated', updated);
  };

  win.webContents.on('did-navigate', () => void syncMeta());
  win.webContents.on('did-finish-load', () => void syncMeta());
  win.webContents.on('page-title-updated', () => void syncMeta());

  // Keep popups/OAuth inside the same isolated partition
  win.webContents.setWindowOpenHandler(({ url }) => {
    const check = validateTargetUrl(url, { allowLocalTargets: ALLOW_LOCAL_TARGETS });
    if (check.valid) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 960,
          height: 700,
          webPreferences: {
            partition,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    return { action: 'deny' };
  });

  const entry = { win, session: isolatedSession, opLock: Promise.resolve() };
  appWindows.set(appId, entry);

  const initialCheck = validateTargetUrl(appRecord.currentUrl || appRecord.initialUrl, {
    allowLocalTargets: ALLOW_LOCAL_TARGETS,
  });
  if (initialCheck.valid) {
    win.loadURL(initialCheck.url).catch(() => {});
  }

  return entry;
}

function runSerialized(entry, fn) {
  const next = entry.opLock.then(fn, fn);
  entry.opLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function captureSnapshot(appId) {
  const entry = ensureAppWindow(appId, { show: false });
  const win = entry.win;
  const url = win.webContents.getURL() || '';
  const title = win.webContents.getTitle() || '';
  let screenshotDataUrl = null;
  try {
    const image = await win.webContents.capturePage();
    screenshotDataUrl = `data:image/jpeg;base64,${image.toJPEG(72).toString('base64')}`;
  } catch {
    screenshotDataUrl = null;
  }
  const text = await win.webContents
    .executeJavaScript('String((document.body && document.body.innerText) || "").slice(0, 1500)')
    .catch(() => '');
  return { url, title, text, screenshotDataUrl };
}

function alertHumanOperator(appRecord, flag) {
  broadcastToUi('flag:created', flag);
  if (Notification.isSupported()) {
    const notif = new Notification({
      title: `Action needed: ${appRecord.name}`,
      body: flag.reason,
    });
    notif.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
      ensureAppWindow(appRecord.id, { show: true });
    });
    notif.show();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.flashFrame(true);
  }
}

async function executeScrape(appId, payload) {
  const started = Date.now();
  const appRecord = store.getAppById(appId);
  if (!appRecord) throw new Error('App not found');

  const rawUrl = payload.url || appRecord.currentUrl || appRecord.initialUrl;
  const validated = validateTargetUrl(rawUrl, { allowLocalTargets: ALLOW_LOCAL_TARGETS });
  if (!validated.valid) {
    throw new Error(validated.error || 'Invalid target URL');
  }

  const entry = ensureAppWindow(appId, { show: false });
  return runSerialized(entry, async () => {
    const { win, session: isolatedSession } = entry;
    const timeoutMs = Math.max(500, Math.min(Number(payload.timeoutMs) || 5000, 30000));

    try {
      await win.loadURL(validated.url);
    } catch (err) {
      const durationMs = Date.now() - started;
      const message = err && err.message ? err.message : 'Navigation failed';
      const snap = await captureSnapshot(appId);
      const log = store.addLog({
        appId,
        level: 'error',
        action: 'scrape.failed',
        url: validated.url,
        details: message,
        durationMs,
      });
      broadcastToUi('log:created', log);

      if (payload.autoFlagOnMissing) {
        const flag = store.createFlag({
          appId,
          reason: payload.flagReason || `Navigation failed: ${message}`,
          expectedSelector: payload.extractSelector || payload.waitForSelector || '',
          expectedText: payload.expectedText || '',
          targetUrl: validated.url,
          snapshotText: message,
          screenshotDataUrl: snap.screenshotDataUrl,
        });
        alertHumanOperator(appRecord, flag);
        broadcastToUi('app:updated', store.getAppById(appId));
        return {
          ok: false,
          flagged: true,
          flagId: flag.id,
          url: validated.url,
          title: '',
          statusCode: null,
          extractedText: '',
          extractedHtml: '',
          cookiesCount: 0,
          durationMs,
          error: message,
        };
      }
      return {
        ok: false,
        flagged: false,
        url: validated.url,
        title: '',
        statusCode: null,
        extractedText: '',
        extractedHtml: '',
        cookiesCount: 0,
        durationMs,
        error: message,
      };
    }

    const waitSelector = String(payload.waitForSelector || payload.extractSelector || '').trim();
    const extractSelector = String(payload.extractSelector || '').trim();
    const expectedText = String(payload.expectedText || '').trim();

    if (waitSelector) {
      const foundSelector = await win.webContents
        .executeJavaScript(
          `(async (sel, maxMs) => {
            const deadline = Date.now() + maxMs;
            while (Date.now() < deadline) {
              if (document.querySelector(sel)) return true;
              await new Promise((r) => setTimeout(r, 150));
            }
            return Boolean(document.querySelector(sel));
          })(${JSON.stringify(waitSelector)}, ${timeoutMs})`
        )
        .catch(() => false);
      if (!foundSelector) {
        // Still fall through to extract so we capture snapshot/body text for flagging
      }
    }

    const extracted = await win.webContents
      .executeJavaScript(
        `((sel) => {
          const target = sel ? document.querySelector(sel) : document.body;
          const bodyText = String((document.body && document.body.innerText) || '').trim();
          if (!target) return { found: false, text: '', html: '', bodyText };
          return {
            found: true,
            text: String(target.innerText || target.textContent || '').trim(),
            html: String(target.outerHTML || ''),
            bodyText,
          };
        })(${JSON.stringify(extractSelector)})`
      )
      .catch(() => ({ found: false, text: '', html: '', bodyText: '' }));

    const textMatched = expectedText
      ? extracted.text.includes(expectedText) || (!extractSelector && extracted.bodyText.includes(expectedText))
      : true;

    const cookies = await isolatedSession.cookies.get({}).catch(() => []);
    const title = win.webContents.getTitle() || '';
    const currentUrl = win.webContents.getURL() || validated.url;
    const durationMs = Date.now() - started;

    if (!extracted.found || !textMatched) {
      const reasons = [];
      if (!extracted.found) {
        reasons.push(`Expected selector "${extractSelector || waitSelector}" was not found`);
      }
      if (!textMatched) {
        reasons.push(`Expected text "${expectedText}" missing from page`);
      }
      const reason = String(payload.flagReason || reasons.join('; ') || 'Expected content missing');

      if (payload.autoFlagOnMissing) {
        const snap = await captureSnapshot(appId);
        const flag = store.createFlag({
          appId,
          reason,
          expectedSelector: waitSelector || extractSelector,
          expectedText,
          targetUrl: currentUrl,
          snapshotText: extracted.bodyText.slice(0, 1200),
          screenshotDataUrl: snap.screenshotDataUrl,
        });
        const log = store.addLog({
          appId,
          level: 'warn',
          action: 'scrape.flagged',
          url: currentUrl,
          details: reason,
          durationMs,
        });
        broadcastToUi('app:updated', store.getAppById(appId));
        broadcastToUi('log:created', log);
        alertHumanOperator(appRecord, flag);
        return {
          ok: false,
          flagged: true,
          flagId: flag.id,
          url: currentUrl,
          title,
          statusCode: 200,
          extractedText: '',
          extractedHtml: '',
          cookiesCount: cookies.length,
          durationMs,
          error: reason,
        };
      }

      const log = store.addLog({
        appId,
        level: 'warn',
        action: 'scrape.miss',
        url: currentUrl,
        details: reason,
        durationMs,
      });
      broadcastToUi('log:created', log);
      return {
        ok: false,
        flagged: false,
        url: currentUrl,
        title,
        statusCode: 200,
        extractedText: '',
        extractedHtml: '',
        cookiesCount: cookies.length,
        durationMs,
        error: reason,
      };
    }

    const updated = store.updateAppState(appId, {
      currentUrl,
      pageTitle: title,
      cookiesCount: cookies.length,
      status: store.getAppById(appId).status === 'flagged' ? 'flagged' : 'active',
    });
    const log = store.addLog({
      appId,
      level: 'success',
      action: 'scrape.succeeded',
      url: currentUrl,
      details: `Extracted ${extracted.text.length} chars (${cookies.length} cookies active).`,
      durationMs,
    });
    broadcastToUi('app:updated', updated);
    broadcastToUi('log:created', log);

    return {
      ok: true,
      flagged: false,
      url: currentUrl,
      title,
      statusCode: 200,
      extractedText: extracted.text,
      extractedHtml: extracted.html.slice(0, 12000),
      cookiesCount: cookies.length,
      durationMs,
    };
  });
}

function sendJson(res, statusCode, body, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function startLocalApiServer() {
  apiServer = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    const pathname = parsedUrl.pathname;
    const requestOrigin = req.headers.origin;
    const isPrivateNetwork = req.headers['access-control-request-private-network'] === 'true';

    const isDiscoveryRoute =
      pathname === '/api/health' ||
      pathname === '/api/v1/openapi.json' ||
      pathname === '/api/v1/pair';

    const corsHeaders = buildCorsHeaders(requestOrigin, store.listAllowedOrigins(), {
      allowDiscoveryOrigin: isDiscoveryRoute,
      isPrivateNetworkRequest: isPrivateNetwork || Boolean(requestOrigin),
    });

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(
          res,
          200,
          { ok: true, service: 'RelayBrowser', mode: 'desktop', version: '1.0.0', port: PORT },
          corsHeaders
        );
      }

      if (req.method === 'GET' && pathname === '/api/v1/openapi.json') {
        const specPath = path.join(__dirname, 'openapi.json');
        if (fs.existsSync(specPath)) {
          const spec = fs.readFileSync(specPath, 'utf-8');
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders });
          res.end(spec);
          return;
        }
        return sendJson(res, 404, { error: 'openapi.json not bundled' }, corsHeaders);
      }

      // Pairing handshake: external web app requests user approval to get an isolated partition & key
      if (req.method === 'POST' && pathname === '/api/v1/pair') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const description = String(body.description || '').trim();
        const rawInitialUrl = String(body.initialUrl || 'https://example.com').trim();
        const origin = normalizeOrigin(requestOrigin);

        if (!name || name.length > 80) {
          return sendJson(res, 400, { error: 'App name is required (max 80 chars).' }, corsHeaders);
        }

        const validated = validateTargetUrl(rawInitialUrl, {
          allowLocalTargets: ALLOW_LOCAL_TARGETS,
        });
        if (!validated.valid) {
          return sendJson(res, 400, { error: validated.error || 'Invalid initialUrl.' }, corsHeaders);
        }

        const pairId = `pair_${crypto.randomBytes(6).toString('hex')}`;
        const decision = await new Promise((resolve) => {
          const requestRecord = {
            id: pairId,
            name,
            description,
            initialUrl: validated.url,
            origin: origin || 'local-script',
            createdAt: new Date().toISOString(),
            resolve,
          };
          pendingPairings.set(pairId, requestRecord);
          broadcastToUi('pairing:requested', {
            id: requestRecord.id,
            name: requestRecord.name,
            description: requestRecord.description,
            initialUrl: requestRecord.initialUrl,
            origin: requestRecord.origin,
            createdAt: requestRecord.createdAt,
          });

          if (Notification.isSupported()) {
            const notif = new Notification({
              title: 'New app pairing request',
              body: `${name} (${requestRecord.origin}) wants an isolated RelayBrowser profile.`,
            });
            notif.on('click', () => {
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.show();
                mainWindow.focus();
              }
            });
            notif.show();
          }
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          }

          setTimeout(() => {
            if (pendingPairings.has(pairId)) {
              pendingPairings.delete(pairId);
              broadcastToUi('pairing:resolved', { id: pairId, approved: false });
              resolve({ approved: false, reason: 'Pairing request timed out.' });
            }
          }, 120000);
        });

        if (!decision.approved) {
          return sendJson(
            res,
            403,
            { error: decision.reason || 'Pairing request denied by user.' },
            corsHeaders
          );
        }

        return sendJson(
          res,
          201,
          {
            appId: decision.app.id,
            apiKey: decision.rawApiKey,
            app: decision.app,
            baseUrl: `http://${HOST}:${PORT}`,
          },
          corsHeaders
        );
      }

      // Scoped /api/v1/apps/:appId/* endpoints
      const appMatch = pathname.match(/^\/api\/v1\/apps\/([a-zA-Z0-9_-]+)\/(state|scrape|flag|flags\/([a-zA-Z0-9_-]+)(\/wait)?)$/);
      if (!appMatch) {
        return sendJson(res, 404, { error: 'Not found' }, corsHeaders);
      }

      const appId = appMatch[1];
      const subRoute = appMatch[2];
      const flagId = appMatch[3];
      const isWait = Boolean(appMatch[4]);

      const appRecord = store.getAppById(appId);
      if (!appRecord) {
        return sendJson(res, 404, { error: 'App not found' }, corsHeaders);
      }

      if (!isOriginAllowedForApp(appRecord, requestOrigin)) {
        return sendJson(res, 403, { error: 'Origin is not permitted for this app.' }, corsHeaders);
      }

      const token = extractBearerToken(req.headers);
      if (!token || !store.verifyAppApiKey(appId, token)) {
        return sendJson(res, 401, { error: 'Invalid or missing app API key' }, corsHeaders);
      }

      if (req.method === 'GET' && subRoute === 'state') {
        return sendJson(res, 200, { app: appRecord }, corsHeaders);
      }

      if (req.method === 'POST' && subRoute === 'scrape') {
        const body = await readJsonBody(req);
        const result = await executeScrape(appId, {
          url: typeof body.url === 'string' ? body.url : undefined,
          waitForSelector: typeof body.waitForSelector === 'string' ? body.waitForSelector : undefined,
          extractSelector: typeof body.extractSelector === 'string' ? body.extractSelector : undefined,
          expectedText: typeof body.expectedText === 'string' ? body.expectedText : undefined,
          timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : 5000,
          autoFlagOnMissing: body.autoFlagOnMissing !== false,
          flagReason: typeof body.flagReason === 'string' ? body.flagReason : undefined,
        });
        return sendJson(res, result.ok ? 200 : 422, result, corsHeaders);
      }

      if (req.method === 'POST' && subRoute === 'flag') {
        const body = await readJsonBody(req);
        const snap = await captureSnapshot(appId).catch(() => ({
          url: appRecord.currentUrl,
          text: '',
          screenshotDataUrl: null,
        }));
        const targetUrl =
          typeof body.url === 'string' && body.url.trim() ? body.url.trim() : snap.url;
        const flag = store.createFlag({
          appId,
          reason:
            typeof body.reason === 'string' && body.reason.trim()
              ? body.reason.trim()
              : 'Remote app could not locate expected content.',
          expectedSelector: typeof body.expectedSelector === 'string' ? body.expectedSelector : '',
          expectedText: typeof body.expectedText === 'string' ? body.expectedText : '',
          targetUrl,
          snapshotText: typeof body.snapshotText === 'string' ? body.snapshotText : snap.text,
          screenshotDataUrl: snap.screenshotDataUrl,
        });
        const log = store.addLog({
          appId,
          level: 'warn',
          action: 'remote.flagged',
          url: targetUrl,
          details: flag.reason,
        });
        broadcastToUi('app:updated', store.getAppById(appId));
        broadcastToUi('log:created', log);
        alertHumanOperator(appRecord, flag);
        return sendJson(
          res,
          202,
          {
            flagId: flag.id,
            status: flag.status,
            waitUrl: `/api/v1/apps/${appId}/flags/${flag.id}/wait`,
          },
          corsHeaders
        );
      }

      if (req.method === 'GET' && flagId && !isWait) {
        const flag = store.getFlagById(flagId);
        if (!flag || flag.appId !== appId) {
          return sendJson(res, 404, { error: 'Flag not found' }, corsHeaders);
        }
        return sendJson(res, 200, { flag }, corsHeaders);
      }

      if (req.method === 'GET' && flagId && isWait) {
        const existingFlag = store.getFlagById(flagId);
        if (!existingFlag || existingFlag.appId !== appId) {
          return sendJson(res, 404, { error: 'Flag not found' }, corsHeaders);
        }
        const timeoutMs = Number(parsedUrl.searchParams.get('timeoutMs') || 60000);
        const result = await waitForFlagResolution(flagId, timeoutMs);
        return sendJson(res, 200, result, corsHeaders);
      }

      return sendJson(res, 405, { error: 'Method not allowed' }, corsHeaders);
    } catch (err) {
      return sendJson(
        res,
        400,
        { error: err && err.message ? err.message : 'Request failed' },
        corsHeaders
      );
    }
  });

  apiServer.listen(PORT, HOST, () => {
    console.log(`RelayBrowser Desktop API listening on http://${HOST}:${PORT}`);
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    title: 'RelayBrowser Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  ipcMain.handle('rb:get-state', () => ({
    baseUrl: `http://${HOST}:${PORT}`,
    apps: store.listApps(),
    flags: store.listFlags(),
    logs: store.listLogs(undefined, 100),
    pendingPairings: [...pendingPairings.values()].map(
      ({ resolve: _omit, ...rest }) => rest
    ),
  }));

  ipcMain.handle('rb:create-app', (_evt, input) => {
    const validated = validateTargetUrl(input.initialUrl || 'https://example.com', {
      allowLocalTargets: ALLOW_LOCAL_TARGETS,
    });
    if (!validated.valid) {
      throw new Error(validated.error || 'Invalid URL');
    }
    const created = store.createApp({
      name: input.name,
      description: input.description,
      initialUrl: validated.url,
      allowedOrigin: input.allowedOrigin || null,
    });
    const log = store.addLog({
      appId: created.app.id,
      level: 'info',
      action: 'app.created',
      url: created.app.initialUrl,
      details: `Created isolated partition "${created.app.name}".`,
    });
    broadcastToUi('app:updated', created.app);
    broadcastToUi('log:created', log);
    return created;
  });

  ipcMain.handle('rb:delete-app', async (_evt, appId) => {
    const existing = appWindows.get(appId);
    if (existing) {
      appWindows.delete(appId);
      if (!existing.win.isDestroyed()) {
        existing.win.destroy();
      }
    }
    store.deleteApp(appId);
    broadcastToUi('app:deleted', appId);
    return { ok: true };
  });

  ipcMain.handle('rb:rotate-key', (_evt, appId) => {
    const rotated = store.rotateAppApiKey(appId);
    if (!rotated) throw new Error('App not found');
    broadcastToUi('app:updated', rotated.app);
    return rotated;
  });

  ipcMain.handle('rb:open-browser', (_evt, appId) => {
    ensureAppWindow(appId, { show: true });
    return { ok: true };
  });

  ipcMain.handle('rb:clear-session', async (_evt, appId) => {
    const entry = ensureAppWindow(appId, { show: false });
    await entry.session.clearStorageData();
    const updated = store.updateAppState(appId, { cookiesCount: 0 });
    const log = store.addLog({
      appId,
      level: 'info',
      action: 'profile.cleared',
      url: updated?.currentUrl || '',
      details: 'Cleared cookies, localStorage, and session storage for this partition.',
    });
    broadcastToUi('app:updated', updated);
    broadcastToUi('log:created', log);
    return { ok: true };
  });

  ipcMain.handle('rb:resolve-flag', (_evt, { flagId, status, note }) => {
    const resolved = store.resolveFlag(flagId, status, note);
    if (!resolved) throw new Error('Flag not found');
    notifyFlagWaiters(resolved);
    const updatedApp = store.getAppById(resolved.appId);
    const log = store.addLog({
      appId: resolved.appId,
      level: 'success',
      action: status === 'dismissed' ? 'human.dismissed' : 'human.resolved',
      url: resolved.targetUrl,
      details: note || 'Human operator resolved flag in desktop console.',
    });
    broadcastToUi('flag:resolved', resolved);
    broadcastToUi('app:updated', updatedApp);
    broadcastToUi('log:created', log);
    return resolved;
  });

  ipcMain.handle('rb:decide-pairing', (_evt, { pairId, approved }) => {
    const req = pendingPairings.get(pairId);
    if (!req) return { ok: false };
    pendingPairings.delete(pairId);
    broadcastToUi('pairing:resolved', { id: pairId, approved: Boolean(approved) });

    if (!approved) {
      req.resolve({ approved: false, reason: 'User denied pairing request.' });
      return { ok: true };
    }

    const created = store.createApp({
      name: req.name,
      description: req.description,
      initialUrl: req.initialUrl,
      allowedOrigin: req.origin === 'local-script' ? null : req.origin,
    });
    const log = store.addLog({
      appId: created.app.id,
      level: 'success',
      action: 'app.paired',
      url: req.initialUrl,
      details: `Approved pairing from ${req.origin}.`,
    });
    broadcastToUi('app:updated', created.app);
    broadcastToUi('log:created', log);
    ensureAppWindow(created.app.id, { show: true });
    req.resolve({ approved: true, app: created.app, rawApiKey: created.rawApiKey });
    return { ok: true, app: created.app };
  });
}

app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  store = new DesktopStore(path.join(app.getPath('userData'), 'relaybrowser'));
  registerIpcHandlers();
  startLocalApiServer();
  createMainWindow();
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (apiServer) apiServer.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
