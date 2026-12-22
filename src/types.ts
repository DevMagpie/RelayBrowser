export type AppStatus = 'idle' | 'active' | 'flagged' | 'resolved' | 'error';

export type FlagStatus = 'open' | 'resolved' | 'dismissed';

export type LogLevel = 'info' | 'warn' | 'error' | 'success';

export type UserAgentPreset = 'chrome-mac' | 'chrome-win' | 'chrome-linux';

export interface BrowserApp {
  id: string;
  name: string;
  description: string;
  initialUrl: string;
  userAgentPreset: UserAgentPreset;
  apiKeyPrefix: string;
  status: AppStatus;
  currentUrl: string;
  pageTitle: string;
  activeFlagId: string | null;
  cookiesCount: number;
  lastFrameUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InterventionFlag {
  id: string;
  appId: string;
  appName?: string;
  reason: string;
  expectedSelector: string;
  expectedText: string;
  targetUrl: string;
  snapshotText: string;
  screenshotDataUrl: string | null;
  status: FlagStatus;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ActivityLog {
  id: string;
  appId: string;
  level: LogLevel;
  action: string;
  url: string;
  details: string;
  durationMs: number | null;
  createdAt: string;
}

export interface ScrapeRequestPayload {
  url: string;
  waitForSelector?: string;
  extractSelector?: string;
  expectedText?: string;
  timeoutMs?: number;
  autoFlagOnMissing?: boolean;
  flagReason?: string;
}

export interface ScrapeResult {
  ok: boolean;
  flagged?: boolean;
  flagId?: string;
  url: string;
  title: string;
  statusCode: number | null;
  extractedText: string;
  extractedHtml: string;
  cookiesCount: number;
  durationMs: number;
  error?: string;
}

export interface WsServerMessage {
  type:
    | 'frame'
    | 'app:updated'
    | 'app:deleted'
    | 'flag:created'
    | 'flag:resolved'
    | 'log:created'
    | 'stream:status';
  appId?: string;
  data?: string;
  url?: string;
  title?: string;
  streaming?: boolean;
  app?: BrowserApp;
  flag?: InterventionFlag;
  log?: ActivityLog;
}
