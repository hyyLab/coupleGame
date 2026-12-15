import { applyAction, createGame, tick } from "./game";
import type { ClientAction, GameState } from "../src/game/types";

export class GameRoom {
  private state: DurableObjectState;
  private game: GameState = createGame("ROOM");
  private ready: Promise<void>;

  constructor(state: DurableObjectState) {
    this.state = state;
    this.ready = state.blockConcurrencyWhile(async () => {
      this.game = (await state.storage.get<GameState>("game")) ?? createGame("ROOM");
    });
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const url = new URL(request.url);
    if (url.pathname.endsWith("/init")) {
      this.game.roomId = url.searchParams.get("roomId") || this.game.roomId;
      await this.persist();
      return Response.json({ ok: true });
    }
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    if (this.game.players.length >= 2) return new Response("Room full", { status: 409 });

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const name = (url.searchParams.get("name") || "玩家").slice(0, 12);
    const id = crypto.randomUUID();
    this.game.players.push({ id, name, ready: false, alive: true });
    server.serializeAttachment({ id });
    this.state.acceptWebSocket(server);
    await this.persist();
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.ready;
    const attachment = ws.deserializeAttachment() as { id: string } | null;
    if (!attachment?.id) return;
    try {
      applyAction(this.game, attachment.id, JSON.parse(String(message)) as ClientAction);
      await this.persist();
      this.broadcast();
      if (this.game.status === "playing") await this.state.storage.setAlarm(Date.now() + 1000);
    } catch (error) {
      ws.send(JSON.stringify({ type: "error", message: error instanceof Error ? error.message : "操作失败" }));
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.ready;
    const attachment = ws.deserializeAttachment() as { id: string } | null;
    if (attachment?.id) this.game.players = this.game.players.filter(player => player.id !== attachment.id);
    await this.persist();
    this.broadcast();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  private async persist(): Promise<void> {
    await this.state.storage.put("game", this.game);
  }

  private broadcast(): void {
    const message = JSON.stringify({ type: "state", state: this.game });
    for (const socket of this.state.getWebSockets()) {
      try { socket.send(message); } catch { /* closed socket */ }
    }
  }

  async alarm(): Promise<void> {
    await this.ready;
    tick(this.game);
    await this.persist();
    this.broadcast();
    if (this.game.status === "playing" && this.state.getWebSockets().length) {
      await this.state.storage.setAlarm(Date.now() + 1000);
    }
  }
}