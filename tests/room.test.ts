import { legacy, campus } from "../src/game/explore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Replica, applyDelta, makeDelta, receivedEvents } from "../src/game/wire";
import { COUNTDOWN_MS, EMPTY_RESET_MS, GameRoom, GRACE_MS, LOGIC_TICK_MS, MOVE_SYNC_MS } from "../worker/game-room";
import { createMatch, failDorm, finishDormPick, respawnPlayer, setSeed } from "../worker/game";
import { DORM_PICK_SECONDS, dormLayout } from "../src/game/catalog";
import { DUO_FINAL_WAVE } from "../src/game/duo";
import { spawnDuoWave } from "../worker/game/duo-combat";
import type { GameState, MatchState, PublicMatchState } from "../src/game/types";

/* ---------- 运行时桩：在 Node 里模拟 Workers 的 WebSocket 升级 ---------- */
class FakeSocket {
  sent: string[] = [];
  attachment: { id: string } | null = null;
  send(m: string): void {
    this.sent.push(m);
  }
  readyState = 1;
  closedWith?: number;
  close(code?: number): void {
    this.readyState = 3;
    this.closedWith = code;
  }
  serializeAttachment(a: { id: string }): void {
    this.attachment = a;
  }
  deserializeAttachment(): { id: string } | null {
    return this.attachment;
  }
}

class FakeStorage {
  map = new Map<string, unknown>();
  alarm: number | null = null;
  async get<T>(key: string): Promise<T | undefined> {
    return this.map.get(key) as T | undefined;
  }
  async put(key: string | Record<string, unknown>, value?: unknown): Promise<void> {
    for (const [k, v] of Object.entries(typeof key === "string" ? { [key]: value } : key)) {
      this.map.set(k, structuredClone(v));
    }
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
  async deleteAlarm(): Promise<void> {
    this.alarm = null;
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
  headers: Headers;
  constructor(_body: unknown, init?: { status?: number; webSocket?: FakeSocket; headers?: HeadersInit }) {
    this.headers = new Headers(init?.headers);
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

function init(room: GameRoom, seats?: string[]) {
  return room.fetch(new Request("https://room.internal/init?roomId=AB12", {
    method: "POST", body: JSON.stringify({ seats }),
  }));
}

function join(room: GameRoom, name: string, token: string = crypto.randomUUID(), resume = false) {
  const req = new Request(`https://room.internal/api/rooms/AB12/ws?name=${encodeURIComponent(name)}${resume ? "&resume=1" : ""}`, {
    headers: { ...UP, "Sec-WebSocket-Protocol": `cg-v2, seat.${token}` },
  });
  return room.fetch(req) as unknown as Promise<TestResponse>;
}

async function start(room: GameRoom) {
  vi.advanceTimersByTime(COUNTDOWN_MS);
  await room.alarm();
}

function lastState(ws: FakeSocket): PublicMatchState {
  for (let i = ws.sent.length - 1; i >= 0; i--) {
    try {
      const m = JSON.parse(ws.sent[i]) as { type?: string; state?: PublicMatchState };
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

/** 旧房间从持久化的无版本存档恢复，仍可完整运行原选房、战斗和观战流程。 */
function classicRoom(state: FakeState) {
  state.storage.map.set("game", createMatch("AB12"));
  return new GameRoom(state as unknown as DurableObjectState);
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
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("差量的增删、数组换人、战斗事件与满日志按原顺序还原，旧帧不变", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    await join(room, "A");
    await join(room, "B");
    await start(room);
    const a = lastState(state.sockets[0]);
    a.log = Array.from({ length: 60 }, (_, i) => String(i));
    a.duo!.team.swap = { seat: 1, until: 8 };
    const b = structuredClone(a);
    b.players.reverse();
    b.dorms[0].doorHp--;
    b.dorms[0].bedHp--;
    delete b.duo!.team.swap;
    b.duo!.team.comboAt = 0;
    b.duo!.team.revives--;
    b.log = ["0", "new", ...a.log.slice(0, 58)];
    const delta = makeDelta(a, b, 5);
    expect(delta.log?.prepend).toEqual(["0", "new"]);
    const result = applyDelta(a, JSON.parse(JSON.stringify(delta)));
    expect(result).toStrictEqual(b);
    expect(result.dorms[0].buildings).toBe(a.dorms[0].buildings);
    expect(a.duo!.team.swap).toBeDefined();
    const replica = new Replica();
    expect(replica.accept(delta)).toBeUndefined();
    replica.accept({type: "state", state: a, seq: 5});
    expect(replica.accept({ ...delta, seq: 7 })).toBeUndefined();
    expect(receivedEvents.get(replica.accept(delta)!)).toEqual(["combo", "revive", "door", "bed"]);
    expect(replica.accept(delta)).toBeUndefined();
  });

  it("新旧客户端混连、重同步和休眠后重新全量，双人房无多余 200ms 写入", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    await join(room, "legacy");
    await room.fetch(new Request("https://room.internal/ws?name=modern&delta=1&night=1", {
      headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() },
    }));
    const [legacy, modern] = state.sockets;
    const last = () => JSON.parse(modern.sent.at(-1)!);
    expect(last().type).toBe("state");
    const replica = new Replica();
    replica.accept(last());
    await start(room);
    expect(replica.accept(last())).toEqual(lastState(legacy));
    expect(lastState(legacy).duo?.night).toBeUndefined();
    expect(state.storage.alarm).toBe(Date.now() + LOGIC_TICK_MS);
    const writes = vi.spyOn(state.storage, "put");
    const before = modern.sent.length;
    vi.advanceTimersByTime(MOVE_SYNC_MS);
    await room.alarm();
    expect(writes).not.toHaveBeenCalled();
    expect(modern.sent).toHaveLength(before);
    vi.advanceTimersByTime(LOGIC_TICK_MS - MOVE_SYNC_MS);
    await room.alarm();
    expect(last().type).toBe("delta");
    expect(replica.accept(last())).toEqual(lastState(legacy));
    expect(writes.mock.calls.map(call => call[0])).toEqual(["game"]);
    const count = legacy.sent.length;
    await send(room, modern, {type: "resync"});
    expect(legacy.sent).toHaveLength(count);
    expect(last().type).toBe("state");
    const restored = new GameRoom(state as unknown as DurableObjectState);
    vi.advanceTimersByTime(LOGIC_TICK_MS);
    await restored.alarm();
    expect(last().type).toBe("state");
    expect(replica.accept(last())).toEqual(lastState(legacy));
    for (const packet of modern.sent) expect(packet).not.toMatch(/rngState|lastSeen|token/);
  });

  it("仅一端支持行走时不向旧版发送实物，回到 P5", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    for (const walk of ["", "&walk=1"]) await room.fetch(new Request("https://room.internal/ws?night=1" + walk, {
      headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() },
    }));
    await start(room);
    const s = lastState(state.sockets[0]);
    expect(s.duo?.night).toBeUndefined();
    expect(s.players.every(p => p.inBed && p.coins === 80)).toBe(true);
  });

  it("混用 P7 与 P8 时仍可看到 P7 实物与原房型", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    for (const blind of ["", "&blind=1"]) await room.fetch(new Request("https://room.internal/ws?night=1&walk=1" + blind, {
      headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() },
    }));
    await start(room);
    const s = lastState(state.sockets[0]);
    expect(s.duo?.night?.blind).toBeUndefined();
    expect(s.duo?.night?.widths?.loft).toBeGreaterThanOrEqual(4);
    expect(s.groundLoot.every(l => !!l.equipment)).toBe(true);
    expect(s.duo!.team).toHaveProperty("signalReadyAt", [0, 0]);
    expect((state.storage.map.get("game") as MatchState).duo!.team).not.toHaveProperty("signalReadyAt");
  });

  it.each([false, true])("P9 需要两端声明，移动不推迟走秒，全量与增量一致，支持补位降级 %s", async both => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    for (const delta of [0, 1]) {
      await room.fetch(new Request("https://room.internal/ws?night=1&walk=1&blind=1&delta=" + delta +
        (both || delta ? "&p9=1" : ""), {
        headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() },
      }));
    }
    const [a,b] = state.sockets;
    await start(room);
    expect(lastState(a).duo?.night?.blind).toBe(true);
    expect(!!lastState(a).duo?.night?.explore).toBe(both);
    if (!both) return;
    await send(room, a, { type:"check-in", room:"loft" });
    for (let i = 0; i < 20 && lastState(a).pickLeft; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    await send(room, a, { type:"leave-bed" });
    await send(room, a, { type:"explore-move", cell:legacy.FINDS[3].at });
    const replica = new Replica();
    await send(room, b, { type:"resync" });
    replica.accept(JSON.parse(b.sent.at(-1)!));
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
      const packet = JSON.parse(b.sent.at(-1)!);
      expect(packet.type).toBe("delta");
      expect(replica.accept(packet)).toEqual(lastState(a));
    }
    expect(lastState(a)).not.toHaveProperty("exploreClock");
    expect(lastState(a).elapsed).toBe(1);
    expect(lastState(a).duo?.night?.explore?.out[0]?.bag).toEqual([3]);
    await send(room, b, { type:"leave" });
    await join(room, "旧版");
    expect(lastState(a).duo?.night?.explore).toBeUndefined();
    expect(lastState(a).players[0]).toMatchObject({ inBed:true, coins:160 });
  });

  it.each([true,false])("P9-B 能力独立协商，单播密码提示，旧端接管只降至 P9-A %s", async both => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const connect = (modern: boolean) => room.fetch(new Request("https://room.internal/ws?night=1&walk=1&blind=1&p9=1" +
      (modern ? "&p9b=1" : ""), {
      headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() },
    }));
    await connect(true);
    await connect(both);
    const [a,b] = state.sockets;
    await start(room);
    expect(!!lastState(a).duo!.night!.coop).toBe(both);
    expect(lastState(b).duo!.night!.explore).toBeDefined();
    if (!both) return;
    const game = (room as unknown as {game:MatchState}).game;
    await send(room,a,{type:"check-in",room:"loft"});
    for (let i=0; i<20 && lastState(a).pickLeft; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    const c = game.duo!.night!.coop!;
    c.round = 6;
    c.next = 1;
    vi.advanceTimersByTime(1000);
    await room.alarm();
    expect(JSON.parse(a.sent.at(-1)!).clue).toBe(game.eventSecret!.code![0]);
    expect(JSON.parse(b.sent.at(-1)!)).not.toHaveProperty("clue");
    for (const ws of [a,b]) expect(lastState(ws)).not.toHaveProperty("eventSecret");
    await send(room,b,{type:"leave"});
    await connect(false);
    expect(lastState(a).duo!.night!.coop).toBeUndefined();
    expect(lastState(a).duo!.night!.explore).toBeDefined();
    expect(game.eventSecret).toBeUndefined();
  });

  it.each([true,false])("P12 双方共同协商，拒绝已开局后的旧端接管 %s", async both => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const connect = (modern: boolean) => room.fetch(new Request("https://room.internal/ws?night=1&walk=1&blind=1&p9=1&p9b=1&p10=1" +
      (modern ? "&p12=1" : ""), {
      headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() },
    }));
    await connect(true);
    await connect(both);
    const [a,b] = state.sockets;
    await start(room);
    expect(!!lastState(a).duo!.run).toBe(both);
    expect(lastState(b).duo!.night!.explore!.p10).toBeDefined();
    if (!both) return;
    await send(room,a,{type:"check-in",room:"loft"});
    for(let i=0;i<20 && lastState(a).pickLeft;i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    expect(lastState(a).interLeft).toBeGreaterThan(35);
    await send(room,b,{type:"leave"});
    expect((await connect(false)).status).toBe(426);
    await connect(true);
    expect(lastState(a).duo!.run!.shops).toHaveLength(2);
  });

  it.each([true,false])("混搭目录须双端支持，休眠恢复保留选择，旧 P12 接管受限 %s", async both => {
    const state = new FakeState();
    let room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const seat = crypto.randomUUID();
    const connect = (mix: boolean, id = crypto.randomUUID()) => room.fetch(new Request(
      "https://room.internal/ws?night=1&walk=1&blind=1&p9=1&p9b=1&p10=1&p12=1" + (mix ? "&mix=1" : ""),
      { headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + id } }));
    await connect(true, seat);
    await connect(both);
    await start(room);
    const [a,b] = state.sockets;
    await send(room,a,{type:"check-in",room:"loft"});
    for (let i=0; i<20 && lastState(a).pickLeft; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    const run = lastState(a).duo!.run!;
    expect(!!run.mix).toBe(both);
    if (both) {
      await send(room,a,{type:"market",op:"focus",revision:run.shops[0].revision,focus:"gate"});
      expect(lastState(b).duo!.run!.shops[0].focus).toBe("gate");
    }
    const saved = lastState(b).duo!.run;
    room = new GameRoom(state as unknown as DurableObjectState);
    if (both) expect((await connect(false,seat)).status).toBe(426);
    expect((await connect(both,seat)).status).toBe(101);
    expect(lastState(state.sockets.at(-1)!).duo!.run).toEqual(saved);
  });

  it.each([true,false])("实物奇物需双端支持，恢复和补位保留格位并拒绝混搭旧端 %s", async both => {
    const state = new FakeState();
    let room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const connect = (field: boolean) => room.fetch(new Request(
      "https://room.internal/ws?night=1&walk=1&blind=1&p9=1&p9b=1&p10=1&p12=1&mix=1" + (field ? "&field=1" : ""),
      { headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() } }));
    await connect(true);
    await connect(both);
    await start(room);
    const [a,b] = state.sockets;
    await send(room,a,{type:"check-in",room:"loft"});
    for (let i=0; i<20 && lastState(a).pickLeft; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    await send(room,b,{type:"night-box",expected:0});
    const saved = lastState(a).duo!.night!;
    expect(!!saved.fixtures).toBe(both);
    expect(Object.keys(saved.fixtures ?? {}).length).toBe(both ? 1 + saved.mirror : 0);
    await send(room,b,{type:"leave"});
    room = new GameRoom(state as unknown as DurableObjectState);
    if (both) expect((await connect(false)).status).toBe(426);
    expect((await connect(true)).status).toBe(101);
    const restored = lastState(state.sockets.at(-1)!).duo!.night!;
    expect(restored.fixtures).toEqual(saved.fixtures);
    expect(restored.seats).toEqual(saved.seats);
  });

  it.each([true,false])("P10 需双方协商，旧端接管时保包、撤销旧目标并切回小图 %s", async both => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const connect = (modern: boolean) => room.fetch(new Request("https://room.internal/ws?night=1&walk=1&blind=1&p9=1&p9b=1" +
      (modern ? "&p10=1" : ""), {
      headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() },
    }));
    await connect(true);
    await connect(both);
    const [a,b] = state.sockets;
    await start(room);
    const map = () => lastState(a).duo!.night!.explore!;
    expect(!!map().p10).toBe(both);
    if (!both) return;
    await send(room,a,{type:"check-in",room:"loft"});
    for (let i=0; i<20 && lastState(a).pickLeft; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    await send(room,a,{type:"leave-bed"});
    await send(room,a,{type:"explore-move",cell:campus.FINDS[3].at,wide:true});
    for (let i=0; i<7; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    expect(map().out[0]?.bag).toEqual([3]);
    await send(room,a,{type:"explore-move",cell:campus.HOME,wide:true});
    await send(room,b,{type:"leave"});
    await connect(false);
    expect(lastState(a).duo!.night!.coop).toBeDefined();
    expect(map().p10).toBeUndefined();
    expect(map().out[0]?.target).toBeUndefined();
    expect(map().out[0]?.bag).toEqual([3]);
    expect(legacy.walkable(map().out[0]!.cell)).toBe(true);
    await send(room,a,{type:"explore-move",cell:legacy.HOME});
    for (let i=0; i<10 && map().out[0]; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    expect(map().out[0]).toBeNull();
    expect(lastState(a).players[0].coins).toBeGreaterThanOrEqual(190);
  });

  it("P9 双断暂停与休眠重建，重连不能补走离线的时间", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    const connect = (instance: GameRoom, i: number) =>
      instance.fetch(new Request("https://room.internal/ws?night=1&walk=1&blind=1&p9=1", {
        headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + ids[i] },
      }));
    await connect(room,0);
    await connect(room,1);
    const [a,b] = state.sockets;
    await start(room);
    await send(room, a, { type:"check-in", room:"loft" });
    for (let i = 0; i < 20 && lastState(a).pickLeft; i++) {
      vi.advanceTimersByTime(200);
      await room.alarm();
    }
    await send(room, a, { type:"leave-bed" });
    await send(room, a, { type:"explore-move", cell:legacy.FINDS[3].at });
    for (const ws of [a,b]) {
      state.closeSocket(ws);
      await room.webSocketClose(ws as unknown as WebSocket);
    }
    vi.advanceTimersByTime(30000);
    const restored = new GameRoom(state as unknown as DurableObjectState);
    await connect(restored, 0);
    const ws = state.sockets[0];
    expect(lastState(ws).duo?.night?.explore?.out[0]).toMatchObject({ cell:legacy.HOME, target:legacy.FINDS[3].at });
    vi.advanceTimersByTime(200);
    await restored.alarm();
    expect(lastState(ws).elapsed).toBe(0);
    expect(lastState(ws).duo?.night?.explore?.out[0]).toMatchObject({ cell:legacy.TRANSFER, target:legacy.FINDS[3].at, bag:[] });
  });

  it("新版全量与增量端协商选房，休眠后拾取和床位保持一致", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    for (const delta of [0, 1]) {
      await room.fetch(new Request("https://room.internal/ws?night=1&walk=1&blind=1&delta=" + delta, {
        headers: { ...UP, "Sec-WebSocket-Protocol": "cg-v2, seat." + crypto.randomUUID() },
      }));
    }
    const [a, b] = state.sockets;
    const replica = new Replica();
    const sync = () => expect(replica.accept(JSON.parse(b.sent.at(-1)!))).toEqual(lastState(a));
    sync();
    await start(room);
    sync();
    expect(lastState(a).pickLeft).toBe(20);
    expect(lastState(a).duo?.night?.blind).toBe(true);
    expect(lastState(a).duo!.team).not.toHaveProperty("signalReadyAt");
    expect(lastState(a).duo?.night?.widths).toEqual({});
    expect(lastState(a).groundLoot.every(l => !l.equipment)).toBe(true);
    const [one, two] = lastState(a).groundLoot;
    await send(room, a, { type: "pickup-loot", lootId: one.id });
    sync();
    expect(state.storage.alarm).toBe(Date.now() + MOVE_SYNC_MS);
    expect(lastState(a).groundLoot[0].claimedBy).toBeFalsy();
    const restored = new GameRoom(state as unknown as DurableObjectState);
    await send(restored, b, { type: "pickup-loot", lootId: two.id });
    sync();
    await send(restored, b, { type: "check-in", room: "nook", side: 0 });
    sync();
    for (let i = 0; i < 24 && lastState(a).pickLeft; i++) {
      vi.advanceTimersByTime(MOVE_SYNC_MS);
      await restored.alarm();
      sync();
    }
    expect(lastState(a).players.map(p => p.x)).toEqual([32.5, 33.5]);
    expect(state.storage.alarm).toBe(Date.now() + LOGIC_TICK_MS);
    expect(lastState(a).duo!.night!.seats.map(p => p.pickups)).toEqual([1, 1]);
    await send(restored, b, { type: "night-box", expected: 0 });
    sync();
    expect(lastState(a).duo!.night!.seats[1].boxes).toBe(1);
    const sent = a.sent.length;
    await send(restored, b, { type: "signal", kind: "combo" });
    expect(JSON.parse(b.sent.at(-1)!)).toMatchObject({ type: "error", message: expect.stringContaining("不支持") });
    expect(a.sent).toHaveLength(sent);
    expect(lastState(a).duo!.team).not.toHaveProperty("signal");
  });

  it("创建房间并让两名玩家加入，双方收到一致状态", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);

    await init(room);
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
    expect(s1.dorms).toHaveLength(1);
    expect(s1.duo).toBeDefined();
    void r2;
  });

  it("未创建的房间返回 404，重复初始化返回 409，握手不接受 URL 身份或空身份", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    expect((await join(room, "A")).status).toBe(404);
    expect((await room.fetch(new Request("https://room.internal/info"))).status).toBe(404);
    expect((await init(room)).status).toBe(200);
    expect((await init(room)).status).toBe(409);
    for (const suffix of ["", "?token=legacy"]) {
      const req = new Request("https://room.internal/api/rooms/AB12/ws" + suffix, { headers: UP });
      expect((await room.fetch(req)).status).toBe(400);
    }
    expect(state.sockets).toHaveLength(0);
  });

  it("私发本人 ID，公开快照与房间概要都不含重连凭据、内部计时或随机数种子", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const keys = [crypto.randomUUID(), crypto.randomUUID()];
    for (const key of keys) {
      const res = await join(room, "同名", key);
      expect(res.headers.get("Sec-WebSocket-Protocol")).toBe("cg-v2");
    }
    const info = await (await room.fetch(new Request("https://room.internal/info"))).text();
    const snapshot = lastState(state.sockets[0]);
    expect(snapshot.matched).toBe(false);
    expect(snapshot.players[0].id === snapshot.players[1].id).toBe(false);
    state.sockets.forEach((socket, i) => {
      const welcomes = socket.sent.map(m => JSON.parse(m)).filter(m => m.type === "welcome");
      expect(welcomes.length).toBe(1);
      expect(welcomes[0].selfId === snapshot.players[i].id).toBe(true);
      const published = socket.sent.join("") + info;
      expect(keys.some(key => published.includes(key))).toBe(false);
      expect(/"(token|lastSeen|rngState|seats)":/.test(published)).toBe(false);
    });
  });

  it("双方在线后用持久化的服务端时间倒计时，不能通过准备或开始提前开局", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    await join(room, "A");
    const [a] = state.sockets;
    expect(lastState(a).countdown).toBe(0);
    await join(room, "B");
    expect(lastState(a).countdown).toBe(3);
    expect(state.storage.alarm).toBe(Date.now() + 1000);
    await send(room, a, { type: "ready" });
    await send(room, a, { type: "start" });
    expect(a.sent.filter(m => m.includes('"error"'))).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    await room.alarm();
    expect(lastState(a).countdown).toBe(2);
    const restored = new GameRoom(state as unknown as DurableObjectState);
    vi.advanceTimersByTime(1000);
    await restored.alarm();
    expect(lastState(a).countdown).toBe(1);
    vi.advanceTimersByTime(999);
    await restored.alarm();
    expect(lastState(a).status).toBe("lobby");
    vi.advanceTimersByTime(1);
    await restored.alarm();
    expect(lastState(a).countdown).toBe(0);
    expect(lastState(a).status).toBe("playing");
  });

  it("准备期间断线会撤销倒计时，原席位重连后重新倒数完整 3 秒", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const key = crypto.randomUUID();
    await join(room, "A");
    await join(room, "B", key);
    const [a, b] = state.sockets;
    const original = lastState(b).players[1].id;
    vi.advanceTimersByTime(2500);
    await room.webSocketClose(b as unknown as WebSocket);
    expect(b.closedWith).toBe(1000);
    state.closeSocket(b);
    expect(lastState(a).countdown).toBe(0);
    expect(lastState(a).players[1].ready).toBe(false);
    await send(room, a, { type: "continue" });
    await start(room);
    expect(lastState(a).status).toBe("lobby");
    expect((await join(room, "C")).status).toBe(409);
    expect((await join(room, "B", key, true)).status).toBe(101);
    expect(lastState(a).players[1].id === original).toBe(true);
    expect(lastState(a).countdown).toBe(3);
    await start(room);
    expect(lastState(a).status).toBe("playing");
  });

  it("倒计时届满前若底层连接已关闭，即使未收到 close 事件也不会开局", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    await join(room, "A");
    await join(room, "B");
    const [a, b] = state.sockets;
    b.close();
    await start(room);
    expect(lastState(a).status).toBe("lobby");
    expect(lastState(a).countdown).toBe(0);
    expect(lastState(a).players[1].connected).toBe(false);
  });

  it("新页面先连上时替换旧连接，旧连接晚到的退出或掉线不影响本人", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const key = crypto.randomUUID();
    await join(room, "A", key);
    await join(room, "B");
    const [original, b] = state.sockets;
    const before = original.sent.length;
    await join(room, "A", key, true);
    expect(original.closedWith).toBe(4001);
    await send(room, original, { type: "leave" });
    await room.webSocketClose(original as unknown as WebSocket);
    await start(room);
    expect(lastState(b).players[0].connected).toBe(true);
    expect(lastState(b).status).toBe("playing");
    expect(original.sent.length).toBe(before);
  });

  it("旧连接先从运行时移除，延迟派发的 close 也不影响新连接", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const key = crypto.randomUUID();
    await join(room, "A", key);
    await join(room, "B");
    const [old, b] = state.sockets;
    state.closeSocket(old);
    await join(room, "A", key, true);
    await room.webSocketClose(old as unknown as WebSocket);
    expect(lastState(b).players[0].connected).toBe(true);
    await start(room);
    expect(lastState(b).status).toBe("playing");
  });

  it("主动退出立即释放，撤销倒计时，离开的连接不收后续广播也无法恢复", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const key = crypto.randomUUID();
    await join(room, "A");
    await join(room, "B", key);
    const [a, b] = state.sockets;
    const before = b.sent.length;
    await send(room, b, { type: "leave" });
    expect(b.closedWith).toBe(1000);
    expect(lastState(a).players).toHaveLength(1);
    expect(lastState(a).countdown).toBe(0);
    expect(lastState(a).log[0]).toContain("离开了房间");
    expect((await join(room, "B", key, true)).status).toBe(410);
    expect((await join(room, "C")).status).toBe(101);
    expect(lastState(a).countdown).toBe(3);
    expect(b.sent.length).toBe(before);
  });

  it("匹配房的预留席位跨重建保留，不允许第三方在两人接入前或主动离开后加入", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    const keys = [crypto.randomUUID(), crypto.randomUUID()];
    await init(room, keys);
    expect((await join(room, "C")).status).toBe(403);
    expect((await join(room, "A", keys[0])).status).toBe(101);
    const restored = new GameRoom(state as unknown as DurableObjectState);
    expect((await join(restored, "C")).status).toBe(403);
    expect((await join(restored, "B", keys[1])).status).toBe(101);
    const [a, b] = state.sockets;
    expect(lastState(a).matched).toBe(true);
    await start(restored);
    expect(lastState(a).status).toBe("playing");
    await send(restored, b, { type: "leave" });
    expect(lastState(a).players.filter(p => !p.isAI)).toHaveLength(1);
    expect((await join(restored, "C")).status).toBe(403);
    expect((await join(restored, "B", keys[1])).status).toBe(403);
  });

  it("到达 60 秒时释放离线席位，恢复请求不会误创建新玩家", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const key = crypto.randomUUID();
    await join(room, "A", key);
    const [a] = state.sockets;
    state.closeSocket(a);
    await room.webSocketClose(a as unknown as WebSocket);
    expect(state.storage.alarm).toBe(Date.now() + GRACE_MS);
    vi.advanceTimersByTime(GRACE_MS);
    expect((await join(room, "A", key, true)).status).toBe(410);
    const info = await room.fetch(new Request("https://room.internal/info"));
    expect((await info.json<{ players: unknown[] }>()).players).toHaveLength(0);
  });

  it("空房创建后无人接入仍会清理，清理后可以重新创建", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    expect(state.storage.alarm).toBe(Date.now() + EMPTY_RESET_MS);
    vi.advanceTimersByTime(EMPTY_RESET_MS);
    await room.alarm();
    expect((await join(room, "A")).status).toBe(404);
    expect((await init(room)).status).toBe(200);
    expect((await join(room, "A")).status).toBe(101);
  });

  it("重开后回大厅，任一在线真人可一键继续倒计时", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    await join(room, "A");
    await join(room, "B");
    const [a, b] = state.sockets;
    await start(room);
    const runtime = room as unknown as { game: MatchState };
    runtime.game.dorms[0].bedHp = 0;
    vi.advanceTimersByTime(LOGIC_TICK_MS);
    await room.alarm();
    expect(lastState(b).endReason).toBe("bed-destroyed");
    await send(room, a, { type: "restart" });
    expect(lastState(b).status).toBe("lobby");
    expect(lastState(b).countdown).toBe(0);
    await send(room, b, { type: "continue" });
    expect(lastState(a).countdown).toBe(3);
    await start(room);
    expect(lastState(a).status).toBe("playing");
  });

  it("第三名玩家被拒绝（409）", async () => {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    await join(room, "A");
    await join(room, "B");
    const res = await join(room, "C");
    expect(res.status).toBe(409);
  });

  it("旧存档 · 大厅不选房：倒计时后开局全员走廊出生，进入 30 秒选房并补足 4 名 AI", async () => {
    const state = new FakeState();
    const room = classicRoom(state);
    await join(room, "A");
    await join(room, "B");
    const [sa] = state.sockets;

    // 大厅不再有选房指令：未开局时发送选房会被拒绝
    const lobbyErrBefore = sa.sent.filter((m) => m.includes('"error"')).length;
    await send(room, sa, { type: "choose-dorm", dormId: "dorm-3" });
    expect(sa.sent.filter((m) => m.includes('"error"')).length).toBe(lobbyErrBefore + 1);

    await start(room);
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

  it("旧存档 · 游戏内操作后所有连接收到同一份权威状态；非法操作只回执给发送者", async () => {
    const state = new FakeState();
    const room = classicRoom(state);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await start(room);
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
    await init(room);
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

  it("旧存档 · 断线后席位保留，同一 token 重连恢复身份与所选宿舍", async () => {
    const state = new FakeState();
    const room = classicRoom(state);
    await join(room, "A");
    await join(room, "B");
    const [sa] = state.sockets;
    await start(room);
    // 选房阶段 A 走进 dorm-2（右侧宿舍）
    const runtime = room as unknown as { game: MatchState };
    const pa = runtime.game.players.find((p) => p.name === "A")!;
    const l2 = dormLayout("dorm-2");
    pa.x = l2.ox + 0.5;
    pa.y = l2.oy + 0.5;
    await send(room, sa, { type: "move", dx: 0, dy: 0 });
    const tokenA = pa.token!;
    expect(lastState(sa).players.find((p) => p.name === "A")!.dormId).toBe("dorm-2");

    // 断线
    await room.webSocketClose(sa as unknown as WebSocket);
    state.closeSocket(sa);
    const mid = lastState(state.sockets[0]);
    expect(mid.players.find((p) => p.id === pa.id)!.connected).toBe(false);
    expect(mid.players).toHaveLength(6);

    // 用相同 token 重连
    const re = await join(room, "A", tokenA);
    expect(re.status).toBe(101);
    const after = lastState(state.sockets[state.sockets.length - 1]);
    const me = after.players.find((p) => p.id === pa.id)!;
    expect(me.connected).toBe(true);
    expect(me.dormId).toBe("dorm-2");
    expect(after.players).toHaveLength(6);
  });

  it("旧存档 · AI 假人不占用真人席位：用未知 token 连接仍按新真人校验（满员返回 409）", async () => {
    const state = new FakeState();
    const room = classicRoom(state);
    await join(room, "A");
    await join(room, "B");
    const [sa] = state.sockets;
    await start(room);
    // AI 没有 token，任何未知 token 都不能命中 AI 席位
    const res = await join(room, "闯入者", crypto.randomUUID());
    expect(res.status).toBe(409);
    expect(lastState(sa).players.filter((p) => !p.isAI)).toHaveLength(2);
  });

  it("旧存档 · 游戏进行中 alarm 每 200ms 唤醒：逻辑每秒推进一次，其间只同步位置；全员断线后暂停，重连恢复", async () => {
    const state = new FakeState();
    const room = classicRoom(state);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await start(room);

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
    await room.alarm(); // 原本 +200ms 的闹钟触发：不再走秒，改约席位到期时间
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

  it("旧存档 · 阵亡真人可以切换观战宿舍，状态同步给所有连接", async () => {
    const state = new FakeState();
    const room = classicRoom(state);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await start(room);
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

  it("旧存档 · 房间状态持久化：模拟 DO 重建后恢复完整六宿舍对局", async () => {
    const state = new FakeState();
    const room = classicRoom(state);
    await join(room, "A");
    await join(room, "B");
    const [sa] = state.sockets;
    await start(room);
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
    await init(room);
    await join(room, "A");
    await join(room, "B");
    const [sa, sb] = state.sockets;
    await room.webSocketClose(sa as unknown as WebSocket);
    await room.webSocketClose(sb as unknown as WebSocket);
    state.closeSocket(sa);
    state.closeSocket(sb);

    // 模拟闲置超时 + 实例被驱逐后重建（内存丢失，从存储恢复）
    vi.advanceTimersByTime(EMPTY_RESET_MS);

    const room2 = new GameRoom(state as unknown as DurableObjectState);
    await room2.alarm();
    expect(state.storage.map.size).toBe(0);
    expect((await room2.fetch(new Request("https://room.internal/info"))).status).toBe(404);
  });
});

describe("P2 双人守夜 · 固定种子", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const tower = { type: "build", kind: "turret", x: 31, y: 16 };
  const bed = { type: "upgrade-bed", expectedLevel: 1 };
  const wallets = (s: PublicMatchState) => s.players.map(p => p.coins);

  async function pair() {
    const state = new FakeState();
    const room = new GameRoom(state as unknown as DurableObjectState);
    await init(room);
    const game = (room as unknown as { game: MatchState }).game;
    setSeed(game, 20261229);
    const keys = [crypto.randomUUID(), crypto.randomUUID()];
    await join(room, "A", keys[0]);
    await join(room, "B", keys[1]);
    await start(room);
    const [a, b] = state.sockets;
    return { room, state, game, a, b, keys };
  }

  async function advance(room: GameRoom, seconds: number) {
    for (let i = 0; i < seconds; i++) {
      vi.advanceTimersByTime(LOGIC_TICK_MS);
      await room.alarm();
    }
  }

  it("同格建造、同级升级竞争只有一次生效，双方余额足够也不能重复扣费", async () => {
    const { room, a, b, game } = await pair();
    await Promise.all([send(room, a, tower), send(room, b, tower)]);
    expect(lastState(a).dorms[0].buildings).toHaveLength(1);
    expect(wallets(lastState(b))).toEqual([0, 80]);
    for (const p of game.players) p.coins = 1000;
    const upgrade = { type: "upgrade-building", x: tower.x, y: tower.y, expectedLevel: 1 };
    for (const action of [bed, upgrade, { type: "upgrade-door", expectedLevel: 1 }]) {
      await Promise.all([send(room, b, action), send(room, a, action)]);
    }
    const result = lastState(b);
    expect(result.dorms[0]).toMatchObject({ bedLevel: 2, doorLevel: 2, buildings: [{ level: 2 }] });
    expect(wallets(result)).toEqual([1000, 690]);
    expect(lastState(a)).toEqual(result);
    expect(a.sent.filter(msg => msg.includes("等级已变化"))).toHaveLength(3);
  });

  it("自然跨到第二波，双方收益、共享床和首塔连续保留", async () => {
    const { room, a, b } = await pair();
    await send(room, a, bed);
    await send(room, b, tower);
    await advance(room, 8);
    const first = lastState(a);
    expect(wallets(first)).toEqual([32, 32]);
    expect(first.ghosts.some(g => g.summonKind === "imp")).toBe(true);
    await advance(room, 40);
    const second = lastState(b);
    expect(second).toMatchObject({ wave: 2, elapsed: 48, status: "playing", pickLeft: 0 });
    expect(second.dorms[0].bedLevel).toBe(2);
    expect(second.dorms[0].buildings).toEqual(first.dorms[0].buildings);
    expect(second.ghosts.some(g => g.id === "boss")).toBe(true);
    for (const coins of wallets(second)) expect(coins).toBeGreaterThan(48 * 4);
  });

  it("双人床被摧毁会结束本局并记录失败原因", async () => {
    const { room, game, a } = await pair();
    game.elapsed = 1;
    game.duo!.waveStartedAt = 1;
    game.dorms[0].bedHp = 0;
    vi.advanceTimersByTime(LOGIC_TICK_MS);
    await room.alarm();
    expect(game.status).toBe("ended");
    expect(game.endReason).toBe("bed-destroyed");
    expect(lastState(a)).toMatchObject({ status: "ended", endReason: "bed-destroyed", countdown: 0 });
    expect(game.players.every(p => !p.alive && !p.inBed)).toBe(true);
  });
  it("最终猛鬼被击退后可继续无尽，保留双人进度", async () => {
    const { room, game, a } = await pair();
    game.elapsed = 1;
    game.wave = DUO_FINAL_WAVE;
    game.highestWave = DUO_FINAL_WAVE;
    game.duo!.waveStartedAt = 1;
    spawnDuoWave(game, "brute");
    const boss = game.ghosts.find(g => !g.summonKind)!;
    boss.hp = 0;
    const beforeBed = game.dorms[0].bedLevel;
    const beforeDoor = game.dorms[0].doorLevel;
    vi.advanceTimersByTime(LOGIC_TICK_MS);
    await room.alarm();
    expect(game.status).toBe("ended");
    expect(game.endReason).toBe("boss-defeated");
    expect(lastState(a).endReason).toBe("boss-defeated");
    const beforeCoins = game.players.map(p => p.coins);

    await send(room, a, { type: "endless" });
    const resumed = lastState(a);
    expect(resumed).toMatchObject({ status: "playing", wave: DUO_FINAL_WAVE, interLeft: 6 });
    expect(resumed.duo?.endless).toBe(true);
    expect(resumed.dorms[0].bedLevel).toBe(beforeBed);
    expect(resumed.dorms[0].doorLevel).toBe(beforeDoor);
    expect(resumed.players.map(p => p.coins)).toEqual(beforeCoins);
  });
  it("双方掉线后暂停，重建 DO 后原席位恢复同局、钱包、建筑和鬼", async () => {
    const { room, state, a, b, keys } = await pair();
    await send(room, a, tower);
    await send(room, b, bed);
    await advance(room, 10);
    await send(room, a, { type: "skill", skill: "guard" });
    expect(lastState(b).duo!.team).toMatchObject({ guardUntil: 15, readyAt: { guard: 34 } });
    const before = lastState(b);
    expect(before.dorms).toHaveLength(1);
    expect(before.ghosts.length).toBeGreaterThan(0);
    for (const ws of [a, b]) await room.webSocketClose(ws as unknown as WebSocket);
    vi.advanceTimersByTime(25_000);
    const restored = new GameRoom(state as unknown as DurableObjectState);
    await restored.alarm();
    for (const key of keys) expect((await join(restored, "恢复", key, true)).status).toBe(101);
    const after = lastState(state.sockets.at(-1)!);
    expect(after).toMatchObject({
      status: "playing", countdown: 0, elapsed: before.elapsed, wave: before.wave,
      players: before.players, dorms: before.dorms, ghosts: before.ghosts, duo: before.duo,
    });
    await advance(restored, 1);
    expect(lastState(state.sockets.at(-2)!).elapsed).toBe(before.elapsed + 1);
  });
});
