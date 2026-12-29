// Local Wrangler entry ONLY. Write a six-dorm lobby save before GameRoom is
// constructed, then exercise the normal migration, alarms and WebSocket code.
// The production Worker never imports this file or exposes a mode switch.
import { GameRoom as Room } from "../worker/game-room";
import { createMatch } from "../worker/game";
export { default, Matchmaker } from "../worker/index";

export class GameRoom {
  private room?: Room;
  constructor(private state: DurableObjectState) {}

  private load() {
    return this.room ??= new Room(this.state);
  }

  async fetch(request: Request) {
    const url = new URL(request.url);
    if (url.pathname !== "/init") return this.load().fetch(request);
    const id = url.searchParams.get("roomId")!;
    if (await this.state.storage.get("game")) return new Response(null, { status: 409 });
    await this.state.storage.put("game", createMatch(id));
    return Response.json({ ok: true, roomId: id });
  }

  alarm() { return this.load().alarm(); }
  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) { return this.load().webSocketMessage(ws, message); }
  webSocketClose(ws: WebSocket) { return this.load().webSocketClose(ws); }
  webSocketError(ws: WebSocket) { return this.load().webSocketError(ws); }
}
