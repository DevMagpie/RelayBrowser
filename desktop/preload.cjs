'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('relayDesktop', {
  getState: () => ipcRenderer.invoke('rb:get-state'),
  createApp: (input) => ipcRenderer.invoke('rb:create-app', input),
  deleteApp: (appId) => ipcRenderer.invoke('rb:delete-app', appId),
  rotateKey: (appId) => ipcRenderer.invoke('rb:rotate-key', appId),
  openBrowser: (appId) => ipcRenderer.invoke('rb:open-browser', appId),
  clearSession: (appId) => ipcRenderer.invoke('rb:clear-session', appId),
  resolveFlag: (flagId, status, note) =>
    ipcRenderer.invoke('rb:resolve-flag', { flagId, status, note }),
  decidePairing: (pairId, approved) =>
    ipcRenderer.invoke('rb:decide-pairing', { pairId, approved }),
  onAppUpdated: (cb) => subscribe('app:updated', cb),
  onAppDeleted: (cb) => subscribe('app:deleted', cb),
  onFlagCreated: (cb) => subscribe('flag:created', cb),
  onFlagResolved: (cb) => subscribe('flag:resolved', cb),
  onLogCreated: (cb) => subscribe('log:created', cb),
  onPairingRequested: (cb) => subscribe('pairing:requested', cb),
  onPairingResolved: (cb) => subscribe('pairing:resolved', cb),
});
