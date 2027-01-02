import type { ClientAction, PublicMatchState } from "./types";
import { Replica } from "./wire";
import { checkRoom, remember, socket, type Session } from "./session";

export type ConnState = "connecting" | "connected" | "reconnecting" | "closed";
const BACKOFF = [1000, 2000, 3000, 5000, 8000, 10000];

/** 取消后忽略在途结果，避免旧匹配覆盖下一次邀请或排队。 */
export function queueMatch(seat: string, waiting: (until: number) => void,
  done: (room: string | null, error?: string) => void): () => void {
  const ws = socket("/api/match", seat);
  let active = true;
  let timer = window.setTimeout(() => finish(null, "连接匹配队列超时，请重试"), 10000);
  function finish(room: string | null, error?: string) {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    ws.close();
    done(room, error);
  }
  ws.onmessage = ({ data }) => {
    if (!active) return;
    const packet = JSON.parse(String(data));
    switch (packet.type) {
      case "waiting":
        clearTimeout(timer);
        timer = window.setTimeout(() => finish(null, "匹配超时，可以重新匹配或邀请好友"), 65000);
        waiting(packet.expiresAt);
        break;
      case "matched":
        finish(packet.roomId);
        break;
      case "timeout":
        finish(null, "暂时没找到搭档，可以重新匹配或邀请好友");
        break;
      case "error":
        finish(null, packet.message);
    }
  };
  ws.onclose = () => finish(null, "匹配连接中断，请重试");
  return () => {
    if (!active) return;
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "cancel" }));
    finish(null);
  };
}

interface RoomEvents {
  state: (state: PublicMatchState, selfId: string) => void;
  status: (status: ConnState, detail?: string) => void;
  error: (message: string) => void;
  failed: (message: string) => void;
}

export class RoomClient {
  private ws?: WebSocket;
  private retry = 0;
  private retryUntil = 0;
  private timer?: number;
  private heartbeat?: number;
  private selfId?: string;
  private stopped = false;

  constructor(private session: Session, private events: RoomEvents) {}

  connect(resume = false) {
    if (this.stopped) return;
    if (!this.retry) this.events.status(resume ? "reconnecting" : "connecting");
    const { room, name, seat } = this.session;
    const query = new URLSearchParams({ name, delta: "1", night: "1", walk: "1", blind: "1", p9: "1", p9b: "1", p10: "1", p12: "1", mix: "1", field: "1" });
    const replica = new Replica();
    let resync = false;
    if (resume) query.set("resume", "1");
    const ws = this.ws = socket("/api/rooms/" + room + "/ws", seat, query);
    let welcome: string | undefined;
    let live = false;
    let lastPacket = Date.now();
    this.timer = window.setTimeout(() => ws.close(), 10000);
    ws.onmessage = ({ data }) => {
      if (this.stopped || this.ws !== ws) return;
      lastPacket = Date.now();
      if (data === "pong") return;
      const msg = JSON.parse(String(data));
      if (msg.type === "welcome") welcome = msg.selfId;
      if (msg.type === "error") this.events.error(msg.message);
      if ((msg.type !== "state" && msg.type !== "delta") || !welcome) return;
      if (resync && msg.type !== "state") return;
      const state = replica.accept(msg);
      if (!state) {
        resync = true;
        ws.send(JSON.stringify({ type: "resync" }));
        return;
      }
      resync = false;
      if (!live) {
        if (state.roomId !== room || !state.players.some(p => !p.isAI && p.id === welcome) ||
            (this.selfId && this.selfId !== welcome)) {
          this.fail("无法恢复原来的席位，请重新加入");
          return;
        }
        live = true;
        this.selfId = welcome;
        this.retry = this.retryUntil = 0;
        clearTimeout(this.timer);
        remember(this.session);
        this.events.status("connected");
        this.heartbeat = window.setInterval(() => {
          if (Date.now() - lastPacket > 30000) ws.close();
          else if (ws.readyState === WebSocket.OPEN) ws.send("ping");
        }, 12000);
      }
      this.events.state(msg.clue === undefined ? state : { ...state, clue: msg.clue }, welcome);
    };
    ws.onclose = ({ code }) => {
      if (this.stopped || this.ws !== ws) return;
      this.clearTimers();
      if (code === 4001) return this.fail("该席位已在另一页面恢复");
      if (!live && !resume) {
        // 浏览器不暴露升级失败的 HTTP 状态，补查一次以提示满员或过期。
        void checkRoom(room).then(
          () => this.fail("连接失败，请重试"),
          e => this.fail(e.message),
        );
        return;
      }
      if (!this.retryUntil) this.retryUntil = Date.now() + 60000;
      const delay = BACKOFF[Math.min(this.retry++, BACKOFF.length - 1)];
      if (Date.now() + delay > this.retryUntil) return this.fail("重连超时，请重新加入房间");
      this.events.status("reconnecting", Math.round(delay / 1000) + " 秒后重试");
      this.timer = window.setTimeout(() => this.connect(true), delay);
    };
  }

  send(action: ClientAction | { type: "continue" | "leave" }) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(action));
  }

  private clearTimers() {
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
  }

  private fail(message: string) {
    if (this.stopped) return;
    this.close();
    remember(null);
    this.events.failed(message);
  }

  close(leave = false) {
    this.stopped = true;
    this.clearTimers();
    if (leave) {
      this.send({ type: "leave" });
      remember(null);
    }
    this.ws?.close();
  }
}
