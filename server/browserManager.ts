import fs from 'node:fs';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright-core';
import type { WebSocket } from 'ws';
import { transitionSessionStatus, validateTargetUrl } from '../src/lib/validation';
import type { ScrapeRequestPayload, ScrapeResult, UserAgentPreset } from '../src/types';
import {
  addLog,
  createFlag,
  getAppById,
  getProfileStatePath,
  updateAppState,
} from './store';
import { wsHub } from './wsHub';

const CHROMIUM_EXECUTABLE =
  process.env.CHROMIUM_PATH ||
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';

const USER_AGENTS: Record<UserAgentPreset, string> = {
  'chrome-mac':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'chrome-win':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'chrome-linux':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

interface AppSession {
  appId: string;
  context: BrowserContext;
  page: Page;
  cdp: CDPSession;
  streaming: boolean;
  latestFrame: string | null;
  opLock: Promise<unknown>;
  inputLock: Promise<unknown>;
}

class BrowserManager {
  private browser: Browser | null = null;
  private launching: Promise<Browser> | null = null;
  private sessions = new Map<string, AppSession>();
  private sessionInitLocks = new Map<string, Promise<AppSession>>();
  private localOrigin = 'http://127.0.0.1:3000';

  setLocalOrigin(origin: string): void {
    this.localOrigin = origin;
  }

  private async getBrowser(): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) {
      return this.browser;
    }
    if (this.launching) {
      return this.launching;
    }

    this.launching = chromium
      .launch({
        executablePath: fs.existsSync(CHROMIUM_EXECUTABLE) ? CHROMIUM_EXECUTABLE : undefined,
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
        ],
      })
      .then((b) => {
        this.browser = b;
        this.launching = null;
        b.on('disconnected', () => {
          this.browser = null;
          this.sessions.clear();
        });
        return b;
      })
      .catch((err) => {
        this.launching = null;
        throw err;
      });

    return this.launching;
  }

  async ensureSession(appId: string): Promise<AppSession> {
    const existing = this.sessions.get(appId);
    if (existing && !existing.page.isClosed()) {
      return existing;
    }

    const pending = this.sessionInitLocks.get(appId);
    if (pending) return pending;

    const initPromise = this.createSession(appId).finally(() => {
      this.sessionInitLocks.delete(appId);
    });
    this.sessionInitLocks.set(appId, initPromise);
    return initPromise;
  }

  private async createSession(appId: string): Promise<AppSession> {
    const app = getAppById(appId);
    if (!app) {
      throw new Error(`App ${appId} not found`);
    }

    const browser = await this.getBrowser();
    const statePath = getProfileStatePath(appId);
    const hasState = fs.existsSync(statePath);

    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent: USER_AGENTS[app.userAgentPreset] || USER_AGENTS['chrome-mac'],
      storageState: hasState ? statePath : undefined,
    });

    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);

    const session: AppSession = {
      appId,
      context,
      page,
      cdp,
      streaming: false,
      latestFrame: null,
      opLock: Promise.resolve(),
      inputLock: Promise.resolve(),
    };

    cdp.on('Page.screencastFrame', async (params: { data: string; sessionId: number }) => {
      try {
        await cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId });
      } catch {
        // Ignore ack error if session closed
      }
      const dataUrl = `data:image/jpeg;base64,${params.data}`;
      session.latestFrame = dataUrl;
      const currentApp = getAppById(appId);
      wsHub.broadcastFrame(
        appId,
        dataUrl,
        page.url(),
        currentApp?.pageTitle || ''
      );
    });

    page.on('framenavigated', async (frame) => {
      if (frame === page.mainFrame()) {
        await this.syncAppMetadata(session);
      }
    });

    page.on('load', async () => {
      await this.syncAppMetadata(session);
      await this.persistStorageState(session);
      await this.captureAndBroadcastFrame(session);
    });

    this.sessions.set(appId, session);

    const targetUrl = app.currentUrl || app.initialUrl;
    const validated = validateTargetUrl(targetUrl, this.localOrigin);
    if (validated.valid && validated.url) {
      try {
        await page.goto(validated.url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
        await this.syncAppMetadata(session);
        await this.persistStorageState(session);
        await this.captureAndBroadcastFrame(session);
      } catch {
        // Keep session open even if initial load fails
      }
    }

    return session;
  }

  private runSerialized<T>(session: AppSession, fn: () => Promise<T>): Promise<T> {
    const next = session.opLock.then(fn, fn);
    session.opLock = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private runInputSerialized<T>(session: AppSession, fn: () => Promise<T>): Promise<T> {
    const next = session.inputLock.then(fn, fn);
    session.inputLock = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private async syncAppMetadata(session: AppSession): Promise<void> {
    const app = getAppById(session.appId);
    if (!app) return;

    let title = app.pageTitle;
    try {
      title = await session.page.title();
    } catch {
      // Ignore during navigation transition
    }

    let cookiesCount = app.cookiesCount;
    try {
      const cookies = await session.context.cookies();
      cookiesCount = cookies.length;
    } catch {
      // Ignore
    }

    const url = session.page.url() || app.currentUrl;
    const nextStatus =
      app.status === 'flagged' ? 'flagged' : transitionSessionStatus(app.status, 'NAVIGATE');

    const updated = updateAppState(session.appId, {
      currentUrl: url,
      pageTitle: title,
      cookiesCount,
      status: nextStatus,
    });

    if (updated) {
      wsHub.broadcastEvent({ type: 'app:updated', app: updated });
    }
  }

  private async persistStorageState(session: AppSession): Promise<void> {
    try {
      const statePath = getProfileStatePath(session.appId);
      await session.context.storageState({ path: statePath });
    } catch {
      // Ignore transient persistence errors
    }
  }

  private async captureAndBroadcastFrame(session: AppSession): Promise<string | null> {
    try {
      const buf = await session.page.screenshot({ type: 'jpeg', quality: 72 });
      const dataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
      session.latestFrame = dataUrl;
      const app = getAppById(session.appId);
      wsHub.broadcastFrame(session.appId, dataUrl, session.page.url(), app?.pageTitle || '');
      return dataUrl;
    } catch {
      return session.latestFrame;
    }
  }

  async subscribeViewer(appId: string, client: WebSocket): Promise<void> {
    const session = await this.ensureSession(appId);
    if (session.latestFrame) {
      const app = getAppById(appId);
      wsHub.sendToClient(client, {
        type: 'frame',
        appId,
        data: session.latestFrame,
        url: session.page.url(),
        title: app?.pageTitle || '',
      });
    } else {
      await this.captureAndBroadcastFrame(session);
    }

    if (!session.streaming) {
      try {
        await session.cdp.send('Page.startScreencast', {
          format: 'jpeg',
          quality: 72,
          maxWidth: 1280,
          maxHeight: 800,
          everyNthFrame: 1,
        });
        session.streaming = true;
        wsHub.broadcastEvent({ type: 'stream:status', appId, streaming: true });
      } catch {
        // Ignore if already started
      }
    }
  }

  async unsubscribeViewer(appId: string): Promise<void> {
    const session = this.sessions.get(appId);
    if (!session) return;
    if (wsHub.getViewerCount(appId) === 0 && session.streaming) {
      try {
        await session.cdp.send('Page.stopScreencast');
      } catch {
        // Ignore
      }
      session.streaming = false;
      wsHub.broadcastEvent({ type: 'stream:status', appId, streaming: false });
    }
  }

  async navigate(appId: string, rawUrl: string): Promise<{ url: string; title: string }> {
    const validated = validateTargetUrl(rawUrl, this.localOrigin);
    if (!validated.valid || !validated.url) {
      throw new Error(validated.error || 'Invalid URL');
    }

    const session = await this.ensureSession(appId);
    return this.runSerialized(session, async () => {
      const started = Date.now();
      await session.page.goto(validated.url!, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      await this.syncAppMetadata(session);
      await this.persistStorageState(session);
      await this.captureAndBroadcastFrame(session);

      const title = await session.page.title();
      const log = addLog({
        appId,
        level: 'info',
        action: 'browser.navigate',
        url: session.page.url(),
        details: `Navigated to ${session.page.url()}`,
        durationMs: Date.now() - started,
      });
      wsHub.broadcastEvent({ type: 'log:created', log });
      return { url: session.page.url(), title };
    });
  }

  async goBack(appId: string): Promise<void> {
    const session = await this.ensureSession(appId);
    await this.runSerialized(session, async () => {
      await session.page.goBack({ waitUntil: 'domcontentloaded', timeout: 10_000 }).catch(() => null);
      await this.syncAppMetadata(session);
      await this.captureAndBroadcastFrame(session);
    });
  }

  async goForward(appId: string): Promise<void> {
    const session = await this.ensureSession(appId);
    await this.runSerialized(session, async () => {
      await session.page.goForward({ waitUntil: 'domcontentloaded', timeout: 10_000 }).catch(() => null);
      await this.syncAppMetadata(session);
      await this.captureAndBroadcastFrame(session);
    });
  }

  async reload(appId: string): Promise<void> {
    const session = await this.ensureSession(appId);
    await this.runSerialized(session, async () => {
      await session.page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
      await this.syncAppMetadata(session);
      await this.persistStorageState(session);
      await this.captureAndBroadcastFrame(session);
    });
  }

  async clearSessionData(appId: string): Promise<void> {
    const session = await this.ensureSession(appId);
    await this.runSerialized(session, async () => {
      await session.context.clearCookies();
      await session.page.evaluate(() => {
        try {
          localStorage.clear();
          sessionStorage.clear();
        } catch {
          // Ignore origin errors on about:blank
        }
      });
      const statePath = getProfileStatePath(appId);
      if (fs.existsSync(statePath)) {
        fs.unlinkSync(statePath);
      }
      await session.page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => null);
      await this.syncAppMetadata(session);
      await this.captureAndBroadcastFrame(session);

      const log = addLog({
        appId,
        level: 'info',
        action: 'profile.cleared',
        url: session.page.url(),
        details: 'Cleared isolated cookies, localStorage, and session storage.',
      });
      wsHub.broadcastEvent({ type: 'log:created', log });
    });
  }

  async dispatchMouse(
    appId: string,
    payload: {
      action: 'move' | 'down' | 'up' | 'click' | 'dblclick' | 'wheel';
      x: number;
      y: number;
      button?: 'left' | 'right' | 'middle';
      deltaX?: number;
      deltaY?: number;
    }
  ): Promise<void> {
    const session = await this.ensureSession(appId);
    const x = Math.max(0, Math.min(1280, payload.x));
    const y = Math.max(0, Math.min(800, payload.y));
    const button = payload.button || 'left';

    await this.runInputSerialized(session, async () => {
      if (payload.action === 'move') {
        await session.page.mouse.move(x, y);
        return;
      }
      if (payload.action === 'down') {
        await session.page.mouse.move(x, y);
        await session.page.mouse.down({ button });
        return;
      }
      if (payload.action === 'up') {
        await session.page.mouse.move(x, y);
        await session.page.mouse.up({ button });
        await this.syncAppMetadata(session);
        await this.persistStorageState(session);
        setTimeout(() => {
          void this.captureAndBroadcastFrame(session);
        }, 150);
        return;
      }
      if (payload.action === 'click') {
        await session.page.mouse.click(x, y, { button });
        await this.syncAppMetadata(session);
        await this.persistStorageState(session);
        setTimeout(() => {
          void this.captureAndBroadcastFrame(session);
        }, 180);
        return;
      }
      if (payload.action === 'dblclick') {
        await session.page.mouse.dblclick(x, y, { button });
        await this.syncAppMetadata(session);
        setTimeout(() => {
          void this.captureAndBroadcastFrame(session);
        }, 180);
        return;
      }
      if (payload.action === 'wheel') {
        await session.page.mouse.move(x, y);
        await session.page.mouse.wheel(payload.deltaX ?? 0, payload.deltaY ?? 0);
        setTimeout(() => {
          void this.captureAndBroadcastFrame(session);
        }, 80);
      }
    });
  }

  async dispatchKey(appId: string, key: string): Promise<void> {
    const session = await this.ensureSession(appId);
    await this.runInputSerialized(session, async () => {
      await session.page.keyboard.press(key);
      await this.syncAppMetadata(session);
      await this.persistStorageState(session);
      setTimeout(() => {
        void this.captureAndBroadcastFrame(session);
      }, 80);
    });
  }

  async insertText(appId: string, text: string): Promise<void> {
    const session = await this.ensureSession(appId);
    await this.runInputSerialized(session, async () => {
      await session.page.keyboard.insertText(text);
      setTimeout(() => {
        void this.captureAndBroadcastFrame(session);
      }, 80);
    });
  }

  async captureSnapshot(appId: string): Promise<{
    url: string;
    title: string;
    text: string;
    screenshotDataUrl: string | null;
  }> {
    const session = await this.ensureSession(appId);
    const screenshotDataUrl = await this.captureAndBroadcastFrame(session);
    const title = await session.page.title().catch(() => '');
    const text = await session.page
      .evaluate(() => (document.body?.innerText || '').slice(0, 1500))
      .catch(() => '');
    return {
      url: session.page.url(),
      title,
      text,
      screenshotDataUrl,
    };
  }

  async scrape(appId: string, input: ScrapeRequestPayload): Promise<ScrapeResult> {
    const started = Date.now();
    const validated = validateTargetUrl(input.url, this.localOrigin);
    if (!validated.valid || !validated.url) {
      throw new Error(validated.error || 'Invalid target URL');
    }

    const session = await this.ensureSession(appId);
    return this.runSerialized(session, async () => {
      const timeoutMs = Math.max(500, Math.min(input.timeoutMs ?? 4500, 30_000));
      let statusCode: number | null = null;

      try {
        const response = await session.page.goto(validated.url!, {
          waitUntil: 'domcontentloaded',
          timeout: Math.max(timeoutMs, 15_000),
        });
        statusCode = response?.status() ?? null;
      } catch (err) {
        const screenshotDataUrl = await this.captureAndBroadcastFrame(session);
        const durationMs = Date.now() - started;
        const message = err instanceof Error ? err.message : 'Navigation failed';
        const log = addLog({
          appId,
          level: 'error',
          action: 'scrape.failed',
          url: validated.url!,
          details: message,
          durationMs,
        });
        wsHub.broadcastEvent({ type: 'log:created', log });

        if (input.autoFlagOnMissing) {
          const flag = createFlag({
            appId,
            reason: input.flagReason || `Navigation failed: ${message}`,
            expectedSelector: input.extractSelector || input.waitForSelector || '',
            expectedText: input.expectedText || '',
            targetUrl: validated.url!,
            snapshotText: message,
            screenshotDataUrl,
          });
          wsHub.broadcastEvent({ type: 'flag:created', flag });
          const updatedApp = getAppById(appId);
          if (updatedApp) wsHub.broadcastEvent({ type: 'app:updated', app: updatedApp });
          return {
            ok: false,
            flagged: true,
            flagId: flag.id,
            url: validated.url!,
            title: '',
            statusCode,
            extractedText: '',
            extractedHtml: '',
            cookiesCount: updatedApp?.cookiesCount ?? 0,
            durationMs,
            error: message,
          };
        }

        return {
          ok: false,
          flagged: false,
          url: validated.url!,
          title: '',
          statusCode,
          extractedText: '',
          extractedHtml: '',
          cookiesCount: 0,
          durationMs,
          error: message,
        };
      }

      const selector = (input.waitForSelector || input.extractSelector || '').trim();
      let selectorMatched = true;

      if (selector) {
        try {
          await session.page.waitForSelector(selector, { timeout: timeoutMs });
        } catch {
          selectorMatched = false;
        }
      }

      const extracted = await session.page.evaluate((sel) => {
        const target = sel ? document.querySelector(sel) : document.body;
        const bodyText = (document.body?.innerText || '').trim();
        if (!target) {
          return { found: false, text: '', html: '', bodyText };
        }
        return {
          found: true,
          text: ((target as HTMLElement).innerText || target.textContent || '').trim(),
          html: target.outerHTML,
          bodyText,
        };
      }, input.extractSelector?.trim() || '');

      const expectedText = (input.expectedText || '').trim();
      const textMatched = expectedText
        ? extracted.text.includes(expectedText) || (!input.extractSelector && extracted.bodyText.includes(expectedText))
        : true;

      const title = await session.page.title().catch(() => '');
      const screenshotDataUrl = await this.captureAndBroadcastFrame(session);
      await this.persistStorageState(session);

      const cookies = await session.context.cookies().catch(() => []);
      const durationMs = Date.now() - started;

      const success = selectorMatched && extracted.found && textMatched;
      if (!success) {
        const reasonParts: string[] = [];
        if (!selectorMatched || !extracted.found) {
          reasonParts.push(`Expected selector "${selector || input.extractSelector}" was not found`);
        }
        if (!textMatched) {
          reasonParts.push(`Expected text "${expectedText}" missing from page`);
        }
        const reason = input.flagReason?.trim() || reasonParts.join('; ') || 'Expected content missing';

        if (input.autoFlagOnMissing) {
          const flag = createFlag({
            appId,
            reason,
            expectedSelector: selector || input.extractSelector || '',
            expectedText,
            targetUrl: session.page.url(),
            snapshotText: extracted.bodyText.slice(0, 1200),
            screenshotDataUrl,
          });

          updateAppState(appId, {
            currentUrl: session.page.url(),
            pageTitle: title,
            cookiesCount: cookies.length,
            status: 'flagged',
            activeFlagId: flag.id,
          });

          const log = addLog({
            appId,
            level: 'warn',
            action: 'scrape.flagged',
            url: session.page.url(),
            details: reason,
            durationMs,
          });

          const updatedApp = getAppById(appId);
          if (updatedApp) wsHub.broadcastEvent({ type: 'app:updated', app: updatedApp });
          wsHub.broadcastEvent({ type: 'flag:created', flag });
          wsHub.broadcastEvent({ type: 'log:created', log });

          return {
            ok: false,
            flagged: true,
            flagId: flag.id,
            url: session.page.url(),
            title,
            statusCode,
            extractedText: '',
            extractedHtml: '',
            cookiesCount: cookies.length,
            durationMs,
            error: reason,
          };
        }

        const log = addLog({
          appId,
          level: 'warn',
          action: 'scrape.miss',
          url: session.page.url(),
          details: reason,
          durationMs,
        });
        wsHub.broadcastEvent({ type: 'log:created', log });

        return {
          ok: false,
          flagged: false,
          url: session.page.url(),
          title,
          statusCode,
          extractedText: '',
          extractedHtml: '',
          cookiesCount: cookies.length,
          durationMs,
          error: reason,
        };
      }

      const currentApp = getAppById(appId);
      const nextStatus = currentApp?.status === 'flagged' ? 'flagged' : 'active';
      const updatedApp = updateAppState(appId, {
        currentUrl: session.page.url(),
        pageTitle: title,
        cookiesCount: cookies.length,
        status: nextStatus,
      });

      const log = addLog({
        appId,
        level: 'success',
        action: 'scrape.succeeded',
        url: session.page.url(),
        details: `Extracted ${extracted.text.length} chars (${cookies.length} cookies active).`,
        durationMs,
      });

      if (updatedApp) wsHub.broadcastEvent({ type: 'app:updated', app: updatedApp });
      wsHub.broadcastEvent({ type: 'log:created', log });

      return {
        ok: true,
        flagged: false,
        url: session.page.url(),
        title,
        statusCode,
        extractedText: extracted.text,
        extractedHtml: extracted.html.slice(0, 12_000),
        cookiesCount: cookies.length,
        durationMs,
      };
    });
  }

  async destroySession(appId: string): Promise<void> {
    const session = this.sessions.get(appId);
    if (!session) return;
    this.sessions.delete(appId);
    try {
      if (session.streaming) {
        await session.cdp.send('Page.stopScreencast').catch(() => null);
      }
      await session.context.close().catch(() => null);
    } catch {
      // Ignore cleanup errors
    }
  }

  async shutdown(): Promise<void> {
    for (const appId of [...this.sessions.keys()]) {
      await this.destroySession(appId);
    }
    if (this.browser) {
      await this.browser.close().catch(() => null);
      this.browser = null;
    }
  }
}

export const browserManager = new BrowserManager();
