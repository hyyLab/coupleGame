import type { ClientAction, GameState } from "./types";

type Listener = (s: GameState) => void;
type StatusListener = (status: ConnState, detail?: string) => void;

export type ConnState = "connecting" | "connected" | "reconnecting" | "closed";

export interface RoomInfo {
  roomId: string;
  status: string;
  wave: number;
  highestWave: number;
  players: { name: string; connected: boolean; isAI: boolean; alive: boolean; dormId: string | null }[];
}

/** 查询房间概要：用于加入前校验房间是否存在、以及握手失败后判断是否满员 */
export async function fetchRoomInfo(room: string): Promise<RoomInfo | null> {
  try {
    const base = (import.meta.env.VITE_API_BASE || location.origin).replace(/\/$/, "");
    const r = await fetch(new URL(`/api/rooms/${encodeURIComponent(room)}`, base));
    if (!r.ok) return null;
    return (await r.json()) as RoomInfo;
  } catch {
    return null;
  }
}

const BACKOFF = [1_000, 2_000, 3_000, 5_000, 8_000, 10_000];

function loadToken(room: string): string {
  try {
    const key = `cg_token_${room}`;
    let t = localStorage.getItem(key);
    if (!t) {
      t = crypto.randomUUID();
      localStorage.setItem(key, t);
    }
    return t;
  } catch {
    return crypto.randomUUID();
  }
}

export class RoomClient {
  private ws?: WebSocket;
  private listeners = new Set<Listener>();
  private statusListeners = new Set<StatusListener>();
  private room = "";
  private name = "玩家";
  private token = "";
  private manualClose = false;
  private openedOnce = false;
  private retry = 0;
  private pingTimer?: number;
  private reconnectTimer?: number;
  private openResolver?: (s: GameState) => void;
  private openRejecter?: (e: Error) => void;
  private onError?: (msg: string) => void;

  connect(room: string, name: string, onError: (s: string) => void): Promise<GameState> {
    this.room = room;
    this.name = name;
    this.onError = onError;
    this.manualClose = false;
    this.openedOnce = false;
    this.retry = 0;
    this.token = loadToken(room);
    this.setStatus("connecting");
    return new Promise<GameState>((resolve, reject) => {
      this.openResolver = resolve;
      this.openRejecter = reject;
      this.open();
      const timer = setTimeout(() => {
        if (this.openRejecter) {
          this.openRejecter(Error("连接超时，请检查 Worker 地址"));
          this.openRejecter = undefined;
          this.openResolver = undefined;
        }
      }, 10_000);
      this.ws?.addEventListener("open", () => clearTimeout(timer), { once: true });
    });
  }

  private open(): void {
    const base = (import.meta.env.VITE_API_BASE || location.origin).replace(/\/$/, "");
    const u = new URL(`/api/rooms/${encodeURIComponent(this.room)}/ws`, base);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    u.searchParams.set("name", this.name);
    u.searchParams.set("token", this.token);
    const ws = new WebSocket(u);
    this.ws = ws;

    ws.onopen = () => {
      this.openedOnce = true;
      this.retry = 0;
      this.setStatus("connected");
      this.startPing();
    };
    ws.onmessage = (e) => {
      let m: { type: string; state?: GameState; message?: string };
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.type === "state" && m.state) {
        this.listeners.forEach((fn) => fn(m.state as GameState));
        if (this.openResolver) {
          this.openResolver(m.state);
          this.openResolver = undefined;
          this.openRejecter = undefined;
        }
      }
      if (m.type === "error" && m.message) {
        this.onError?.(m.message);
      }
    };
    ws.onerror = () => {
      if (this.openRejecter) {
        this.openRejecter(Error("无法连接游戏服务器"));
        this.openRejecter = undefined;
        this.openResolver = undefined;
      }
    };
    ws.onclose = () => {
      this.stopPing();
      if (this.manualClose) {
        this.setStatus("closed");
        return;
      }
      if (!this.openedOnce) {
        // 首次握手就被服务端拒绝（如房间已满 409）：直接失败，不要无限重连刷请求
        this.setStatus("closed");
        if (this.openRejecter) {
          this.openRejecter(Error("无法连接游戏服务器"));
          this.openRejecter = undefined;
          this.openResolver = undefined;
        }
        return;
      }
      const delay = BACKOFF[Math.min(this.retry, BACKOFF.length - 1)];
      this.retry++;
      this.setStatus("reconnecting", `${Math.round(delay / 1000)} 秒后重试`);
      this.reconnectTimer = window.setTimeout(() => this.open(), delay);
    };
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send('{"type":"ping"}');
    }, 25_000);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = undefined;
    }
  }

  private setStatus(status: ConnState, detail?: string): void {
    this.statusListeners.forEach((fn) => fn(status, detail));
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onStatus(fn: StatusListener): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  send(a: ClientAction): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(a));
  }

  close(): void {
    this.manualClose = true;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.ws?.close();
    this.listeners.clear();
    this.statusListeners.clear();
  }
}

declare global {
  interface ImportMetaEnv {
    readonly VITE_API_BASE?: string;
  }
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}
