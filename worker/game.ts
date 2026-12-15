import {
  BED_REACH,
  BED_UPGRADE_HP,
  CORRIDOR_LOOT_MAX_Y,
  CORRIDOR_LOOT_MIN_Y,
  CORRIDOR_MAX_X,
  CORRIDOR_MIN_X,
  CORRIDOR_PLAYER_SPAWNS,
  DORM_BASE_BED_HP,
  DORM_BASE_COINS,
  DORM_BASE_DOOR_HP,
  DORM_INTERIOR_W,
  DORM_PICK_SECONDS,
  DOOR_UPGRADE_HP,
  DORM_CAPACITY,
  DORM_LAYOUTS,
  FROST_RANGE,
  GHOST_SPAWNS,
  GRID_COLS,
  GRID_ROWS,
  LOOT_POOL,
  MAX_BUILDINGS,
  MAX_BUILDING_LEVEL,
  PICKUP_RANGE,
  PLAYER_SPEED,
  TURRET_RANGE,
  bedUpgradeCost,
  buildingBaseHp,
  buildingInfo,
  buildingUpgradeCost,
  boxInfo,
  corridorLootCells,
  doorUpgradeCost,
  dormAtCell,
  dormFreeCells,
  dormLayout,
  dupeCoins,
  isBedCell,
  isDormInterior,
  isWalkableCell,
  lootQualityWeights,
  pickupLimit,
  type Cell,
  type DormLayout,
} from "../src/game/catalog";
import type {
  BoxKind,
  Building,
  BuildingKind,
  ClientAction,
  DormState,
  GameState,
  GhostPath,
  GhostState,
  GroundLoot,
  GroundLootKind,
  Loot,
  LootQuality,
  MatchState,
  PlayerState,
  Rarity,
} from "../src/game/types";
import { lootKindNames, lootQualityNames, pathNames, rarityNames } from "../src/game/types";

const RARITIES: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];
const SEED = 20261215;
const MAX_LOG = 60;
const INTER_WAVE_TICKS = 3;
const AI_NAMES = ["小筑", "阿盾", "喵喵", "团团"];

/* ------------------------------------------------------------------ */
/* 可控随机数（mulberry32）：随机源保存在对局状态里，可注入可复现        */
/* ------------------------------------------------------------------ */
export function nextRand(s: MatchState): number {
  s.rngState = (s.rngState + 0x6d2b79f5) | 0;
  let t = s.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function setSeed(s: MatchState, seed: number): void {
  s.rngState = seed | 0;
}

/* ------------------------------------------------------------------ */
/* 对局 / 宿舍 / 玩家 基础工具                                          */
/* ------------------------------------------------------------------ */
export function createDorm(layout: DormLayout): DormState {
  return {
    id: layout.id,
    name: layout.name,
    index: layout.index,
    status: "active",
    coins: DORM_BASE_COINS,
    tech: 0,
    teamEnergy: 0,
    abyssShards: 0,
    doorHp: DORM_BASE_DOOR_HP,
    doorMaxHp: DORM_BASE_DOOR_HP,
    doorLevel: 1,
    bedHp: DORM_BASE_BED_HP,
    bedMaxHp: DORM_BASE_BED_HP,
    bedLevel: 1,
    frozen: 0,
    buildings: [],
    inventory: [],
  };
}

export function createMatch(roomId: string): MatchState {
  return {
    roomId,
    status: "lobby",
    endReason: null,
    wave: 1,
    highestWave: 1,
    elapsed: 0,
    interLeft: 0,
    pickLeft: 0,
    dorms: DORM_LAYOUTS.map(createDorm),
    groundLoot: [],
    ghosts: [],
    players: [],
    collection: {},
    pity: { epic: 0, legendary: 0 },
    rngState: SEED,
    dropSeq: 0,
    lastDrops: [],
    boxesOpened: 0,
    log: ["六间宿舍已生成，等待两位真人玩家准备开局。"],
  };
}

/** 兼容旧调用名 */
export function createGame(roomId: string): MatchState {
  return createMatch(roomId);
}

function pushLog(s: MatchState, msg: string): void {
  s.log.unshift(msg);
  if (s.log.length > MAX_LOG) s.log.length = MAX_LOG;
}

export function dormOfPlayer(s: MatchState, p: PlayerState): DormState | undefined {
  return p.dormId ? s.dorms.find((d) => d.id === p.dormId) : undefined;
}

export function playersInDorm(s: MatchState, dormId: string): PlayerState[] {
  return s.players.filter((p) => p.dormId === dormId);
}

export function alivePlayersInDorm(s: MatchState, dormId: string): PlayerState[] {
  return s.players.filter((p) => p.dormId === dormId && p.alive);
}

/** 仍在守夜的宿舍：未失守且至少有一名存活角色 */
export function activeDorms(s: MatchState): DormState[] {
  return s.dorms.filter((d) => d.status === "active" && s.players.some((p) => p.dormId === d.id && p.alive));
}

export function ghostsTargeting(s: MatchState, dormId: string): GhostState[] {
  return s.ghosts.filter((g) => g.targetDormId === dormId && g.hp > 0);
}

/* ------------------------------------------------------------------ */
/* 玩家移动系统（服务端权威）：坐标、碰撞、边界、上床锁定               */
/* ------------------------------------------------------------------ */
function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * 指定玩家能否站在某格：
 * - 走廊与房门始终可通行；选房阶段（pickLeft>0）或尚未入住宿舍时可进入任意宿舍
 * - 选房结束并入住后只能在自己宿舍内部、自己宿舍的房门格与走廊活动；其他宿舍不可进入
 * - 床铺格不可站立（走到床边通过「上床」交互进入床上状态）
 * - 墙体与地图外不可通行；建筑不阻挡玩家（避免在脚下建造时把玩家卡死）
 */
export function playerCanStandAt(p: PlayerState, cx: number, cy: number, allowAnyDorm = false): boolean {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
  if (cx < 0 || cy < 0 || cx >= GRID_COLS || cy >= GRID_ROWS) return false;
  if (!isWalkableCell(cx, cy)) return false;
  if (isBedCell(cx, cy)) return false;
  const layout = dormAtCell(cx, cy);
  if (layout && !allowAnyDorm && p.dormId && layout.id !== p.dormId) return false;
  return true;
}

/** 把玩家放到指定格中心（出生点/测试用，不校验可达性） */
export function placePlayerAtCell(p: PlayerState, cx: number, cy: number): void {
  p.x = cx + 0.5;
  p.y = cy + 0.5;
  p.moveDx = 0;
  p.moveDy = 0;
  p.moveAt = Date.now();
}

/** 走廊出生点：按玩家在列表中的顺序分配，互不重叠 */
export function corridorSpawnCell(s: MatchState, p: PlayerState): Cell {
  const idx = Math.max(0, s.players.findIndex((o) => o.id === p.id));
  return CORRIDOR_PLAYER_SPAWNS[idx % CORRIDOR_PLAYER_SPAWNS.length];
}

/** 宿舍内出生点（过关重置/迁移兜底用）：宿舍内前几个空地格，按同宿舍顺序分配 */
export function dormSpawnCell(s: MatchState, p: PlayerState): Cell {
  if (p.dormId) {
    const cells = dormFreeCells(p.dormId);
    if (cells.length > 0) {
      const roommates = s.players.filter((o) => o.dormId === p.dormId);
      const idx = Math.max(0, roommates.findIndex((o) => o.id === p.id));
      return cells[idx % cells.length];
    }
  }
  return corridorSpawnCell(s, p);
}

/** 玩家出生点：未入住宿舍（走廊）时在走廊出生，已入住时在宿舍内 */
export function spawnCellFor(s: MatchState, p: PlayerState): Cell {
  return p.dormId ? dormSpawnCell(s, p) : corridorSpawnCell(s, p);
}

/** 把玩家安置到出生点并解除上床状态（过关重置/迁移补齐时调用） */
export function respawnPlayer(s: MatchState, p: PlayerState): void {
  const cell = spawnCellFor(s, p);
  p.x = cell.x + 0.5;
  p.y = cell.y + 0.5;
  p.inBed = false;
  p.moveDx = 0;
  p.moveDy = 0;
  p.moveAt = Date.now();
}

/** 把玩家安置到走廊出生点（开局时所有角色都在房间外） */
export function spawnPlayerInCorridor(s: MatchState, p: PlayerState): void {
  const cell = corridorSpawnCell(s, p);
  p.x = cell.x + 0.5;
  p.y = cell.y + 0.5;
  p.inBed = false;
  p.moveDx = 0;
  p.moveDy = 0;
  p.moveAt = Date.now();
}

/** 旧存档/缺失字段补齐：保证每名玩家都有合法坐标与上床状态 */
function ensurePlayerMovement(p: PlayerState): void {
  if (typeof p.inBed !== "boolean") p.inBed = false;
  if (typeof p.moveDx !== "number" || !Number.isFinite(p.moveDx)) p.moveDx = 0;
  if (typeof p.moveDy !== "number" || !Number.isFinite(p.moveDy)) p.moveDy = 0;
  if (typeof p.moveAt !== "number" || !Number.isFinite(p.moveAt)) p.moveAt = Date.now();
  const valid =
    typeof p.x === "number" &&
    typeof p.y === "number" &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    p.x >= 0 &&
    p.x < GRID_COLS &&
    p.y >= 0 &&
    p.y < GRID_ROWS;
  if (!valid) {
    const cells = p.dormId ? dormFreeCells(p.dormId) : [];
    const cell = cells.length > 0 ? cells[0] : CORRIDOR_PLAYER_SPAWNS[0];
    p.x = cell.x + 0.5;
    p.y = cell.y + 0.5;
  }
  if (p.inBed) {
    p.moveDx = 0;
    p.moveDy = 0;
  }
}

/**
 * 把玩家按当前方向推进 dt 秒：速度上限 PLAYER_SPEED 格/秒，斜向归一化，
 * 分轴步进（撞墙时可沿另一轴滑动），单次最多结算 2 秒，客户端无法直接指定坐标。
 */
export function advancePlayer(s: MatchState, p: PlayerState, dtSec: number): boolean {
  const dx = p.moveDx ?? 0;
  const dy = p.moveDy ?? 0;
  if (!p.alive || p.inBed || (dx === 0 && dy === 0) || dtSec <= 0) return false;
  const len = Math.hypot(dx, dy);
  if (len === 0) return false;
  // 方向向量长度限制为 ≤1（斜向不超速）
  const ndx = dx / Math.max(1, len);
  const ndy = dy / Math.max(1, len);
  let remaining = PLAYER_SPEED * Math.min(dtSec, 2);
  const x0 = typeof p.x === "number" ? p.x : 0;
  const y0 = typeof p.y === "number" ? p.y : 0;
  let x = x0;
  let y = y0;
  // 选房阶段或尚未入住宿舍时，可以走进任意宿舍；入住且选房结束后只能进自己宿舍
  const allowAnyDorm = s.pickLeft > 0 || !p.dormId;
  const STEP = 0.1;
  while (remaining > 1e-6) {
    const step = Math.min(STEP, remaining);
    remaining -= step;
    const nx = x + ndx * step;
    if (playerCanStandAt(p, Math.floor(nx), Math.floor(y), allowAnyDorm)) x = nx;
    const ny = y + ndy * step;
    if (playerCanStandAt(p, Math.floor(x), Math.floor(ny), allowAnyDorm)) y = ny;
  }
  p.x = x;
  p.y = y;
  return Math.abs(x - x0) > 1e-9 || Math.abs(y - y0) > 1e-9;
}

/** 按真实经过时间结算玩家移动（防止重复计时：每次结算后刷新 moveAt） */
function integratePlayer(s: MatchState, p: PlayerState, now: number): void {
  const last = typeof p.moveAt === "number" ? p.moveAt : now;
  const dt = Math.max(0, Math.min(2, (now - last) / 1000));
  if (dt > 0 && typeof p.x === "number" && typeof p.y === "number") advancePlayer(s, p, dt);
  p.moveAt = now;
}

/**
 * 选房阶段：真人走进某间宿舍内部即入住该宿舍，走回走廊则恢复未入住（可重新选择）。
 * 选房结束且已入住后归属锁定，不再改变。
 */
function updateDormClaim(s: MatchState, p: PlayerState): void {
  if (p.isAI || !p.alive || p.inBed) return;
  if (s.pickLeft <= 0 && p.dormId) return;
  if (typeof p.x !== "number" || typeof p.y !== "number") return;
  const cx = Math.floor(p.x);
  const cy = Math.floor(p.y);
  const layout = dormAtCell(cx, cy);
  const inside = layout && isDormInterior(layout, cx, cy) ? layout : undefined;
  const nextId = inside ? inside.id : null;
  if (nextId === (p.dormId ?? null)) return;
  if (s.pickLeft > 0) {
    p.dormId = nextId;
    if (inside) pushLog(s, `${p.name} 走进了 ${inside.name}`);
  }
}

/** 选房阶段 AI 沿走廊走向目标宿舍的路径点：走廊入口 → 房门 → 门内第一格 */
function aiPickWaypoints(layout: DormLayout): Cell[] {
  const midY = layout.oy + 2;
  const inside =
    layout.door.x < layout.ox
      ? { x: layout.ox, y: midY }
      : { x: layout.ox + DORM_INTERIOR_W - 1, y: midY };
  return [layout.entry, layout.door, inside];
}

/** 选房阶段 AI 走向目标宿舍；抵达后入住（若目标宿舍已满则留在走廊，等倒计时结束统一分配） */
function advanceAiPick(s: MatchState, ai: PlayerState, dt: number): void {
  const targetId = ai.aiTargetDormId;
  if (!targetId || ai.dormId) return;
  const layout = DORM_LAYOUTS.find((d) => d.id === targetId);
  if (!layout) {
    ai.aiTargetDormId = null;
    return;
  }
  const waypoints = aiPickWaypoints(layout).map((c) => ({ x: c.x + 0.5, y: c.y + 0.5 }));
  let x = ai.x as number;
  let y = ai.y as number;
  let remaining = PLAYER_SPEED * 0.85 * Math.max(0, Math.min(0.5, dt));
  // 每次同步都从“当前最近的路径点”继续前进（距离相同时取更靠后的路径点），避免越过路径点后来回折返
  let idx = 0;
  for (let i = 1; i < waypoints.length; i++) {
    const di = Math.hypot(waypoints[i].x - x, waypoints[i].y - y);
    const db = Math.hypot(waypoints[idx].x - x, waypoints[idx].y - y);
    if (di <= db + 1e-9) idx = i;
  }
  while (idx < waypoints.length && Math.hypot(waypoints[idx].x - x, waypoints[idx].y - y) < 0.05) idx++;
  while (remaining > 1e-6 && idx < waypoints.length) {
    const wp = waypoints[idx];
    const dx = wp.x - x;
    const dy = wp.y - y;
    const dist = Math.hypot(dx, dy);
    if (dist <= remaining) {
      x = wp.x;
      y = wp.y;
      remaining -= dist;
      idx++;
    } else {
      x += (dx / dist) * remaining;
      y += (dy / dist) * remaining;
      remaining = 0;
    }
  }
  ai.x = x;
  ai.y = y;
  if (idx >= waypoints.length) {
    const occupied = s.players.filter((o) => o.dormId === layout.id && o.id !== ai.id).length;
    if (occupied < DORM_CAPACITY) {
      ai.dormId = layout.id;
      pushLog(s, `${ai.name} 住进了 ${layout.name}`);
    }
    ai.aiTargetDormId = null;
  }
}

/**
 * 位置同步：只结算所有存活玩家的移动（含选房归属与 AI 选房行走），不推进关卡逻辑。
 * 房间每秒执行一次完整 tick，其间以更高频率调用本函数做位置广播，让移动更顺滑。
 */
export function syncMovement(s: MatchState, now: number = Date.now()): void {
  if (s.status !== "playing") return;
  for (const p of s.players) {
    if (!p.alive || p.inBed) continue;
    if (p.dormId) {
      const dorm = s.dorms.find((d) => d.id === p.dormId);
      if (!dorm || dorm.status !== "active") continue;
    }
    if (typeof p.x !== "number" || typeof p.y !== "number") {
      respawnPlayer(s, p);
      continue;
    }
    const last = typeof p.moveAt === "number" ? p.moveAt : now;
    const dt = Math.max(0, Math.min(2, (now - last) / 1000));
    integratePlayer(s, p, now);
    updateDormClaim(s, p);
    if (s.pickLeft > 0 && p.isAI && !p.dormId && p.aiTargetDormId) {
      advanceAiPick(s, p, dt);
    }
  }
}

/** 到本宿舍最近床格中心的距离（上床交互校验用） */
export function nearestBedDistance(dormId: string, x: number, y: number): { cell: Cell; distance: number } {
  const layout = dormLayout(dormId);
  let best: { cell: Cell; distance: number } | undefined;
  for (const bed of layout.bed) {
    const distance = Math.hypot(x - (bed.x + 0.5), y - (bed.y + 0.5));
    if (!best || distance < best.distance) best = { cell: bed, distance };
  }
  return best ?? { cell: layout.bed[0], distance: Number.POSITIVE_INFINITY };
}

/** 每关开局：宿舍独立重置（门/床等级、耐久、资源、建筑、奖励、背包全部归零） */
export function resetDormForLevel(dorm: DormState): void {
  dorm.status = "active";
  dorm.coins = DORM_BASE_COINS;
  dorm.tech = 0;
  dorm.teamEnergy = 0;
  dorm.abyssShards = 0;
  dorm.doorMaxHp = DORM_BASE_DOOR_HP;
  dorm.doorHp = DORM_BASE_DOOR_HP;
  dorm.doorLevel = 1;
  dorm.bedMaxHp = DORM_BASE_BED_HP;
  dorm.bedHp = DORM_BASE_BED_HP;
  dorm.bedLevel = 1;
  dorm.frozen = 0;
  dorm.buildings = [];
  dorm.inventory = [];
}

/* ------------------------------------------------------------------ */
/* 旧版单宿舍状态 → 六宿舍对局 迁移（兼容层，仅作迁移输入）              */
/* ------------------------------------------------------------------ */
export function normalizeMatchState(raw: unknown): MatchState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const roomId = typeof r.roomId === "string" ? r.roomId : "ROOM";

  // 新结构：补齐可能缺失的字段，保证 DO 持久化恢复后结构完整
  if (Array.isArray(r.dorms)) {
    const fresh = createMatch(roomId);
    const rawDorms = r.dorms as (Partial<DormState> & { groundLoot?: Partial<GroundLoot>[] })[];
    const dorms = DORM_LAYOUTS.map((layout, i) => {
      const stored = rawDorms.find((d) => d && d.id === layout.id) ?? rawDorms[i];
      // 旧版存档的宿舍内奖励字段不再属于宿舍，迁移到走廊公共奖励
      const { groundLoot: _legacyLoot, ...rest } = (stored ?? {}) as Partial<DormState> & {
        groundLoot?: Partial<GroundLoot>[];
      };
      return {
        ...createDorm(layout),
        ...rest,
        id: layout.id,
        name: layout.name,
        index: layout.index,
        buildings: stored?.buildings ?? [],
        inventory: stored?.inventory ?? [],
        doorLevel: typeof stored?.doorLevel === "number" && stored.doorLevel >= 1 ? stored.doorLevel : 1,
      } as DormState;
    });
    const normalizeLoot = (l: Partial<GroundLoot>, index: number): GroundLoot => ({
      id: l.id ?? `loot-restored-${index}`,
      kind: l.kind ?? "coins",
      quality: l.quality ?? "common",
      amount: typeof l.amount === "number" ? l.amount : 30,
      // 走廊公共区域坐标（旧存档奖励原本在宿舍内，迁移到走廊）
      x: clamp(Math.round(typeof l.x === "number" ? l.x : 12), CORRIDOR_MIN_X, CORRIDOR_MAX_X),
      y: clamp(Math.round(typeof l.y === "number" ? l.y : 8), CORRIDOR_LOOT_MIN_Y, CORRIDOR_LOOT_MAX_Y),
      claimedBy: l.claimedBy ?? null,
      itemBaseId: l.itemBaseId,
    });
    const migratedLoot: GroundLoot[] = [];
    if (Array.isArray(r.groundLoot)) {
      for (const l of r.groundLoot as Partial<GroundLoot>[]) {
        if (l && typeof l === "object") migratedLoot.push(normalizeLoot(l, migratedLoot.length));
      }
    } else {
      for (const stored of rawDorms) {
        if (!stored || !Array.isArray(stored.groundLoot)) continue;
        for (const l of stored.groundLoot) {
          if (l && typeof l === "object") migratedLoot.push(normalizeLoot(l, migratedLoot.length));
        }
      }
    }
    const rawGhosts = Array.isArray(r.ghosts) ? (r.ghosts as Partial<GhostState>[]) : [];
    const ghosts: GhostState[] = rawGhosts
      .filter((g) => g && typeof g.hp === "number" && g.hp > 0)
      .map((g, i) => ({
        id: g.id ?? `ghost-restored-${i}`,
        hp: g.hp ?? 1,
        maxHp: g.maxHp ?? g.hp ?? 1,
        attack: g.attack ?? 10,
        path: (g.path as GhostPath) ?? "brute",
        evolution: g.evolution ?? 0,
        rage: g.rage ?? 0,
        x: g.x ?? GHOST_SPAWNS[0].x,
        y: g.y ?? GHOST_SPAWNS[0].y,
        speed: g.speed ?? 1,
        stun: g.stun ?? 0,
        boost: g.boost ?? 0,
        targetDormId: g.targetDormId ?? dorms[0].id,
        retargetCd: g.retargetCd ?? 8,
        killCd: g.killCd ?? 8,
        level: g.level ?? (typeof r.wave === "number" ? r.wave : 1),
      }));
    const players = (Array.isArray(r.players) ? (r.players as PlayerState[]) : []).map((p) => {
      const next = { ...p, dormId: p.dormId ?? null };
      ensurePlayerMovement(next);
      return next;
    });
    return {
      ...fresh,
      ...(r as Partial<MatchState>),
      roomId,
      status: r.status === "won" || r.status === "lost" ? "ended" : (r.status as MatchState["status"]) ?? "lobby",
      endReason: r.endReason === "all-humans-dead" ? "all-humans-dead" : null,
      wave: typeof r.wave === "number" ? r.wave : 1,
      highestWave: typeof r.highestWave === "number" ? r.highestWave : typeof r.wave === "number" ? r.wave : 1,
      elapsed: typeof r.elapsed === "number" ? r.elapsed : 0,
      interLeft: typeof r.interLeft === "number" ? r.interLeft : 0,
      pickLeft: typeof r.pickLeft === "number" && r.pickLeft > 0 ? r.pickLeft : 0,
      dorms,
      groundLoot: migratedLoot,
      ghosts,
      players,
      collection: (r.collection as Record<string, number>) ?? {},
      pity: (r.pity as { epic: number; legendary: number }) ?? { epic: 0, legendary: 0 },
      rngState: typeof r.rngState === "number" ? r.rngState : SEED,
      dropSeq: typeof r.dropSeq === "number" ? r.dropSeq : 0,
      lastDrops: Array.isArray(r.lastDrops) ? (r.lastDrops as Loot[]) : [],
      boxesOpened: typeof r.boxesOpened === "number" ? r.boxesOpened : 0,
      log: Array.isArray(r.log) ? (r.log as string[]) : fresh.log,
    };
  }

  // 旧版单宿舍原型：把旧的全局 doorHp/bedHp/coins/buildings/groundLoot/ghost 迁入第一间宿舍，
  // 真人迁入 101，AI 分散到其余宿舍。旧字段只作为迁移输入，不再出现在权威状态中。
  if (!Array.isArray(r.players)) return null;
  const fresh = createMatch(roomId);
  const legacyDorm: DormState = {
    ...createDorm(DORM_LAYOUTS[0]),
    coins: typeof r.coins === "number" ? r.coins : DORM_BASE_COINS,
    tech: typeof r.tech === "number" ? r.tech : 0,
    teamEnergy: typeof r.teamEnergy === "number" ? r.teamEnergy : 0,
    abyssShards: typeof r.abyssShards === "number" ? r.abyssShards : 0,
    doorHp: typeof r.doorHp === "number" ? r.doorHp : DORM_BASE_DOOR_HP,
    doorMaxHp: typeof r.doorMaxHp === "number" ? r.doorMaxHp : DORM_BASE_DOOR_HP,
    doorLevel: typeof r.doorLevel === "number" && r.doorLevel >= 1 ? r.doorLevel : 1,
    bedHp: typeof r.bedHp === "number" ? r.bedHp : DORM_BASE_BED_HP,
    bedMaxHp: typeof r.bedMaxHp === "number" ? r.bedMaxHp : DORM_BASE_BED_HP,
    bedLevel: typeof r.bedLevel === "number" ? r.bedLevel : 1,
    buildings: Array.isArray(r.buildings) ? (r.buildings as Building[]) : [],
    inventory: Array.isArray(r.inventory) ? (r.inventory as Loot[]) : [],
  };
  const legacyLoot: GroundLoot[] = Array.isArray(r.groundLoot)
    ? (r.groundLoot as Partial<GroundLoot>[]).map((l, i) => ({
        id: l.id ?? `loot-legacy-${i}`,
        kind: l.kind ?? "coins",
        quality: l.quality ?? "common",
        amount: l.amount ?? 30,
        x: clamp(Math.round(typeof l.x === "number" ? l.x : 12), CORRIDOR_MIN_X, CORRIDOR_MAX_X),
        y: clamp(Math.round(typeof l.y === "number" ? l.y : 8), CORRIDOR_LOOT_MIN_Y, CORRIDOR_LOOT_MAX_Y),
        claimedBy: l.claimedBy ?? null,
        itemBaseId: l.itemBaseId,
      }))
    : [];
  const rawPlayers = r.players as PlayerState[];
  const humans = rawPlayers.filter((p) => !p.isAI);
  const ais = rawPlayers.filter((p) => p.isAI);
  const players: PlayerState[] = [
    ...humans.map((p) => ({ ...p, dormId: DORM_LAYOUTS[0].id, spectatingDormId: p.spectatingDormId ?? null })),
    ...ais.map((p, i) => ({ ...p, dormId: DORM_LAYOUTS[1 + (i % 4)].id })),
  ];
  for (const p of players) ensurePlayerMovement(p);
  const legacyGhost = r.ghost as Partial<GhostState> | undefined;
  const ghosts: GhostState[] =
    legacyGhost && typeof legacyGhost.hp === "number" && legacyGhost.hp > 0
      ? [
          {
            id: "ghost-legacy-1",
            hp: legacyGhost.hp,
            maxHp: legacyGhost.maxHp ?? legacyGhost.hp,
            attack: legacyGhost.attack ?? 16,
            path: (legacyGhost.path as GhostPath) ?? "brute",
            evolution: legacyGhost.evolution ?? 0,
            rage: legacyGhost.rage ?? 0,
            x: GHOST_SPAWNS[0].x,
            y: GHOST_SPAWNS[0].y,
            speed: legacyGhost.speed ?? 1,
            stun: legacyGhost.stun ?? 0,
            boost: legacyGhost.boost ?? 0,
            targetDormId: DORM_LAYOUTS[0].id,
            retargetCd: 8,
            killCd: 8,
            level: typeof r.wave === "number" ? r.wave : 1,
          },
        ]
      : [];
  return {
    ...fresh,
    roomId,
    status: r.status === "won" || r.status === "lost" ? "ended" : (r.status as MatchState["status"]) ?? "lobby",
    wave: typeof r.wave === "number" ? r.wave : 1,
    highestWave: typeof r.wave === "number" ? r.wave : 1,
    elapsed: typeof r.elapsed === "number" ? r.elapsed : 0,
    interLeft: typeof r.interLeft === "number" ? r.interLeft : 0,
    pickLeft: 0,
    dorms: [legacyDorm, ...DORM_LAYOUTS.slice(1).map(createDorm)],
    groundLoot: legacyLoot,
    ghosts,
    players,
    collection: (r.collection as Record<string, number>) ?? {},
    pity: (r.pity as { epic: number; legendary: number }) ?? { epic: 0, legendary: 0 },
    rngState: typeof r.rngState === "number" ? r.rngState : SEED,
    dropSeq: typeof r.dropSeq === "number" ? r.dropSeq : 0,
    lastDrops: Array.isArray(r.lastDrops) ? (r.lastDrops as Loot[]) : [],
    boxesOpened: typeof r.boxesOpened === "number" ? r.boxesOpened : 0,
    log: ["已从旧版单宿舍状态迁移为六宿舍对局", ...(Array.isArray(r.log) ? (r.log as string[]) : [])].slice(0, MAX_LOG),
  };
}

/* ------------------------------------------------------------------ */
/* 网格寻路（全局 24×19 地图：走廊 + 六间宿舍）                          */
/* ------------------------------------------------------------------ */
function wallAt(s: MatchState, x: number, y: number): Building | undefined {
  const layout = dormAtCell(x, y);
  if (!layout) return undefined;
  const dorm = s.dorms.find((d) => d.id === layout.id);
  return dorm?.buildings.find((b) => b.kind === "wall" && b.x === x && b.y === y && b.hp > 0);
}

/**
 * 猛鬼寻路：目标是 targetDormId 的双人床。
 * - 房门完好（doorHp > 0）时，房门阻挡猛鬼：从走廊/门外出发的路径只到房门格为止，
 *   猛鬼只能停在门口撞门，不能穿过房门进入宿舍内部；房门被撞破（doorHp <= 0）后才可前往床铺。
 * - 已在目标宿舍内部（例如门破后闯入）时仍以双人床为目标。
 * - passWall=false 时屏障不可通行；passWall=true 时屏障可通行但代价更高（10）。
 */
export function bfs(s: MatchState, from: Cell, targetDormId: string, passWall: boolean): Cell[] {
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const startKey = `${from.x},${from.y}`;
  const layout = dormLayout(targetDormId);
  const targetDorm = s.dorms.find((d) => d.id === targetDormId);
  const doorBroken = !targetDorm || targetDorm.doorHp <= 0;
  const fromInside = isDormInterior(layout, from.x, from.y);
  // 门未破且从门外出发：终点设为房门格；门破或已在内部：终点为床铺
  const targetKeys =
    doorBroken || fromInside
      ? new Set(layout.bed.map((b) => `${b.x},${b.y}`))
      : new Set([`${layout.door.x},${layout.door.y}`]);
  const frontier: { x: number; y: number; cost: number }[] = [{ ...from, cost: 0 }];
  dist.set(startKey, 0);
  let best: string | null = null;

  while (frontier.length > 0) {
    frontier.sort((a, b) => a.cost - b.cost);
    const cur = frontier.shift()!;
    const ck = `${cur.x},${cur.y}`;
    if (cur.cost !== dist.get(ck)) continue;
    if (targetKeys.has(ck)) {
      best = ck;
      break;
    }
    const neighbors = [
      { x: cur.x + 1, y: cur.y },
      { x: cur.x - 1, y: cur.y },
      { x: cur.x, y: cur.y + 1 },
      { x: cur.x, y: cur.y - 1 },
    ];
    for (const n of neighbors) {
      if (!isWalkableCell(n.x, n.y)) continue;
      // 门未破时禁止从门外踏入目标宿舍内部（房门格本身仍可到达，用于门口撞门）
      if (!doorBroken && !fromInside && isDormInterior(layout, n.x, n.y)) continue;
      const wall = wallAt(s, n.x, n.y);
      if (wall && !passWall) continue;
      const nextKey = `${n.x},${n.y}`;
      const nextCost = cur.cost + (wall ? 10 : 1);
      if (nextCost < (dist.get(nextKey) ?? Infinity)) {
        dist.set(nextKey, nextCost);
        prev.set(nextKey, ck);
        frontier.push({ ...n, cost: nextCost });
      }
    }
  }

  if (!best) return [];
  const path: Cell[] = [];
  let cursor: string | undefined = best;
  while (cursor && cursor !== startKey) {
    const [x, y] = cursor.split(",").map(Number);
    path.unshift({ x, y });
    cursor = prev.get(cursor);
  }
  return path;
}

function advance(ghost: GhostState, target: Cell, speed: number): void {
  const dx = target.x - ghost.x;
  const dy = target.y - ghost.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= speed) {
    ghost.x = target.x;
    ghost.y = target.y;
  } else {
    ghost.x += (dx / dist) * speed;
    ghost.y += (dy / dist) * speed;
  }
}

function isAtBed(dorm: DormState, x: number, y: number): boolean {
  const layout = dormLayout(dorm.id);
  return layout.bed.some((b) => Math.hypot(b.x - x, b.y - y) < 0.35);
}

function slowFactorAt(s: MatchState, x: number, y: number): number {
  let bestLevel = 0;
  for (const dorm of s.dorms) {
    if (dorm.status !== "active") continue;
    for (const b of dorm.buildings) {
      if (b.kind !== "frost") continue;
      if (Math.hypot(b.x - x, b.y - y) <= FROST_RANGE) bestLevel = Math.max(bestLevel, b.level);
    }
  }
  return bestLevel > 0 ? Math.max(0.2, 0.55 - (bestLevel - 1) * 0.09) : 1;
}

/* ------------------------------------------------------------------ */
/* 地面奖励                                                            */
/* ------------------------------------------------------------------ */
/** 四档品质随机：普通/稀有/史诗/传说，关卡越高高品质概率越高。 */
function rollLootQuality(s: MatchState, wave: number): LootQuality {
  const weights = lootQualityWeights(wave);
  const r = nextRand(s);
  if (r < weights.legendary) return "legendary";
  if (r < weights.legendary + weights.epic) return "epic";
  if (r < weights.legendary + weights.epic + weights.rare) return "rare";
  return "common";
}

/** 在走廊公共区域刷新本关地面奖励（房间外，所有玩家都能看到并竞争拾取） */
function spawnCorridorLoot(s: MatchState): void {
  s.groundLoot = [];
  const cells = corridorLootCells();
  const activeCount = Math.max(1, activeDorms(s).length);
  const count = Math.min(cells.length, 4 + activeCount * 2);
  for (let i = 0; i < count; i++) {
    const cell = cells.splice(Math.floor(nextRand(s) * cells.length), 1)[0];
    const quality = rollLootQuality(s, s.wave);
    const kindRoll = nextRand(s);
    const kind: GroundLootKind =
      kindRoll < 0.45 ? "coins" : kindRoll < 0.67 ? "tech" : kindRoll < 0.85 ? "repair" : kindRoll < 0.93 ? "tower" : "item";
    const mult = quality === "legendary" ? 4 : quality === "epic" ? 2.4 : quality === "rare" ? 1.6 : 1;
    let amount: number;
    let itemBaseId: string | undefined;
    if (kind === "coins") {
      amount = Math.round((35 + s.wave * 6) * mult);
    } else if (kind === "tech") {
      amount = Math.max(
        1,
        Math.round((1 + Math.floor(s.wave / 3)) * (quality === "legendary" ? 3 : quality === "epic" ? 2 : quality === "rare" ? 1.5 : 1)),
      );
    } else if (kind === "repair") {
      amount = Math.round((60 + s.wave * 8) * mult);
    } else if (kind === "tower") {
      // amount 表示免费炮塔的等级：普通/稀有 Lv1，史诗 Lv2，传说 Lv3
      amount = 1 + (quality === "epic" ? 1 : quality === "legendary" ? 2 : 0);
    } else {
      // 道具奖励：品质决定道具档次
      itemBaseId = quality === "common" ? "repair-kit" : quality === "rare" ? "frost-bomb" : "pulse";
      amount = 1;
    }
    s.groundLoot.push({
      id: `loot-${s.wave}-${i}-${Math.floor(nextRand(s) * 1679616).toString(36)}`,
      kind,
      quality,
      amount,
      x: cell.x,
      y: cell.y,
      claimedBy: null,
      itemBaseId,
    });
  }
}

function findLoot(s: MatchState, lootId: string): GroundLoot | undefined {
  return s.groundLoot.find((l) => l.id === lootId);
}

function applyLoot(s: MatchState, dorm: DormState, loot: GroundLoot, p: PlayerState): void {
  let effectText = `+${loot.amount}`;
  if (loot.kind === "coins") {
    dorm.coins += loot.amount;
  } else if (loot.kind === "tech") {
    dorm.tech += loot.amount;
  } else if (loot.kind === "repair") {
    if (dorm.doorHp <= 0) {
      // 房门已被撞破：维修物资折算为金币，避免奖励完全作废
      dorm.coins += loot.amount;
      effectText = `房门已破，折算 +${loot.amount} 金币`;
    } else {
      dorm.doorHp = Math.min(dorm.doorMaxHp, dorm.doorHp + loot.amount);
    }
  } else if (loot.kind === "tower") {
    const layout = dormLayout(dorm.id);
    const used = new Set(dorm.buildings.map((b) => `${b.x},${b.y}`));
    const slot = layout.slots.find((sl) => !used.has(`${sl.x},${sl.y}`));
    if (slot && dorm.buildings.length < MAX_BUILDINGS) {
      const level = Math.max(1, Math.min(MAX_BUILDING_LEVEL, Math.round(loot.amount)));
      const maxHp = buildingBaseHp("turret") * level;
      dorm.buildings.push({
        id: `turret-loot-${dorm.id}-${Math.floor(nextRand(s) * 1679616).toString(36)}`,
        kind: "turret",
        level,
        x: slot.x,
        y: slot.y,
        hp: maxHp,
        maxHp,
      });
      effectText = `免费炮塔 Lv${level}`;
    } else {
      dorm.coins += 60;
      effectText = "建筑位已满，折算 +60 金币";
    }
  } else if (loot.kind === "item") {
    const def = LOOT_POOL.find((x) => x.id === loot.itemBaseId) ?? LOOT_POOL.find((x) => x.id === "repair-kit")!;
    dorm.inventory.push({
      ...def,
      baseId: def.id,
      id: `${def.id}-${Math.floor(nextRand(s) * 1679616).toString(36)}`,
    });
    effectText = `${def.name} 已放入共享背包`;
  }
  pushLog(
    s,
    `${p.name} 在 ${dorm.name} 拾取了${lootQualityNames[loot.quality]}·${lootKindNames[loot.kind]}（${effectText}）`,
  );
}

/** 服务端权威拾取校验：走廊公共奖励先到先得、存活、已入住宿舍、每关额度；奖励计入拾取者所在宿舍。 */
export function pickupLoot(s: MatchState, p: PlayerState, lootId: string): void {
  const loot = findLoot(s, lootId);
  if (!loot) throw new Error("地面奖励不存在");
  if (loot.claimedBy) throw new Error("奖励已被其他玩家拾取");
  const dorm = dormOfPlayer(s, p);
  if (!dorm) throw new Error("请先进入宿舍再拾取奖励");
  if (dorm.status !== "active") throw new Error("本宿舍已失守，无法拾取");
  const limit = pickupLimit(s.wave);
  if ((p.pickupsThisWave ?? 0) >= limit) throw new Error(`本关拾取额度已用完（${limit} 件）`);
  // 真实位置拾取：真人必须走到奖励旁（相邻 1 格内，欧氏距离 ≤ PICKUP_RANGE）且未上床；
  // AI 伙伴由系统自动竞争，不受移动距离限制。
  if (!p.isAI) {
    if (p.inBed) throw new Error("已上床，本关内无法移动拾取，请在上床前拾取");
    const px = typeof p.x === "number" ? p.x : -999;
    const py = typeof p.y === "number" ? p.y : -999;
    const dist = Math.hypot(px - (loot.x + 0.5), py - (loot.y + 0.5));
    if (dist > PICKUP_RANGE) throw new Error("距离太远：请走到奖励旁再拾取");
  }
  loot.claimedBy = p.id;
  p.pickupsThisWave = (p.pickupsThisWave ?? 0) + 1;
  applyLoot(s, dorm, loot, p);
}

/* ------------------------------------------------------------------ */
/* 宿舍失守 / 对局结束                                                  */
/* ------------------------------------------------------------------ */
function retargetGhost(s: MatchState, ghost: GhostState, excludeId?: string): boolean {
  const active = activeDorms(s).filter((d) => d.id !== excludeId);
  const pool = active.length > 0 ? active : activeDorms(s);
  if (pool.length === 0) return false;
  const next = pool[Math.floor(nextRand(s) * pool.length)];
  if (next.id === ghost.targetDormId) return false;
  ghost.targetDormId = next.id;
  ghost.retargetCd = 8;
  pushLog(s, `一只猛鬼改变了目标：转向 ${next.name}`);
  return true;
}

/** 鬼击倒 AI 伙伴后获得强化（攻击与生命上限成长，并回复少量生命）。 */
function buffGhostFromAIKill(s: MatchState, ghost: GhostState, victim: PlayerState): void {
  const atkGain = 3 + Math.floor(s.wave / 2);
  ghost.attack += atkGain;
  const beforeMax = ghost.maxHp;
  ghost.maxHp = Math.round(ghost.maxHp * 1.08);
  ghost.hp = Math.min(ghost.maxHp, ghost.hp + Math.round(ghost.maxHp * 0.12));
  pushLog(
    s,
    `猛鬼击倒 ${victim.name}（AI），获得强化：攻击 +${atkGain}，生命上限 ${beforeMax} → ${ghost.maxHp}`,
  );
}

/** 宿舍失守：宿舍内所有存活角色阵亡，攻击该宿舍的猛鬼立刻重新选择目标。 */
export function failDorm(
  s: MatchState,
  dorm: DormState,
  reason: "door" | "bed" | "all-dead" | "abandoned" = "bed",
  killer?: GhostState,
): void {
  if (dorm.status === "failed") return;
  dorm.status = "failed";
  dorm.frozen = 0;
  const victims = s.players.filter((p) => p.dormId === dorm.id && p.alive);
  for (const v of victims) v.alive = false;
  // 宿舍失守时阵亡的 AI 伙伴同样会让击杀者（或正在攻击该宿舍的猛鬼）获得强化
  const aiVictims = victims.filter((v) => v.isAI);
  if (aiVictims.length > 0) {
    const pool = killer && killer.hp > 0 ? [killer] : s.ghosts.filter((g) => g.targetDormId === dorm.id && g.hp > 0);
    for (const v of aiVictims) {
      for (const g of pool) buffGhostFromAIKill(s, g, v);
    }
  }
  const reasonText =
    reason === "door" ? "房门被攻破" : reason === "bed" ? "床铺被摧毁" : reason === "all-dead" ? "全员阵亡" : "全员离开";
  pushLog(
    s,
    `${dorm.name} 失守（${reasonText}）${victims.length > 0 ? `，${victims.map((v) => v.name).join("、")} 阵亡` : ""}`,
  );
  for (const g of s.ghosts) {
    if (g.targetDormId === dorm.id && g.hp > 0) retargetGhost(s, g, dorm.id);
  }
  checkMatchEnd(s);
}

export function checkMatchEnd(s: MatchState): void {
  if (s.status !== "playing") return;
  const humans = s.players.filter((p) => !p.isAI);
  if (humans.some((p) => p.alive)) return;
  s.status = "ended";
  s.endReason = "all-humans-dead";
  s.highestWave = Math.max(s.highestWave, s.wave);
  pushLog(s, `所有真人玩家阵亡，守夜结束（最高到达第 ${s.highestWave} 关）`);
}

/** 清理超过重连宽限期的离线席位（仅真人）；宿舍无人后自动失守。 */
export function releaseExpiredSeats(s: MatchState, ids: Set<string>): void {
  const removed = s.players.filter((p) => ids.has(p.id) && !p.isAI);
  if (removed.length === 0) return;
  const affected = new Set(removed.map((p) => p.dormId).filter((id): id is string => Boolean(id)));
  s.players = s.players.filter((p) => p.isAI || !ids.has(p.id));
  for (const p of removed) pushLog(s, `${p.name} 超过重连宽限期，席位已释放`);
  for (const dorm of s.dorms) {
    if (dorm.status !== "active" || !affected.has(dorm.id)) continue;
    if (!s.players.some((p) => p.dormId === dorm.id && p.alive)) failDorm(s, dorm, "abandoned");
  }
  checkMatchEnd(s);
}

/** 房门受损：耐久归零即被撞破（门破后猛鬼可闯入宿舍，但宿舍不会仅因门破立刻失守）。 */
function damageDormDoor(s: MatchState, dorm: DormState, amount: number): void {
  if (dorm.status !== "active" || dorm.doorHp <= 0) return;
  dorm.doorHp -= amount;
  if (dorm.doorHp <= 0) {
    dorm.doorHp = 0;
    pushLog(s, `${dorm.name} 的房门被猛鬼撞破！猛鬼闯入了宿舍`);
  }
}

function damageDormBed(s: MatchState, dorm: DormState, amount: number, ghost?: GhostState): void {
  if (dorm.status !== "active") return;
  dorm.bedHp -= amount;
  if (dorm.bedHp <= 0) {
    dorm.bedHp = 0;
    failDorm(s, dorm, "bed", ghost);
  }
}

function destroyBuilding(s: MatchState, dorm: DormState, b: Building): void {
  dorm.buildings = dorm.buildings.filter((x) => x.id !== b.id);
  pushLog(s, `${dorm.name} 的${buildingInfo[b.kind].name}被猛鬼摧毁`);
}

/* ------------------------------------------------------------------ */
/* 关卡生成与推进                                                       */
/* ------------------------------------------------------------------ */
function dormPower(d: DormState): number {
  return (
    d.buildings.reduce((n, b) => n + buildingInfo[b.kind].cost * b.level, 0) +
    d.bedLevel * 120 +
    d.coins * 0.3
  );
}

function pickRoute(s: MatchState, target: DormState): GhostPath {
  const n = (kind: string) => target.buildings.filter((b) => b.kind === kind).length;
  let pool: GhostPath[];
  if (n("wall") >= 2) pool = ["corrosive", "shade", "brute", "corrosive", "frost"];
  else if (n("turret") >= 3) pool = ["brute", "brute", "frost", "shade"];
  else if (n("repair") >= 1) pool = ["corrosive", "brute", "shade", "frost"];
  else pool = ["brute", "shade", "corrosive", "frost"];
  return pool[Math.floor(nextRand(s) * pool.length)];
}

/** 本关猛鬼数量：随关卡增长且带随机波动，上限 8 只。 */
export function ghostCountFor(s: MatchState): number {
  const base = 1 + Math.floor((s.wave - 1) / 2);
  const bonus = nextRand(s) < 0.35 ? 1 : 0;
  return Math.min(8, base + bonus);
}

/** 生成当前关卡的猛鬼与地面奖励（每关开局调用一次） */
export function spawnWave(s: MatchState): void {
  s.interLeft = 0;
  const active = activeDorms(s);
  if (active.length === 0) {
    checkMatchEnd(s);
    return;
  }
  spawnCorridorLoot(s);
  for (const p of s.players) p.pickupsThisWave = 0;

  const power = active.reduce((n, d) => n + dormPower(d), 0) / active.length;
  const ratio = Math.min(1.8, Math.max(0.6, power / (900 + 450 * s.wave)));
  const count = ghostCountFor(s);
  const baseTotal = 500 * Math.pow(1.25, s.wave - 1) * (0.75 + 0.45 * ratio);
  // 多鬼分摊总生命预算，避免多鬼成为纯粹的数值翻倍
  const totalHp = baseTotal * (1 + 0.4 * (count - 1));
  const ghosts: GhostState[] = [];
  const targetNames: string[] = [];

  for (let i = 0; i < count; i++) {
    const target = active[Math.floor(nextRand(s) * active.length)];
    const route = pickRoute(s, target);
    const spawn = GHOST_SPAWNS[i % GHOST_SPAWNS.length];
    const hp = Math.max(
      1,
      Math.round((totalHp / count) * (0.85 + 0.3 * nextRand(s)) * (route === "brute" ? 1.15 : 1)),
    );
    const attack = Math.max(
      1,
      Math.round(
        (16 + 4 * (s.wave - 1)) * (0.85 + 0.25 * ratio) * (0.85 + 0.25 * nextRand(s)) * (route === "brute" ? 1.1 : 1),
      ),
    );
    ghosts.push({
      id: `ghost-${s.wave}-${i}-${Math.floor(nextRand(s) * 1679616).toString(36)}`,
      hp,
      maxHp: hp,
      attack,
      path: route,
      evolution: Math.floor((s.wave - 1) / 2),
      rage: 0,
      x: spawn.x,
      y: spawn.y,
      speed: (s.wave >= 6 ? 1.15 : 1) * (route === "shade" ? 1.2 : 1),
      stun: 0,
      boost: 0,
      targetDormId: target.id,
      retargetCd: 6 + Math.floor(nextRand(s) * 6),
      killCd: 12,
      level: s.wave,
    });
    targetNames.push(target.name);
  }
  s.ghosts = ghosts;
  s.highestWave = Math.max(s.highestWave, s.wave);
  pushLog(s, `第 ${s.wave} 关：${count} 只猛鬼来袭（目标：${[...new Set(targetNames)].join("、")}），地面奖励已刷新`);
}

/** 击退本关全部猛鬼：进入下一关，重置所有宿舍局内资源并发放击退奖励。 */
function onWaveCleared(s: MatchState): void {
  if (s.status !== "playing") return;
  s.wave++;
  s.highestWave = Math.max(s.highestWave, s.wave);
  s.ghosts = [];
  s.groundLoot = [];
  for (const dorm of s.dorms) {
    resetDormForLevel(dorm);
    dorm.teamEnergy += 1;
    dorm.abyssShards += 1;
  }
  for (const p of s.players) {
    p.alive = true;
    p.pickupsThisWave = 0;
    p.spectatingDormId = null;
    // 过关重置：解除上床锁定并回到宿舍出生点，下一关重新可自由移动
    respawnPlayer(s, p);
  }
  s.lastDrops = [];
  s.interLeft = INTER_WAVE_TICKS;
  pushLog(s, `击退本关猛鬼！第 ${s.wave} 关开始前，各宿舍局内资源与建筑已重置，所有角色恢复状态`);
  pushLog(s, `击退奖励：每间宿舍团队能量 +1、深渊碎片 +1；第 ${s.wave} 关将在 ${INTER_WAVE_TICKS} 秒后来袭`);
}

function removeDeadGhosts(s: MatchState): void {
  const dead = s.ghosts.filter((g) => g.hp <= 0);
  if (dead.length === 0) return;
  s.ghosts = s.ghosts.filter((g) => g.hp > 0);
  for (const g of dead) pushLog(s, `一只${pathNames[g.path]}猛鬼被击退`);
}

/* ------------------------------------------------------------------ */
/* 猛鬼行动                                                            */
/* ------------------------------------------------------------------ */
/** 猛鬼技能：四条进化路线各有不同的技能与效果，按各自目标宿舍结算。 */
function castSkill(s: MatchState, ghost: GhostState, dorm: DormState): void {
  const layout = dormLayout(dorm.id);
  const cx = Math.round(ghost.x);
  const cy = Math.round(ghost.y);
  if (ghost.path === "brute") {
    ghost.boost = 3;
    pushLog(s, `一只力量猛鬼在 ${dorm.name} 发动【狂怒】：攻击提升 50%，持续 3 秒`);
  } else if (ghost.path === "shade") {
    const path = bfs(s, { x: cx, y: cy }, dorm.id, true);
    for (let i = 0; i < 3; i++) {
      const c = path.shift();
      if (!c) break;
      ghost.x = c.x;
      ghost.y = c.y;
    }
    pushLog(s, `一只诡影猛鬼在 ${dorm.name} 发动【诡影步】：无视屏障闪现 3 格`);
  } else if (ghost.path === "corrosive") {
    let target: Building | undefined;
    let bestD = Infinity;
    for (const b of dorm.buildings) {
      if (b.kind !== "wall" || b.hp <= 0) continue;
      const d = Math.hypot(b.x - ghost.x, b.y - ghost.y);
      if (d < bestD) {
        bestD = d;
        target = b;
      }
    }
    if (target && bestD <= 4) {
      target.hp -= 45;
      pushLog(s, `一只腐蚀猛鬼在 ${dorm.name} 发动【腐蚀喷涌】：屏障受损`);
      if (target.hp <= 0) destroyBuilding(s, dorm, target);
    } else if (cx === layout.door.x && cy === layout.door.y && dorm.doorHp > 0) {
      damageDormDoor(s, dorm, 30);
      pushLog(s, `一只腐蚀猛鬼在 ${dorm.name} 发动【腐蚀喷涌】：房门被侵蚀 30 点`);
    } else if (isDormInterior(layout, cx, cy) && dorm.doorHp <= 0) {
      damageDormBed(s, dorm, 30, ghost);
      pushLog(s, `一只腐蚀猛鬼在 ${dorm.name} 发动【腐蚀喷涌】：床铺被侵蚀 30 点`);
    }
  } else {
    dorm.frozen = 2;
    pushLog(s, `一只寒冰猛鬼在 ${dorm.name} 发动【寒潮】：炮塔被冻结 2 秒`);
  }
}

function updateGhost(s: MatchState, ghost: GhostState): void {
  let target = s.dorms.find((d) => d.id === ghost.targetDormId);
  if (!target || target.status !== "active") {
    retargetGhost(s, ghost, ghost.targetDormId);
    target = s.dorms.find((d) => d.id === ghost.targetDormId);
  }
  if (!target || target.status !== "active") return;

  // 定期随机切换攻击目标宿舍（只会在仍在守夜的宿舍之间切换）
  if (ghost.retargetCd > 0) ghost.retargetCd--;
  if (ghost.retargetCd <= 0) {
    ghost.retargetCd = 8 + Math.floor(nextRand(s) * 8);
    if (activeDorms(s).length > 1 && nextRand(s) < 0.6) {
      retargetGhost(s, ghost, ghost.targetDormId);
      target = s.dorms.find((d) => d.id === ghost.targetDormId);
      if (!target || target.status !== "active") return;
    }
  }

  if (ghost.stun > 0) {
    ghost.stun--;
    return;
  }
  if (ghost.boost > 0) ghost.boost--;

  // 怒气：每秒 +6，满 100 释放对应路线技能
  ghost.rage = Math.min(100, ghost.rage + 6);
  if (ghost.rage >= 100) {
    ghost.rage = 0;
    castSkill(s, ghost, target);
    if (ghost.hp <= 0) return;
    if (target.status !== "active") return;
  }

  const atk = ghost.attack * (ghost.boost > 0 ? 1.5 : 1);
  const cx = Math.round(ghost.x);
  const cy = Math.round(ghost.y);
  const door = dormLayout(target.id).door;
  const onDoor = cx === door.x && cy === door.y;
  // 站在目标宿舍门口且房门完好：每秒撞击房门（腐蚀路线伤害更高）；门破后不再撞门，直接闯入
  if (onDoor && target.doorHp > 0) {
    damageDormDoor(s, target, atk * (ghost.path === "corrosive" ? 1.25 : 1));
    if (target.status !== "active") return;
  }
  // 朝目标宿舍寻路：房门未破时只能走到门口，门被撞破后才前往双人床
  const free = bfs(s, { x: cx, y: cy }, target.id, false);
  const slow = slowFactorAt(s, ghost.x, ghost.y);
  if (free.length > 0) {
    advance(ghost, free[0], ghost.speed * slow);
  } else if (!(onDoor && target.doorHp > 0)) {
    // 无自由路径（门破后被屏障封死等）：撞墙拆墙
    const brk = bfs(s, { x: cx, y: cy }, target.id, true);
    const next = brk[0];
    if (next) {
      const wall = target.buildings.find((b) => b.kind === "wall" && b.x === next.x && b.y === next.y && b.hp > 0);
      if (wall) {
        wall.hp -= atk;
        if (wall.hp <= 0) destroyBuilding(s, target, wall);
      } else {
        advance(ghost, next, ghost.speed * slow);
      }
    }
  }
  // 扑到床边：啃咬床铺，并逐个击倒宿舍里的角色（优先 AI）
  if (target.status === "active" && isAtBed(target, ghost.x, ghost.y)) {
    damageDormBed(s, target, atk * 1.2, ghost);
    if (target.status === "active") killPlayerAtBed(s, ghost, target);
  }
}

/**
 * 猛鬼在床边逐个击倒角色：优先 AI 伙伴（击杀 AI 会强化猛鬼），其次真人。
 * 床铺被摧毁或宿舍全员阵亡时宿舍失守；所有真人阵亡时整局结束。
 */
function killPlayerAtBed(s: MatchState, ghost: GhostState, dorm: DormState): void {
  if (ghost.killCd > 0) ghost.killCd--;
  if (ghost.killCd > 0) return;
  const victims = s.players.filter((p) => p.alive && p.dormId === dorm.id);
  if (victims.length === 0) return;
  const victim = victims.find((p) => p.isAI) ?? victims[0];
  ghost.killCd = 14;
  victim.alive = false;
  if (victim.isAI) {
    buffGhostFromAIKill(s, ghost, victim);
  } else {
    pushLog(s, `${victim.name} 在 ${dorm.name} 被猛鬼击倒，可以切换观战其他宿舍`);
  }
  // 宿舍内所有角色都已阵亡 → 宿舍失守
  if (!s.players.some((p) => p.alive && p.dormId === dorm.id)) {
    failDorm(s, dorm, "all-dead", ghost);
  }
}

/** 提升某只猛鬼的进化路线与成长（测试与扩展接口） */
export function evolveGhost(s: MatchState, ghostId: string, path: GhostPath): void {
  const g = s.ghosts.find((x) => x.id === ghostId);
  if (!g) throw new Error("猛鬼不存在");
  g.path = path;
  g.evolution++;
  g.maxHp = Math.round(g.maxHp * 1.12);
  g.hp = Math.min(g.maxHp, g.hp + Math.round(g.maxHp * 0.12));
  g.attack += path === "brute" ? 8 : path === "corrosive" ? 5 : 3;
  pushLog(s, `猛鬼进化：${pathNames[path]}`);
}

/* ------------------------------------------------------------------ */
/* AI 伙伴（基础行为：建造炮塔 + 拾取地面奖励；后续阶段继续完善）        */
/* ------------------------------------------------------------------ */
function aiAct(s: MatchState, dorm: DormState): void {
  const ais = s.players.filter((p) => p.isAI && p.alive && p.dormId === dorm.id);
  if (ais.length === 0) return;
  // 拾取走廊公共地面奖励（随机挑一件，受每人每关额度限制，不绕过资源校验；奖励计入 AI 所在宿舍）
  if (s.elapsed % 4 === 0) {
    for (const ai of ais) {
      if ((ai.pickupsThisWave ?? 0) >= pickupLimit(s.wave)) continue;
      const remaining = s.groundLoot.filter((l) => !l.claimedBy);
      if (remaining.length === 0) break;
      const loot = remaining[Math.floor(nextRand(s) * remaining.length)];
      pickupLoot(s, ai, loot.id);
    }
  }
  // 定期建造基础炮塔
  if (s.elapsed % 18 === 0 && dorm.buildings.length < MAX_BUILDINGS && dorm.coins >= buildingInfo.turret.cost) {
    const layout = dormLayout(dorm.id);
    const used = new Set(dorm.buildings.map((b) => `${b.x},${b.y}`));
    const slot = layout.slots.find((sl) => !used.has(`${sl.x},${sl.y}`));
    if (slot) {
      buildStructure(s, dorm, "turret", slot.x, slot.y, ais[0].name);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 主循环 tick（房间每秒调用一次；高频位置同步见 syncMovement）          */
/* ------------------------------------------------------------------ */
export function tick(s: MatchState, now: number = Date.now()): void {
  if (s.status !== "playing") return;
  s.elapsed++;

  // 0) 玩家移动积分：按真实经过时间推进（上床/阵亡/失守/无方向不移动）
  syncMovement(s, now);

  // 0.5) 开局选房阶段：30 秒内可自由走进任意宿舍，期间不刷怪、不结算经济
  if (s.pickLeft > 0) {
    s.pickLeft--;
    if (s.pickLeft <= 0) finishDormPick(s);
    return;
  }

  // 1) 各宿舍独立经济 / 维修 / 冻结恢复 / AI 行为
  for (const dorm of s.dorms) {
    if (dorm.status !== "active") continue;
    if (!s.players.some((p) => p.dormId === dorm.id && p.alive)) continue;
    const income =
      3 * dorm.bedLevel +
      dorm.buildings.filter((b) => b.kind === "generator").reduce((n, b) => n + b.level * 2, 0);
    dorm.coins += income;
    if (dorm.doorHp > 0) {
      const repair = dorm.buildings.filter((b) => b.kind === "repair").reduce((n, b) => n + b.level * 2, 0);
      dorm.doorHp = Math.min(dorm.doorMaxHp, dorm.doorHp + repair);
    }
    if (dorm.frozen > 0) dorm.frozen--;
    aiAct(s, dorm);
  }

  if (s.interLeft > 0) {
    s.interLeft--;
    if (s.interLeft <= 0) spawnWave(s);
    return;
  }
  if (s.ghosts.length === 0) return;

  // 2) 炮塔齐射（被寒潮冻结的宿舍炮塔不工作）
  for (const ghost of s.ghosts) {
    if (ghost.hp <= 0) continue;
    let dmg = 0;
    for (const dorm of s.dorms) {
      if (dorm.status !== "active" || dorm.frozen > 0) continue;
      for (const b of dorm.buildings) {
        if (b.kind === "turret" && Math.hypot(b.x - ghost.x, b.y - ghost.y) <= TURRET_RANGE) {
          dmg += b.level * 12;
        }
      }
    }
    if (dmg > 0) ghost.hp = Math.max(0, ghost.hp - dmg);
  }

  // 3) 猛鬼行动
  for (const ghost of [...s.ghosts]) {
    if (ghost.hp <= 0) continue;
    updateGhost(s, ghost);
    if (s.status !== "playing") break;
  }

  // 4) 移除被击退的猛鬼
  removeDeadGhosts(s);

  // 5) 兜底检查床铺耐久归零的宿舍（房门归零仅表示门被撞破，猛鬼可闯入，不等于宿舍失守）
  for (const dorm of s.dorms) {
    if (dorm.status !== "active") continue;
    if (dorm.doorHp < 0) dorm.doorHp = 0;
    if (dorm.bedHp <= 0) {
      dorm.bedHp = 0;
      failDorm(s, dorm, "bed");
    }
  }
  checkMatchEnd(s);
  if (s.status !== "playing") return;

  // 6) 所有猛鬼被击退 → 进入下一关（只触发一次）
  if (s.ghosts.length === 0) onWaveCleared(s);
}

/* ------------------------------------------------------------------ */
/* 盲盒                                                                */
/* ------------------------------------------------------------------ */
export function rollRarity(s: MatchState, box: BoxKind): number {
  const w = [...boxInfo[box].weights];
  let idx = 4;
  if (s.pity.legendary >= 29) {
    idx = 4;
  } else if (s.pity.epic >= 9) {
    idx = nextRand(s) < w[4] / (w[3] + w[4]) ? 4 : 3;
  } else {
    const total = w.reduce((a, b) => a + b, 0);
    let n = nextRand(s) * total;
    idx = 4;
    for (let i = 0; i < 4; i++) {
      n -= w[i];
      if (n < 0) {
        idx = i;
        break;
      }
    }
  }
  return idx;
}

export function drawLoot(box: BoxKind, s: MatchState): Loot {
  const idx = rollRarity(s, box);
  const rarity = RARITIES[idx];
  const pool = LOOT_POOL.filter((p) => p.rarity === rarity && p.boxes.includes(box));
  const prize = pool[Math.floor(nextRand(s) * pool.length)] ?? LOOT_POOL.filter((p) => p.rarity === rarity)[0];
  s.pity.epic = idx >= 3 ? 0 : s.pity.epic + 1;
  s.pity.legendary = idx === 4 ? 0 : s.pity.legendary + 1;
  return {
    ...prize,
    baseId: prize.id,
    id: `${prize.id}-${Math.floor(nextRand(s) * 1679616).toString(36)}`,
  };
}

/** 发放奖励：入图鉴、自动结算到所在宿舍、重复转化金币、可用道具进宿舍共享背包 */
function grant(s: MatchState, dorm: DormState, prize: Loot): void {
  const owned = s.collection[prize.baseId] ?? 0;
  s.collection[prize.baseId] = owned + 1;
  if (prize.kind === "resource") {
    if (prize.baseId === "coin-cache") dorm.coins += prize.value;
    if (prize.baseId === "tech-chip") dorm.tech += prize.value;
    if (prize.baseId === "dream-core") {
      dorm.coins += prize.value;
      dorm.tech += 5;
    }
    pushLog(s, `盲盒开出：${rarityNames[prize.rarity]} · ${prize.name}（${dorm.name} 即时生效）`);
  } else if (prize.kind === "ghost") {
    for (const g of s.ghosts) {
      g.attack += prize.value;
      g.maxHp += prize.value * 8;
      g.hp = Math.min(g.maxHp, g.hp + prize.value * 8);
    }
    pushLog(s, `深渊低语：${prize.name}强化了当前猛鬼！`);
  } else if (prize.kind === "decor") {
    pushLog(s, `盲盒开出：${rarityNames[prize.rarity]} · ${prize.name}（已入图鉴）`);
    prize.dupCoins = owned > 0 ? dupeCoins[prize.rarity] : undefined;
    if (owned > 0) {
      dorm.coins += dupeCoins[prize.rarity];
      pushLog(s, `重复装饰转化为 ${dupeCoins[prize.rarity]} 金币`);
    }
  } else {
    if (owned > 0) {
      dorm.coins += dupeCoins[prize.rarity];
      prize.dupCoins = dupeCoins[prize.rarity];
      pushLog(s, `重复道具「${prize.name}」转化为 ${dupeCoins[prize.rarity]} 金币`);
    } else {
      dorm.inventory.push(prize);
      pushLog(s, `盲盒开出：${rarityNames[prize.rarity]} · ${prize.name}（已放入 ${dorm.name} 共享背包）`);
    }
  }
  s.lastDrops.push(prize);
}

/* ------------------------------------------------------------------ */
/* 建造 / 宿舍分配                                                     */
/* ------------------------------------------------------------------ */
/** 服务端权威建造：必须显式指定本宿舍建筑位，校验位置、占用、上限与金币。 */
export function buildStructure(
  s: MatchState,
  dorm: DormState,
  kind: BuildingKind,
  x: number,
  y: number,
  actorName?: string,
): Building {
  if (dorm.status !== "active") throw new Error("本宿舍已失守");
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error("请先选择地图上的空建筑位");
  }
  const layout = dormLayout(dorm.id);
  if (!layout.slots.some((sl) => sl.x === x && sl.y === y)) throw new Error("该位置不能建造");
  if (dorm.buildings.some((b) => b.x === x && b.y === y)) throw new Error("该位置已有建筑");
  if (dorm.buildings.length >= MAX_BUILDINGS) throw new Error("建筑位已满");
  if (dorm.coins < buildingInfo[kind].cost) throw new Error("金币不足");
  dorm.coins -= buildingInfo[kind].cost;
  const maxHp = buildingBaseHp(kind);
  const building: Building = {
    id: `${kind}-${dorm.id}-${Math.floor(nextRand(s) * 1679616).toString(36)}`,
    kind,
    level: 1,
    x,
    y,
    hp: maxHp,
    maxHp,
  };
  dorm.buildings.push(building);
  pushLog(s, `${actorName ? `${actorName} 在 ` : ""}${dorm.name} 建造了${buildingInfo[kind].name}`);
  return building;
}

/**
 * 未入住宿舍的真人自动分房：优先与其他真人同宿舍，其次选人数最少的宿舍。
 * 游戏中新加入的真人会从走廊出生，再自行走进宿舍。
 */
export function autoAssignDorm(s: MatchState, p: PlayerState): void {
  const count = (dormId: string) => s.players.filter((x) => x.dormId === dormId && x.id !== p.id).length;
  const candidates = s.dorms.filter((d) => count(d.id) < DORM_CAPACITY);
  if (candidates.length === 0) return;
  const humanDorm = candidates.find((d) => s.players.some((x) => !x.isAI && x.dormId === d.id));
  const target = humanDorm ?? [...candidates].sort((a, b) => count(a.id) - count(b.id))[0];
  p.dormId = target.id;
  if (s.status === "playing") {
    const valid =
      typeof p.x === "number" &&
      typeof p.y === "number" &&
      playerCanStandAt(p, Math.floor(p.x), Math.floor(p.y));
    if (!valid) spawnPlayerInCorridor(s, p);
  }
}

/** AI 选宿舍：优先陪伴落单的真人，其次分散到空宿舍，绝不占满所有可选宿舍。 */
function assignDormToAI(s: MatchState, ai: PlayerState): void {
  const count = (dormId: string) => s.players.filter((p) => p.dormId === dormId).length;
  const candidates = s.dorms.filter((d) => count(d.id) < DORM_CAPACITY);
  if (candidates.length === 0) {
    ai.dormId = null;
    return;
  }
  const score = (d: DormState) => {
    const c = count(d.id);
    const loneHuman = c === 1 && s.players.some((p) => !p.isAI && p.dormId === d.id);
    if (loneHuman) return 0;
    if (c === 0) return 1;
    return 2;
  };
  const best = Math.min(...candidates.map(score));
  const pool = candidates.filter((d) => score(d) === best);
  ai.dormId = pool[Math.floor(nextRand(s) * pool.length)].id;
}

/**
 * 选房倒计时结束：未入住的真人自动分配（优先同住）、AI 补位入住并保持容量 ≤2；
 * 随后刷新走廊公共奖励并生成第 1 关猛鬼。真人位置不变（在走廊的玩家需自己走进宿舍）。
 */
export function finishDormPick(s: MatchState): void {
  if (s.status !== "playing") return;
  s.pickLeft = 0;
  // 已有猛鬼/奖励说明选房阶段已经结算过，避免重复触发
  if (s.ghosts.length > 0 || s.groundLoot.length > 0) return;
  const humans = s.players.filter((p) => !p.isAI);
  for (const h of humans) {
    if (h.dormId && s.dorms.some((d) => d.id === h.dormId)) continue;
    h.dormId = null;
    const other = humans.find((o) => o.id !== h.id && o.dormId);
    if (other && s.players.filter((x) => x.dormId === other.dormId && !x.isAI).length < DORM_CAPACITY) {
      h.dormId = other.dormId;
      continue;
    }
    const target = [...s.dorms].sort((a, b) => {
      const ca = s.players.filter((x) => x.dormId === a.id && !x.isAI).length;
      const cb = s.players.filter((x) => x.dormId === b.id && !x.isAI).length;
      return ca - cb;
    })[0];
    h.dormId = target.id;
  }
  // 超出容量的 AI 先让位（真人优先），再统一补位
  for (const d of s.dorms) {
    const occ = s.players.filter((p) => p.dormId === d.id);
    if (occ.length > DORM_CAPACITY) {
      for (const ai of occ.filter((p) => p.isAI).slice(0, occ.length - DORM_CAPACITY)) {
        ai.dormId = null;
        ai.aiTargetDormId = null;
      }
    }
  }
  for (const ai of s.players.filter((p) => p.isAI)) {
    if (!ai.dormId) {
      assignDormToAI(s, ai);
      if (ai.dormId) {
        const cells = dormFreeCells(ai.dormId);
        const taken = new Set(
          s.players
            .filter((o) => o.id !== ai.id && o.dormId === ai.dormId)
            .map((o) => `${Math.floor(o.x ?? -1)},${Math.floor(o.y ?? -1)}`),
        );
        const cell = cells.find((c) => !taken.has(`${c.x},${c.y}`)) ?? cells[0];
        placePlayerAtCell(ai, cell.x, cell.y);
      }
    }
    ai.aiTargetDormId = null;
  }
  spawnWave(s);
  pushLog(s, "选房时间结束，宿舍已锁定！");
}

function startMatch(s: MatchState): void {
  // 1) 大厅不再选房：真人统一从走廊出生，开局 30 秒内走进想住的宿舍
  for (const h of s.players.filter((p) => !p.isAI)) {
    h.dormId = null;
    h.aiTargetDormId = null;
  }
  // 2) 四名 AI 伙伴也从走廊出生，各自走向预先分配的目标宿舍（尽量分散）
  const pool = [...s.dorms];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand(s) * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  for (let i = 0; i < AI_NAMES.length; i++) {
    const ai: PlayerState = {
      id: `ai-${i + 1}`,
      name: AI_NAMES[i],
      ready: true,
      alive: true,
      connected: false,
      isAI: true,
      dormId: null,
      aiTargetDormId: pool[i % pool.length]?.id ?? null,
      pickupsThisWave: 0,
      spectatingDormId: null,
    };
    s.players.push(ai);
  }
  // 3) 重置全部宿舍并进入 30 秒选房阶段（期间不刷怪）
  s.status = "playing";
  s.endReason = null;
  s.wave = 1;
  s.highestWave = 1;
  s.elapsed = 0;
  s.interLeft = 0;
  s.pickLeft = DORM_PICK_SECONDS;
  s.ghosts = [];
  s.groundLoot = [];
  for (const dorm of s.dorms) resetDormForLevel(dorm);
  for (const p of s.players) {
    p.alive = true;
    p.pickupsThisWave = 0;
    p.spectatingDormId = null;
    spawnPlayerInCorridor(s, p);
  }
  pushLog(s, `守夜开始！${DORM_PICK_SECONDS} 秒内走进想住的宿舍（四名 AI 伙伴也从走廊出发）`);
}

function resetMatch(s: MatchState): void {
  const humans = s.players
    .filter((p) => !p.isAI)
    .map((p) => ({
      ...p,
      ready: false,
      alive: true,
      dormId: null,
      pickupsThisWave: 0,
      spectatingDormId: null,
      x: 0,
      y: 0,
      inBed: false,
      moveDx: 0,
      moveDy: 0,
      moveAt: Date.now(),
    }));
  const keep = { collection: s.collection, pity: s.pity, rngState: s.rngState, boxesOpened: s.boxesOpened };
  const fresh = createMatch(s.roomId);
  Object.assign(s, fresh, keep, { players: humans });
  s.log.unshift("宿舍已重置，请准备后开始守夜（开局 30 秒内走进想住的宿舍）");
}

/* ------------------------------------------------------------------ */
/* 动作处理（服务端权威校验）                                          */
/* ------------------------------------------------------------------ */
function requirePlayer(s: MatchState, id: string): PlayerState {
  const p = s.players.find((x) => x.id === id);
  if (!p) throw new Error("玩家不在房间");
  return p;
}

export function applyAction(s: MatchState, id: string, a: ClientAction): void {
  const p = requirePlayer(s, id);
  if (p.isAI) throw new Error("AI 不能执行玩家操作");

  if (a.type === "ready") {
    if (s.status !== "lobby") throw new Error("游戏已开始，无法切换准备");
    p.ready = !p.ready;
    return;
  }
  if (a.type === "start") {
    if (s.status !== "lobby") throw new Error("游戏已开始");
    const humans = s.players.filter((x) => !x.isAI);
    if (humans.length !== 2) throw new Error("需要两位真人玩家");
    if (!humans.every((x) => x.ready)) throw new Error("等待双方都准备好");
    startMatch(s);
    return;
  }
  if (a.type === "restart") {
    const humans = s.players.filter((x) => !x.isAI);
    if (humans.length !== 2) throw new Error("需要两位真人玩家");
    if (s.status !== "ended") throw new Error("本局尚未结束");
    resetMatch(s);
    return;
  }
  if (a.type === "spectate") {
    if (a.dormId !== null && !s.dorms.some((d) => d.id === a.dormId)) throw new Error("宿舍不存在");
    if (p.alive && s.status === "playing") throw new Error("尚未阵亡，无法观战");
    p.spectatingDormId = a.dormId;
    return;
  }

  if (s.status !== "playing") throw new Error("当前不在游戏中");
  if (!p.alive) throw new Error("你已阵亡，只能观战");
  // 先把上一段移动按真实时间结算到当前时刻，再做距离/位置相关校验
  if (typeof p.x !== "number" || typeof p.y !== "number") respawnPlayer(s, p);
  integratePlayer(s, p, Date.now());
  updateDormClaim(s, p);
  // 移动不要求已入住宿舍：开局选房阶段所有角色都在走廊，走进宿舍后才算入住
  if (a.type === "move") {
    if (p.inBed) throw new Error("已上床，本关内不能再移动");
    let dx = Number(a.dx);
    let dy = Number(a.dy);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      dx = 0;
      dy = 0;
    }
    // 服务端限幅：每轴 [-1,1]，总长 ≤1（斜向不超速），极小输入视为停止
    dx = clamp(dx, -1, 1);
    dy = clamp(dy, -1, 1);
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    if (Math.hypot(dx, dy) < 0.05) {
      dx = 0;
      dy = 0;
    }
    p.moveDx = dx;
    p.moveDy = dy;
    p.moveAt = Date.now();
    return;
  }
  const dorm = dormOfPlayer(s, p);
  if (!dorm) throw new Error("尚未进入宿舍");
  if (dorm.status !== "active") throw new Error("本宿舍已失守，只能观战");

  switch (a.type) {
    case "bed": {
      if (p.inBed) throw new Error("你已经在床上了");
      const px = p.x as number;
      const py = p.y as number;
      const nearest = nearestBedDistance(dorm.id, px, py);
      if (nearest.distance > BED_REACH) throw new Error("请先走到床边再上床");
      p.inBed = true;
      p.x = nearest.cell.x + 0.5;
      p.y = nearest.cell.y + 0.5;
      p.moveDx = 0;
      p.moveDy = 0;
      p.moveAt = Date.now();
      pushLog(s, `${p.name} 上床了（本关内不可自由移动，仍可用界面建造/升级/使用道具）`);
      break;
    }
    case "pickup-loot": {
      pickupLoot(s, p, a.lootId);
      break;
    }
    case "upgrade-door": {
      if (dorm.doorHp <= 0) throw new Error("房门已被撞破，无法升级");
      const cost = doorUpgradeCost(dorm.doorLevel);
      if (dorm.coins < cost) throw new Error("金币不足");
      dorm.coins -= cost;
      dorm.doorLevel++;
      dorm.doorMaxHp += DOOR_UPGRADE_HP;
      // 每次升级回满房门耐久
      dorm.doorHp = dorm.doorMaxHp;
      pushLog(s, `${dorm.name} 房门升级到 Lv${dorm.doorLevel}（耐久上限 +${DOOR_UPGRADE_HP}，耐久回满）`);
      break;
    }
    case "upgrade-bed": {
      const cost = bedUpgradeCost(dorm.bedLevel);
      if (dorm.coins < cost) throw new Error("金币不足");
      dorm.coins -= cost;
      dorm.bedLevel++;
      dorm.bedMaxHp += BED_UPGRADE_HP;
      dorm.bedHp = Math.min(dorm.bedMaxHp, dorm.bedHp + BED_UPGRADE_HP);
      pushLog(s, `${dorm.name} 双人床升级到 ${dorm.bedLevel} 级`);
      break;
    }
    case "upgrade-building": {
      const building = dorm.buildings.find((b) => b.x === a.x && b.y === a.y);
      if (!building) throw new Error("这里没有建筑");
      if (building.level >= MAX_BUILDING_LEVEL) throw new Error("建筑已达到最高等级");
      const cost = buildingUpgradeCost(building.kind, building.level);
      if (dorm.coins < cost) throw new Error("金币不足");
      const hpIncrease = buildingBaseHp(building.kind);
      dorm.coins -= cost;
      building.level++;
      building.maxHp += hpIncrease;
      building.hp = Math.min(building.maxHp, building.hp + hpIncrease);
      pushLog(s, `${dorm.name} 的${buildingInfo[building.kind].name}升级到 Lv${building.level}`);
      break;
    }
    case "build": {
      buildStructure(s, dorm, a.kind, a.x, a.y, p.name);
      break;
    }
    case "sell": {
      const b = dorm.buildings.find((x) => x.x === a.x && x.y === a.y);
      if (!b) throw new Error("这里没有建筑");
      dorm.coins += Math.floor(buildingInfo[b.kind].cost * 0.5);
      dorm.buildings = dorm.buildings.filter((x) => x.id !== b.id);
      pushLog(s, `拆除了 ${dorm.name} 的${buildingInfo[b.kind].name}，返还一半造价`);
      break;
    }
    case "open-box": {
      const info = boxInfo[a.box];
      if (dorm.coins < info.coins || dorm.tech < info.tech || dorm.teamEnergy < info.energy || dorm.abyssShards < info.shards) {
        throw new Error("资源不足");
      }
      dorm.coins -= info.coins;
      dorm.tech -= info.tech;
      dorm.teamEnergy -= info.energy;
      dorm.abyssShards -= info.shards;
      s.boxesOpened++;
      s.lastDrops = [];
      const times = a.box === "team" ? 2 : 1;
      for (let i = 0; i < times; i++) grant(s, dorm, drawLoot(a.box, s));
      s.dropSeq++;
      break;
    }
    case "use-item": {
      const i = dorm.inventory.findIndex((x) => x.id === a.itemId);
      if (i < 0) throw new Error("道具不存在");
      const x = dorm.inventory[i];
      const targets = ghostsTargeting(s, dorm.id);
      // 先校验使用条件，再消耗道具；无目标时不能吞掉玩家的道具。
      if ((x.baseId === "frost-bomb" || x.baseId === "pulse") && targets.length === 0) {
        throw new Error("当前没有猛鬼袭击本宿舍");
      }
      if (x.baseId === "repair-kit" && dorm.doorHp <= 0) {
        throw new Error("房门已被撞破，本关无法修复");
      }
      dorm.inventory.splice(i, 1);
      if (x.baseId === "repair-kit") {
        dorm.doorHp = Math.min(dorm.doorMaxHp, dorm.doorHp + x.value);
        pushLog(s, `${dorm.name} 使用维修包，房门修复 ${x.value} 点`);
      } else if (x.baseId === "frost-bomb") {
        for (const g of targets) g.stun += x.value;
        pushLog(s, `${dorm.name} 的冰冻炸弹命中，${targets.length} 只猛鬼被冻结 ${x.value} 秒`);
      } else if (x.baseId === "pulse") {
        for (const g of targets) g.hp = Math.max(0, g.hp - x.value);
        pushLog(s, `${dorm.name} 的电磁脉冲对 ${targets.length} 只猛鬼造成 ${x.value} 点伤害`);
        removeDeadGhosts(s);
        if (s.ghosts.length === 0 && s.status === "playing") onWaveCleared(s);
      } else {
        throw new Error("该道具无法在此使用");
      }
      break;
    }
    default:
      throw new Error("未知操作");
  }
}
