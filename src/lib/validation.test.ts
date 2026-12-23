import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateTargetUrl,
  normalizeCoordinate,
  transitionSessionStatus,
  extractDomainLabel,
  buildClientSnippets,
} from './validation';

test('validateTargetUrl allows public https URLs and normalizes missing scheme', () => {
  const res1 = validateTargetUrl('https://news.ycombinator.com/newest');
  assert.equal(res1.valid, true);
  assert.equal(res1.url, 'https://news.ycombinator.com/newest');
  assert.equal(res1.isSandbox, false);

  const res2 = validateTargetUrl('example.com/pricing');
  assert.equal(res2.valid, true);
  assert.equal(res2.url, 'https://example.com/pricing');
});

test('validateTargetUrl allows built-in /sandbox/ paths on local origin', () => {
  const res = validateTargetUrl('/sandbox/captcha-gate', 'http://127.0.0.1:3000');
  assert.equal(res.valid, true);
  assert.equal(res.isSandbox, true);
  assert.equal(res.url, 'http://127.0.0.1:3000/sandbox/captcha-gate');

  const resLocalhost = validateTargetUrl(
    'http://localhost:3000/sandbox/member-portal',
    'http://127.0.0.1:3000'
  );
  assert.equal(resLocalhost.valid, true);
  assert.equal(resLocalhost.isSandbox, true);
});

test('validateTargetUrl blocks SSRF private networks, metadata, and unsafe schemes', () => {
  const blocked = [
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1:3000/api/console/apps',
    'http://localhost:3000/admin',
    'http://10.0.0.5/internal',
    'http://192.168.1.1/router',
    'http://172.16.4.2/db',
    'javascript:alert(1)',
    'file:///etc/passwd',
    '',
  ];

  for (const url of blocked) {
    const res = validateTargetUrl(url, 'http://127.0.0.1:3000');
    assert.equal(res.valid, false, `Expected ${url} to be blocked`);
  }
});

test('normalizeCoordinate maps and clamps display rect points to 1280x800 viewport', () => {
  const rect = { left: 100, top: 50, width: 640, height: 400 };
  assert.deepEqual(normalizeCoordinate(420, 250, rect, 1280, 800), {
    x: 640,
    y: 400,
  });
  assert.deepEqual(normalizeCoordinate(0, 0, rect, 1280, 800), {
    x: 0,
    y: 0,
  });
  assert.deepEqual(normalizeCoordinate(2000, 2000, rect, 1280, 800), {
    x: 1280,
    y: 800,
  });
});

test('transitionSessionStatus preserves flagged state until human resolves or dismisses', () => {
  assert.equal(transitionSessionStatus('idle', 'NAVIGATE'), 'active');
  assert.equal(transitionSessionStatus('active', 'FLAG'), 'flagged');
  assert.equal(transitionSessionStatus('flagged', 'NAVIGATE'), 'flagged');
  assert.equal(transitionSessionStatus('flagged', 'HUMAN_RESOLVE'), 'resolved');
  assert.equal(transitionSessionStatus('resolved', 'SCRAPE_OK'), 'active');
  assert.equal(transitionSessionStatus('flagged', 'DISMISS'), 'idle');
});

test('extractDomainLabel and buildClientSnippets format expected outputs', () => {
  assert.equal(
    extractDomainLabel('http://127.0.0.1:3000/sandbox/captcha-gate'),
    '/sandbox/captcha-gate'
  );
  assert.equal(extractDomainLabel('https://portal.example.com/login'), 'portal.example.com');

  const snippets = buildClientSnippets('http://localhost:3000', 'app-123', 'rb_test_xxx');
  assert.ok(snippets.curl.includes('/api/v1/apps/app-123/scrape'));
  assert.ok(snippets.node.includes('flags/${res.flagId}/wait'));
  assert.ok(snippets.python.includes('Bearer rb_test_xxx'));
});

test('openapi.json is valid JSON describing all RelayBrowser v1 endpoints', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const spec = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'openapi.json'), 'utf-8')
  );
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.paths['/api/v1/apps/{appId}/state']);
  assert.ok(spec.paths['/api/v1/apps/{appId}/scrape']);
  assert.ok(spec.paths['/api/v1/apps/{appId}/flag']);
  assert.ok(spec.paths['/api/v1/apps/{appId}/flags/{flagId}']);
  assert.ok(spec.paths['/api/v1/apps/{appId}/flags/{flagId}/wait']);
  assert.ok(spec.paths['/api/v1/pair']);
  assert.ok(spec.paths['/api/v1/desktop/bundle']);
  assert.ok(spec.components.securitySchemes.BearerAuth);
  assert.ok(spec.components.securitySchemes.AppKeyHeader);
});

test('buildDesktopBundleZip packages Electron companion app as valid PKZIP', async () => {
  const { buildDesktopBundleZip } = await import('../../server/desktopBundle');
  const zip = buildDesktopBundleZip(process.cwd());
  assert.ok(zip.length > 1000);
  // PKZIP local file header signature 0x04034b50
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const ascii = zip.toString('utf-8');
  assert.ok(ascii.includes('relaybrowser-desktop/package.json'));
  assert.ok(ascii.includes('relaybrowser-desktop/main.cjs'));
  assert.ok(ascii.includes('relaybrowser-desktop/relaybrowser-client.js'));
  assert.ok(ascii.includes('relaybrowser-desktop/openapi.json'));
});
