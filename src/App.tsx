import { Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserStage } from './components/BrowserStage';
import { DesktopView } from './components/DesktopView';
import { InspectorPanel } from './components/InspectorPanel';
import { IntegrationView } from './components/IntegrationView';
import { NewAppModal } from './components/NewAppModal';
import { QueueView } from './components/QueueView';
import { Sidebar } from './components/Sidebar';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import type { ActivityLog, BrowserApp, InterventionFlag, WsServerMessage } from './types';

export default function App() {
  const [apps, setApps] = useState<BrowserApp[]>([]);
  const [flags, setFlags] = useState<InterventionFlag[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('control');
  const [loading, setLoading] = useState(true);
  const [newModalOpen, setNewModalOpen] = useState(false);

  const [framesByApp, setFramesByApp] = useState<Record<string, string>>({});
  const [streamingByApp, setStreamingByApp] = useState<Record<string, boolean>>({});
  const [flagAlert, setFlagAlert] = useState<InterventionFlag | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const selectedAppIdRef = useRef<string | null>(null);

  selectedAppIdRef.current = selectedAppId;

  const refreshData = useCallback(async () => {
    try {
      const [appsRes, flagsRes, logsRes] = await Promise.all([
        fetch('/api/console/apps'),
        fetch('/api/console/flags'),
        fetch('/api/console/logs'),
      ]);
      const appsJson = await appsRes.json();
      const flagsJson = await flagsRes.json();
      const logsJson = await logsRes.json();

      const nextApps: BrowserApp[] = appsJson.apps || [];
      setApps(nextApps);
      setFlags(flagsJson.flags || []);
      setLogs(logsJson.logs || []);

      setSelectedAppId((prev) => {
        if (prev && nextApps.some((a) => a.id === prev)) return prev;
        return nextApps[0]?.id ?? null;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Real-time WebSocket connection for live screencast frames + flag alerts
  useEffect(() => {
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        const current = selectedAppIdRef.current;
        if (current) {
          ws.send(JSON.stringify({ type: 'subscribe', appId: current }));
        }
      };

      ws.onmessage = (event) => {
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'frame' && msg.appId && msg.data) {
          setFramesByApp((prev) => ({ ...prev, [msg.appId!]: msg.data! }));
          setStreamingByApp((prev) => ({ ...prev, [msg.appId!]: true }));
        } else if (msg.type === 'stream:status' && msg.appId !== undefined) {
          setStreamingByApp((prev) => ({ ...prev, [msg.appId!]: Boolean(msg.streaming) }));
        } else if (msg.type === 'app:updated' && msg.app) {
          setApps((prev) => {
            const exists = prev.some((a) => a.id === msg.app!.id);
            if (!exists) return [...prev, msg.app!];
            return prev.map((a) => (a.id === msg.app!.id ? msg.app! : a));
          });
        } else if (msg.type === 'app:deleted' && msg.appId) {
          setApps((prev) => prev.filter((a) => a.id !== msg.appId));
        } else if (msg.type === 'flag:created' && msg.flag) {
          setFlags((prev) => {
            if (prev.some((f) => f.id === msg.flag!.id)) return prev;
            return [msg.flag!, ...prev];
          });
          setFlagAlert(msg.flag);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(`Session Flagged: ${msg.flag.appName || msg.flag.appId}`, {
              body: msg.flag.reason,
            });
          }
        } else if (msg.type === 'flag:resolved' && msg.flag) {
          setFlags((prev) => prev.map((f) => (f.id === msg.flag!.id ? msg.flag! : f)));
          setFlagAlert((prev) => (prev?.id === msg.flag!.id ? null : prev));
        } else if (msg.type === 'log:created' && msg.log) {
          setLogs((prev) => {
            if (prev.some((l) => l.id === msg.log!.id)) return prev;
            return [msg.log!, ...prev].slice(0, 120);
          });
        }
      };

      ws.onclose = () => {
        if (!closed) {
          reconnectTimer = setTimeout(connect, 1200);
        }
      };
    }

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  // Subscribe/unsubscribe when active app changes
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !selectedAppId) return;
    ws.send(JSON.stringify({ type: 'subscribe', appId: selectedAppId }));
    return () => {
      if (ws.readyState === WebSocket.OPEN && selectedAppId) {
        ws.send(JSON.stringify({ type: 'unsubscribe', appId: selectedAppId }));
      }
    };
  }, [selectedAppId]);

  const selectedApp = useMemo(
    () => apps.find((a) => a.id === selectedAppId) || null,
    [apps, selectedAppId]
  );

  const openFlagsCount = useMemo(
    () => flags.filter((f) => f.status === 'open').length,
    [flags]
  );

  useEffect(() => {
    document.title =
      openFlagsCount > 0
        ? `(${openFlagsCount} Flagged) RelayBrowser`
        : 'RelayBrowser — Human-in-the-Loop Scraping & Browser Control';
  }, [openFlagsCount]);

  const activeFlag = useMemo(() => {
    if (!selectedApp) return null;
    return (
      flags.find(
        (f) =>
          f.appId === selectedApp.id &&
          f.status === 'open' &&
          (!selectedApp.activeFlagId || f.id === selectedApp.activeFlagId)
      ) || null
    );
  }, [flags, selectedApp]);

  const selectedAppLogs = useMemo(
    () => logs.filter((l) => l.appId === selectedAppId),
    [logs, selectedAppId]
  );

  async function handleDeleteApp(appId: string) {
    await fetch(`/api/console/apps/${appId}`, { method: 'DELETE' });
    await refreshData();
  }

  async function handleNavigate(url: string) {
    if (!selectedAppId) return;
    const res = await fetch(`/api/console/apps/${selectedAppId}/navigate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Navigation failed');
    }
    await refreshData();
  }

  async function handleControl(action: 'back' | 'forward' | 'reload' | 'clear-cookies') {
    if (!selectedAppId) return;
    await fetch(`/api/console/apps/${selectedAppId}/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    await refreshData();
  }

  async function handleResolveApp(status: 'resolved' | 'dismissed', note?: string) {
    if (!selectedAppId) return;
    await fetch(`/api/console/apps/${selectedAppId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, note }),
    });
    await refreshData();
  }

  async function handleResolveFlag(flagId: string, status: 'resolved' | 'dismissed', note?: string) {
    await fetch(`/api/console/flags/${flagId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, note }),
    });
    await refreshData();
  }

  async function handleRotateKey(appId: string): Promise<string | null> {
    const res = await fetch(`/api/console/apps/${appId}/rotate-key`, { method: 'POST' });
    if (!res.ok) return null;
    const data = await res.json();
    await refreshData();
    return data.rawApiKey || null;
  }

  function sendWsControl(payload: Record<string, unknown>) {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !selectedAppId) return;
    ws.send(JSON.stringify({ ...payload, appId: selectedAppId }));
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        openFlagsCount={openFlagsCount}
        onOpenNewApp={() => setNewModalOpen(true)}
      />

      {flagAlert && (flagAlert.appId !== selectedAppId || activeTab !== 'control') && (
        <div
          className="bg-amber-50 border-b border-amber-300 px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3"
          role="status"
        >
          <div className="text-xs text-amber-950 font-medium">
            <strong>{flagAlert.appName || flagAlert.appId}</strong> flagged for human help: {flagAlert.reason}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFlagAlert(null)}
              className="px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 rounded cursor-pointer"
            >
              Dismiss
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedAppId(flagAlert.appId);
                setActiveTab('control');
                setFlagAlert(null);
              }}
              className="px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded cursor-pointer"
            >
              Open Browser &amp; Fix
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 flex flex-col lg:flex-row min-h-0">
        {activeTab === 'desktop' ? (
          <DesktopView />
        ) : activeTab === 'queue' ? (
          <QueueView
            flags={flags}
            onInspectApp={(appId) => {
              setSelectedAppId(appId);
              setActiveTab('control');
            }}
            onResolveFlag={handleResolveFlag}
          />
        ) : (
          <>
            <Sidebar
              apps={apps}
              selectedAppId={selectedAppId}
              onSelectApp={(appId) => setSelectedAppId(appId)}
              onDeleteApp={handleDeleteApp}
              loading={loading}
            />

            {!selectedApp ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                <h1 className="font-display text-lg font-semibold text-slate-900">
                  No Isolated Browser Apps
                </h1>
                <p className="text-sm text-slate-500 mt-1 max-w-md">
                  Create your first isolated browser profile to stream live feeds, solve CAPTCHAs or sign-in walls, and connect scraping scripts.
                </p>
                <button
                  type="button"
                  onClick={() => setNewModalOpen(true)}
                  className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Create First App</span>
                </button>
              </div>
            ) : activeTab === 'integration' ? (
              <IntegrationView app={selectedApp} onRotateKey={handleRotateKey} />
            ) : (
              <div className="flex-1 min-w-0 flex flex-col xl:flex-row">
                <BrowserStage
                  app={selectedApp}
                  activeFlag={activeFlag}
                  frameDataUrl={framesByApp[selectedApp.id] || null}
                  streaming={Boolean(streamingByApp[selectedApp.id])}
                  onNavigate={handleNavigate}
                  onControl={handleControl}
                  onResolveApp={handleResolveApp}
                  onSendMouse={(payload) => sendWsControl({ type: 'mouse', ...payload })}
                  onSendKey={(key) => sendWsControl({ type: 'key', key })}
                  onSendText={(text) => sendWsControl({ type: 'text', text })}
                />

                <InspectorPanel
                  app={selectedApp}
                  logs={selectedAppLogs}
                  onRefreshData={refreshData}
                />
              </div>
            )}
          </>
        )}
      </main>

      <NewAppModal
        open={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        onCreated={({ app }) => {
          setApps((prev) => (prev.some((a) => a.id === app.id) ? prev : [...prev, app]));
          setSelectedAppId(app.id);
          setActiveTab('control');
          void refreshData();
        }}
      />
    </div>
  );
}
