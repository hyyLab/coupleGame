import {
  applyAction,
  autoAssignDorm,
  createMatch,
  normalizeMatchState,
  releaseExpiredSeats,
  syncMovement,
  tick,
} from "./game";
import type { MatchState } from "../src/game/types";

/** 重连宽限期：断线后该玩家席位保留的时长 */
export const GRACE_MS = 60_000;
/** 大厅/已结束且无人在线，超过该时长后清空房间 */
export const EMPTY_RESET_MS = 10 * 60_000;
/** 游戏中但全员离线，暂停走秒前的检查间隔 */
const PAUSE_CHECK_MS = 30_000;
/** 位置同步与广播间隔（毫秒）：更高频的位置广播让客户端移动插值更顺滑 */
export const MOVE_SYNC_MS = 200;
/** 逻辑 tick 间隔（毫秒）：经济、猛鬼、倒计时等每秒结算一次 */
export const LOGIC_TICK_MS = 1_000;

interface Attachment {
  id: string;
  token: string;
}

export class GameRoom {
  private state: DurableObjectState;
  private game: MatchState;
  private ready: Promise<void>;
  /** 移动消息频率较高：位置持久化节流到约每 1 秒一次（逻辑 tick 每秒也会持久化） */
  private lastMovePersist = 0;
  /** 上次逻辑 tick 的时间（毫秒）；0 表示下一轮闹钟立即执行一次逻辑 tick */
  private lastLogicAt = 0;

  constructor(state: DurableObjectState) {
    this.state = state;
    // 先放一个占位对象，blockConcurrencyWhile 内完成恢复（含旧版单宿舍状态迁移）
    this.game = createMatch("ROOM");
    this.ready = state.blockConcurrencyWhile(async () => {
      const stored = await state.storage.get<unknown>("game");
      this.game = normalizeMatchState(stored) ?? createMatch("ROOM");
    });
  }

  /** 由 Worker 转发的 HTTP 入口：/init 建房、/info 查询、其余视为 WebSocket 升级 */
  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const url = new URL(request.url);

    if (url.pathname.endsWith("/init")) {
      const roomId = url.searchParams.get("roomId");
      if (roomId && !this.game.players.length) this.game.roomId = roomId;
      await this.persist();
      return Response.json({ ok: true, roomId: this.game.roomId });
    }

    if (url.pathname.endsWith("/info")) {
      return Response.json({
        roomId: this.game.roomId,
        status: this.game.status,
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

    this.expireDisconnectedPlayers(Date.now());
    const name = (url.searchParams.get("name") || "玩家").slice(0, 12);
    const token = url.searchParams.get("token") || "";

    // 重连：按 token 找回原有真人席位（断线宽限期内身份保留；AI 没有 token，不会占用真人席位）
    let player = token ? this.game.players.find((p) => !p.isAI && p.token === token) : undefined;
    if (!player) {
      const humanCount = this.game.players.filter((p) => !p.isAI).length;
      if (humanCount >= 2) {
        return new Response("房间已满：已有两位真人玩家", { status: 409 });
      }
      player = {
        id: crypto.randomUUID(),
        name,
        ready: false,
        alive: true,
        token: token || crypto.randomUUID(),
        connected: false,
        lastSeen: Date.now(),
        dormId: null,
        pickupsThisWave: 0,
        spectatingDormId: null,
        x: 0,
        y: 0,
        inBed: false,
        moveDx: 0,
        moveDy: 0,
        moveAt: Date.now(),
      };
      this.game.players.push(player);
      // 对局进行中新加入的真人自动安排宿舍（从走廊出生后自行走进宿舍）
      if (this.game.status === "playing") autoAssignDorm(this.game, player);
      this.game.log.unshift(`${player.name} 加入了房间`);
    }

    player.connected = true;
    player.lastSeen = Date.now();

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.serializeAttachment({ id: player.id, token: player.token ?? "" } satisfies Attachment);
    this.state.acceptWebSocket(server);
    await this.persist();
    this.broadcast();
    // 有人上线即恢复走秒（游戏中）
    await this.scheduleTick();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.ready;
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (!attachment?.id) return;
    const player = this.game.players.find((p) => p.id === attachment.id);
    if (!player) return;
    player.lastSeen = Date.now();

    let text: string;
    try {
      text = typeof message === "string" ? message : new TextDecoder().decode(message);
    } catch {
      return;
    }
    if (text === "ping" || text === '{"type":"ping"}') {
      try {
        ws.send("pong");
      } catch {
        /* ignore */
      }
      return;
    }

    let action: unknown;
    try {
      action = JSON.parse(text);
    } catch {
      this.whisper(ws, "指令格式错误");
      return;
    }
    try {
      applyAction(this.game, attachment.id, action as never);
      const isMove = Boolean(action && typeof action === "object" && (action as { type?: string }).type === "move");
      const now = Date.now();
      if (!isMove || now - this.lastMovePersist >= 1000) {
        await this.persist();
        if (isMove) this.lastMovePersist = now;
      }
      this.broadcast();
      await this.scheduleTick();
    } catch (error) {
      this.whisper(ws, error instanceof Error ? error.message : "操作失败");
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.ready;
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (attachment?.id) {
      const player = this.game.players.find((p) => p.id === attachment.id);
      if (player) {
        // 同一玩家可能还有别的标签页连接
        const others = this.state.getWebSockets().filter((other) => other !== ws);
        const stillConnected = others.some((other) => {
          try {
            return (other.deserializeAttachment() as Attachment)?.id === player.id;
          } catch {
            return false;
          }
        });
        if (!stillConnected) {
          player.connected = false;
          player.lastSeen = Date.now();
          // 掉线立即停止移动，避免保持最后方向一直滑行
          player.moveDx = 0;
          player.moveDy = 0;
          this.game.log.unshift(`${player.name} 掉线了（${Math.round(GRACE_MS / 1000)} 秒内可重连）`);
        }
      }
    }
    await this.persist();
    this.broadcast();
    await this.scheduleHousekeeping();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  /**
   * alarm 驱动的主循环（每 200ms 唤醒一次）：
   * - 游戏中且有人在线：每秒执行一次完整逻辑 tick；其间每次唤醒只做位置同步（syncMovement）并广播，让移动更顺滑
   * - 游戏中全员离线：宽限期内暂停走秒，超时后保持暂停（重连即恢复）
   * - 大厅/已结束且无人在线：超时后清空房间释放资源
   */
  async alarm(): Promise<void> {
    await this.ready;
    const now = Date.now();
    const sockets = this.state.getWebSockets();

    const expiredSeats = this.expireDisconnectedPlayers(now);

    if (this.game.status === "playing") {
      if (sockets.length > 0) {
        const shouldTick = this.lastLogicAt === 0 || now - this.lastLogicAt >= LOGIC_TICK_MS - 50;
        if (shouldTick) {
          this.lastLogicAt = now;
          tick(this.game, now);
          await this.persist();
          this.lastMovePersist = now;
        } else {
          syncMovement(this.game, now);
          if (now - this.lastMovePersist >= LOGIC_TICK_MS) {
            await this.persist();
            this.lastMovePersist = now;
          }
        }
        this.broadcast();
        if (this.game.status === "playing") {
          await this.state.storage.setAlarm(now + MOVE_SYNC_MS);
        } else {
          this.lastLogicAt = 0;
        }
      } else {
        // 全员离线：暂停走秒；如有过期席位则先持久化释放结果。
        if (expiredSeats) {
          await this.persist();
          this.broadcast();
        }
        await this.state.storage.setAlarm(now + PAUSE_CHECK_MS);
      }
      return;
    }

    this.lastLogicAt = 0;
    // 非游戏中：无人在线时安排清理
    if (sockets.length === 0) {
      const lastSeen = Math.max(0, ...this.game.players.map((p) => p.lastSeen ?? 0));
      const idleFor = now - lastSeen;
      if (this.game.players.length === 0 || idleFor > EMPTY_RESET_MS) {
        const roomId = this.game.roomId;
        this.game = createMatch(roomId);
        this.game.log.unshift("房间长时间无人，已自动清理");
        await this.state.storage.deleteAll();
        await this.persist();
        return;
      }
      await this.state.storage.setAlarm(now + Math.min(EMPTY_RESET_MS - idleFor, 5 * 60_000));
    }
    if (expiredSeats) {
      await this.persist();
      this.broadcast();
    }
  }

  /** 清除超过 60 秒重连宽限期的离线真人席位（AI 不参与），允许新的队友加入。 */
  private expireDisconnectedPlayers(now: number): boolean {
    const expired = this.game.players.filter(
      (player) =>
        !player.isAI &&
        player.connected === false &&
        typeof player.lastSeen === "number" &&
        now - player.lastSeen > GRACE_MS,
    );
    if (expired.length === 0) return false;
    releaseExpiredSeats(this.game, new Set(expired.map((player) => player.id)));
    return true;
  }

  private async scheduleTick(): Promise<void> {
    if (this.game.status !== "playing") return;
    if (this.state.getWebSockets().length === 0) return;
    const current = await this.state.storage.getAlarm();
    const now = Date.now();
    if (current === null || current > now + MOVE_SYNC_MS) {
      await this.state.storage.setAlarm(now + MOVE_SYNC_MS);
    }
  }

  private async scheduleHousekeeping(): Promise<void> {
    if (this.state.getWebSockets().length > 0) return;
    if (this.game.status === "playing") {
      // 游戏中断线：给宽限期，之后 alarm 走暂停逻辑
      const current = await this.state.storage.getAlarm();
      const target = Date.now() + PAUSE_CHECK_MS;
      if (current === null || current > target) await this.state.storage.setAlarm(target);
      return;
    }
    const target = Date.now() + GRACE_MS;
    const current = await this.state.storage.getAlarm();
    if (current === null || current > target) await this.state.storage.setAlarm(target);
  }

  private whisper(ws: WebSocket, message: string): void {
    try {
      ws.send(JSON.stringify({ type: "error", message }));
    } catch {
      /* 连接已关闭 */
    }
  }

  private async persist(): Promise<void> {
    await this.state.storage.put("game", this.game);
  }

  private broadcast(): void {
    const message = JSON.stringify({ type: "state", state: this.game });
    for (const socket of this.state.getWebSockets()) {
      try {
        socket.send(message);
      } catch {
        /* 已关闭的连接 */
      }
    }
  }
}
