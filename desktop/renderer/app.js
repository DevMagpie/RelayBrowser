'use strict';

const state = {
  baseUrl: 'http://127.0.0.1:47290',
  apps: [],
  flags: [],
  logs: [],
  pendingPairings: [],
  selectedAppId: null,
  freshKey: null,
};

const el = (id) => document.getElementById(id);

function renderPairingBanner() {
  const container = el('pairing-banner');
  container.replaceChildren();
  if (state.pendingPairings.length === 0) {
    container.classList.add('hidden');
    return;
  }
  container.classList.remove('hidden');

  for (const req of state.pendingPairings) {
    const card = document.createElement('div');
    card.className = 'pairing-card';

    const text = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = req.name;
    text.append(
      strong,
      document.createTextNode(` from ${req.origin} wants an isolated browser profile (${req.initialUrl}).`)
    );

    const actions = document.createElement('div');
    actions.className = 'pairing-actions';

    const denyBtn = document.createElement('button');
    denyBtn.type = 'button';
    denyBtn.className = 'btn';
    denyBtn.textContent = 'Deny';
    denyBtn.addEventListener('click', () => window.relayDesktop.decidePairing(req.id, false));

    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'btn btn-primary';
    approveBtn.textContent = 'Approve & Open';
    approveBtn.addEventListener('click', async () => {
      const res = await window.relayDesktop.decidePairing(req.id, true);
      if (res && res.app) {
        state.selectedAppId = res.app.id;
        render();
      }
    });

    actions.append(denyBtn, approveBtn);
    card.append(text, actions);
    container.append(card);
  }
}

function renderAppList() {
  el('app-count').textContent = String(state.apps.length);
  const list = el('app-list');
  list.replaceChildren();

  for (const app of state.apps) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `app-item${app.id === state.selectedAppId ? ' active' : ''}`;
    btn.addEventListener('click', () => {
      state.selectedAppId = app.id;
      state.freshKey = null;
      render();
    });

    const title = document.createElement('div');
    title.className = 'app-item-title';
    title.textContent = app.name;

    const meta = document.createElement('div');
    meta.className = 'app-item-meta';
    const statusSpan = document.createElement('span');
    if (app.status === 'flagged') {
      statusSpan.className = 'status-flagged';
      statusSpan.textContent = 'Flagged';
    } else if (app.status === 'resolved') {
      statusSpan.className = 'status-resolved';
      statusSpan.textContent = 'Fixed';
    } else {
      statusSpan.textContent = app.status;
    }

    const cookieLabel = `${app.cookiesCount} ${app.cookiesCount === 1 ? 'cookie' : 'cookies'}`;
    meta.append(statusSpan, document.createTextNode(` · ${cookieLabel}`));

    btn.append(title, meta);
    list.append(btn);
  }
}

function renderDetail() {
  const app = state.apps.find((a) => a.id === state.selectedAppId);
  if (!app) {
    el('empty-state').classList.remove('hidden');
    el('app-detail').classList.add('hidden');
    return;
  }

  el('empty-state').classList.add('hidden');
  el('app-detail').classList.remove('hidden');

  el('detail-name').textContent = app.name;
  const originText =
    app.allowedOrigins && app.allowedOrigins.length > 0
      ? app.allowedOrigins.join(', ')
      : 'Local scripts (no browser origin bound)';
  el('detail-meta').textContent = `Status: ${app.status} · ${app.cookiesCount} ${
    app.cookiesCount === 1 ? 'cookie' : 'cookies'
  }`;
  el('detail-id').textContent = app.id;
  el('detail-origin').textContent = originText;
  el('detail-url').textContent = app.currentUrl || app.initialUrl;

  const keyBox = el('fresh-key-box');
  if (state.freshKey && state.freshKey.appId === app.id) {
    keyBox.classList.remove('hidden');
    keyBox.textContent = `API key (copy now — stored hashed): ${state.freshKey.rawApiKey}`;
  } else {
    keyBox.classList.add('hidden');
  }

  const openFlag = state.flags.find((f) => f.appId === app.id && f.status === 'open');
  const flagBanner = el('flag-banner');
  flagBanner.replaceChildren();
  if (openFlag) {
    flagBanner.classList.remove('hidden');
    const info = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = 'Human Help Needed: ';
    info.append(strong, document.createTextNode(openFlag.reason));

    const actions = document.createElement('div');
    actions.className = 'pairing-actions';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn';
    openBtn.textContent = 'Open Browser';
    openBtn.addEventListener('click', () => window.relayDesktop.openBrowser(app.id));

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'btn';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', () =>
      window.relayDesktop.resolveFlag(openFlag.id, 'dismissed')
    );

    const resolveBtn = document.createElement('button');
    resolveBtn.type = 'button';
    resolveBtn.className = 'btn btn-primary';
    resolveBtn.textContent = 'Mark Fixed & Signal Retry';
    resolveBtn.addEventListener('click', () =>
      window.relayDesktop.resolveFlag(openFlag.id, 'resolved')
    );

    actions.append(openBtn, dismissBtn, resolveBtn);
    flagBanner.append(info, actions);
  } else {
    flagBanner.classList.add('hidden');
  }

  const logList = el('log-list');
  logList.replaceChildren();
  const appLogs = state.logs.filter((l) => l.appId === app.id).slice(0, 30);
  if (appLogs.length === 0) {
    const row = document.createElement('div');
    row.className = 'log-row muted';
    row.textContent = 'No activity yet for this profile.';
    logList.append(row);
  } else {
    for (const log of appLogs) {
      const row = document.createElement('div');
      row.className = 'log-row';
      const head = document.createElement('div');
      head.className = 'log-head';
      const act = document.createElement('strong');
      act.textContent = log.action;
      const time = document.createElement('span');
      time.className = 'muted';
      time.textContent = new Date(log.createdAt).toLocaleTimeString();
      head.append(act, time);
      const details = document.createElement('div');
      details.className = 'muted';
      details.textContent = log.details;
      row.append(head, details);
      logList.append(row);
    }
  }
}

function render() {
  el('local-endpoint').textContent = state.baseUrl;
  renderPairingBanner();
  renderAppList();
  renderDetail();
}

function upsertApp(app) {
  if (!app) return;
  const idx = state.apps.findIndex((a) => a.id === app.id);
  if (idx === -1) state.apps.push(app);
  else state.apps[idx] = app;
  if (!state.selectedAppId) state.selectedAppId = app.id;
}

async function init() {
  const initial = await window.relayDesktop.getState();
  Object.assign(state, initial);
  state.selectedAppId = state.apps[0]?.id || null;
  render();

  window.relayDesktop.onAppUpdated((app) => {
    upsertApp(app);
    render();
  });
  window.relayDesktop.onAppDeleted((appId) => {
    state.apps = state.apps.filter((a) => a.id !== appId);
    state.flags = state.flags.filter((f) => f.appId !== appId);
    state.logs = state.logs.filter((l) => l.appId !== appId);
    if (state.selectedAppId === appId) {
      state.selectedAppId = state.apps[0]?.id || null;
    }
    render();
  });
  window.relayDesktop.onFlagCreated((flag) => {
    if (!state.flags.some((f) => f.id === flag.id)) {
      state.flags.unshift(flag);
    }
    state.selectedAppId = flag.appId;
    render();
  });
  window.relayDesktop.onFlagResolved((flag) => {
    state.flags = state.flags.map((f) => (f.id === flag.id ? flag : f));
    render();
  });
  window.relayDesktop.onLogCreated((log) => {
    if (!state.logs.some((l) => l.id === log.id)) {
      state.logs.unshift(log);
    }
    render();
  });
  window.relayDesktop.onPairingRequested((req) => {
    if (!state.pendingPairings.some((p) => p.id === req.id)) {
      state.pendingPairings.unshift(req);
    }
    render();
  });
  window.relayDesktop.onPairingResolved(({ id }) => {
    state.pendingPairings = state.pendingPairings.filter((p) => p.id !== id);
    render();
  });

  el('open-browser-btn').addEventListener('click', () => {
    if (state.selectedAppId) window.relayDesktop.openBrowser(state.selectedAppId);
  });
  el('clear-session-btn').addEventListener('click', () => {
    if (state.selectedAppId) window.relayDesktop.clearSession(state.selectedAppId);
  });
  el('rotate-key-btn').addEventListener('click', async () => {
    if (!state.selectedAppId) return;
    const res = await window.relayDesktop.rotateKey(state.selectedAppId);
    state.freshKey = { appId: state.selectedAppId, rawApiKey: res.rawApiKey };
    render();
  });
  el('delete-app-btn').addEventListener('click', () => {
    if (state.selectedAppId) window.relayDesktop.deleteApp(state.selectedAppId);
  });

  const dialog = el('new-app-dialog');
  el('new-app-btn').addEventListener('click', () => {
    el('new-error').classList.add('hidden');
    dialog.showModal();
  });
  el('cancel-new-btn').addEventListener('click', () => dialog.close());
  el('new-app-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = el('new-error');
    errEl.classList.add('hidden');
    try {
      const created = await window.relayDesktop.createApp({
        name: el('new-name').value.trim(),
        initialUrl: el('new-url').value.trim(),
        allowedOrigin: el('new-origin').value.trim() || null,
      });
      upsertApp(created.app);
      state.selectedAppId = created.app.id;
      state.freshKey = { appId: created.app.id, rawApiKey: created.rawApiKey };
      dialog.close();
      el('new-name').value = '';
      el('new-origin').value = '';
      render();
    } catch (err) {
      errEl.textContent = err && err.message ? err.message : 'Failed to create profile.';
      errEl.classList.remove('hidden');
    }
  });
}

void init();
