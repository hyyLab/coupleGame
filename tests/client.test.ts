import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queueMatch, RoomClient } from "../src/game/client";
import { invitationLink, newSeat, restoredSession } from "../src/game/session";

class Socket {
  static OPEN = 1;
  static all: Socket[] = [];
  readyState = 1;
  sent: string[] = [];
  onclose?: (event: { code: number }) => void;
  onmessage?: (event: { data: string }) => void;
  constructor(public url: URL, public protocols: string[]) {
    Socket.all.push(this);
  }
  send(data: string) { this.sent.push(data); }
  receive(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }); }
  close(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

let nav = "navigate";
const latest = () => Socket.all.at(-1)!;
const session = () => ({ room: "A2BCD", seat: newSeat(), name: "玩家" });
const events = () => ({ state: vi.fn(), status: vi.fn(), failed: vi.fn(), error: vi.fn() });
const snapshot = { type: "state", state: { roomId: "A2BCD", players: [{ id: "a" }, { id: "b" }] } };

beforeEach(() => {
  vi.useFakeTimers();
  Socket.all = [];
  nav = "navigate";
  const data = new Map<string, string>();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("location", new URL("https://game.example/?room=A2BCD&x=other#ignored"));
  vi.stubGlobal("history", { state: null, replaceState(this: { state: unknown }, value: unknown) { this.state = value; } });
  vi.stubGlobal("sessionStorage", {
    getItem: data.get.bind(data), setItem: data.set.bind(data), removeItem: data.delete.bind(data),
  });
  vi.stubGlobal("performance", { getEntriesByType: () => [{ type: nav }] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("标签页和重连", () => {
  it("邀请只带房号，收到本人标识才应用快照，刷新恢复而新导航不沿用", () => {
    const s = session(), e = events();
    const c = new RoomClient(s, e);
    c.connect();
    const ws = latest();
    expect(ws.url.href.includes(s.seat)).toBe(false);
    expect(invitationLink(s.room)).toBe("https://game.example/?room=A2BCD");
    ws.receive(snapshot);
    expect(e.state).not.toHaveBeenCalled();
    ws.receive({ type: "welcome", selfId: "b" });
    ws.receive(snapshot);
    expect(e.state).toHaveBeenCalledWith(snapshot.state, "b");
    expect(restoredSession()).toBeNull();
    nav = "reload";
    expect(restoredSession()?.seat === s.seat).toBe(true);
    c.close(true);
    expect(JSON.parse(ws.sent.at(-1)!)).toEqual({ type: "leave" });
    expect(restoredSession()).toBeNull();
  });

  it("增量缺帧只请求一次全包，恢复后从新序号应用", () => {
    const e = events(), c = new RoomClient(session(), e);
    c.connect();
    const ws = latest();
    expect(ws.url.searchParams.get("delta")).toBe("1");
    expect(ws.url.searchParams.get("night")).toBe("1");
    expect(ws.url.searchParams.get("walk")).toBe("1");
    expect(ws.url.searchParams.get("blind")).toBe("1");
    expect(ws.url.searchParams.get("p9")).toBe("1");
    ws.receive({ type: "welcome", selfId: "b" });
    ws.receive({ ...snapshot, seq: 1 });
    const delta = { type: "delta", base: 2, seq: 3, changes: [[["elapsed"], 9]], events: [] };
    ws.receive(delta);
    ws.receive(delta);
    expect(ws.sent.map(s => JSON.parse(s))).toEqual([{ type: "resync" }]);
    expect(e.state).toHaveBeenCalledTimes(1);
    ws.receive({ ...snapshot, seq: 2 });
    ws.receive(delta);
    expect(e.state).toHaveBeenLastCalledWith({ ...snapshot.state, elapsed: 9 }, "b");
    c.close();
  });

  it("意外断开后沿用原席位，忽略过时连接，替换关闭后不再重试", () => {
    const e = events(), c = new RoomClient(session(), e);
    c.connect();
    const first = latest();
    first.receive({ type: "welcome", selfId: "a" });
    first.receive(snapshot);
    first.close();
    vi.advanceTimersByTime(1000);
    const second = latest();
    expect(second.url.searchParams.get("resume")).toBe("1");
    expect(first.protocols[1] === second.protocols[1]).toBe(true);
    first.receive(snapshot);
    second.receive({ type: "welcome", selfId: "a" });
    second.receive(snapshot);
    expect(e.state).toHaveBeenCalledTimes(2);
    second.close(4001);
    vi.advanceTimersByTime(65000);
    expect(e.failed).toHaveBeenCalledTimes(1);
    expect(Socket.all).toHaveLength(2);
  });

  it("主动取消排队后忽略迟到的匹配，超时允许重试", () => {
    const done = vi.fn();
    const cancel = queueMatch(newSeat(), vi.fn(), done);
    const ws = latest();
    cancel();
    ws.receive({ type: "matched", roomId: "A2BCD" });
    expect(done.mock.calls).toEqual([[null, undefined]]);
    queueMatch(newSeat(), vi.fn(), done);
    latest().receive({ type: "timeout" });
    expect(done.mock.calls[1][1]).toContain("重新匹配");
  });
});
