'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  validateTargetUrl,
  normalizeOrigin,
  generateApiKey,
  verifyApiKeyHash,
  buildCorsHeaders,
  isOriginAllowedForApp,
  extractBearerToken,
} = require('./security.cjs');
const { DesktopStore } = require('./store.cjs');

test('validateTargetUrl allows public https URLs and blocks private/loopback targets', () => {
  assert.equal(validateTargetUrl('https://archiveofourown.org/works/123').valid, true);
  assert.equal(validateTargetUrl('example.com/chapter-1').url, 'https://example.com/chapter-1');
  assert.equal(validateTargetUrl('http://127.0.0.1:47290/api/health').valid, false);
  assert.equal(validateTargetUrl('http://localhost:3000').valid, false);
  assert.equal(validateTargetUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateTargetUrl('http://192.168.1.10').valid, false);
  assert.equal(validateTargetUrl('javascript:alert(1)').valid, false);
  assert.equal(
    validateTargetUrl('http://127.0.0.1:3000/sandbox/captcha-gate', { allowLocalTargets: true }).valid,
    true
  );
});

test('normalizeOrigin strips paths and rejects invalid origins', () => {
  assert.equal(normalizeOrigin('https://archiver.example.com/app/library'), 'https://archiver.example.com');
  assert.equal(normalizeOrigin('http://localhost:5173/'), 'http://localhost:5173');
  assert.equal(normalizeOrigin('null'), null);
  assert.equal(normalizeOrigin('ftp://files.example.com'), null);
});

test('generateApiKey and verifyApiKeyHash use timing-safe matching', () => {
  const { rawKey, prefix, hash } = generateApiKey();
  assert.ok(rawKey.startsWith('rb_local_'));
  assert.equal(prefix, rawKey.slice(0, 16));
  assert.equal(verifyApiKeyHash(hash, rawKey), true);
  assert.equal(verifyApiKeyHash(hash, `${rawKey}x`), false);
  assert.equal(verifyApiKeyHash(hash, ''), false);
});

test('buildCorsHeaders reflects only approved origins and sets PNA header', () => {
  const denied = buildCorsHeaders('https://evil.example.com', ['https://archiver.example.com'], {
    isPrivateNetworkRequest: true,
  });
  assert.equal(denied['Access-Control-Allow-Origin'], undefined);
  assert.equal(denied['Access-Control-Allow-Private-Network'], undefined);

  const allowed = buildCorsHeaders('https://archiver.example.com', ['https://archiver.example.com'], {
    isPrivateNetworkRequest: true,
  });
  assert.equal(allowed['Access-Control-Allow-Origin'], 'https://archiver.example.com');
  assert.equal(allowed['Access-Control-Allow-Private-Network'], 'true');

  const discovery = buildCorsHeaders('https://new-archiver.example.com', [], {
    allowDiscoveryOrigin: true,
    isPrivateNetworkRequest: true,
  });
  assert.equal(discovery['Access-Control-Allow-Origin'], 'https://new-archiver.example.com');
});

test('isOriginAllowedForApp and extractBearerToken enforce isolation', () => {
  const app = { allowedOrigins: ['https://archiver.example.com'] };
  assert.equal(isOriginAllowedForApp(app, undefined), true);
  assert.equal(isOriginAllowedForApp(app, 'https://archiver.example.com'), true);
  assert.equal(isOriginAllowedForApp(app, 'https://other.example.com'), false);

  assert.equal(extractBearerToken({ authorization: 'Bearer rb_local_abc' }), 'rb_local_abc');
  assert.equal(extractBearerToken({ 'x-app-key': 'rb_local_xyz' }), 'rb_local_xyz');
});

test('DesktopStore persists isolated apps, masks hashes, and resolves flags', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-desktop-test-'));
  try {
    const store = new DesktopStore(tmpDir);
    const { app, rawApiKey } = store.createApp({
      name: 'Fanfic Archiver',
      description: 'Local archive helper',
      initialUrl: 'https://example.com',
      allowedOrigin: 'https://archiver.example.com',
    });

    assert.equal(app.apiKeyHash, undefined);
    assert.deepEqual(app.allowedOrigins, ['https://archiver.example.com']);
    assert.equal(store.verifyAppApiKey(app.id, rawApiKey), true);
    assert.equal(store.verifyAppApiKey(app.id, 'wrong'), false);

    const flag = store.createFlag({
      appId: app.id,
      reason: 'Login required',
      expectedSelector: '#chapter-body',
      targetUrl: 'https://example.com/ch1',
    });
    assert.equal(store.getAppById(app.id).status, 'flagged');

    const resolved = store.resolveFlag(flag.id, 'resolved', 'Signed in');
    assert.equal(resolved.status, 'resolved');
    assert.equal(store.getAppById(app.id).status, 'resolved');

    // Re-open from disk to verify durability
    const reloaded = new DesktopStore(tmpDir);
    assert.equal(reloaded.listApps().length, 1);
    assert.equal(reloaded.listFlags()[0].status, 'resolved');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
