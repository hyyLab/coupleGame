import { describe, expect, it } from "vitest";
import { GameRoom, GRACE_MS, LOGIC_TICK_MS, MOVE_SYNC_MS } from "../worker/game-room";
import { failDorm, finishDormPick, respawnPlayer } from "../worker/game";
import { DORM_PICK_SECONDS, dormLayout } from "../src/game/catalog";
import type { GameState, MatchState } from "../src/game/types";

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
/** dorm-1 的第一个建筑位 (7,2) */
const DORM1_SLOT = { x: 7, y: 2 };

function join(room: GameRoom, name: string, token?: string) {
  const q = token ? `&token=${encodeURIComponent(token)}` : "";
  const req = new Request(`https://room.internal/api/rooms/AB12/ws?name=${encodeURIComponent(name)}${q}`, {
    headers: UP,
  });
  return room.fetch(req) as unknown as Promise<TestResponse>;
}

function lastState(ws: FakeSocket): MatchState {
  for (let i = ws.sent.length - 1; i >= 0; i--) {
    try {
      const m = JSON.parse(ws.sent[i]) as { type?: string; state?: MatchState };
      if (m.type === "state" && m.state) return m.state;
    } catch {
      /* 跳过非 JSON 消息 */
    }
  }
  throw new Error("尚未收到权威状态");
}

function send(room: GameRoom, ws: FakeSocket, action: unknown): Promise<void> {
  return room.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(action));
}

/** 直接结束 30 秒准备阶段：把两名真人安排进 dorm-1（未上床）并刷出猛鬼（测试便捷桩） */
function settlePick(room: GameRoom): void {
  const runtime = room as unknown as { game: MatchState };
  for (const p of runtime.game.players.filter((x) => !x.isAI)) {
    p.dormId = "dorm-1";
    respawnPlayer(runtime.game, p);
  }
  finishDormPick(runtime.game);
}

/** 让两名真人走到床边并上床（上床后才能建造/升级/拆除） */
function putHumansInBed(room: GameRoom): void {
  const runtime = room as unknown as { game: MatchState };
  for (const p of runtime.game.players.filter((x) => !x.isAI)) {
    const layout = dormLayout("dorm-1");
    p.inBed = true;
    p.x = layout.bed[0].x + 0.5;
    p.y = layout.bed[0].y + 0.5;
  }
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
    expect(s1.dorms).toHaveLength(6);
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

  it("大厅不选房：准备后开局全员走廊出生，进入 30 秒选房并补足 4 名 AI", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;

    // 大厅不再有选房指令：未开局时发送选房会被拒绝
    const lobbyErrBefore = sa.sent.filter((m) => m.includes('"error"')).length;
    await send(room, sa, { type: "choose-dorm", dormId: "dorm-3" });
    expect(sa.sent.filter((m) => m.includes('"error"')).length).toBe(lobbyErrBefore + 1);

    await send(room, sa, { type: "ready" });
    await send(room, sb, { type: "ready" });
    await send(room, sa, { type: "start" });
    const started = lastState(sa);
    expect(started.status).toBe("playing");
    expect(started.pickLeft).toBe(DORM_PICK_SECONDS);
    expect(started.players).toHaveLength(6);
    expect(started.players.filter((p) => p.isAI)).toHaveLength(4);
    // 所有角色（含 AI）都在走廊、未入住、不刷怪；走廊奖励开局即刷新
    expect(started.players.every((p) => p.dormId === null)).toBe(true);
    expect(started.players.every((p) => p.y! >= 21)).toBe(true);
    expect(started.ghosts).toHaveLength(0);
    expect(started.groundLoot.length).toBeGreaterThan(0);

    // 选房阶段走进宿舍即入住（A 走进 dorm-3）
    const runtime = room as unknown as { game: MatchState };
    const pa = runtime.game.players.find((p) => p.name === "A")!;
    const l3 = dormLayout("dorm-3");
    pa.x = l3.ox + 0.5;
    pa.y = l3.oy + 0.5;
    await send(room, sa, { type: "move", dx: 0, dy: 0 });
    expect(lastState(sa).players.find((p) => p.name === "A")!.dormId).toBe("dorm-3");

    // 选房结束：未入住的 B 自动与 A 同住；AI 补位，每间宿舍不超过 2 人
    finishDormPick(runtime.game);
    await send(room, sa, { type: "move", dx: 0, dy: 0 });
    const picked = lastState(sa);
    expect(picked.pickLeft).toBe(0);
    expect(picked.players.filter((p) => !p.isAI).every((p) => p.dormId === "dorm-3")).toBe(true);
    for (const d of picked.dorms) {
      expect(picked.players.filter((p) => p.dormId === d.id).length).toBeLessThanOrEqual(2);
    }
    expect(picked.dorms.some((d) => !picked.players.some((p) => p.dormId === d.id))).toBe(true);
    expect(picked.ghosts.length).toBeGreaterThanOrEqual(1);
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
    // 结束准备：两名真人都入住 dorm-1
    settlePick(room);
    await send(room, sa, { type: "move", dx: 0, dy: 0 });
    expect(lastState(sa).players.filter((p) => !p.isAI).every((p) => p.dormId === "dorm-1")).toBe(true);
    // 走到床边并上床后才能建造
    putHumansInBed(room);
    await send(room, sa, { type: "build", kind: "wall", ...DORM1_SLOT });

    const latestA = lastState(sa);
    const latestB = lastState(sb);
    expect(latestA.status).toBe("playing");
    expect(latestA.dorms[0].buildings).toHaveLength(1);
    expect(JSON.stringify(latestA)).toBe(JSON.stringify(latestB));

    // 非法操作：金币不足（建房花 90 剩 210，第一次升级花 150 剩 60，第二次需要 300）
    const errCountBefore = sb.sent.filter((m) => m.includes('"error"')).length;
    await send(room, sb, { type: "upgrade-bed" });
    await send(room, sb, { type: "upgrade-bed" });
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
    const runtime = room as unknown as { game: MatchState };
    runtime.game.players.find((p) => p.name === "B")!.lastSeen = Date.now() - GRACE_MS - 1;

    await room.alarm();
    expect(lastState(sa).players.map((p) => p.name)).toEqual(["A"]);

    const newcomer = await join(room, "C");
    expect(newcomer.status).toBe(101);
    expect(lastState(sa).players.map((p) => p.name)).toEqual(["A", "C"]);
  });

  it("断线后席位保留，同一 token 重连恢复身份与所选宿舍", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await send(room, sa, { type: "ready" });
    await send(room, sb, { type: "ready" });
    await send(room, sa, { type: "start" });
    // 选房阶段 A 走进 dorm-2（右侧宿舍）
    const runtime = room as unknown as { game: MatchState };
    const pa = runtime.game.players.find((p) => p.name === "A")!;
    const l2 = dormLayout("dorm-2");
    pa.x = l2.ox + 0.5;
    pa.y = l2.oy + 0.5;
    await send(room, sa, { type: "move", dx: 0, dy: 0 });
    const tokenA = lastState(sa).players.find((p) => p.name === "A")!.token!;
    expect(lastState(sa).players.find((p) => p.name === "A")!.dormId).toBe("dorm-2");

    // 断线
    await room.webSocketClose(sa as unknown as WebSocket);
    state.closeSocket(sa);
    const mid = lastState(state.sockets[0]);
    expect(mid.players.find((p) => p.token === tokenA)!.connected).toBe(false);
    expect(mid.players).toHaveLength(6);

    // 用相同 token 重连
    const re = await join(room, "A", tokenA);
    expect(re.status).toBe(101);
    const after = lastState(state.sockets[state.sockets.length - 1]);
    const me = after.players.find((p) => p.token === tokenA)!;
    expect(me.connected).toBe(true);
    expect(me.dormId).toBe("dorm-2");
    expect(after.players).toHaveLength(6);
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

  it("游戏进行中 alarm 每 200ms 唤醒：逻辑每秒推进一次，其间只同步位置；全员断线后暂停，重连恢复", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await send(room, sa, { type: "ready" });
    await send(room, sb, { type: "ready" });
    await send(room, sa, { type: "start" });

    const runtime = room as unknown as { game: MatchState; lastLogicAt: number };
    // 第一次 alarm 立即执行一次逻辑 tick（选房倒计时 30 → 29）
    await room.alarm();
    expect(lastState(sa).elapsed).toBe(1);
    expect(lastState(sa).pickLeft).toBe(DORM_PICK_SECONDS - 1);
    // 200ms 内的下一次 alarm 只同步位置并广播，不推进逻辑
    await room.alarm();
    expect(lastState(sa).elapsed).toBe(1);
    expect(lastState(sa).pickLeft).toBe(DORM_PICK_SECONDS - 1);
    // 下一次闹钟预约在 MOVE_SYNC_MS 之后
    expect(state.storage.alarm).toBeGreaterThan(Date.now());
    expect(state.storage.alarm).toBeLessThanOrEqual(Date.now() + MOVE_SYNC_MS + 100);

    // 模拟 1 秒后：再次 alarm 推进逻辑
    runtime.lastLogicAt = Date.now() - LOGIC_TICK_MS;
    await room.alarm();
    expect(lastState(sa).elapsed).toBe(2);

    // 位置同步：移动意图只更新方向，下一次 alarm（未到 1 秒）结算并广播新坐标
    const pa = runtime.game.players.find((p) => p.name === "A")!;
    await send(room, sa, { type: "move", dx: 0, dy: -1 });
    pa.moveAt = Date.now() - 300; // 模拟方向已保持 300ms
    const yBefore = lastState(sb).players.find((p) => p.name === "A")!.y!;
    await room.alarm();
    expect(lastState(sa).elapsed).toBe(2);
    expect(lastState(sb).players.find((p) => p.name === "A")!.y!).toBeLessThan(yBefore);

    // 双双断线：下一次闹钟触发时发现无人在线 → 暂停
    await send(room, sa, { type: "move", dx: 0, dy: 0 });
    await room.webSocketClose(sa as unknown as WebSocket);
    await room.webSocketClose(sb as unknown as WebSocket);
    state.closeSocket(sa);
    state.closeSocket(sb);
    await room.alarm(); // 原本 +200ms 的闹钟触发：不再走秒，改约 +30s
    expect(state.storage.alarm).toBeGreaterThan(Date.now() + 20_000);

    const stored = (await state.storage.get<GameState>("game"))!;
    const elapsedAtPause = stored.elapsed;
    await room.alarm(); // 暂停闹钟触发：不推进
    const stored2 = (await state.storage.get<GameState>("game"))!;
    expect(stored2.elapsed).toBe(elapsedAtPause);

    // 重连恢复（模拟暂停超过 1 秒后再次 alarm）
    const tokenA = stored.players.find((p) => !p.isAI)!.token!;
    await join(room, "A", tokenA);
    runtime.lastLogicAt = Date.now() - LOGIC_TICK_MS;
    await room.alarm();
    const stored3 = (await state.storage.get<GameState>("game"))!;
    expect(stored3.elapsed).toBe(elapsedAtPause + 1);
  });

  it("阵亡真人可以切换观战宿舍，状态同步给所有连接", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await send(room, sa, { type: "ready" });
    await send(room, sb, { type: "ready" });
    await send(room, sa, { type: "start" });
    settlePick(room);
    const runtime = room as unknown as { game: MatchState };
    // 模拟 dorm-1 床铺被摧毁：宿舍失守，A、B 阵亡，整局结束
    runtime.game.dorms[0].bedHp = 0;
    failDorm(runtime.game, runtime.game.dorms[0], "bed");
    await send(room, sa, { type: "spectate", dormId: "dorm-2" });
    const afterA = lastState(sa);
    const afterB = lastState(sb);
    expect(afterA.status).toBe("ended");
    expect(afterA.players.find((p) => p.name === "A")!.spectatingDormId).toBe("dorm-2");
    expect(JSON.stringify(afterA)).toBe(JSON.stringify(afterB));
  });

  it("房间状态持久化：模拟 DO 重建后恢复完整六宿舍对局", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await join(room, "A");
    await join(room, "B");
    const [sa] = state.sockets;
    await send(room, sa, { type: "ready" });
    await send(room, state.sockets[1], { type: "ready" });
    await send(room, sa, { type: "start" });
    settlePick(room);
    await send(room, sa, { type: "move", dx: 0, dy: 0 });
    putHumansInBed(room);
    await send(room, sa, { type: "build", kind: "wall", ...DORM1_SLOT });

    // 模拟实例被驱逐后重建
    const room2 = new GameRoom(state as unknown as DurableObjectState);
    const info = (await room2.fetch(new Request("https://room.internal/info?roomId=AB12"))) as Response;
    const body = (await info.json()) as {
      status: string;
      wave: number;
      players: { name: string; connected: boolean; isAI: boolean; dormId: string | null }[];
    };
    expect(body.status).toBe("playing");
    // 开局后为 2 名真人 + 4 名 AI 假人
    expect(body.players).toHaveLength(6);
    expect(body.players.filter((p) => !p.isAI)).toHaveLength(2);
    expect(body.players.filter((p) => p.isAI)).toHaveLength(4);
    const stored = (await state.storage.get<MatchState>("game"))!;
    expect(stored.dorms).toHaveLength(6 + (stored.extraRooms?.length ?? 0));
    expect(stored.dorms[0].buildings).toHaveLength(1);
    expect(stored.ghosts.length).toBeGreaterThan(0);
  });

  it("旧版单宿舍状态从存储恢复时自动迁移为六宿舍对局", async () => {
    const state = new FakeState();
    const legacy = {
      roomId: "OLD1",
      status: "playing",
      wave: 3,
      elapsed: 5,
      interLeft: 0,
      coins: 555,
      tech: 4,
      teamEnergy: 1,
      abyssShards: 2,
      doorHp: 800,
      doorMaxHp: 1000,
      bedHp: 300,
      bedMaxHp: 400,
      bedLevel: 2,
      buildings: [{ id: "w1", kind: "wall", level: 1, x: 5, y: 1, hp: 160, maxHp: 160 }],
      groundLoot: [{ id: "l1", kind: "coins", amount: 50, x: 3, y: 3 }],
      players: [
        { id: "h1", name: "H1", ready: true, alive: true, token: "t1", connected: true },
        { id: "h2", name: "H2", ready: true, alive: true, token: "t2", connected: true },
        { id: "ai-1", name: "小筑", ready: true, alive: true, connected: false, isAI: true },
      ],
      ghost: { hp: 100, maxHp: 200, attack: 20, path: "brute", evolution: 1, rage: 0, x: 5, y: 1, speed: 1, stun: 0, boost: 0, chill: 0 },
      inventory: [],
      collection: { pulse: 2 },
      pity: { epic: 1, legendary: 2 },
      rngState: 123,
      dropSeq: 0,
      lastDrops: [],
      boxesOpened: 0,
      log: ["old log"],
    };
    await state.storage.put("game", legacy);
    const room = new GameRoom(state as unknown as DurableObjectState);
    const info = (await room.fetch(new Request("https://room.internal/info?roomId=OLD1"))) as Response;
    const body = (await info.json()) as { status: string; players: { name: string; isAI: boolean; dormId: string | null }[] };
    expect(body.status).toBe("playing");
    expect(body.players).toHaveLength(3);
    expect(body.players.filter((p) => !p.isAI).every((p) => p.dormId === "dorm-1")).toBe(true);
    expect(body.players.find((p) => p.isAI)!.dormId).not.toBe("dorm-1");

    const runtime = room as unknown as { game: MatchState };
    const migrated = runtime.game;
    expect(migrated.dorms).toHaveLength(6);
    expect(migrated.dorms[0].coins).toBe(555);
    expect(migrated.dorms[0].bedLevel).toBe(2);
    expect(migrated.dorms[0].doorLevel).toBe(1);
    expect(migrated.dorms[0].buildings).toHaveLength(1);
    expect(migrated.groundLoot[0]).toMatchObject({ id: "l1", kind: "coins", quality: "common" });
    expect("dormId" in migrated.groundLoot[0]).toBe(false);
    expect((migrated.dorms[0] as unknown as Record<string, unknown>).groundLoot).toBeUndefined();
    expect(migrated.ghosts).toHaveLength(1);
    expect(migrated.ghosts[0].targetDormId).toBe("dorm-1");
    expect(migrated.collection["pulse"]).toBe(2);
    // 旧的全局字段不再存在于权威状态
    expect((migrated as unknown as Record<string, unknown>).coins).toBeUndefined();
    expect((migrated as unknown as Record<string, unknown>).ghost).toBeUndefined();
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
