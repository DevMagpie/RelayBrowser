import type { AppStatus } from '../types';

export interface UrlValidationResult {
  valid: boolean;
  url?: string;
  isSandbox?: boolean;
  error?: string;
}

const PRIVATE_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /\.localhost$/i,
  /^metadata\.google\.internal$/i,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^\[::1\]$/,
  /^::$/,
  /^fe[89ab][0-9a-f]:/i,
  /^f[cd][0-9a-f]{2}:/i,
];

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;

  const [a, b] = nums;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  return false;
}

export function validateTargetUrl(
  rawUrl: string,
  localOrigin = 'http://127.0.0.1:3000'
): UrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'URL cannot be empty.' };
  }

  let candidate = trimmed;
  if (trimmed.startsWith('/sandbox/')) {
    candidate = `${localOrigin.replace(/\/$/, '')}${trimmed}`;
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    candidate = `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { valid: false, error: 'Enter a valid http(s) URL or /sandbox/ path.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only http and https URLs are permitted.' };
  }

  const normalizedLocal = new URL(localOrigin);
  const isSameSandbox =
    parsed.pathname.startsWith('/sandbox/') &&
    (parsed.origin === normalizedLocal.origin ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost');

  if (isSameSandbox) {
    const safeUrl = `${normalizedLocal.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
    return { valid: true, url: safeUrl, isSandbox: true };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(hostname)) ||
    isPrivateIpv4(hostname) ||
    hostname.includes('::ffff:')
  ) {
    return {
      valid: false,
      error: 'Private network, loopback, and metadata addresses are blocked.',
    };
  }

  return { valid: true, url: parsed.toString(), isSandbox: false };
}

export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function normalizeCoordinate(
  clientX: number,
  clientY: number,
  rect: ViewportRect,
  viewportWidth = 1280,
  viewportHeight = 800
): { x: number; y: number } {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0 };
  }
  const relX = (clientX - rect.left) / rect.width;
  const relY = (clientY - rect.top) / rect.height;
  const clampedX = Math.max(0, Math.min(1, relX));
  const clampedY = Math.max(0, Math.min(1, relY));
  return {
    x: Math.round(clampedX * viewportWidth),
    y: Math.round(clampedY * viewportHeight),
  };
}

export type SessionEvent =
  | 'NAVIGATE'
  | 'SCRAPE_OK'
  | 'FLAG'
  | 'HUMAN_RESOLVE'
  | 'DISMISS'
  | 'ERROR'
  | 'RESET';

export function transitionSessionStatus(
  current: AppStatus,
  event: SessionEvent
): AppStatus {
  switch (event) {
    case 'NAVIGATE':
      return current === 'flagged' ? 'flagged' : 'active';
    case 'SCRAPE_OK':
      return 'active';
    case 'FLAG':
      return 'flagged';
    case 'HUMAN_RESOLVE':
      return 'resolved';
    case 'DISMISS':
      return 'idle';
    case 'ERROR':
      return current === 'flagged' ? 'flagged' : 'error';
    case 'RESET':
      return 'idle';
    default:
      return current;
  }
}

export function extractDomainLabel(rawUrl: string): string {
  if (!rawUrl) return 'about:blank';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname.startsWith('/sandbox/')) {
      return parsed.pathname;
    }
    return parsed.hostname;
  } catch {
    return rawUrl;
  }
}

export function buildClientSnippets(
  baseUrl: string,
  appId: string,
  apiKeyHint = 'YOUR_APP_API_KEY'
): { curl: string; node: string; python: string } {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const scrapeEndpoint = `${cleanBase}/api/v1/apps/${appId}/scrape`;
  const flagEndpoint = `${cleanBase}/api/v1/apps/${appId}/flag`;

  const curl = `# 1. Attempt scrape
curl -X POST "${scrapeEndpoint}" \\
  -H "Authorization: Bearer ${apiKeyHint}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com/protected",
    "extractSelector": "#protected-report",
    "expectedText": "Revenue",
    "autoFlagOnMissing": true
  }'

# 2. If flagged (flagId returned), wait for human fix then retry:
curl -H "Authorization: Bearer ${apiKeyHint}" \\
  "${cleanBase}/api/v1/apps/${appId}/flags/FLAG_ID/wait?timeoutMs=60000"`;

  const node = `const BASE = "${cleanBase}/api/v1/apps/${appId}";
const HEADERS = {
  "Authorization": "Bearer ${apiKeyHint}",
  "Content-Type": "application/json"
};

async function scrapeWithHumanLoop(payload) {
  let res = await fetch(\`\${BASE}/scrape\`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ ...payload, autoFlagOnMissing: true })
  }).then(r => r.json());

  if (!res.ok && res.flagId) {
    console.log("Flagged for human intervention:", res.flagId);
    // Long-poll until human marks fixed in RelayBrowser UI
    const wait = await fetch(\`\${BASE}/flags/\${res.flagId}/wait?timeoutMs=120000\`, {
      headers: HEADERS
    }).then(r => r.json());

    if (wait.status === "resolved") {
      res = await fetch(\`\${BASE}/scrape\`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify(payload)
      }).then(r => r.json());
    }
  }
  return res;
}`;

  const python = `import requests

BASE = "${cleanBase}/api/v1/apps/${appId}"
HEADERS = {"Authorization": "Bearer ${apiKeyHint}"}

def scrape_with_human_loop(url: str, selector: str):
    r = requests.post(f"{BASE}/scrape", headers=HEADERS, json={
        "url": url,
        "extractSelector": selector,
        "autoFlagOnMissing": True,
    }).json()

    if not r.get("ok") and r.get("flagId"):
        # Waits until human fixes captcha/login & clicks Mark Fixed
        wait = requests.get(
            f"{BASE}/flags/{r['flagId']}/wait",
            headers=HEADERS,
            params={"timeoutMs": 120000},
            timeout=125,
        ).json()
        if wait.get("status") == "resolved":
            r = requests.post(f"{BASE}/scrape", headers=HEADERS, json={
                "url": url,
                "extractSelector": selector,
            }).json()
    return r`;

  return { curl, node, python };
}
