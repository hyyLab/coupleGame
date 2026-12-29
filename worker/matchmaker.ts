import { createRoom } from "./create-room";
import { getSeat } from "./protocol";

export const MATCH_TIMEOUT_MS = 60_000;

interface Ticket {
  seat: string;
  expiresAt: number;
}

type Entry = Ticket & { ws: WebSocket };

function finish(ws: WebSocket, message: object) {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(message));
  } finally {
    ws.close(1000);
  }
}

/** 仅使用仍存活的可休眠连接作为队列。重建实例后可从附件恢复，无离线票据。 */
export class Matchmaker {
  // 仅建房这一段异步调用期间持有，避免多个并发请求重复分配同一席位。
  private pairing = new Set<WebSocket>();

  constructor(
    private state: DurableObjectState,
    private env: { ROOMS: DurableObjectNamespace },
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const seat = getSeat(request);
    if (!seat) return new Response("无效的匹配请求", { status: 400 });
    if (this.entries().some((entry) => entry.seat === seat)) {
      return new Response("已在匹配中", { status: 409 });
    }

    const [client, ws] = Object.values(new WebSocketPair());
    const expiresAt = Date.now() + MATCH_TIMEOUT_MS;
    this.state.acceptWebSocket(ws);
    ws.serializeAttachment({ seat, expiresAt } satisfies Ticket);
    ws.send(JSON.stringify({ type: "waiting", expiresAt }));
    await this.dispatch();
    return new Response(null, { status: 101, headers: { "Sec-WebSocket-Protocol": "cg-v2" }, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    let action;
    try {
      action = JSON.parse(message);
    } catch {
      return;
    }
    if (action?.type === "cancel") {
      finish(ws, { type: "cancelled" });
      await this.dispatch();
    }
  }

  async webSocketClose(ws: WebSocket) {
    ws.close(1000);
    await this.dispatch();
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  async alarm() {
    await this.dispatch();
  }

  private entries(): Entry[] {
    const queue: Entry[] = [];
    const now = Date.now();
    for (const ws of this.state.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const ticket = ws.deserializeAttachment() as Ticket;
      if (ticket.expiresAt <= now) finish(ws, { type: "timeout" });
      else queue.push({ ws, ...ticket });
    }
    return queue.sort((a, b) => a.expiresAt - b.expiresAt);
  }

  private async dispatch() {
    const active = this.entries();
    const waiting = active.filter(({ ws }) => !this.pairing.has(ws));
    for (let i = 0; i + 1 < waiting.length; i += 2) {
      const a = waiting[i], b = waiting[i + 1];
      this.pairing.add(a.ws);
      this.pairing.add(b.ws);
      this.state.waitUntil(this.pair(a, b));
    }
    if (active.length) await this.state.storage.setAlarm(active[0].expiresAt);
    else await this.state.storage.deleteAlarm();
  }

  private async pair(a: Entry, b: Entry) {
    try {
      const roomId = await createRoom(this.env.ROOMS, [a.seat, b.seat]);
      // 建房期间可能收到取消、断线或超时。未匹配的一方保留原排队顺序和截止时间。
      if ([a, b].some(({ ws, expiresAt }) => ws.readyState !== WebSocket.OPEN || expiresAt <= Date.now())) return;
      for (const { ws } of [a, b]) finish(ws, { type: "matched", roomId });
    } catch {
      for (const { ws } of [a, b]) finish(ws, { type: "error", message: "匹配失败，请重试" });
    } finally {
      this.pairing.delete(a.ws);
      this.pairing.delete(b.ws);
      await this.dispatch();
    }
  }
}
