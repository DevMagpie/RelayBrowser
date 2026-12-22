import type http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { WsServerMessage } from '../src/types';

export interface WsControlHandlers {
  onSubscribe: (appId: string, client: WebSocket) => Promise<void>;
  onUnsubscribe: (appId: string, client: WebSocket) => void;
  onMouse: (
    appId: string,
    payload: {
      action: 'move' | 'down' | 'up' | 'click' | 'dblclick' | 'wheel';
      x: number;
      y: number;
      button?: 'left' | 'right' | 'middle';
      deltaX?: number;
      deltaY?: number;
    }
  ) => Promise<void>;
  onKey: (appId: string, payload: { key: string }) => Promise<void>;
  onInsertText: (appId: string, text: string) => Promise<void>;
}

export class WsHub {
  private wss: WebSocketServer | null = null;
  private subscriptions = new Map<string, Set<WebSocket>>();
  private clientSubs = new Map<WebSocket, Set<string>>();
  private handlers: WsControlHandlers | null = null;

  attach(server: http.Server, handlers: WsControlHandlers): void {
    this.handlers = handlers;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws) => {
      this.clientSubs.set(ws, new Set());

      ws.on('message', async (raw) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }

        const type = String(msg.type ?? '');
        const appId = typeof msg.appId === 'string' ? msg.appId : '';
        if (!appId || !this.handlers) return;

        try {
          if (type === 'subscribe') {
            this.addSubscription(appId, ws);
            await this.handlers.onSubscribe(appId, ws);
          } else if (type === 'unsubscribe') {
            this.removeSubscription(appId, ws);
            this.handlers.onUnsubscribe(appId, ws);
          } else if (type === 'mouse') {
            await this.handlers.onMouse(appId, {
              action: (msg.action as 'move' | 'down' | 'up' | 'click' | 'dblclick' | 'wheel') || 'click',
              x: Number(msg.x ?? 0),
              y: Number(msg.y ?? 0),
              button: (msg.button as 'left' | 'right' | 'middle') || 'left',
              deltaX: Number(msg.deltaX ?? 0),
              deltaY: Number(msg.deltaY ?? 0),
            });
          } else if (type === 'key' && typeof msg.key === 'string') {
            await this.handlers.onKey(appId, { key: msg.key });
          } else if (type === 'text' && typeof msg.text === 'string') {
            await this.handlers.onInsertText(appId, msg.text);
          }
        } catch {
          // Ignore malformed transient control events
        }
      });

      ws.on('close', () => {
        const subs = this.clientSubs.get(ws);
        if (subs) {
          for (const appId of subs) {
            this.removeSubscription(appId, ws);
            this.handlers?.onUnsubscribe(appId, ws);
          }
        }
        this.clientSubs.delete(ws);
      });
    });
  }

  private addSubscription(appId: string, ws: WebSocket): void {
    if (!this.subscriptions.has(appId)) {
      this.subscriptions.set(appId, new Set());
    }
    this.subscriptions.get(appId)!.add(ws);
    this.clientSubs.get(ws)?.add(appId);
  }

  private removeSubscription(appId: string, ws: WebSocket): void {
    const set = this.subscriptions.get(appId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) this.subscriptions.delete(appId);
    }
    this.clientSubs.get(ws)?.delete(appId);
  }

  getViewerCount(appId: string): number {
    return this.subscriptions.get(appId)?.size ?? 0;
  }

  sendToClient(ws: WebSocket, message: WsServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  broadcastFrame(appId: string, dataUrl: string, url: string, title: string): void {
    const set = this.subscriptions.get(appId);
    if (!set || set.size === 0) return;
    const payload = JSON.stringify({
      type: 'frame',
      appId,
      data: dataUrl,
      url,
      title,
    } satisfies WsServerMessage);

    for (const client of set) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  broadcastEvent(message: WsServerMessage): void {
    if (!this.wss) return;
    const payload = JSON.stringify(message);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }
}

export const wsHub = new WsHub();
