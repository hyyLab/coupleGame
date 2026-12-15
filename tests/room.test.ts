import { describe, expect, it } from "vitest";
import { GameRoom, GRACE_MS } from "../worker/game-room";
import type { GameState } from "../src/game/types";

/* ---------- 运行时桩：在 Node 里模拟 Workers 的 WebSocket 升级 ---------- */
class FakeSocket {
  sent: string[] = [];
  attachment: { id: string; token: string } | null = null;
  send(m: string): void {
    this.sent.push(m);
  }
  close(): void {
    /* noop */
  }
  serializeAttachment(a: { id: string; token: string }): void {
    this.attachment = a;
  }
  deserializeAttachment(): { id: string; token: string } | null {
    return this.attachment;
  }
}

class FakeStorage {
  map = new Map<string, unknown>();
  alarm: number | null = null;
  async get<T>(key: string): Promise<T | undefined> {
    return this.map.get(key) as T | undefined;
  }
  async put(key: string, value: unknown): Promise<void> {
    this.map.set(key, JSON.parse(JSON.stringify(value)));
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  async deleteAll(): Promise<void> {
    this.map.clear();
    this.alarm = null;
  }
  async setAlarm(t: number): Promise<void> {
    this.alarm = t;
  }
  async getAlarm(): Promise<number | null> {
    return this.alarm;
  }
}

class FakeState {
  storage = new FakeStorage();
  sockets: FakeSocket[] = [];
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }
  acceptWebSocket(ws: FakeSocket): void {
    this.sockets.push(ws);
  }
  getWebSockets(): FakeSocket[] {
    return this.sockets;
  }
  closeSocket(ws: FakeSocket): void {
    this.sockets = this.sockets.filter((s) => s !== ws);
  }
}

class WebSocketPairStub {
  0: FakeSocket;
  1: FakeSocket;
  constructor() {
    this[0] = new FakeSocket();
    this[1] = new FakeSocket();
  }
}
(globalThis as unknown as { WebSocketPair: unknown }).WebSocketPair = WebSocketPairStub;

// Node 的 Response 构造器拒绝 101 状态码；用测试桩替代（仅本文件）
const RealResponse = globalThis.Response;
class TestResponse {
  status: number;
  webSocket?: FakeSocket;
  constructor(_body: unknown, init?: { status?: number; webSocket?: FakeSocket }) {
    this.status = init?.status ?? 200;
    this.webSocket = init?.webSocket;
  }
  static json(x: unknown, init?: { status?: number; headers?: Record<string, string> }): Response {
    return new RealResponse(JSON.stringify(x), {
      status: init?.status ?? 200,
      headers: init?.headers,
    });
  }
}
(globalThis as unknown as { Response: unknown }).Response = TestResponse;

/* ---------- 测试工具 ---------- */
const UP = { Upgrade: "websocket" };

function join(room: GameRoom, name: string, token?: string) {
  const q = token ? `&token=${encodeURIComponent(token)}` : "";
  const req = new Request(`https://room.internal/api/rooms/AB12/ws?name=${encodeURIComponent(name)}${q}`, {
    headers: UP,
  });
  return room.fetch(req) as unknown as Promise<TestResponse>;
}

function lastState(ws: FakeSocket): GameState {
  const raw = ws.sent[ws.sent.length - 1];
  return (JSON.parse(raw) as { state: GameState }).state;
}

function send(room: GameRoom, ws: FakeSocket, action: unknown): Promise<void> {
  return room.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(action));
}

describe("Durable Object 房间生命周期", () => {
  it("创建房间并让两名玩家加入，双方收到一致状态", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await room.fetch(new Request("https://room.internal/init?roomId=AB12"));

    const r1 = await join(room, "小明");
    const r2 = await join(room, "小红");
    expect(r1.status).toBe(101);
    const server1 = state.sockets[0];
    const server2 = state.sockets[1];

    const s1 = lastState(server1);
    const s2 = lastState(server2);
    expect(s1.players).toHaveLength(2);
    expect(JSON.stringify(s1)).toBe(JSON.stringify(s2));
    expect(s1.players[0].name).toBe("小明");
    expect(s1.players[1].name).toBe("小红");
    void r1;
    void r2;
  });

  it("第三名玩家被拒绝（409）", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const res = await join(room, "C");
    expect(res.status).toBe(409);
  });

  it("游戏内操作后所有连接收到同一份权威状态；非法操作只回执给发送者", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await send(room, sa, { type: "ready" });
    await send(room, sb, { type: "ready" });
    await send(room, sa, { type: "start" });
    await send(room, sa, { type: "build", kind: "wall" });

    const latestA = lastState(sa);
    const latestB = lastState(sb);
    expect(latestA.status).toBe("playing");
    expect(latestA.buildings).toHaveLength(1);
    expect(JSON.stringify(latestA)).toBe(JSON.stringify(latestB));

    // 非法操作：金币不足
    const errCountBefore = sb.sent.filter((m) => m.includes('"error"')).length;
    await send(room, sb, { type: "upgrade-bed" }); // 300 金币，床 150 → 应成功
    await send(room, sb, { type: "upgrade-bed" }); // 再升级需 300，金币 0 → 失败
    const sbErrors = sb.sent.filter((m) => m.includes('"error"'));
    expect(sbErrors.length).toBe(errCountBefore + 1);
    expect(sbErrors[0]).toContain("金币不足");
  });

  it("断线超过 60 秒后席位释放，新玩家可以加入", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;

    await room.webSocketClose(sb as unknown as WebSocket);
    state.closeSocket(sb);
    // alarm 直接使用房间实例内存中的 game；在运行态造出过期时间。
    const runtime = room as unknown as { game: GameState };
    runtime.game.players.find((p) => p.name === "B")!.lastSeen = Date.now() - GRACE_MS - 1;

    await room.alarm();
    expect(lastState(sa).players.map((p) => p.name)).toEqual(["A"]);

    const newcomer = await join(room, "C");
    expect(newcomer.status).toBe(101);
    expect(lastState(sa).players.map((p) => p.name)).toEqual(["A", "C"]);
  });

  it("断线后席位保留，同一 token 重连恢复身份", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa] = state.sockets;
    const tokenA = lastState(sa).players[0].token!;

    // 断线
    await room.webSocketClose(sa as unknown as WebSocket);
    state.closeSocket(sa);
    const mid = lastState(state.sockets[0]);
    expect(mid.players[0].connected).toBe(false);
    expect(mid.players).toHaveLength(2);

    // 用相同 token 重连
    const re = await join(room, "A", tokenA);
    expect(re.status).toBe(101);
    const after = lastState(state.sockets[0]);
    expect(after.players[0].connected).toBe(true);
    expect(after.players[0].token).toBe(tokenA);
    expect(after.players).toHaveLength(2);
  });

  it("游戏进行中 alarm 每秒推进，全员断线后暂停，重连恢复", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await send(room, sa, { type: "ready" });
    await send(room, sb, { type: "ready" });
    await send(room, sa, { type: "start" });

    // alarm 驱动走秒
    await room.alarm();
    expect(lastState(sa).elapsed).toBe(1);
    await room.alarm();
    expect(lastState(sa).elapsed).toBe(2);
    expect(state.storage.alarm).toBeGreaterThan(Date.now());
    expect(state.storage.alarm).toBeLessThanOrEqual(Date.now() + 1100);

    // 双双断线：下一次闹钟触发时发现无人在线 → 暂停
    await room.webSocketClose(sa as unknown as WebSocket);
    await room.webSocketClose(sb as unknown as WebSocket);
    state.closeSocket(sa);
    state.closeSocket(sb);
    await room.alarm(); // 原本 +1s 的闹钟触发：不再走秒，改约 +30s
    expect(state.storage.alarm).toBeGreaterThan(Date.now() + 20_000);

    const stored = (await state.storage.get<GameState>("game"))!;
    const elapsedAtPause = stored.elapsed;
    await room.alarm(); // 暂停闹钟触发：不推进
    const stored2 = (await state.storage.get<GameState>("game"))!;
    expect(stored2.elapsed).toBe(elapsedAtPause);

    // 重连恢复
    const tokenA = stored.players[0].token!;
    await join(room, "A", tokenA);
    await room.alarm();
    const stored3 = (await state.storage.get<GameState>("game"))!;
    expect(stored3.elapsed).toBe(elapsedAtPause + 1);
  });

  it("房间状态持久化：模拟 DO 重建后恢复", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa] = state.sockets;
    await send(room, sa, { type: "ready" });
    await send(room, state.sockets[1], { type: "ready" });
    await send(room, sa, { type: "start" });
    await send(room, sa, { type: "build", kind: "wall" });

    // 模拟实例被驱逐后重建
    const room2 = new GameRoom(state as unknown as DurableObjectState);
    const info = (await room2.fetch(new Request("https://room.internal/info?roomId=AB12"))) as Response;
    const body = (await info.json()) as {
      status: string;
      players: { name: string; connected: boolean; isAI: boolean }[];
    };
    expect(body.status).toBe("playing");
    // 开局后为 2 名真人 + 4 名 AI 假人
    expect(body.players).toHaveLength(6);
    expect(body.players.filter((p) => !p.isAI)).toHaveLength(2);
    expect(body.players.filter((p) => p.isAI)).toHaveLength(4);
    const stored = (await state.storage.get<GameState>("game"))!;
    expect(stored.buildings).toHaveLength(1);
  });

  it("AI 假人不占用真人席位：用未知 token 连接仍按新真人校验（满员返回 409）", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa] = state.sockets;
    await send(room, sa, { type: "ready" });
    await send(room, state.sockets[1], { type: "ready" });
    await send(room, sa, { type: "start" });
    // AI 没有 token，任何未知 token 都不能命中 AI 席位
    const res = await join(room, "闯入者", "not-an-ai-token");
    expect(res.status).toBe(409);
    expect(lastState(sa).players.filter((p) => !p.isAI)).toHaveLength(2);
  });

  it("大厅长时间无人后自动清理房间（模拟实例重建后触发）", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await room.webSocketClose(sa as unknown as WebSocket);
    await room.webSocketClose(sb as unknown as WebSocket);
    state.closeSocket(sa);
    state.closeSocket(sb);

    // 模拟闲置超时 + 实例被驱逐后重建（内存丢失，从存储恢复）
    const stored = (await state.storage.get<GameState>("game"))!;
    const past = Date.now() - 11 * 60_000;
    stored.players = stored.players.map((p) => ({ ...p, lastSeen: past }));
    await state.storage.put("game", stored);

    const room2 = new GameRoom(state as unknown as DurableObjectState);
    await room2.alarm();
    const after = (await state.storage.get<GameState>("game"))!;
    expect(after.players).toHaveLength(0);
    expect(after.status).toBe("lobby");
    expect(after.log[0]).toContain("自动清理");
  });
});
