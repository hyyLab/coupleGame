import {
  applyAction,
  autoAssignDorm,
  createMatch,
  normalizeMatchState,
  pushLog,
  releaseSeats,
  syncMovement,
  tick,
} from "./game";
import { downgradeMap, recall } from "./game/duo-explore";
import { WALK_MS } from "../src/game/explore";
import { makeDelta } from "../src/game/wire";
import { getSeat } from "./protocol";
import type { ClientAction, MatchState, PlayerState, PublicMatchState } from "../src/game/types";

export const GRACE_MS = 60_000;
export const EMPTY_RESET_MS = 10 * 60_000;
export const MOVE_SYNC_MS = WALK_MS;
export const LOGIC_TICK_MS = 1_000;
export const COUNTDOWN_MS = 3_000;

/** 只持久化在 DO 内，不能拼入公开快照。匹配房仅接受队列指定的两人。 */
interface RoomMeta {
  seats?: string[];
  startAt: number;
  waitForContinue: boolean;
  emptySince: number | null;
}

function newMeta(): RoomMeta {
  return { startAt: 0, waitForContinue: false, emptySince: Date.now() };
}

function socketId(ws: WebSocket): string | undefined {
  return (ws.deserializeAttachment() as { id: string } | null)?.id;
}

export class GameRoom {
  private game = createMatch("");
  private meta = newMeta();
  private ready: Promise<void>;
  // A room-wide revision is sufficient on ordered WebSockets. Hibernation
  // clears both fields, so the next broadcast is a fresh snapshot for everyone.
  private previous?: PublicMatchState;
  private revision = 0;
  private savedMeta?: string;
  private lastMovePersist = 0;
  private lastLogicAt = 0;

  constructor(private state: DurableObjectState) {
    this.ready = state.blockConcurrencyWhile(async () => {
      const stored = normalizeMatchState(await state.storage.get("game"));
      if (!stored) return;
      this.game = stored;
      const meta = await state.storage.get<RoomMeta>("meta");
      if (meta) this.meta = meta;
      else if (this.humans().some(p => p.connected)) this.meta.emptySince = null;
      // 休眠连接仍由运行时持有。进程重启等情况可能只剩存档，不应凭 connected 开局。
      const changed = this.syncConnections(Date.now());
      if (changed || !meta) {
        await this.persist();
        if (changed) this.broadcast();
        await this.schedule();
      }
    });
  }

  private humans() {
    return this.game.players.filter(p => !p.isAI);
  }

  private async init(request: Request, url: URL): Promise<Response> {
    const roomId = url.searchParams.get("roomId");
    if (!roomId || !/^[A-Z0-9]{4,8}$/.test(roomId)) return new Response(null, { status: 400 });
    let seats: string[] | undefined;
    if (request.body) {
      const payload = await request.json<{ seats?: string[] }>().catch(() => null);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return new Response(null, { status: 400 });
      seats = payload.seats;
      if (seats !== undefined && (!Array.isArray(seats) || seats.length !== 2 || seats[0] === seats[1]
        || !seats.every(s => typeof s === "string" && s.length === 36))) {
        return new Response(null, { status: 400 });
      }
    }
    if (this.game.roomId) return new Response(null, { status: 409 });
    this.game = createMatch(roomId, "duo");
    this.game.rngState = crypto.getRandomValues(new Int32Array(1))[0];
    this.meta = { ...newMeta(), seats };
    await this.persist();
    await this.schedule();
    return Response.json({ ok: true, roomId });
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const url = new URL(request.url);
    if (url.pathname === "/init") return this.init(request, url);
    if (!this.game.roomId) return Response.json({ error: "房间不存在" }, { status: 404 });

    const now = Date.now();
    if (this.syncConnections(now)) {
      await this.persist();
      this.broadcast();
      await this.schedule();
    }
    if (url.pathname === "/info") {
      return Response.json({
        roomId: this.game.roomId,
        status: this.game.status,
        matched: Boolean(this.meta.seats),
        wave: this.game.wave,
        highestWave: this.game.highestWave,
        players: this.game.players.map((p) => ({
          name: p.name,
          connected: p.connected ?? false,
          isAI: Boolean(p.isAI),
          alive: p.alive,
          dormId: p.dormId ?? null,
        })),
      });
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const token = getSeat(request);
    if (!token || url.searchParams.has("token")) return new Response(null, { status: 400 });
    if (this.meta.seats && !this.meta.seats.includes(token)) return new Response(null, { status: 403 });

    // 已进入分段时钟的存档不能切回旧版 420 秒时钟，否则可能在补位时误判胜利。
    const p12 = ["night", "walk", "blind", "p9", "p9b", "p10", "p12"].every(k => url.searchParams.get(k) === "1");
    const mix = p12 && url.searchParams.get("mix") === "1";
    const field = mix && url.searchParams.get("field") === "1";
    if (this.game.duo?.run && (!p12 || this.game.duo.run.mix && !mix || this.game.duo.night?.fixtures && !field)) {
      return new Response("请刷新到新版后再加入本局", { status: 426 });
    }

    const humans = this.humans();
    let player = humans.find(p => p.token === token);
    if (!player) {
      if (url.searchParams.get("resume") === "1") return new Response(null, { status: 410 });
      if (humans.length >= 2) return new Response("房间已满", { status: 409 });
      player = {
        id: crypto.randomUUID(),
        name: (url.searchParams.get("name") || "玩家").slice(0, 12),
        ready: false,
        alive: true,
        token,
        dormId: null,
        pickupsThisWave: 0,
        spectatingDormId: null,
        x: 0, y: 0, inBed: false, moveDx: 0, moveDy: 0, moveAt: now,
      };
      this.game.players.push(player);
      if (this.game.status === "playing" || (this.game.duo && this.game.status === "ended")) {
        autoAssignDorm(this.game, player);
      }
      pushLog(this.game, `${player.name} 加入了房间`);
    } else {
      // 刷新页面时，新连接可能先于旧连接的 close 到达。先撤销旧连接，避免晚到的动作或 close 影响新连接。
      for (const socket of this.state.getWebSockets()) {
        if (socketId(socket) === player.id) this.retire(socket, 4001);
      }
    }
    if (this.meta.emptySince !== null && this.game.status === "playing" && this.game.duo) {
      this.lastLogicAt = now;
      if (this.game.exploreClock) this.game.exploreClock.at = now;
      if (this.game.duo.night?.widths) for (const p of this.game.players) if (p.moveTarget) p.moveAt = now;
    }
    const p9 = ["night", "walk", "blind", "p9"].every(k => url.searchParams.get(k) === "1");
    const p9b = p9 && url.searchParams.get("p9b") === "1";
    const p10 = p9b && url.searchParams.get("p10") === "1";
    if (!p10) downgradeMap(this.game);
    if (!p9b && this.game.duo?.night?.coop) {
      delete this.game.duo.night.coop;
      delete this.game.eventSecret;
      pushLog(this.game, "旧版页面加入，本局关闭职业和意外事件");
    }
    if (!p9 && this.game.duo?.night?.explore) {
      recall(this.game);
      delete this.game.duo.night.explore;
      pushLog(this.game, "旧版页面加入，本局关闭探索，未带回的背包清空");
    }
    player.connected = true;
    player.lastSeen = now;
    this.meta.emptySince = null;
    const { 0: client, 1: server } = new WebSocketPair();
    this.state.acceptWebSocket(server);
    server.serializeAttachment({
      id: player.id, p9, p9b, p10, p12, mix, field, night: url.searchParams.get("night") === "1",
      blind: url.searchParams.get("blind") === "1",
      walk: url.searchParams.get("walk") === "1", delta: url.searchParams.get("delta") === "1",
    });
    server.send(JSON.stringify({ type: "welcome", selfId: player.id }));
    if (!this.meta.waitForContinue) this.beginCountdown(now);
    await this.persist();
    this.broadcast(server);
    await this.schedule();
    return new Response(null, {
      status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "cg-v2" },
    });
  }

  private beginCountdown(now: number): void {
    const humans = this.humans();
    if (this.game.status !== "lobby" || this.meta.startAt || humans.length !== 2 || !humans.every(p => p.connected)) return;
    this.meta.startAt = now + COUNTDOWN_MS;
    this.meta.waitForContinue = false;
  }

  private retire(ws: WebSocket, code: number): void {
    ws.serializeAttachment(null);
    try { ws.close(code); } catch { /* 已关闭 */ }
  }

  private release(players: PlayerState[], reason: "leave" | "expired", now: number): void {
    this.meta.startAt = 0;
    if (this.meta.seats) this.meta.seats = this.meta.seats.filter(t => !players.some(p => p.token === t));
    releaseSeats(this.game, new Set(players.map(p => p.id)), reason);
    if (!this.humans().some(p => p.connected)) this.meta.emptySince ??= now;
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.ready;
    const id = socketId(ws);
    const player = this.humans().find(p => p.id === id && p.connected);
    if (!player) return;
    const now = Date.now();
    player.lastSeen = now;
    const text = typeof message === "string" ? message : new TextDecoder().decode(message);
    if (text === "ping" || text === '{"type":"ping"}') {
      ws.send("pong");
      return;
    }
    let action: ClientAction | { type: "resync" } | { type: "continue" } | { type: "leave" };
    try {
      action = JSON.parse(text);
      if (!action || typeof action.type !== "string") throw new Error();
    } catch {
      this.whisper(ws, "指令格式错误");
      return;
    }
    if (action.type === "resync") {
      this.broadcast(ws);
      return;
    }
    if (action.type === "leave") {
      this.retire(ws, 1000);
      this.release([player], "leave", now);
    } else if (action.type === "continue") {
      this.beginCountdown(now);
      if (!this.meta.startAt) return this.whisper(ws, "需要两位真人在线才能继续");
    } else if (action.type === "ready" || action.type === "start") {
      return this.whisper(ws, "请等待双方在线后自动倒计时开局");
    } else {
      try {
        applyAction(this.game, player.id, action, now);
        if (action.type === "endless") this.lastLogicAt = now;
        // 道具击退最后一只鬼也会直接回大厅。
        if (this.game.status === "lobby") this.meta.waitForContinue = true;
      } catch (error) {
        return this.whisper(ws, error instanceof Error ? error.message : "操作失败");
      }
    }
    if (action.type !== "move" || now - this.lastMovePersist >= LOGIC_TICK_MS) {
      await this.persist();
      if (action.type === "move") this.lastMovePersist = now;
    }
    this.broadcast();
    await this.schedule();
  }

  private disconnect(player: PlayerState, now: number): void {
    player.connected = false;
    player.lastSeen = now;
    if (this.game.status === "lobby") player.ready = false;
    player.moveDx = 0;
    player.moveDy = 0;
    if (!this.game.duo?.night?.widths) player.moveTarget = null;
    this.meta.startAt = 0;
    if (!this.humans().some(p => p.connected)) this.meta.emptySince = now;
    pushLog(this.game, `${player.name} 掉线了（${GRACE_MS / 1000} 秒内可重连）`);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.ready;
    const id = socketId(ws);
    // Hibernation WebSocket 需要回复关闭帧，否则对端可能一直等到 TCP 超时才触发重连。
    try { ws.close(1000); } catch { /* 连接已关闭 */ }
    const player = this.humans().find(p => p.id === id && p.connected);
    if (!player) return;
    // 旧 socket 可能已从运行时列表移除，但 close 事件晚于重连才派发。
    if (this.state.getWebSockets().some(other => other !== ws && other.readyState === 1 && socketId(other) === id)) return;
    this.disconnect(player, Date.now());
    await this.persist();
    this.broadcast();
    await this.schedule();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  /** 对照仍存活的连接，并在到期时释放离线席位，包括仅剩一人在线的大厅。 */
  private syncConnections(now: number): boolean {
    const live = new Set(this.state.getWebSockets().filter(ws => ws.readyState === 1).map(socketId));
    let changed = false;
    const humans = this.humans();
    for (const player of humans) {
      if (player.connected && !live.has(player.id)) {
        this.disconnect(player, now);
        changed = true;
      }
    }
    const expired = humans.filter(p => !p.connected && now - (p.lastSeen ?? 0) >= GRACE_MS);
    if (expired.length) this.release(expired, "expired", now);
    return changed || expired.length > 0;
  }

  async alarm(): Promise<void> {
    await this.ready;
    if (!this.game.roomId) return;
    const now = Date.now();
    const changed = this.syncConnections(now);
    if (this.meta.emptySince !== null && now - this.meta.emptySince >= EMPTY_RESET_MS) {
      this.previous = this.savedMeta = undefined;
      this.game = createMatch("");
      this.meta = newMeta();
      await this.state.storage.deleteAll();
      return;
    }
    if (this.meta.startAt) {
      if (now >= this.meta.startAt) {
        this.meta.startAt = 0;
        const humans = this.humans();
        if (humans.length === 2 && humans.every(p => p.connected)) {
          for (const p of humans) p.ready = true;
          const sockets = this.state.getWebSockets().filter(ws => ws.readyState === 1);
          // 已休眠的 P6 连接可能带 night 却没有 walk，新局需两端都声明行走能力。
          const features = ["night", "walk", "blind", "p9", "p9b", "p10", "p12", "mix", "field"] as const;
          const supports = (feature: typeof features[number]) => {
            const required = features.slice(0, features.indexOf(feature) + 1);
            return humans.every(p => sockets.some(ws => {
              const cap = ws.deserializeAttachment() as Partial<Record<typeof features[number], boolean>> | null;
              return socketId(ws) === p.id && required.every(k => cap?.[k]);
            }));
          };
          applyAction(this.game, humans[0].id, { type: "start", night: supports("walk"), blind: supports("blind"),
            p9: supports("p9"), p9b: supports("p9b"), p10: supports("p10"), p12: supports("p12"), mix: supports("mix"), field: supports("field") });
          this.lastLogicAt = this.game.duo ? now : 0;
        }
        await this.persist();
      }
      this.broadcast();
    } else if (this.game.status === "playing" && this.humans().some(p => p.connected)) {
      const shouldTick = this.lastLogicAt === 0 || now - this.lastLogicAt >= LOGIC_TICK_MS - 50;
      if (shouldTick) {
        this.lastLogicAt = now;
        tick(this.game, now);
        if (this.game.status !== "playing") this.meta.waitForContinue = true;
      } else if (this.moving()) {
        const inHall = this.game.duo && this.game.pickLeft > 0;
        syncMovement(this.game, now);
        if (inHall && !this.game.pickLeft) this.lastLogicAt = now;
      } else if (!changed) {
        return this.schedule(true);
      }
      if (shouldTick || changed || (this.game.duo && !this.moving()) || now - this.lastMovePersist >= LOGIC_TICK_MS) {
        await this.persist();
        this.lastMovePersist = now;
      }
      this.broadcast();
    } else if (changed) {
      await this.persist();
      this.broadcast();
    }
    await this.schedule(true);
  }

  private moving() {
    if (this.game.exploreClock) return true;
    if (this.game.duo) return !!this.game.duo.night?.widths && this.game.pickLeft > 0 &&
      this.game.players.some(p => p.moveTarget);
    return this.game.players.some(p => p.alive && !p.inBed &&
      (p.isAI || p.moveDx || p.moveDy || p.moveTarget));
  }

  /** 共用一个 DO alarm，优先唤醒最近的倒计时、走秒、席位释放或空房清理。 */
  private async schedule(fromAlarm = false): Promise<void> {
    const now = Date.now();
    const humans = this.humans();
    let next = Infinity;
    if (this.meta.startAt) {
      next = this.meta.startAt - (this.countdown(now) - 1) * 1000;
    }
    if (this.game.status === "playing" && humans.some(p => p.connected)) {
      const logic = (this.lastLogicAt || now) + LOGIC_TICK_MS;
      next = this.moving() ? Math.min(logic, now + MOVE_SYNC_MS) : logic;
    }
    for (const player of humans) {
      if (!player.connected) next = Math.min(next, (player.lastSeen ?? now) + GRACE_MS);
    }
    if (this.meta.emptySince !== null) next = Math.min(next, this.meta.emptySince + EMPTY_RESET_MS);
    const current = await this.state.storage.getAlarm();
    if (next === Infinity) {
      if (current !== null) await this.state.storage.deleteAlarm();
    } else if (fromAlarm || current === null || current > next) {
      await this.state.storage.setAlarm(Math.max(now + 1, next));
    }
  }

  private countdown(now: number): number {
    return this.meta.startAt ? Math.max(1, Math.ceil((this.meta.startAt - now) / 1000)) : 0;
  }

  private whisper(ws: WebSocket, message: string): void {
    try { ws.send(JSON.stringify({ type: "error", message })); } catch { /* 已关闭 */ }
  }

  private async persist(): Promise<void> {
    const meta = JSON.stringify(this.meta);
    if (this.savedMeta === meta) {
      await this.state.storage.put("game", this.game);
    } else {
      await this.state.storage.put({ game: this.game, meta: this.meta });
      this.savedMeta = meta;
    }
  }

  private broadcast(fresh?: WebSocket): void {
    const { rngState, exploreClock, eventSecret, players, ...game } = this.game;
    const state: PublicMatchState = {
      ...game,
      players: players.map(({ token, lastSeen, ...player }) => player),
      countdown: this.countdown(Date.now()),
      matched: Boolean(this.meta.seats),
    };
    const sockets = this.state.getWebSockets().filter(ws => {
      const id = socketId(ws);
      return ws.readyState === 1 && state.players.some(p => p.id === id && p.connected);
    });
    if (!sockets.length) {
      this.previous = undefined;
      return;
    }
    // 旧页面渲染技能栏会直接按席位读这个数组。只在有旧连接时补占位，不接收或保存信号。
    if (state.duo && sockets.some(ws => !(ws.deserializeAttachment() as { blind?: boolean })?.blind)) {
      state.duo = { ...state.duo, team: Object.assign({}, state.duo.team, { signalReadyAt: [0, 0] }) };
    }
    // The simulation mutates in place. Freeze the public wire representation,
    // excluding undefined properties in exactly the same way as a full snapshot.
    const json = JSON.stringify(state);
    const next: PublicMatchState = JSON.parse(json);
    const patch = this.previous && makeDelta(this.previous, next, this.revision);
    const changed = !patch || patch.changes.length > 0 || !!patch.log;
    if (!changed && !fresh) return;
    if (changed) this.revision++;
    this.previous = next;
    const full = '{"type":"state","seq":' + this.revision + ',"state":' + json + '}';
    const delta = patch && JSON.stringify(patch);
    for (const ws of sockets) {
      if (!changed && ws !== fresh) continue;
      const enabled = (ws.deserializeAttachment() as { delta?: boolean }).delta;
      try {
        const packet = enabled && ws !== fresh && delta && delta.length < full.length ? delta : full;
        const ev = state.duo?.night?.coop?.event;
        const clue = ev?.kind === "code" && state.players.some(p => p.id === socketId(ws) && p.duoSeat === 0)
          ? eventSecret?.code?.[ev.step!] : undefined;
        // 单播附注不进增量基线，重连全包也能恢复当前提示。
        ws.send(clue === undefined ? packet : '{"clue":' + clue + ',' + packet.slice(1));
      } catch {
        // A failed send invalidates the common base. Re-seed on the next update.
        this.previous = undefined;
      }
    }
  }
}
