import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserManager } from './server/browserManager';
import { buildDesktopBundleZip } from './server/desktopBundle';
import { registerSandboxRoutes } from './server/sandboxRoutes';
import {
  addLog,
  createApp,
  createFlag,
  deleteApp,
  getAppById,
  listApps,
  listFlags,
  listLogs,
  resolveFlag,
  resolveOpenFlagsForApp,
  rotateAppApiKey,
  seedInitialApps,
  verifyAppApiKey,
} from './server/store';
import { notifyFlagWaiters, waitForFlagResolution } from './server/waiters';
import { wsHub } from './server/wsHub';
import { validateTargetUrl } from './src/lib/validation';
import type { FlagStatus, ScrapeRequestPayload, UserAgentPreset } from './src/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const LOCAL_ORIGIN = `http://127.0.0.1:${PORT}`;

function extractBearerToken(req: Request): string {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const headerKey = req.headers['x-app-key'];
  if (typeof headerKey === 'string') {
    return headerKey.trim();
  }
  return '';
}

function requireAppApiKey(req: Request, res: Response, next: NextFunction): void {
  const appId = String(req.params.appId || '');
  const app = getAppById(appId);
  if (!app) {
    res.status(404).json({ error: 'App not found' });
    return;
  }

  const token = extractBearerToken(req);
  if (!token || !verifyAppApiKey(appId, token)) {
    res.status(401).json({ error: 'Invalid or missing app API key' });
    return;
  }

  next();
}

async function startServer(): Promise<void> {
  browserManager.setLocalOrigin(LOCAL_ORIGIN);
  seedInitialApps(LOCAL_ORIGIN);

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Built-in isolated demo target pages for CAPTCHA & Login workflows
  registerSandboxRoutes(app);

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'RelayBrowser' });
  });

  // Self-hosted OpenAPI specification for importing into external clients
  app.get('/api/v1/openapi.json', (_req, res) => {
    res.sendFile(path.resolve(__dirname, 'openapi.json'));
  });

  // Downloadable Electron local desktop companion source bundle (.zip)
  app.get('/api/v1/desktop/bundle', (_req, res) => {
    try {
      const zip = buildDesktopBundleZip(process.cwd());
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="relaybrowser-desktop.zip"');
      res.setHeader('Content-Length', String(zip.length));
      res.send(zip);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to build desktop bundle',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Operator Console Endpoints (/api/console/*)
  // ---------------------------------------------------------------------------
  app.get('/api/console/apps', (_req, res) => {
    res.json({ apps: listApps() });
  });

  app.post('/api/console/apps', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const rawUrl = typeof req.body?.initialUrl === 'string' ? req.body.initialUrl.trim() : '';
    const userAgentPreset = (req.body?.userAgentPreset as UserAgentPreset) || 'chrome-mac';

    if (!name || name.length > 80) {
      res.status(400).json({ error: 'App name is required (max 80 characters).' });
      return;
    }

    const validated = validateTargetUrl(rawUrl, LOCAL_ORIGIN);
    if (!validated.valid || !validated.url) {
      res.status(400).json({ error: validated.error || 'Invalid initial URL.' });
      return;
    }

    const created = createApp({
      name,
      description,
      initialUrl: validated.url,
      userAgentPreset,
    });

    const log = addLog({
      appId: created.app.id,
      level: 'info',
      action: 'app.created',
      url: created.app.initialUrl,
      details: `Created isolated app profile "${created.app.name}".`,
    });

    wsHub.broadcastEvent({ type: 'app:updated', app: created.app });
    wsHub.broadcastEvent({ type: 'log:created', log });

    res.status(201).json(created);
  });

  app.delete('/api/console/apps/:appId', async (req, res) => {
    const appId = String(req.params.appId);
    const existing = getAppById(appId);
    if (!existing) {
      res.status(404).json({ error: 'App not found' });
      return;
    }

    await browserManager.destroySession(appId);
    deleteApp(appId);
    wsHub.broadcastEvent({ type: 'app:deleted', appId });
    res.json({ ok: true });
  });

  app.post('/api/console/apps/:appId/rotate-key', (req, res) => {
    const appId = String(req.params.appId);
    const rotated = rotateAppApiKey(appId);
    if (!rotated) {
      res.status(404).json({ error: 'App not found' });
      return;
    }
    const log = addLog({
      appId,
      level: 'info',
      action: 'app.key_rotated',
      details: `Rotated API key (prefix ${rotated.app.apiKeyPrefix}...).`,
    });
    wsHub.broadcastEvent({ type: 'app:updated', app: rotated.app });
    wsHub.broadcastEvent({ type: 'log:created', log });
    res.json(rotated);
  });

  app.post('/api/console/apps/:appId/navigate', async (req, res) => {
    const appId = String(req.params.appId);
    const existing = getAppById(appId);
    if (!existing) {
      res.status(404).json({ error: 'App not found' });
      return;
    }

    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    try {
      const result = await browserManager.navigate(appId, rawUrl);
      res.json({ ok: true, ...result, app: getAppById(appId) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Navigation failed';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/console/apps/:appId/control', async (req, res) => {
    const appId = String(req.params.appId);
    const existing = getAppById(appId);
    if (!existing) {
      res.status(404).json({ error: 'App not found' });
      return;
    }

    const action = String(req.body?.action || '');
    try {
      if (action === 'back') {
        await browserManager.goBack(appId);
      } else if (action === 'forward') {
        await browserManager.goForward(appId);
      } else if (action === 'reload') {
        await browserManager.reload(appId);
      } else if (action === 'clear-cookies') {
        await browserManager.clearSessionData(appId);
      } else {
        res.status(400).json({ error: 'Unsupported control action' });
        return;
      }
      res.json({ ok: true, app: getAppById(appId) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Control failed' });
    }
  });

  app.post('/api/console/apps/:appId/simulate-scrape', async (req, res) => {
    const appId = String(req.params.appId);
    const existing = getAppById(appId);
    if (!existing) {
      res.status(404).json({ error: 'App not found' });
      return;
    }

    const payload: ScrapeRequestPayload = {
      url: typeof req.body?.url === 'string' ? req.body.url : existing.currentUrl || existing.initialUrl,
      waitForSelector: typeof req.body?.waitForSelector === 'string' ? req.body.waitForSelector : undefined,
      extractSelector: typeof req.body?.extractSelector === 'string' ? req.body.extractSelector : undefined,
      expectedText: typeof req.body?.expectedText === 'string' ? req.body.expectedText : undefined,
      timeoutMs: typeof req.body?.timeoutMs === 'number' ? req.body.timeoutMs : 3500,
      autoFlagOnMissing: Boolean(req.body?.autoFlagOnMissing ?? true),
      flagReason: typeof req.body?.flagReason === 'string' ? req.body.flagReason : undefined,
    };

    try {
      const result = await browserManager.scrape(appId, payload);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Scrape failed' });
    }
  });

  app.post('/api/console/apps/:appId/resolve', (req, res) => {
    const appId = String(req.params.appId);
    const existing = getAppById(appId);
    if (!existing) {
      res.status(404).json({ error: 'App not found' });
      return;
    }

    const resolutionStatus = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
    const note = typeof req.body?.note === 'string' ? req.body.note : '';

    const resolvedFlags = resolveOpenFlagsForApp(appId, resolutionStatus, note);
    for (const flag of resolvedFlags) {
      notifyFlagWaiters(flag);
      wsHub.broadcastEvent({ type: 'flag:resolved', flag });
    }

    const updatedApp = getAppById(appId);
    if (updatedApp) {
      wsHub.broadcastEvent({ type: 'app:updated', app: updatedApp });
    }

    const log = addLog({
      appId,
      level: 'success',
      action: resolutionStatus === 'resolved' ? 'human.resolved' : 'human.dismissed',
      url: updatedApp?.currentUrl || '',
      details:
        note ||
        (resolutionStatus === 'resolved'
          ? 'Human operator fixed session and signaled remote program to retry.'
          : 'Human operator dismissed flag.'),
    });
    wsHub.broadcastEvent({ type: 'log:created', log });

    res.json({ ok: true, app: updatedApp, resolvedFlags });
  });

  app.get('/api/console/flags', (req, res) => {
    const status = typeof req.query.status === 'string' ? (req.query.status as FlagStatus) : undefined;
    res.json({ flags: listFlags(status) });
  });

  app.get('/api/console/flags/:flagId/wait', async (req, res) => {
    const flagId = String(req.params.flagId);
    const timeoutMs = Number(req.query.timeoutMs || 60_000);
    const result = await waitForFlagResolution(flagId, timeoutMs, () =>
      listFlags().find((f) => f.id === flagId) || null
    );
    if (result.status === 'not_found') {
      res.status(404).json({ error: 'Flag not found' });
      return;
    }
    res.json(result);
  });

  app.post('/api/console/flags/:flagId/resolve', (req, res) => {
    const flagId = String(req.params.flagId);
    const status = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
    const note = typeof req.body?.note === 'string' ? req.body.note : '';

    const flag = resolveFlag(flagId, status, note);
    if (!flag) {
      res.status(404).json({ error: 'Flag not found' });
      return;
    }

    notifyFlagWaiters(flag);
    wsHub.broadcastEvent({ type: 'flag:resolved', flag });

    const updatedApp = getAppById(flag.appId);
    if (updatedApp) {
      wsHub.broadcastEvent({ type: 'app:updated', app: updatedApp });
    }

    const log = addLog({
      appId: flag.appId,
      level: 'success',
      action: status === 'resolved' ? 'human.resolved' : 'human.dismissed',
      url: flag.targetUrl,
      details: note || 'Human operator resolved flag from Attention Queue.',
    });
    wsHub.broadcastEvent({ type: 'log:created', log });

    res.json({ ok: true, flag, app: updatedApp });
  });

  app.get('/api/console/logs', (req, res) => {
    const appId = typeof req.query.appId === 'string' ? req.query.appId : undefined;
    res.json({ logs: listLogs(appId, 80) });
  });

  // ---------------------------------------------------------------------------
  // External Remote Program Scraping API (/api/v1/apps/:appId/*)
  // ---------------------------------------------------------------------------
  app.get('/api/v1/apps/:appId/state', requireAppApiKey, (req, res) => {
    const appRecord = getAppById(String(req.params.appId));
    res.json({ app: appRecord });
  });

  app.post('/api/v1/apps/:appId/scrape', requireAppApiKey, async (req, res) => {
    const appId = String(req.params.appId);
    const existing = getAppById(appId)!;

    const payload: ScrapeRequestPayload = {
      url: typeof req.body?.url === 'string' ? req.body.url : existing.currentUrl || existing.initialUrl,
      waitForSelector: typeof req.body?.waitForSelector === 'string' ? req.body.waitForSelector : undefined,
      extractSelector: typeof req.body?.extractSelector === 'string' ? req.body.extractSelector : undefined,
      expectedText: typeof req.body?.expectedText === 'string' ? req.body.expectedText : undefined,
      timeoutMs: typeof req.body?.timeoutMs === 'number' ? req.body.timeoutMs : 5000,
      autoFlagOnMissing: Boolean(req.body?.autoFlagOnMissing ?? true),
      flagReason: typeof req.body?.flagReason === 'string' ? req.body.flagReason : undefined,
    };

    try {
      const result = await browserManager.scrape(appId, payload);
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid scrape request' });
    }
  });

  app.post('/api/v1/apps/:appId/flag', requireAppApiKey, async (req, res) => {
    const appId = String(req.params.appId);
    const existing = getAppById(appId)!;

    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'Remote program could not locate expected content.';
    const expectedSelector = typeof req.body?.expectedSelector === 'string' ? req.body.expectedSelector : '';
    const expectedText = typeof req.body?.expectedText === 'string' ? req.body.expectedText : '';

    const snap = await browserManager.captureSnapshot(appId).catch(() => ({
      url: existing.currentUrl || existing.initialUrl,
      title: existing.pageTitle,
      text: '',
      screenshotDataUrl: null,
    }));

    const targetUrl =
      typeof req.body?.url === 'string' && req.body.url.trim() ? req.body.url.trim() : snap.url;

    const flag = createFlag({
      appId,
      reason,
      expectedSelector,
      expectedText,
      targetUrl,
      snapshotText: typeof req.body?.snapshotText === 'string' ? req.body.snapshotText : snap.text,
      screenshotDataUrl: snap.screenshotDataUrl,
    });

    const log = addLog({
      appId,
      level: 'warn',
      action: 'remote.flagged',
      url: targetUrl,
      details: reason,
    });

    const updatedApp = getAppById(appId);
    if (updatedApp) wsHub.broadcastEvent({ type: 'app:updated', app: updatedApp });
    wsHub.broadcastEvent({ type: 'flag:created', flag });
    wsHub.broadcastEvent({ type: 'log:created', log });

    res.status(202).json({
      flagId: flag.id,
      status: flag.status,
      waitUrl: `/api/v1/apps/${appId}/flags/${flag.id}/wait`,
    });
  });

  app.get('/api/v1/apps/:appId/flags/:flagId', requireAppApiKey, (req, res) => {
    const flag = listFlags().find(
      (f) => f.id === String(req.params.flagId) && f.appId === String(req.params.appId)
    );
    if (!flag) {
      res.status(404).json({ error: 'Flag not found' });
      return;
    }
    res.json({ flag });
  });

  app.get('/api/v1/apps/:appId/flags/:flagId/wait', requireAppApiKey, async (req, res) => {
    const appId = String(req.params.appId);
    const flagId = String(req.params.flagId);
    const timeoutMs = Number(req.query.timeoutMs || 60_000);

    const result = await waitForFlagResolution(flagId, timeoutMs, () => {
      const f = listFlags().find((item) => item.id === flagId && item.appId === appId);
      return f || null;
    });

    if (result.status === 'not_found') {
      res.status(404).json({ error: 'Flag not found' });
      return;
    }
    res.json(result);
  });

  // ---------------------------------------------------------------------------
  // Frontend Serving (Vite dev middleware or static dist/)
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = http.createServer(app);

  wsHub.attach(server, {
    onSubscribe: async (appId, client) => {
      await browserManager.subscribeViewer(appId, client);
    },
    onUnsubscribe: (appId) => {
      void browserManager.unsubscribeViewer(appId);
    },
    onMouse: async (appId, payload) => {
      await browserManager.dispatchMouse(appId, payload);
    },
    onKey: async (appId, payload) => {
      await browserManager.dispatchKey(appId, payload.key);
    },
    onInsertText: async (appId, text) => {
      await browserManager.insertText(appId, text);
    },
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`RelayBrowser server listening on http://0.0.0.0:${PORT}`);
  });

  const gracefulExit = async () => {
    await browserManager.shutdown();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => {
    void gracefulExit();
  });
  process.on('SIGTERM', () => {
    void gracefulExit();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
