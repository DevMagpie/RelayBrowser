import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function registerSandboxRoutes(app: Express): void {
  app.get('/sandbox/captcha-gate', (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const cleared = Boolean(cookies.rb_cf_clearance && cookies.rb_cf_clearance.startsWith('ok_'));

    if (cleared) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Q4 Market Intelligence — Verified Access</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 48px 32px; }
      .wrap { max-width: 820px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px; }
      .kicker { font-size: 12px; font-weight: 600; color: #16a34a; letter-spacing: 0.04em; text-transform: uppercase; margin-bottom: 8px; }
      h1 { font-size: 26px; margin: 0 0 8px; }
      p.sub { color: #475569; margin: 0 0 24px; line-height: 1.5; }
      table { width: 100%; border-collapse: collapse; font-size: 14px; }
      th, td { text-align: left; padding: 12px 10px; border-bottom: 1px solid #e2e8f0; }
      th { color: #64748b; font-weight: 600; font-size: 12px; text-transform: uppercase; }
      td.num { text-align: right; font-variant-numeric: tabular-nums; font-family: monospace; }
      .actions { margin-top: 24px; display: flex; justify-content: space-between; align-items: center; }
      button { padding: 8px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font-size: 13px; }
    </style>
  </head>
  <body>
    <div class="wrap" id="protected-report">
      <div class="kicker">Clearance Cookie Verified · Session Active</div>
      <h1>Q4 Semiconductor Supply Index</h1>
      <p class="sub">Protected research feed unlocked for this isolated browser profile.</p>
      <table>
        <thead>
          <tr><th>Segment</th><th>Lead Time</th><th style="text-align:right">Index Price</th><th style="text-align:right">QoQ Delta</th></tr>
        </thead>
        <tbody>
          <tr><td>HBM3e Memory Stack</td><td>18 weeks</td><td class="num">$412.50</td><td class="num">+14.2%</td></tr>
          <tr><td>3nm Foundry Wafer</td><td>24 weeks</td><td class="num">$19,840.00</td><td class="num">+6.8%</td></tr>
          <tr><td>CoWoS Interposer</td><td>16 weeks</td><td class="num">$1,295.00</td><td class="num">+11.5%</td></tr>
        </tbody>
      </table>
      <div class="actions">
        <span style="font-size:12px;color:#64748b;">Token: ${cookies.rb_cf_clearance.slice(0, 14)}</span>
        <button onclick="document.cookie='rb_cf_clearance=; Max-Age=0; path=/'; location.reload();">Reset Challenge</button>
      </div>
    </div>
  </body>
</html>`);
      return;
    }

    const rayId = crypto.randomBytes(8).toString('hex');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Just a moment... — Security Checkpoint</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f172a; color: #f8fafc; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
      .card { width: 460px; background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 32px; box-shadow: 0 20px 50px rgba(0,0,0,0.4); }
      h1 { font-size: 22px; margin: 0 0 8px; font-weight: 600; }
      p { color: #94a3b8; font-size: 14px; line-height: 1.5; margin: 0 0 24px; }
      .challenge-box { background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 18px 20px; display: flex; align-items: center; justify-content: space-between; cursor: pointer; user-select: none; }
      .challenge-box:hover { border-color: #3b82f6; }
      .left { display: flex; align-items: center; gap: 14px; }
      #verify-btn { width: 28px; height: 28px; border-radius: 6px; border: 2px solid #64748b; background: #1e293b; cursor: pointer; display: flex; align-items: center; justify-content: center; color: #fff; font-size: 16px; }
      #verify-btn.verified { background: #16a34a; border-color: #16a34a; }
      .brand { font-size: 12px; color: #64748b; text-align: right; }
      .ray { margin-top: 20px; font-size: 12px; color: #64748b; font-family: monospace; }
    </style>
  </head>
  <body>
    <div class="card" id="captcha-challenge">
      <h1>research-feed.sandbox</h1>
      <p>Checking if the site connection is secure. Complete the human verification step below to access <strong>Q4 Market Intelligence</strong>.</p>
      <div class="challenge-box" onclick="solveChallenge()">
        <div class="left">
          <button id="verify-btn" type="button" aria-label="Verify you are human"></button>
          <span id="status-label" style="font-size:15px;font-weight:500;">Verify you are human</span>
        </div>
        <div class="brand">CloudGate<br/>Turnstile</div>
      </div>
      <div class="ray">Ray ID: ${rayId}</div>
    </div>
    <script>
      function solveChallenge() {
        const btn = document.getElementById('verify-btn');
        const label = document.getElementById('status-label');
        btn.classList.add('verified');
        btn.textContent = '✓';
        label.textContent = 'Verification complete. Loading report...';
        document.cookie = 'rb_cf_clearance=ok_${rayId}; path=/; max-age=86400';
        setTimeout(() => location.reload(), 350);
      }
    </script>
  </body>
</html>`);
  });

  app.get('/sandbox/member-portal', (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const sessionUser = cookies.rb_portal_user;

    if (sessionUser) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Acme Partner Portal — Account Ledger</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 40px 32px; }
      .wrap { max-width: 820px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px 32px; }
      .top { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 24px; }
      h1 { font-size: 22px; margin: 0; }
      .user { font-size: 13px; color: #475569; }
      table { width: 100%; border-collapse: collapse; font-size: 14px; }
      th, td { text-align: left; padding: 12px 10px; border-bottom: 1px solid #e2e8f0; }
      th { color: #64748b; font-size: 12px; text-transform: uppercase; }
      td.num { text-align: right; font-variant-numeric: tabular-nums; font-family: monospace; }
      button { padding: 7px 14px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font-size: 13px; }
    </style>
  </head>
  <body>
    <div class="wrap" id="account-ledger">
      <div class="top">
        <div>
          <h1>Acme Partner Account Ledger</h1>
          <div class="user">Signed in as <strong>${sessionUser.replace(/[<>&"']/g, '')}</strong></div>
        </div>
        <button onclick="document.cookie='rb_portal_user=; Max-Age=0; path=/'; location.reload();">Sign out</button>
      </div>
      <table>
        <thead>
          <tr><th>Invoice ID</th><th>Region</th><th>Status</th><th style="text-align:right">Settlement</th></tr>
        </thead>
        <tbody>
          <tr><td>INV-2026-8841</td><td>US-East</td><td>Cleared</td><td class="num">$14,280.00</td></tr>
          <tr><td>INV-2026-8849</td><td>EU-Central</td><td>Cleared</td><td class="num">$9,640.00</td></tr>
          <tr><td>INV-2026-8853</td><td>AP-Northeast</td><td>Pending</td><td class="num">$6,120.00</td></tr>
        </tbody>
      </table>
    </div>
  </body>
</html>`);
      return;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Sign In — Acme Partner Portal</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
      .panel { width: 420px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px; box-shadow: 0 10px 30px rgba(15,23,42,0.06); }
      h1 { font-size: 22px; margin: 0 0 6px; }
      p { color: #64748b; font-size: 14px; margin: 0 0 20px; }
      label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; color: #334155; }
      input { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; margin-bottom: 16px; }
      button { width: 100%; padding: 11px; border: 0; border-radius: 8px; background: #2563eb; color: #fff; font-weight: 600; font-size: 14px; cursor: pointer; }
      button:hover { background: #1d4ed8; }
      .hint { margin-top: 16px; padding: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 12px; color: #475569; line-height: 1.5; }
      .err { color: #dc2626; font-size: 13px; margin-bottom: 12px; display: none; }
    </style>
  </head>
  <body>
    <div class="panel" id="login-wall">
      <h1>Acme Partner Portal</h1>
      <p>Sign in to access private settlement ledgers and invoices.</p>
      <div class="err" id="err-msg">Please enter an email and password to continue.</div>
      <form onsubmit="handleLogin(event)">
        <label for="email">Work Email</label>
        <input id="email" name="email" type="email" placeholder="analyst@acme.example" required />
        <label for="password">Password</label>
        <input id="password" name="password" type="password" placeholder="Enter password" required />
        <button type="submit">Sign In to Portal</button>
      </form>
      <div class="hint">
        Sandbox test credentials: <strong>analyst@acme.example</strong> / <strong>demo-pass</strong><br/>
        (Any non-empty email & password works in this isolated sandbox.)
      </div>
    </div>
    <script>
      function handleLogin(e) {
        e.preventDefault();
        const email = document.getElementById('email').value.trim();
        const pass = document.getElementById('password').value.trim();
        if (!email || !pass) {
          document.getElementById('err-msg').style.display = 'block';
          return;
        }
        document.cookie = 'rb_portal_user=' + encodeURIComponent(email) + '; path=/; max-age=86400';
        location.reload();
      }
    </script>
  </body>
</html>`);
  });
}
