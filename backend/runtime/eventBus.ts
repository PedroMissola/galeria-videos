import type { Request, Response } from 'express';

const MAX_USER_CONNECTIONS = 8;
const MAX_CHANNEL_CONNECTIONS = 10;
const HEARTBEAT_MS = 25_000;

interface SseClient {
  res: Response;
  connectedAt: number;
}

class EventBus {
  private readonly userClients = new Map<string, Set<SseClient>>();
  private readonly liveClients = new Map<string, Set<SseClient>>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  private ensureHeartbeat() {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      for (const [userId, set] of this.userClients.entries()) {
        for (const c of set) {
          try {
            c.res.write(': ping\n\n');
          } catch {
            set.delete(c);
          }
        }
        if (set.size === 0) {
          this.userClients.delete(userId);
        }
      }
      for (const [channel, set] of this.liveClients.entries()) {
        for (const c of set) {
          try {
            c.res.write(': ping\n\n');
          } catch {
            set.delete(c);
          }
        }
        if (set.size === 0) {
          this.liveClients.delete(channel);
        }
      }
    }, HEARTBEAT_MS);
    this.heartbeatTimer.unref();
  }

  subscribeUser(userId: string, req: Request, res: Response): () => void {
    this.ensureHeartbeat();
    let set = this.userClients.get(userId);
    if (!set) {
      set = new Set();
      this.userClients.set(userId, set);
    }

    if (set.size >= MAX_USER_CONNECTIONS) {
      const oldest = set.values().next().value;
      if (oldest) {
        try {
          oldest.res.end();
        } catch {}
        set.delete(oldest);
      }
    }

    const client: SseClient = { res, connectedAt: Date.now() };
    set.add(client);

    const cleanup = () => {
      const current = this.userClients.get(userId);
      if (!current) return;
      current.delete(client);
      if (current.size === 0) {
        this.userClients.delete(userId);
      }
    };

    req.on('close', cleanup);
    return cleanup;
  }

  subscribeLiveChannel(channel: string, req: Request, res: Response): () => void {
    this.ensureHeartbeat();
    let set = this.liveClients.get(channel);
    if (!set) {
      set = new Set();
      this.liveClients.set(channel, set);
    }

    if (set.size >= MAX_CHANNEL_CONNECTIONS) {
      const oldest = set.values().next().value;
      if (oldest) {
        try {
          oldest.res.end();
        } catch {}
        set.delete(oldest);
      }
    }

    const client: SseClient = { res, connectedAt: Date.now() };
    set.add(client);

    const cleanup = () => {
      const current = this.liveClients.get(channel);
      if (!current) return;
      current.delete(client);
      if (current.size === 0) {
        this.liveClients.delete(channel);
      }
    };

    req.on('close', cleanup);
    return cleanup;
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    const set = this.userClients.get(userId);
    if (!set || set.size === 0) return;

    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of set) {
      try {
        client.res.write(frame);
      } catch {
        set.delete(client);
      }
    }
    if (set.size === 0) {
      this.userClients.delete(userId);
    }
  }

  emitToLiveChannel(channel: string, event: string, payload: unknown): void {
    const set = this.liveClients.get(channel);
    if (!set || set.size === 0) return;

    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of set) {
      try {
        client.res.write(frame);
      } catch {
        set.delete(client);
      }
    }
    if (set.size === 0) {
      this.liveClients.delete(channel);
    }
  }

  closeLiveChannel(channel: string): number {
    const set = this.liveClients.get(channel);
    if (!set || set.size === 0) {
      this.liveClients.delete(channel);
      return 0;
    }

    const closed = set.size;
    this.liveClients.delete(channel);
    const frame = `event: live:revoked\ndata: ${JSON.stringify({ channel, revoked: true })}\n\n`;
    for (const client of set) {
      try {
        client.res.write(frame);
      } catch {}
      try {
        client.res.end();
      } catch {}
    }
    set.clear();
    return closed;
  }

  getStats() {
    let userConnections = 0;
    for (const set of this.userClients.values()) userConnections += set.size;
    let liveConnections = 0;
    for (const set of this.liveClients.values()) liveConnections += set.size;
    return {
      connectedUsers: this.userClients.size,
      userConnections,
      activeLiveChannels: this.liveClients.size,
      liveConnections,
    };
  }

  stop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const set of this.userClients.values()) {
      for (const c of set) {
        try {
          c.res.end();
        } catch {}
      }
    }
    this.userClients.clear();
    for (const set of this.liveClients.values()) {
      for (const c of set) {
        try {
          c.res.end();
        } catch {}
      }
    }
    this.liveClients.clear();
  }
}

export const eventBus = new EventBus();
