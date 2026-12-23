'use strict';

const crypto = require('node:crypto');

const PRIVATE_HOST_PATTERNS = [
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

function isPrivateIpv4(host) {
  const parts = String(host).split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;

  const [a, b] = nums;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function validateTargetUrl(rawUrl, options = {}) {
  const allowLocalTargets = Boolean(options.allowLocalTargets);
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'URL cannot be empty.' };
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    candidate = `https://${trimmed}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { valid: false, error: 'Enter a valid http(s) URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only http and https URLs are permitted.' };
  }

  if (!allowLocalTargets) {
    const hostname = parsed.hostname.toLowerCase();
    if (
      PRIVATE_HOST_PATTERNS.some((p) => p.test(hostname)) ||
      isPrivateIpv4(hostname) ||
      hostname.includes('::ffff:')
    ) {
      return {
        valid: false,
        error: 'Private network, loopback, and metadata addresses are blocked.',
      };
    }
  }

  return { valid: true, url: parsed.toString() };
}

function normalizeOrigin(rawOrigin) {
  if (!rawOrigin || typeof rawOrigin !== 'string') return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex');
}

function generateApiKey() {
  const token = crypto.randomBytes(24).toString('base64url');
  const rawKey = `rb_local_${token}`;
  return {
    rawKey,
    prefix: rawKey.slice(0, 16),
    hash: hashApiKey(rawKey),
  };
}

function verifyApiKeyHash(expectedHash, providedKey) {
  if (!expectedHash || !providedKey || typeof providedKey !== 'string') {
    return false;
  }
  const providedHash = hashApiKey(providedKey);
  const a = Buffer.from(expectedHash, 'hex');
  const b = Buffer.from(providedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildCorsHeaders(requestOrigin, allowedOrigins = [], options = {}) {
  const { allowDiscoveryOrigin = false, isPrivateNetworkRequest = false } = options;
  const normalized = normalizeOrigin(requestOrigin);
  const headers = {
    Vary: 'Origin, Access-Control-Request-Private-Network',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-App-Key',
  };

  if (normalized) {
    const isApproved = allowedOrigins.includes(normalized);
    if (allowDiscoveryOrigin || isApproved) {
      headers['Access-Control-Allow-Origin'] = normalized;
      if (isPrivateNetworkRequest) {
        headers['Access-Control-Allow-Private-Network'] = 'true';
      }
    }
  }

  return headers;
}

function isOriginAllowedForApp(app, requestOrigin) {
  // Non-browser local scripts (CLI, curl, Node, Python) omit the Origin header.
  if (!requestOrigin) return true;
  const normalized = normalizeOrigin(requestOrigin);
  if (!normalized) return false;
  return Array.isArray(app.allowedOrigins) && app.allowedOrigins.includes(normalized);
}

function extractBearerToken(headers = {}) {
  const auth = headers.authorization || headers.Authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const headerKey = headers['x-app-key'] || headers['X-App-Key'];
  if (typeof headerKey === 'string') {
    return headerKey.trim();
  }
  return '';
}

module.exports = {
  isPrivateIpv4,
  validateTargetUrl,
  normalizeOrigin,
  hashApiKey,
  generateApiKey,
  verifyApiKeyHash,
  buildCorsHeaders,
  isOriginAllowedForApp,
  extractBearerToken,
};
