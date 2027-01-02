import {
  BED_REACH,
  CORRIDOR_LOOT_MAX_Y,
  CORRIDOR_LOOT_MIN_Y,
  CORRIDOR_MAX_X,
  CORRIDOR_MIN_X,
  CORRIDOR_PLAYER_SPAWNS,
  DORM_BASE_BED_HP,
  DORM_BASE_COINS,
  DORM_BASE_DOOR_HP,
  DORM_PICK_SECONDS,
  DOOR_ATTACK_RANGE,
  DOOR_UPGRADE_HP,
  DORM_CAPACITY,
  DORM_LAYOUTS,
  FROST_RANGE,
  GHOST_HEAL_COOLDOWN,
  GHOST_HEAL_RATE,
  GHOST_RETREAT_RATIO,
  GHOST_RETREAT_SPEED_MULT,
  GHOST_SPAWNS,
  GHOST_SUMMON_GLOBAL_CAP,
  GRID_COLS,
  GRID_ROWS,
  LOOT_POOL,
  MAX_BUILDINGS,
  MAX_BUILDING_LEVEL,
  PICKUP_RANGE,
  PLAYER_SPEED,
  bedIncomePerSecond,
  bedUpgradeCost,
  buildingInfo,
  buildingMaxHp,
  buildingStats,
  buildingTechCost,
  buildingUpgradeCost,
  boxInfo,
  doorBuffText,
  doorDefenseMult,
  doorUpgradeCost,
  DEFAULT_MAP,
  dormFreeCells,
  dormLayout,
  dupeCoins,
  generateExtraRooms,
  mapView,
  sanitizeExtraRooms,
  ghostCanClone,
  ghostGrowInterval,
  ghostGrowthGain,
  ghostImpCount,
  ghostKillBounty,
  ghostSummonCap,
  ghostSummonInterval,
  isCorridorCell,
  isDormInterior,
  lootQualityWeights,
  pickupLimit,
  type Cell,
  type DormLayout,
  type MapView,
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

import { DUO_LAYOUT, DUO_MAP, DUO_WAVES } from "../src/game/duo";
import { newTeam } from "./game/duo-team";
import { actDuo, continueEndless, tickDuo, vacateDuo } from "./game/duo";
import { advanceExplore } from "./game/duo-explore";
import { advanceHall, beginNight } from "./game/duo-night";
import { seatDuo } from "./game/duo-economy";
import { MAX_LOG, nextRand, pushLog } from "./game/shared";
export { nextRand, pushLog };

/** 猛鬼基础移速（格/秒）：64×48 大地图上保证 10~30 秒内能走到目标宿舍门外撞门点 */
const GHOST_BASE_SPEED = 1.8;

const RARITIES: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];
const SEED = 20261215;
const AI_NAMES = ["小筑", "阿盾", "喵喵", "团团"];

/* ------------------------------------------------------------------ */
/* 可控随机数（mulberry32）：随机源保存在对局状态里，可注入可复现        */
/* ------------------------------------------------------------------ */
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
    lightning: 0,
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
    bedPlaced: false,
    buildings: [],
    inventory: [],
  };
}

/** 默认参数保留旧存档、旧模拟器和迁移入口的六宿舍语义。新房显式选择 duo。 */
export function createMatch(roomId: string, rules: "classic" | "duo" = "classic"): MatchState {
  const duo = rules === "duo";
  return {
    ...(duo ? { duo: { team: newTeam(), endless: false, waveStartedAt: 0, vacancies: [] } } : {}),
    roomId,
    status: "lobby",
    endReason: null,
    wave: 1,
    highestWave: 1,
    elapsed: 0,
    interLeft: 0,
    pickLeft: 0,
    dorms: duo
      ? [{ ...createDorm(DUO_LAYOUT), coins: 0, bedHp: 400, bedMaxHp: 400, bedPlaced: true }]
      : DORM_LAYOUTS.map(createDorm),
    extraRooms: [],
    bank: { teamEnergy: 0, abyssShards: 0 },
    groundLoot: [],
    ghosts: [],
    players: [],
    collection: {},
    pity: { epic: 0, legendary: 0 },
    rngState: SEED,
    dropSeq: 0,
    lastDrops: [],
    boxesOpened: 0,
    log: [duo ? "双人宿舍已就绪，等待搭档加入。" : "六间宿舍已生成，等待搭档加入。"],
  };
}

/** 兼容旧调用名 */
export function createGame(roomId: string): MatchState {
  return createMatch(roomId);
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

/** 本关地图：六间固定宿舍 + 本关随机生成的扩建房间（不可变、可缓存共享） */
export function mapOf(s: MatchState): MapView {
  return s.duo ? DUO_MAP : mapView(s.extraRooms);
}

/** 本关地图里某间房的布局 */
export function layoutOf(s: MatchState, dormId: string): DormLayout {
  return mapOf(s).layout(dormId);
}

/** 宿舍是否已有床：铺过床，或已经有角色入住（测试/旧存档直接写 dormId 时也视为有床） */
export function hasBed(s: MatchState, dorm: DormState): boolean {
  return Boolean(dorm.bedPlaced) || s.players.some((p) => p.dormId === dorm.id);
}

/** 有人走进房间后才铺床：铺床时把站在床位上的角色挪到床边，避免卡进床里 */
export function placeBed(s: MatchState, dorm: DormState, by?: PlayerState): void {
  if (dorm.bedPlaced) return;
  dorm.bedPlaced = true;
  const layout = layoutOf(s, dorm.id);
  for (const o of s.players) {
    if (!o.alive || o.inBed || typeof o.x !== "number" || typeof o.y !== "number") continue;
    const cx = Math.floor(o.x);
    const cy = Math.floor(o.y);
    if (layout.bed.some((b) => b.x === cx && b.y === cy)) {
      o.x = layout.bedApproach.x + 0.5;
      o.y = layout.bedApproach.y + 0.5;
      o.moveTarget = null;
    }
  }
  if (by && !by.isAI) pushLog(s, `${by.name} 走进 ${dorm.name}，床铺已经铺好`);
}

/** 准备阶段结束：有人入住的房间确认有床，没人住的房间把床收回（空房间不会被猛鬼当作目标） */
function settleBeds(s: MatchState): void {
  for (const dorm of s.dorms) {
    const occupied = s.players.some((p) => p.dormId === dorm.id);
    if (occupied) dorm.bedPlaced = true;
    else dorm.bedPlaced = false;
  }
}

/** 把跨关累计的团队能量 / 深渊碎片同步到所有宿舍 */
function syncBank(s: MatchState): void {
  const bank = s.bank ?? { teamEnergy: 0, abyssShards: 0 };
  s.bank = bank;
  for (const dorm of s.dorms) {
    dorm.teamEnergy = bank.teamEnergy;
    dorm.abyssShards = bank.abyssShards;
  }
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
export function playerCanStandAt(
  p: PlayerState,
  cx: number,
  cy: number,
  allowAnyDorm = false,
  s?: MatchState,
): boolean {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
  if (cx < 0 || cy < 0 || cx >= GRID_COLS || cy >= GRID_ROWS) return false;
  const view = s ? mapOf(s) : DEFAULT_MAP;
  if (!view.isWalkable(cx, cy)) return false;
  const layout = view.dormAt(cx, cy);
  if (view.isBedSpot(cx, cy) && layout) {
    // 床铺格不可站立；还没铺床的空房间里，床位只是普通地板
    const dorm = s?.dorms.find((d) => d.id === layout.id);
    if (!s || !dorm || hasBed(s, dorm)) return false;
  }
  if (layout && !allowAnyDorm && p.dormId && layout.id !== p.dormId) return false;
  return true;
}

/** 把玩家放到指定格中心（出生点/测试用，不校验可达性） */
export function placePlayerAtCell(p: PlayerState, cx: number, cy: number): void {
  p.x = cx + 0.5;
  p.y = cy + 0.5;
  p.moveDx = 0;
  p.moveDy = 0;
  p.moveTarget = null;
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
    const cells = mapOf(s).find(p.dormId)?.slots ?? [];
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
  p.moveTarget = null;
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
  p.moveTarget = null;
  p.moveAt = Date.now();
}

/** 旧存档/缺失字段补齐：保证每名玩家都有合法坐标与上床状态 */
function ensurePlayerMovement(p: PlayerState): void {
  if (typeof p.inBed !== "boolean") p.inBed = false;
  if (typeof p.moveDx !== "number" || !Number.isFinite(p.moveDx)) p.moveDx = 0;
  if (typeof p.moveDy !== "number" || !Number.isFinite(p.moveDy)) p.moveDy = 0;
  if (typeof p.moveAt !== "number" || !Number.isFinite(p.moveAt)) p.moveAt = Date.now();
  const mt = p.moveTarget as unknown;
  if (
    !mt ||
    typeof mt !== "object" ||
    !Number.isFinite((mt as Cell).x) ||
    !Number.isFinite((mt as Cell).y) ||
    (mt as Cell).x < 0 ||
    (mt as Cell).y < 0 ||
    (mt as Cell).x >= GRID_COLS ||
    (mt as Cell).y >= GRID_ROWS
  ) {
    p.moveTarget = null;
  } else {
    p.moveTarget = { x: Math.floor((mt as Cell).x), y: Math.floor((mt as Cell).y) };
  }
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
    let cells: Cell[] = [];
    try {
      cells = p.dormId ? dormFreeCells(p.dormId) : [];
    } catch {
      cells = [];
    }
    const cell = cells.length > 0 ? cells[0] : CORRIDOR_PLAYER_SPAWNS[0];
    p.x = cell.x + 0.5;
    p.y = cell.y + 0.5;
  }
  if (p.inBed) {
    p.moveDx = 0;
    p.moveDy = 0;
    p.moveTarget = null;
  }
}

/**
 * 玩家寻路（4 邻域 BFS）：只在玩家可站立的格子上搜索（走廊 / 房门 / 允许进入的宿舍内部，床铺与围墙不可走），
 * 返回从起点到所有可达格的距离与父指针，用于点击移动寻路与 AI 走向床边。
 */
function playerReach(
  s: MatchState,
  p: PlayerState,
  fromX: number,
  fromY: number,
  allowAnyDorm: boolean,
  goalKey?: string,
): { dist: Map<string, number>; prev: Map<string, string> } {
  const startKey = `${fromX},${fromY}`;
  const dist = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, string>();
  const queue: Cell[] = [{ x: fromX, y: fromY }];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    const ck = `${cur.x},${cur.y}`;
    if (ck === goalKey) break;
    const cd = dist.get(ck)!;
    const neighbors: [number, number][] = [
      [cur.x + 1, cur.y],
      [cur.x - 1, cur.y],
      [cur.x, cur.y + 1],
      [cur.x, cur.y - 1],
    ];
    for (const [nx, ny] of neighbors) {
      const nk = `${nx},${ny}`;
      if (dist.has(nk)) continue;
      if (!playerCanStandAt(p, nx, ny, allowAnyDorm, s)) continue;
      dist.set(nk, cd + 1);
      prev.set(nk, ck);
      queue.push({ x: nx, y: ny });
    }
  }
  return { dist, prev };
}

/** 根据 BFS 父指针还原从 startKey 到 goalKey 的格子路径（不含起点，含终点） */
function buildCellPath(startKey: string, goalKey: string, prev: Map<string, string>): Cell[] {
  const path: Cell[] = [];
  let cursor: string | undefined = goalKey;
  while (cursor && cursor !== startKey) {
    const [x, y] = cursor.split(",").map(Number);
    path.unshift({ x, y });
    cursor = prev.get(cursor);
  }
  return path;
}

/** 沿格子路径前进：依次走向每个格中心，最多消耗 remaining 格距离 */
function followCellPath(
  x: number,
  y: number,
  path: Cell[],
  remaining: number,
): { x: number; y: number; done: boolean } {
  let cx = x;
  let cy = y;
  let i = 0;
  while (remaining > 1e-6 && i < path.length) {
    const tx = path[i].x + 0.5;
    const ty = path[i].y + 0.5;
    const dx = tx - cx;
    const dy = ty - cy;
    const d = Math.hypot(dx, dy);
    if (d <= remaining) {
      cx = tx;
      cy = ty;
      remaining -= d;
      i++;
    } else {
      cx += (dx / d) * remaining;
      cy += (dy / d) * remaining;
      remaining = 0;
    }
  }
  return { x: cx, y: cy, done: i >= path.length };
}

/**
 * 把玩家按当前输入推进 dt 秒：
 * - 方向输入（键盘 WASD/方向键）：速度上限 PLAYER_SPEED 格/秒，斜向归一化，分轴步进（撞墙时可沿另一轴滑动）
 * - 点击移动（moveTarget）：服务端 BFS 沿可站立格寻路，按 PLAYER_SPEED 沿路径走到目标格中心
 * 单次最多结算 2 秒，客户端无法直接指定坐标。
 */
export function advancePlayer(s: MatchState, p: PlayerState, dtSec: number): boolean {
  if (!p.alive || p.inBed || dtSec <= 0) return false;
  const dx = p.moveDx ?? 0;
  const dy = p.moveDy ?? 0;
  const x0 = typeof p.x === "number" ? p.x : 0;
  const y0 = typeof p.y === "number" ? p.y : 0;
  // 选房阶段或尚未入住宿舍时，可以走进任意宿舍；入住且选房结束后只能进自己宿舍
  const allowAnyDorm = s.pickLeft > 0 || !p.dormId;
  if (dx !== 0 || dy !== 0) {
    p.moveTarget = null;
    const len = Math.hypot(dx, dy);
    // 方向向量长度限制为 ≤1（斜向不超速）
    const ndx = dx / Math.max(1, len);
    const ndy = dy / Math.max(1, len);
    let remaining = PLAYER_SPEED * Math.min(dtSec, 2);
    let x = x0;
    let y = y0;
    const STEP = 0.1;
    while (remaining > 1e-6) {
      const step = Math.min(STEP, remaining);
      remaining -= step;
      const nx = x + ndx * step;
      if (playerCanStandAt(p, Math.floor(nx), Math.floor(y), allowAnyDorm, s)) x = nx;
      const ny = y + ndy * step;
      if (playerCanStandAt(p, Math.floor(x), Math.floor(ny), allowAnyDorm, s)) y = ny;
    }
    p.x = x;
    p.y = y;
    return Math.abs(x - x0) > 1e-9 || Math.abs(y - y0) > 1e-9;
  }
  if (!p.moveTarget) return false;
  const tx = Math.floor(p.moveTarget.x);
  const ty = Math.floor(p.moveTarget.y);
  const fx = Math.floor(x0);
  const fy = Math.floor(y0);
  const maxMove = PLAYER_SPEED * Math.min(dtSec, 2);
  if (fx === tx && fy === ty) {
    // 已经踏入目标格但还差最后一点到格中心：继续走到格中心再停下
    const cx = tx + 0.5;
    const cy = ty + 0.5;
    const dx = cx - x0;
    const dy = cy - y0;
    const d = Math.hypot(dx, dy);
    if (d <= maxMove) {
      p.x = cx;
      p.y = cy;
      p.moveTarget = null;
    } else {
      p.x = x0 + (dx / d) * maxMove;
      p.y = y0 + (dy / d) * maxMove;
    }
    return Math.abs(p.x - x0) > 1e-9 || Math.abs(p.y - y0) > 1e-9;
  }
  const goalKey = `${tx},${ty}`;
  const { dist, prev } = playerReach(s, p, fx, fy, allowAnyDorm, goalKey);
  if (!dist.has(goalKey)) {
    // 目标暂时不可达（例如准备阶段结束被锁定在宿舍外）：放弃点击移动
    p.moveTarget = null;
    return false;
  }
  const path = buildCellPath(`${fx},${fy}`, goalKey, prev);
  const moved = followCellPath(x0, y0, path, maxMove);
  p.x = moved.x;
  p.y = moved.y;
  if (moved.done) p.moveTarget = null;
  return Math.abs(moved.x - x0) > 1e-9 || Math.abs(moved.y - y0) > 1e-9;
}

/** 按真实经过时间结算玩家移动（防止重复计时：每次结算后刷新 moveAt） */
function integratePlayer(s: MatchState, p: PlayerState, now: number): void {
  const last = typeof p.moveAt === "number" ? p.moveAt : now;
  const dt = Math.max(0, Math.min(2, (now - last) / 1000));
  if (dt > 0 && typeof p.x === "number" && typeof p.y === "number") advancePlayer(s, p, dt);
  p.moveAt = now;
}

/**
 * 准备阶段：真人走进某间宿舍内部即选好该宿舍；走回走廊不再取消（可回走廊捡奖励，再回宿舍上床）。
 * 准备阶段内走进另一间宿舍可以换房（真人优先：目标宿舍住满且其中有 AI 时把 AI 挤出去；住满两名真人则不能换入）。
 * 准备阶段结束后归属锁定，不再改变。
 */
function updateDormClaim(s: MatchState, p: PlayerState): void {
  if (p.isAI || !p.alive || p.inBed) return;
  if (s.pickLeft <= 0) return;
  if (typeof p.x !== "number" || typeof p.y !== "number") return;
  const cx = Math.floor(p.x);
  const cy = Math.floor(p.y);
  const inside = mapOf(s).interiorAt(cx, cy);
  if (!inside || p.dormId === inside.id) return;
  const occ = s.players.filter((o) => o.id !== p.id && o.dormId === inside.id);
  if (occ.length >= DORM_CAPACITY) {
    const victim = occ.find((o) => o.isAI && !o.inBed) ?? occ.find((o) => o.isAI);
    if (!victim) return; // 已住满两名真人，不能换入
    evictAI(s, victim);
    assignDormToAI(s, victim);
    pushLog(
      s,
      `${victim.name} 把 ${inside.name} 让给了 ${p.name}${victim.aiTargetDormId ? `，改去 ${s.dorms.find((d) => d.id === victim.aiTargetDormId)?.name ?? "其他宿舍"}` : ""}`,
    );
  }
  p.dormId = inside.id;
  pushLog(s, `${p.name} 走进了 ${inside.name}`);
  const dorm = s.dorms.find((d) => d.id === inside.id);
  if (dorm) placeBed(s, dorm, p);
}

/** 角色走进自己（或 AI 目标）房间的内部时铺床 */
function ensureBedOnEntry(s: MatchState, p: PlayerState): void {
  if (!p.alive || typeof p.x !== "number" || typeof p.y !== "number") return;
  const inside = mapOf(s).interiorAt(Math.floor(p.x), Math.floor(p.y));
  if (!inside) return;
  if (p.dormId !== inside.id && !(p.isAI && p.aiTargetDormId === inside.id)) return;
  const dorm = s.dorms.find((d) => d.id === inside.id);
  if (dorm && !dorm.bedPlaced) placeBed(s, dorm, p);
}

/** 让 AI 离开当前宿舍/床铺并回到走廊（被真人挤走、目标宿舍已满时调用） */
function evictAI(s: MatchState, ai: PlayerState): void {
  ai.dormId = null;
  ai.inBed = false;
  ai.aiTargetDormId = null;
  spawnPlayerInCorridor(s, ai);
}

/**
 * AI 走向目标宿舍并上床（准备阶段与开战后通用，直到上床为止）：
 * - 在走廊时若还有拾取额度，会顺路走向最近的走廊奖励；走到奖励旁后由 AI 主动“点击”拾取（不会自动拾取）
 * - 用玩家寻路 BFS 走向目标宿舍的床边可站立格：任意异形房间、任意朝向的房门都适用
 * - 到达床边可站立格后，若目标宿舍未满则上床（写入 dormId 并锁定本关）；已满则退回走廊并重新分配目标
 */
function advanceAiPrep(s: MatchState, ai: PlayerState, dt: number): void {
  if (!ai.alive || ai.inBed) return;
  const targetId = ai.aiTargetDormId ?? ai.dormId;
  if (!targetId) return;
  const layout = mapOf(s).find(targetId);
  if (!layout) {
    ai.aiTargetDormId = null;
    return;
  }
  let x = ai.x as number;
  let y = ai.y as number;
  if (typeof x !== "number" || typeof y !== "number") {
    spawnPlayerInCorridor(s, ai);
    x = ai.x as number;
    y = ai.y as number;
  }
  const remaining = PLAYER_SPEED * 0.9 * Math.max(0, Math.min(2, dt));
  if (remaining <= 0) return;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const allowAnyDorm = s.pickLeft > 0 || !ai.dormId;

  // 先算去目标宿舍床边的 BFS（同时用于判断顺路奖励会不会绕远路）
  const approach = layout.bedApproach;
  const goalKey = `${approach.x},${approach.y}`;
  const { dist, prev } = playerReach(s, ai, cx, cy, allowAnyDorm);
  if (!dist.has(goalKey)) return;
  const bedDist = dist.get(goalKey)!;

  // 1) 走廊顺路拾取：还有额度时只挑“基本顺路”的奖励（绕路不超过 8 格），避免横穿整张地图；
  //    走到奖励旁后由 AI 主动“点击”拾取（不会自动拾取）
  if (isCorridorCell(cx, cy) && (ai.pickupsThisWave ?? 0) < pickupLimit(s.wave)) {
    const fromGoal = playerReach(s, ai, approach.x, approach.y, allowAnyDorm).dist;
    let loot: GroundLoot | undefined;
    let bestScore = Infinity;
    for (const l of s.groundLoot) {
      if (l.claimedBy) continue;
      const key = `${l.x},${l.y}`;
      const dStart = dist.get(key);
      const dGoal = fromGoal.get(key);
      if (dStart === undefined || dGoal === undefined) continue;
      const detour = dStart + dGoal - bedDist;
      if (detour > 8) continue;
      const straight = Math.hypot(l.x + 0.5 - x, l.y + 0.5 - y);
      if (straight > 16) continue;
      // 优先顺路程度高的，其次离自己近的
      const score = detour * 4 + straight;
      if (score < bestScore) {
        bestScore = score;
        loot = l;
      }
    }
    if (loot) {
      const straight = Math.hypot(loot.x + 0.5 - x, loot.y + 0.5 - y);
      if (straight <= PICKUP_RANGE - 0.2) {
        try {
          pickupLoot(s, ai, loot.id);
        } catch {
          /* 额度/状态变化时忽略，等待下一次同步 */
        }
        return;
      }
      const lootKey = `${loot.x},${loot.y}`;
      const path = buildCellPath(`${cx},${cy}`, lootKey, prev);
      const moved = followCellPath(x, y, path, remaining);
      ai.x = moved.x;
      ai.y = moved.y;
      return;
    }
  }

  // 2) 沿 BFS 最短路径走向目标宿舍的床边可站立格（已踏入目标格但未到中心时直接补走到格中心）
  const path = buildCellPath(`${cx},${cy}`, goalKey, prev);
  let moved: { x: number; y: number; done: boolean };
  if (path.length === 0) {
    const tx = approach.x + 0.5;
    const ty = approach.y + 0.5;
    const dx = tx - x;
    const dy = ty - y;
    const d = Math.hypot(dx, dy);
    if (d <= remaining) moved = { x: tx, y: ty, done: true };
    else moved = { x: x + (dx / d) * remaining, y: y + (dy / d) * remaining, done: false };
  } else {
    moved = followCellPath(x, y, path, remaining);
  }
  x = moved.x;
  y = moved.y;
  ai.x = x;
  ai.y = y;

  // 3) 到达床边可站立格：未满员则上床，否则退回走廊等待重新分配
  if (Math.hypot(x - (approach.x + 0.5), y - (approach.y + 0.5)) < 0.08) {
    const occupied = s.players.filter((o) => o.id !== ai.id && o.dormId === layout.id).length;
    if (occupied < DORM_CAPACITY) {
      const aiDorm = s.dorms.find((d) => d.id === layout.id);
      if (aiDorm) placeBed(s, aiDorm, ai);
      ai.dormId = layout.id;
      ai.aiTargetDormId = null;
      ai.inBed = true;
      ai.x = layout.bed[0].x + 0.5;
      ai.y = layout.bed[0].y + 0.5;
      ai.moveDx = 0;
      ai.moveDy = 0;
      ai.moveTarget = null;
      pushLog(s, `${ai.name} 在 ${layout.name} 上床了`);
    } else {
      evictAI(s, ai);
      assignDormToAI(s, ai);
    }
  }
}

/**
 * 位置同步：结算所有存活玩家的移动（方向输入 / 点击移动寻路）、准备阶段选房归属、AI 走向宿舍/床铺；
 * 不推进关卡逻辑。房间每秒执行一次完整 tick，其间以更高频率调用本函数做位置广播，让移动更顺滑。
 * 注意：不会自动拾取走廊奖励——所有角色都必须走到奖励旁并点击（AI 由自己走到旁边后主动拾取）。
 */
export function syncMovement(s: MatchState, now: number = Date.now()): void {
  if (s.status !== "playing") return;
  if (s.duo) {
    if (s.duo.night?.widths && s.pickLeft) advanceHall(s, now);
    else if (s.exploreClock) advanceExplore(s, now);
    return;
  }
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
    if (p.isAI) advanceAiPrep(s, p, dt);
    ensureBedOnEntry(s, p);
  }
}

/** 到本宿舍最近床格中心的距离（上床交互校验用） */
export function nearestBedDistance(
  dormId: string,
  x: number,
  y: number,
  view?: MapView,
): { cell: Cell; distance: number } {
  const layout = view ? view.layout(dormId) : dormLayout(dormId);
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
  dorm.lightning = 0;
  dorm.tech = 0;
  // 团队能量 / 深渊碎片是跨关累计的击退奖励（存在 MatchState.bank），不随关卡清零
  dorm.doorMaxHp = DORM_BASE_DOOR_HP;
  dorm.doorHp = DORM_BASE_DOOR_HP;
  dorm.doorLevel = 1;
  dorm.bedMaxHp = DORM_BASE_BED_HP;
  dorm.bedHp = DORM_BASE_BED_HP;
  dorm.bedLevel = 1;
  dorm.frozen = 0;
  dorm.bedPlaced = false;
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

  // 独立规则标记优先于历史的单间、六宿舍迁移。保留战斗中间态和钱包。
  if (r.duo && typeof r.duo === "object") {
    const fresh = createMatch(roomId, "duo");
    const saved = { ...r } as Partial<MatchState>;
    if (saved.duo?.team) {
      const team = { ...saved.duo.team };
      Reflect.deleteProperty(team, "signal");
      Reflect.deleteProperty(team, "signalReadyAt");
      saved.duo = { ...saved.duo, team };
    }
    return {
      ...fresh, ...saved, roomId,
      duo: { ...fresh.duo!, ...saved.duo },
      players: (saved.players ?? []).map((p, i) => saved.status === "lobby" || p.duoSeat !== undefined
        ? p : { ...p, duoSeat: i === 0 ? 0 : 1 }),
      dorms: [{ ...fresh.dorms[0], ...saved.dorms?.[0], id: DUO_LAYOUT.id }],
    };
  }

  // 新结构：补齐可能缺失的字段，保证 DO 持久化恢复后结构完整
  if (Array.isArray(r.dorms)) {
    const fresh = createMatch(roomId);
    const rawDorms = r.dorms as (Partial<DormState> & { groundLoot?: Partial<GroundLoot>[] })[];
    const extraRooms = sanitizeExtraRooms(r.extraRooms);
    const view = mapView(extraRooms);
    const rawPlayersForBeds = Array.isArray(r.players) ? (r.players as PlayerState[]) : [];
    const dorms = view.rooms.map((layout, i) => {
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
        lightning: typeof stored?.lightning === "number" && Number.isFinite(stored.lightning) ? stored.lightning : 0,
        doorLevel: typeof stored?.doorLevel === "number" && stored.doorLevel >= 1 ? stored.doorLevel : 1,
        bedPlaced:
          typeof stored?.bedPlaced === "boolean"
            ? stored.bedPlaced
            : rawPlayersForBeds.some((p) => p && p.dormId === layout.id),
      } as DormState;
    });
    const rawBank = r.bank as Partial<{ teamEnergy: number; abyssShards: number }> | undefined;
    const bank = {
      teamEnergy:
        typeof rawBank?.teamEnergy === "number" && Number.isFinite(rawBank.teamEnergy)
          ? Math.max(0, rawBank.teamEnergy)
          : Math.max(0, ...dorms.map((d) => d.teamEnergy ?? 0)),
      abyssShards:
        typeof rawBank?.abyssShards === "number" && Number.isFinite(rawBank.abyssShards)
          ? Math.max(0, rawBank.abyssShards)
          : Math.max(0, ...dorms.map((d) => d.abyssShards ?? 0)),
    };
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
      .map((g, i) => {
        const level = g.level ?? (typeof r.wave === "number" ? r.wave : 1);
        return {
          id: g.id ?? `ghost-restored-${i}`,
          hp: g.hp ?? 1,
          maxHp: g.maxHp ?? g.hp ?? 1,
          attack: g.attack ?? 10,
          path: (g.path as GhostPath) ?? "brute",
          evolution: g.evolution ?? 0,
          rage: g.rage ?? 0,
          x: g.x ?? GHOST_SPAWNS[0].x,
          y: g.y ?? GHOST_SPAWNS[0].y,
          speed: g.speed ?? GHOST_BASE_SPEED,
          stun: g.stun ?? 0,
          boost: g.boost ?? 0,
          targetDormId: g.targetDormId ?? dorms[0].id,
          retargetCd: g.retargetCd ?? 8,
          killCd: g.killCd ?? 8,
          level,
          homeX: typeof g.homeX === "number" ? g.homeX : GHOST_SPAWNS[i % GHOST_SPAWNS.length].x,
          homeY: typeof g.homeY === "number" ? g.homeY : GHOST_SPAWNS[i % GHOST_SPAWNS.length].y,
          healCd: typeof g.healCd === "number" ? g.healCd : 0,
          mode: g.mode === "retreat" || g.mode === "heal" ? g.mode : "attack",
          growth: typeof g.growth === "number" ? g.growth : 0,
          growCd: typeof g.growCd === "number" ? g.growCd : ghostGrowInterval(level),
          summonCd: typeof g.summonCd === "number" ? g.summonCd : ghostSummonInterval(level),
          summonKind: g.summonKind === "imp" || g.summonKind === "clone" ? g.summonKind : null,
          summonerId: typeof g.summonerId === "string" ? g.summonerId : null,
          lastHitDorm: typeof g.lastHitDorm === "string" ? g.lastHitDorm : null,
        };
      });
    const players = (Array.isArray(r.players) ? (r.players as PlayerState[]) : []).map((p) => {
      const known = (id: string | null | undefined) => (id && view.find(id) ? id : null);
      const next = { ...p, dormId: known(p.dormId), aiTargetDormId: known(p.aiTargetDormId) };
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
      extraRooms,
      bank,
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
            speed: legacyGhost.speed ?? GHOST_BASE_SPEED,
            stun: legacyGhost.stun ?? 0,
            boost: legacyGhost.boost ?? 0,
            targetDormId: DORM_LAYOUTS[0].id,
            retargetCd: 8,
            killCd: 8,
            level: typeof r.wave === "number" ? r.wave : 1,
            homeX: GHOST_SPAWNS[0].x,
            homeY: GHOST_SPAWNS[0].y,
            healCd: 0,
            mode: "attack",
            growth: 0,
            growCd: ghostGrowInterval(typeof r.wave === "number" ? r.wave : 1),
            summonCd: ghostSummonInterval(typeof r.wave === "number" ? r.wave : 1),
            summonKind: null,
            summonerId: null,
            lastHitDorm: null,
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
    extraRooms: [],
    bank: { teamEnergy: legacyDorm.teamEnergy, abyssShards: legacyDorm.abyssShards },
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
/* 网格寻路（64×48 大地图：走廊 + 固定宿舍 + 本关扩建房间）              */
/* ------------------------------------------------------------------ */
/** 二叉小顶堆（按 cost）：Dijkstra 用，替代旧实现每次出队都整体排序的 O(n² log n) 做法 */
class MinHeap {
  private items: { x: number; y: number; cost: number }[] = [];
  get size(): number {
    return this.items.length;
  }
  push(item: { x: number; y: number; cost: number }): void {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent].cost <= a[i].cost) break;
      [a[parent], a[i]] = [a[i], a[parent]];
      i = parent;
    }
  }
  pop(): { x: number; y: number; cost: number } | undefined {
    const a = this.items;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].cost < a[m].cost) m = l;
        if (r < a.length && a[r].cost < a[m].cost) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}


/**
 * 猛鬼寻路：目标是 targetDormId 的双人床。
 * - 房门完好（doorHp > 0）时，房门阻挡猛鬼：从走廊/门外出发的路径只到房门外的走廊入口格（layout.entry）为止，
 *   猛鬼停在门外撞门，不会站到门上（避免挡住房门与门血条）；房门被撞破（doorHp <= 0）后才可前往床铺。
 * - 已在目标宿舍内部（例如门破后闯入）时仍以双人床为目标。
 * - passWall=false 时屏障不可通行；passWall=true 时屏障可通行但代价更高（10）。
 */
export function bfs(s: MatchState, from: Cell, targetDormId: string, passWall: boolean): Cell[] {
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const startKey = `${from.x},${from.y}`;
  const view = mapOf(s);
  const layout = view.layout(targetDormId);
  const targetDorm = s.dorms.find((d) => d.id === targetDormId);
  const doorBroken = !targetDorm || targetDorm.doorHp <= 0;
  const fromInside = isDormInterior(layout, from.x, from.y);
  // 门未破且从门外出发：终点设为房门外的走廊入口格；门破或已在内部：终点为床铺
  const targetKeys =
    doorBroken || fromInside
      ? new Set(layout.bed.map((b) => `${b.x},${b.y}`))
      : new Set([`${layout.entry.x},${layout.entry.y}`]);
  // Same edge costs and tie order. Avoid map/dorm/building searches per edge.
  const walls = new Set<number>();
  for (const d of s.dorms) for (const b of d.buildings) {
    if (b.kind === "wall" && b.hp > 0) walls.add(b.y * GRID_COLS + b.x);
  }
  const frontier = new MinHeap();
  frontier.push({ ...from, cost: 0 });
  dist.set(startKey, 0);
  let best: string | null = null;

  while (frontier.size > 0) {
    const cur = frontier.pop()!;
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
      if (!view.isWalkable(n.x, n.y)) continue;
      // 门未破时禁止从门外踏入目标宿舍内部（房门格本身仍可到达，用于门口撞门）
      if (!doorBroken && !fromInside && isDormInterior(layout, n.x, n.y)) continue;
      const wall = walls.has(n.y * GRID_COLS + n.x);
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

/** 通用网格寻路（忽略屏障与房门阻挡）：猛鬼残血撤退回出生点时使用，从当前位置走到出生点 */
function bfsToCell(view: MapView, from: Cell, to: Cell): Cell[] {
  const startKey = `${from.x},${from.y}`;
  const goalKey = `${to.x},${to.y}`;
  if (startKey === goalKey) return [];
  const dist = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, string>();
  // 所有边代价相同：普通 BFS 队列即可（旧实现每次出队都整体排序，大地图上很耗 CPU）
  const frontier: { x: number; y: number; cost: number }[] = [{ ...from, cost: 0 }];
  for (let qi = 0; qi < frontier.length; qi++) {
    const cur = frontier[qi];
    const ck = `${cur.x},${cur.y}`;
    if (ck === goalKey) break;
    const neighbors = [
      { x: cur.x + 1, y: cur.y },
      { x: cur.x - 1, y: cur.y },
      { x: cur.x, y: cur.y + 1 },
      { x: cur.x, y: cur.y - 1 },
    ];
    for (const n of neighbors) {
      if (n.x < 0 || n.y < 0 || n.x >= GRID_COLS || n.y >= GRID_ROWS) continue;
      if (!view.isWalkable(n.x, n.y)) continue;
      const nextKey = `${n.x},${n.y}`;
      const nextCost = cur.cost + 1;
      if (nextCost < (dist.get(nextKey) ?? Infinity)) {
        dist.set(nextKey, nextCost);
        prev.set(nextKey, ck);
        frontier.push({ ...n, cost: nextCost });
      }
    }
  }
  if (!dist.has(goalKey)) return [];
  const path: Cell[] = [];
  let cursor: string | undefined = goalKey;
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

function isAtBed(s: MatchState, dorm: DormState, x: number, y: number): boolean {
  const layout = layoutOf(s, dorm.id);
  return layout.bed.some((b) => Math.hypot(b.x - x, b.y - y) < 0.35);
}

/** 移速倍率：取覆盖该位置的最强寒冰装置（范围与减速都随等级提升） */
function slowFactorAt(s: MatchState, x: number, y: number): number {
  let best = 0;
  for (const dorm of s.dorms) {
    if (dorm.status !== "active") continue;
    for (const b of dorm.buildings) {
      if (b.kind !== "frost") continue;
      const st = buildingStats("frost", b.level);
      if (Math.hypot(b.x - x, b.y - y) <= (st.range ?? FROST_RANGE)) best = Math.max(best, st.slow ?? 0);
    }
  }
  return best > 0 ? Math.max(0.2, 1 - best) : 1;
}

/** 该位置是否处于 Lv5 寒冰装置的「冰甲碎裂」范围（受到伤害 +15%） */
function frostBrittleAt(s: MatchState, x: number, y: number): boolean {
  for (const dorm of s.dorms) {
    if (dorm.status !== "active") continue;
    for (const b of dorm.buildings) {
      if (b.kind !== "frost" || b.level < 5) continue;
      if (Math.hypot(b.x - x, b.y - y) <= (buildingStats("frost", b.level).range ?? FROST_RANGE)) return true;
    }
  }
  return false;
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

/** 在走廊公共区域刷新本关地面奖励（准备阶段一开始就出现，房间外，所有玩家都能看到并竞争拾取） */
export function spawnCorridorLoot(s: MatchState): void {
  s.groundLoot = [];
  const cells = mapOf(s).corridorLootCells();
  const targets = new Set(
    s.players.map((p) => p.dormId ?? p.aiTargetDormId ?? null).filter((id): id is string => Boolean(id)),
  );
  const targetCount = Math.max(1, targets.size);
  const count = Math.min(cells.length, 6 + targetCount * 2);
  for (let i = 0; i < count; i++) {
    const cell = cells.splice(Math.floor(nextRand(s) * cells.length), 1)[0];
    const quality = rollLootQuality(s, s.wave);
    // 准备阶段（开局 30 秒）的掉落偏向启动经济：金币、闪电（攒够 20 可买矿石机）、维修物资为主，
    // 科技/免费炮塔/道具占比随关卡逐步提高（高等级武器需要科技点）
    const progress = Math.min(1, Math.max(0, (s.wave - 1) / 10));
    const kindRoll = nextRand(s);
    const kind: GroundLootKind =
      kindRoll < 0.4 - 0.1 * progress
        ? "coins"
        : kindRoll < 0.56 - 0.08 * progress
          ? "lightning"
          : kindRoll < 0.72 - 0.12 * progress
            ? "repair"
            : kindRoll < 0.84 - 0.08 * progress
              ? "tech"
              : kindRoll < 0.93 - 0.04 * progress
                ? "tower"
                : "item";
    const mult = quality === "legendary" ? 4 : quality === "epic" ? 2.4 : quality === "rare" ? 1.6 : 1;
    let amount: number;
    let itemBaseId: string | undefined;
    if (kind === "coins") {
      amount = Math.round((35 + s.wave * 6) * mult);
    } else if (kind === "lightning") {
      amount = Math.round((4 + s.wave) * mult);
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
  } else if (loot.kind === "lightning") {
    dorm.lightning += loot.amount;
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
    const free = freeBuildCells(s, dorm);
    const slot = free[0];
    if (slot && dorm.buildings.length < MAX_BUILDINGS) {
      const level = Math.max(1, Math.min(MAX_BUILDING_LEVEL, Math.round(loot.amount)));
      const maxHp = buildingMaxHp("turret", level);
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
      effectText = "建筑数量已达上限，折算 +60 金币";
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

/** 宿舍内可用的空地板格（排除床铺与已有建筑），按到走廊入口的距离从近到远排序（炮塔优先靠近房门） */
function freeBuildCells(s: MatchState, dorm: DormState): Cell[] {
  const layout = layoutOf(s, dorm.id);
  const used = new Set(dorm.buildings.map((b) => `${b.x},${b.y}`));
  return layout.slots
    .filter((sl) => !used.has(`${sl.x},${sl.y}`))
    .sort(
      (a, b) =>
        Math.hypot(a.x - layout.entry.x, a.y - layout.entry.y) -
        Math.hypot(b.x - layout.entry.x, b.y - layout.entry.y),
    );
}

/** 奖励计入的宿舍：真人取已选宿舍；AI 走向宿舍途中先记在目标宿舍名下 */
function lootCreditDorm(s: MatchState, p: PlayerState): DormState | undefined {
  return dormOfPlayer(s, p) ?? (p.isAI && p.aiTargetDormId ? s.dorms.find((d) => d.id === p.aiTargetDormId) : undefined);
}

/**
 * 服务端权威拾取校验：走廊公共奖励先到先得、存活、已选宿舍、每关额度；奖励计入拾取者所在宿舍。
 * 所有角色都必须走到奖励旁（欧氏距离 ≤ PICKUP_RANGE）且未上床，然后点击奖励拾取（不会自动拾取）；
 * AI 由 advanceAiPrep 走到奖励旁后自己主动拾取。
 */
export function pickupLoot(s: MatchState, p: PlayerState, lootId: string): void {
  const loot = findLoot(s, lootId);
  if (!loot) throw new Error("地面奖励不存在");
  if (loot.claimedBy) throw new Error("奖励已被其他玩家拾取");
  const dorm = lootCreditDorm(s, p);
  if (!dorm) throw new Error("请先走进一间宿舍选好宿舍，再拾取走廊奖励");
  if (dorm.status !== "active") throw new Error("本宿舍已失守，无法拾取");
  const limit = pickupLimit(s.wave);
  if ((p.pickupsThisWave ?? 0) >= limit) throw new Error(`本关拾取额度已用完（${limit} 件）`);
  if (p.inBed) throw new Error("已上床，本关内无法移动拾取，请在上床前拾取");
  const px = typeof p.x === "number" ? p.x : -999;
  const py = typeof p.y === "number" ? p.y : -999;
  const dist = Math.hypot(px - (loot.x + 0.5), py - (loot.y + 0.5));
  if (dist > PICKUP_RANGE) throw new Error("距离太远：请走到奖励旁再拾取");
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
  ghost.retargetCd = 18 + Math.floor(nextRand(s) * 10);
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

/** 主动离开和宽限期结束都要释放真人席位，并检查其宿舍是否失守。 */
export function releaseSeats(s: MatchState, ids: Set<string>, reason: "leave" | "expired"): void {
  const removed = s.players.filter((p) => ids.has(p.id) && !p.isAI);
  if (removed.length === 0) return;
  const affected = new Set(removed.map((p) => p.dormId).filter((id): id is string => Boolean(id)));
  s.players = s.players.filter((p) => p.isAI || !ids.has(p.id));
  for (const p of removed) {
    pushLog(s, reason === "leave" ? `${p.name} 离开了房间` : `${p.name} 超过重连宽限期，席位已释放`);
  }
  if (s.duo) return vacateDuo(s, removed);
  for (const dorm of s.dorms) {
    if (dorm.status !== "active" || !affected.has(dorm.id)) continue;
    if (!s.players.some((p) => p.dormId === dorm.id && p.alive)) failDorm(s, dorm, "abandoned");
  }
  checkMatchEnd(s);
}

/** 房门受损：耐久归零即被撞破（门破后猛鬼可闯入宿舍，但宿舍不会仅因门破立刻失守）。 */
function damageDormDoor(s: MatchState, dorm: DormState, amount: number): void {
  if (dorm.status !== "active" || dorm.doorHp <= 0) return;
  // 房门 Lv3 起获得【铁壁】Buff：受到伤害降低（Lv3 -15%，Lv5 -30%）
  dorm.doorHp -= amount * doorDefenseMult(dorm.doorLevel);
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
    d.coins * 0.3 +
    (d.lightning ?? 0) * 2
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

/** 生成当前关卡的猛鬼（每关准备阶段结束时调用一次；走廊奖励已在准备阶段开始时刷新） */
export function spawnWave(s: MatchState): void {
  s.interLeft = 0;
  const active = activeDorms(s);
  if (active.length === 0) {
    checkMatchEnd(s);
    return;
  }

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
      speed: (s.wave >= 6 ? 2.0 : GHOST_BASE_SPEED) * (route === "shade" ? 1.2 : 1),
      stun: 0,
      boost: 0,
      targetDormId: target.id,
      retargetCd: 22 + Math.floor(nextRand(s) * 14),
      killCd: 12,
      level: s.wave,
      homeX: spawn.x,
      homeY: spawn.y,
      healCd: 0,
      mode: "attack",
      growth: 0,
      growCd: ghostGrowInterval(s.wave),
      summonCd: ghostSummonInterval(s.wave),
      summonKind: null,
      summonerId: null,
      lastHitDorm: null,
    });
    targetNames.push(target.name);
  }
  s.ghosts = ghosts;
  s.highestWave = Math.max(s.highestWave, s.wave);
  pushLog(s, `第 ${s.wave} 关：${count} 只猛鬼来袭（目标：${[...new Set(targetNames)].join("、")}）`);
}

/**
 * 击退本关全部猛鬼：不自动进入下一关，而是所有人回到大厅重生（状态回到 lobby），
 * 两人在线后可发起下一关倒计时；每关开局都会重新经历 30 秒准备阶段。
 */
function onWaveCleared(s: MatchState): void {
  if (s.status !== "playing") return;
  const clearedWave = s.wave;
  s.wave++;
  s.highestWave = Math.max(s.highestWave, s.wave);
  s.ghosts = [];
  s.groundLoot = [];
  s.pickLeft = 0;
  s.interLeft = 0;
  s.elapsed = 0;
  // 回到大厅：地图恢复为六间固定宿舍（下一关开局再随机生成扩建房间）；击退奖励跨关累计
  s.extraRooms = [];
  s.dorms = DORM_LAYOUTS.map((layout) => {
    const prev = s.dorms.find((d) => d.id === layout.id);
    const dorm = prev ?? createDorm(layout);
    resetDormForLevel(dorm);
    return dorm;
  });
  const bank = s.bank ?? { teamEnergy: 0, abyssShards: 0 };
  bank.teamEnergy += 1;
  bank.abyssShards += 1;
  s.bank = bank;
  syncBank(s);
  for (const p of s.players) {
    p.alive = true;
    p.inBed = false;
    p.dormId = null;
    p.aiTargetDormId = null;
    p.pickupsThisWave = 0;
    p.spectatingDormId = null;
    p.moveDx = 0;
    p.moveDy = 0;
    p.moveTarget = null;
    p.moveAt = Date.now();
    if (!p.isAI) p.ready = false;
    spawnPlayerInCorridor(s, p);
  }
  s.lastDrops = [];
  s.status = "lobby";
  s.endReason = null;
  pushLog(s, `第 ${clearedWave} 关猛鬼已全部击退！所有角色回到大厅重生，点击继续即可开始第 ${s.wave} 关`);
  pushLog(s, `击退奖励：每间宿舍团队能量 +1、深渊碎片 +1；宿舍局内资源与建筑已重置，第 ${s.wave} 关开局有 ${DORM_PICK_SECONDS} 秒准备时间`);
}

function removeDeadGhosts(s: MatchState): void {
  const killed = s.ghosts.filter((g) => g.hp <= 0);
  if (killed.length === 0) return;
  const deadIds = new Set(killed.map((g) => g.id));
  const vanished = new Set<string>();
  // 召唤物随召唤者一起消散（级联处理：主人被击退后，其小鬼与分身不会继续留在场上）
  let changed = true;
  while (changed) {
    changed = false;
    for (const g of s.ghosts) {
      if (deadIds.has(g.id) || !g.summonerId) continue;
      const ownerAlive = s.ghosts.some((o) => o.id === g.summonerId && o.hp > 0);
      if (deadIds.has(g.summonerId) || !ownerAlive) {
        deadIds.add(g.id);
        vanished.add(g.id);
        changed = true;
      }
    }
  }
  const dead = s.ghosts.filter((g) => deadIds.has(g.id));
  s.ghosts = s.ghosts.filter((g) => !deadIds.has(g.id));
  let mainKills = 0;
  for (const g of dead) {
    const kindLabel = g.summonKind === "imp" ? "小鬼" : g.summonKind === "clone" ? "分身" : "猛鬼";
    if (vanished.has(g.id)) {
      pushLog(s, `一只${pathNames[g.path]}${kindLabel}随主人消散`);
      continue;
    }
    pushLog(s, `一只${pathNames[g.path]}${kindLabel}被击退`);
    // 击退赏金（爽点）：归最近对本鬼造成伤害的宿舍（炮塔 / 激光炮 / 电磁脉冲）
    const dorm = g.lastHitDorm ? s.dorms.find((d) => d.id === g.lastHitDorm) : undefined;
    const bounty = ghostKillBounty(g.level, g.summonKind);
    if (dorm && dorm.status === "active") {
      dorm.coins += bounty.coins;
      if (bounty.lightning > 0) dorm.lightning += bounty.lightning;
      pushLog(
        s,
        `击退赏金：${dorm.name} +${bounty.coins} 金币${bounty.lightning > 0 ? ` +${bounty.lightning} 闪电` : ""}`,
      );
    }
    if (!g.summonKind) mainKills++;
  }
  // 连杀播报（爽点）：同一秒内击退多只猛鬼
  if (mainKills >= 2) {
    pushLog(s, `${mainKills >= 4 ? "团灭" : mainKills === 3 ? "三杀" : "双杀"}！一口气击退 ${mainKills} 只猛鬼！`);
  }
}

/* ------------------------------------------------------------------ */
/* 猛鬼行动                                                            */
/* ------------------------------------------------------------------ */
/** 猛鬼技能：四条进化路线各有不同的技能与效果，按各自目标宿舍结算。 */
function castSkill(s: MatchState, ghost: GhostState, dorm: DormState): void {
  const layout = layoutOf(s, dorm.id);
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
    } else if (Math.hypot(ghost.x - layout.entry.x, ghost.y - layout.entry.y) <= DOOR_ATTACK_RANGE && dorm.doorHp > 0) {
      damageDormDoor(s, dorm, 30);
      pushLog(s, `一只腐蚀猛鬼在 ${dorm.name} 门外发动【腐蚀喷涌】：房门被侵蚀 30 点`);
    } else if (isDormInterior(layout, cx, cy) && dorm.doorHp <= 0) {
      damageDormBed(s, dorm, 30, ghost);
      pushLog(s, `一只腐蚀猛鬼在 ${dorm.name} 发动【腐蚀喷涌】：床铺被侵蚀 30 点`);
    }
  } else {
    dorm.frozen = 2;
    pushLog(s, `一只寒冰猛鬼在 ${dorm.name} 发动【寒潮】：炮塔被冻结 2 秒`);
  }
}

/** 战斗成长：每过一段战斗时间获得 1 层成长，小幅提升攻击/生命上限并回复少量生命（低级关卡同样会成长，只是更慢更少）。 */
function applyGhostGrowth(s: MatchState, ghost: GhostState): void {
  ghost.growth++;
  const gain = ghostGrowthGain(ghost.level);
  ghost.attack += gain.attack;
  const maxGain = Math.max(1, Math.round(ghost.maxHp * gain.hpRatio));
  ghost.maxHp += maxGain;
  const heal = Math.max(1, Math.round(ghost.maxHp * gain.healRatio));
  ghost.hp = Math.min(ghost.maxHp, ghost.hp + maxGain + heal);
  pushLog(
    s,
    `一只${pathNames[ghost.path]}猛鬼在战斗中成长（第 ${ghost.growth} 层）：攻击 +${gain.attack}、生命上限 +${maxGain}、回复 ${heal} 点生命`,
  );
}

/** 给召唤物挑一个紧邻召唤者的可站立格（走廊/房门/房间内部，不占床）；周围都占满时退回召唤者所在格 */
function summonSpawnCell(s: MatchState, ghost: GhostState): Cell {
  const bx = Math.round(ghost.x);
  const by = Math.round(ghost.y);
  const occupied = (x: number, y: number) => s.ghosts.some((g) => g.hp > 0 && Math.hypot(g.x - x, g.y - y) < 0.7);
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const) {
    const nx = bx + dx;
    const ny = by + dy;
    const view = mapOf(s);
    if (!view.isWalkable(nx, ny) || view.isBedSpot(nx, ny) || view.isDoor(nx, ny)) continue;
    if (occupied(nx, ny)) continue;
    return { x: nx, y: ny };
  }
  return { x: bx, y: by };
}

/**
 * 召唤技能：低级关卡也能召唤，只是冷却更长、数量更少、属性更低。
 * - 小鬼（imp）：Lv1 起每次召唤 1 只（Lv5 起 2 只，Lv9 起 3 只），生命 12%+10、攻击 25%，移速略快
 * - 分身（clone）：Lv3 起可召唤 1 个，生命 35%、攻击 45%，与本体同路同速
 * 召唤物随召唤者被击退而消散，不会再次召唤或成长。
 */
function castSummon(s: MatchState, ghost: GhostState): void {
  if (ghost.summonKind) return;
  const own = s.ghosts.filter((g) => g.summonerId === ghost.id && g.hp > 0);
  const cap = ghostSummonCap(ghost.level);
  if (own.length >= cap || s.ghosts.length >= GHOST_SUMMON_GLOBAL_CAP) return;
  const level = Math.max(1, ghost.level);
  const spawned: GhostState[] = [];
  let room = cap - own.length;
  let seq = 0;
  const nextId = (tag: string) => `${ghost.id}-${tag}-${s.elapsed}-${++seq}`;
  if (ghostCanClone(level) && room > 0 && !own.some((g) => g.summonKind === "clone")) {
    const hp = Math.max(1, Math.round(ghost.maxHp * 0.35));
    const cell = summonSpawnCell(s, ghost);
    const clone: GhostState = {
      id: nextId("clone"),
      hp,
      maxHp: hp,
      attack: Math.max(1, Math.round(ghost.attack * 0.45)),
      path: ghost.path,
      evolution: 0,
      rage: 0,
      x: cell.x,
      y: cell.y,
      speed: ghost.speed,
      stun: 0,
      boost: 0,
      targetDormId: ghost.targetDormId,
      retargetCd: 999,
      killCd: 20,
      level,
      homeX: ghost.homeX,
      homeY: ghost.homeY,
      healCd: 9999,
      mode: "attack",
      growth: 0,
      growCd: 9999,
      summonCd: 9999,
      summonKind: "clone",
      summonerId: ghost.id,
      lastHitDorm: null,
    };
    s.ghosts.push(clone);
    spawned.push(clone);
    room--;
  }
  const wantImps = ghostImpCount(level);
  const haveImps = own.filter((g) => g.summonKind === "imp").length;
  const addImps = Math.min(room, Math.max(0, wantImps - haveImps));
  for (let i = 0; i < addImps; i++) {
    const hp = Math.max(1, Math.round(ghost.maxHp * 0.12 + 10));
    const cell = summonSpawnCell(s, ghost);
    const imp: GhostState = {
      id: nextId("imp"),
      hp,
      maxHp: hp,
      attack: Math.max(1, Math.round(ghost.attack * 0.25)),
      path: ghost.path,
      evolution: 0,
      rage: 0,
      x: cell.x,
      y: cell.y,
      speed: Math.round(ghost.speed * 1.25 * 100) / 100,
      stun: 0,
      boost: 0,
      targetDormId: ghost.targetDormId,
      retargetCd: 999,
      killCd: 999,
      level,
      homeX: ghost.homeX,
      homeY: ghost.homeY,
      healCd: 9999,
      mode: "attack",
      growth: 0,
      growCd: 9999,
      summonCd: 9999,
      summonKind: "imp",
      summonerId: ghost.id,
      lastHitDorm: null,
    };
    s.ghosts.push(imp);
    spawned.push(imp);
  }
  if (spawned.length === 0) return;
  const parts = [
    spawned.some((g) => g.summonKind === "clone") ? "1 个分身" : "",
    spawned.filter((g) => g.summonKind === "imp").length > 0
      ? `${spawned.filter((g) => g.summonKind === "imp").length} 只小鬼`
      : "",
  ].filter(Boolean);
  const target = s.dorms.find((d) => d.id === ghost.targetDormId);
  pushLog(
    s,
    `一只${pathNames[ghost.path]}猛鬼${target ? `在 ${target.name}门外` : ""}发动【召唤】：召来 ${parts.join("、")}助战`,
  );
}

function updateGhost(s: MatchState, ghost: GhostState): void {
  const isSummon = Boolean(ghost.summonKind);
  // 回血冷却递减（一次回血结束后进入冷却，冷却期内即使残血也不会再撤退；召唤物不撤退不回血）
  if (!isSummon && ghost.healCd > 0) ghost.healCd--;

  if (!isSummon) {
    // 残血撤退：跑回出生点，不攻击不释放技能；撤退途中仍会被炮塔攻击
    if (ghost.mode === "retreat") {
      const path = bfsToCell(
        mapOf(s),
        { x: Math.round(ghost.x), y: Math.round(ghost.y) },
        { x: Math.round(ghost.homeX), y: Math.round(ghost.homeY) },
      );
      const slow = slowFactorAt(s, ghost.x, ghost.y);
      if (path.length > 0) advance(ghost, path[0], ghost.speed * GHOST_RETREAT_SPEED_MULT * slow);
      if (Math.hypot(ghost.x - ghost.homeX, ghost.y - ghost.homeY) < 0.2) {
        ghost.x = ghost.homeX;
        ghost.y = ghost.homeY;
        ghost.mode = "heal";
        pushLog(s, `一只${pathNames[ghost.path]}猛鬼残血逃回出生点，开始回血`);
      }
      return;
    }
    // 出生点回血：每秒恢复生命上限的一定比例，回满后重新进攻并进入回血冷却
    if (ghost.mode === "heal") {
      ghost.hp = Math.min(ghost.maxHp, ghost.hp + Math.max(1, Math.round(ghost.maxHp * GHOST_HEAL_RATE)));
      if (ghost.hp >= ghost.maxHp) {
        ghost.hp = ghost.maxHp;
        ghost.mode = "attack";
        ghost.healCd = GHOST_HEAL_COOLDOWN;
        pushLog(s, `一只${pathNames[ghost.path]}猛鬼回满生命，再次出击（回血冷却 ${GHOST_HEAL_COOLDOWN} 秒）`);
      }
      return;
    }
    // 生命过低且回血冷却已结束：立刻撤退
    if (ghost.hp <= ghost.maxHp * GHOST_RETREAT_RATIO && ghost.healCd <= 0) {
      ghost.mode = "retreat";
      ghost.rage = Math.min(ghost.rage, 20);
      return;
    }
  }

  // 猛鬼只攻击有人存活的宿舍：目标失守或里面已经没有存活角色时立刻改选其他有人的宿舍
  const hasLiving = (d: DormState) => s.players.some((p) => p.alive && p.dormId === d.id);
  let target = s.dorms.find((d) => d.id === ghost.targetDormId);
  if (!target || target.status !== "active" || !hasLiving(target)) {
    retargetGhost(s, ghost, ghost.targetDormId);
    target = s.dorms.find((d) => d.id === ghost.targetDormId);
  }
  if (!target || target.status !== "active" || !hasLiving(target)) return;

  // 定期随机切换攻击目标宿舍（只会在仍在守夜的宿舍之间切换；召唤物始终跟随召唤者的目标）；
  // 大地图上猛鬼赶路时间较长：只在离目标门外撞门点还有 6 格以上时才考虑改目标，避免来回折返永远到不了
  if (!isSummon) {
    if (ghost.retargetCd > 0) ghost.retargetCd--;
    if (ghost.retargetCd <= 0) {
      ghost.retargetCd = 22 + Math.floor(nextRand(s) * 14);
      const tEntry = layoutOf(s, target.id).entry;
      const farFromEntry = Math.hypot(ghost.x - tEntry.x, ghost.y - tEntry.y) > 6;
      if (activeDorms(s).length > 1 && farFromEntry && nextRand(s) < 0.35) {
        retargetGhost(s, ghost, ghost.targetDormId);
        target = s.dorms.find((d) => d.id === ghost.targetDormId);
        if (!target || target.status !== "active") return;
      }
    }
  }

  if (ghost.stun > 0) {
    ghost.stun--;
    return;
  }
  if (ghost.boost > 0) ghost.boost--;

  if (!isSummon) {
    // 战斗成长：每过一段战斗时间获得 1 层成长（低级关卡间隔更长、成长数值更小）
    if (ghost.growCd > 0) ghost.growCd--;
    if (ghost.growCd <= 0) {
      applyGhostGrowth(s, ghost);
      ghost.growCd = ghostGrowInterval(ghost.level);
    }
    // 召唤小鬼 / 分身协战（低级关卡冷却更长、召唤数量更少）
    if (ghost.summonCd > 0) ghost.summonCd--;
    if (ghost.summonCd <= 0) {
      ghost.summonCd = ghostSummonInterval(ghost.level);
      castSummon(s, ghost);
      if (target.status !== "active") return;
    }
    // 怒气：每秒 +6，满 100 释放对应路线技能
    ghost.rage = Math.min(100, ghost.rage + 6);
    if (ghost.rage >= 100) {
      ghost.rage = 0;
      castSkill(s, ghost, target);
      if (ghost.hp <= 0) return;
      if (target.status !== "active") return;
    }
  }

  const atk = ghost.attack * (ghost.boost > 0 ? 1.5 : 1);
  const cx = Math.round(ghost.x);
  const cy = Math.round(ghost.y);
  const layout = layoutOf(s, target.id);
  // 猛鬼站在房门外的走廊入口格（不站到门上，避免挡住房门和门血条），每秒撞击房门
  const atEntry = Math.hypot(ghost.x - layout.entry.x, ghost.y - layout.entry.y) <= DOOR_ATTACK_RANGE;
  if (atEntry && target.doorHp > 0) {
    damageDormDoor(s, target, atk * (ghost.path === "corrosive" ? 1.25 : 1));
    if (target.status !== "active") return;
  }
  // 扑到床边：啃咬床铺，并逐个击倒宿舍里的角色（优先 AI）
  if (target.status === "active" && isAtBed(s, target, ghost.x, ghost.y)) {
    damageDormBed(s, target, atk * 1.2, ghost);
    if (target.status === "active") killPlayerAtBed(s, ghost, target);
    return;
  }
  // 门破后闯入宿舍：优先拆掉靠近自己的建筑（防御塔等耐久不高；门口撞门时不会触发）
  const nearBuilding = target.buildings.find(
    (b) => b.hp > 0 && Math.hypot(b.x - ghost.x, b.y - ghost.y) <= 0.75,
  );
  if (nearBuilding && !(atEntry && target.doorHp > 0)) {
    nearBuilding.hp -= atk;
    applyThorns(ghost, nearBuilding, target);
    if (nearBuilding.hp <= 0) destroyBuilding(s, target, nearBuilding);
    return;
  }
  // 朝目标宿舍寻路：房门未破时只能走到门外入口格，门被撞破后才前往双人床
  const free = bfs(s, { x: cx, y: cy }, target.id, false);
  const slow = slowFactorAt(s, ghost.x, ghost.y);
  if (free.length > 0) {
    advance(ghost, free[0], ghost.speed * slow);
  } else if (!(atEntry && target.doorHp > 0)) {
    // 无自由路径（门破后被屏障封死等）：撞墙拆墙
    const brk = bfs(s, { x: cx, y: cy }, target.id, true);
    const next = brk[0];
    if (next) {
      const wall = target.buildings.find((b) => b.kind === "wall" && b.x === next.x && b.y === next.y && b.hp > 0);
      if (wall) {
        wall.hp -= atk;
        applyThorns(ghost, wall, target);
        if (wall.hp <= 0) destroyBuilding(s, target, wall);
      } else {
        advance(ghost, next, ghost.speed * slow);
      }
    }
  }
}

/** 屏障 Lv3+【荆棘】：猛鬼每次拆墙都会受到反伤（击退赏金归该宿舍） */
function applyThorns(ghost: GhostState, b: Building, dorm: DormState): void {
  if (b.kind !== "wall") return;
  const thorns = buildingStats("wall", b.level).thorns ?? 0;
  if (thorns <= 0) return;
  ghost.hp = Math.max(0, ghost.hp - thorns);
  ghost.lastHitDorm = dorm.id;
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
  // 只有已上床的 AI 才算入住该宿舍（走向宿舍途中 dormId 为空）
  const ais = s.players.filter((p) => p.isAI && p.alive && p.inBed && p.dormId === dorm.id);
  if (ais.length === 0) return;
  if (s.elapsed % 18 !== 0) return;
  const name = ais[0].name;
  const hasHuman = s.players.some((p) => !p.isAI && p.dormId === dorm.id);
  const canPlace = dorm.buildings.length < MAX_BUILDINGS && freeBuildCells(s, dorm).length > 0;
  const build = (kind: BuildingKind): boolean => {
    if (!canPlace || dorm.coins < buildingInfo[kind].cost) return false;
    const cell = freeBuildCells(s, dorm)[0];
    if (!cell) return false;
    buildStructure(s, dorm, kind, cell.x, cell.y, name);
    return true;
  };
  const turrets = dorm.buildings.filter((b) => b.kind === "turret");
  // 和真人同住：只补基础炮塔，不替真人花钱升级（保留原有行为）
  if (hasHuman || turrets.length === 0) {
    build("turret");
    return;
  }
  // 只有 AI 的宿舍：按局势补防线——房门告急先修，再补寒冰控场，其余优先升级炮塔（升级质变更划算）
  const has = (kind: BuildingKind) => dorm.buildings.some((b) => b.kind === kind);
  if (dorm.doorHp > 0 && dorm.doorHp < dorm.doorMaxHp * 0.5 && !has("repair") && build("repair")) return;
  if (turrets.length >= 2 && !has("frost") && build("frost")) return;
  const weakest = [...turrets].filter((b) => b.level < MAX_BUILDING_LEVEL).sort((a, b) => a.level - b.level)[0];
  if (weakest && dorm.coins >= buildingUpgradeCost("turret", weakest.level) + (turrets.length < 3 ? buildingInfo.turret.cost : 0)) {
    upgradeBuilding(s, dorm, weakest, name);
    return;
  }
  build("turret");
}

/* ------------------------------------------------------------------ */
/* 主循环 tick（房间每秒调用一次；高频位置同步见 syncMovement）          */
/* ------------------------------------------------------------------ */
export function tick(s: MatchState, now: number = Date.now()): void {
  if (s.status !== "playing") return;
  if (!(s.duo?.night && s.pickLeft > 0)) s.elapsed++;
  if (s.duo) return tickDuo(s, now);

  // 0) 玩家移动积分：按真实经过时间推进（上床/阵亡/失守/无方向不移动）
  syncMovement(s, now);

  // 0.5) 开局准备阶段：30 秒内可自由走进任意宿舍，期间不刷怪；已上床的角色所在宿舍照常结算经济（可提前建造）
  if (s.pickLeft > 0) {
    s.pickLeft--;
    if (s.pickLeft <= 0) finishDormPick(s);
  }

  // 1) 各宿舍独立经济 / 维修 / 冻结恢复 / AI 行为（准备阶段只结算经济，不触发 AI 自动建造）
  for (const dorm of s.dorms) {
    if (dorm.status !== "active") continue;
    if (!s.players.some((p) => p.dormId === dorm.id && p.alive)) continue;
    const income =
      bedIncomePerSecond(dorm.bedLevel) +
      dorm.buildings
        .filter((b) => b.kind === "generator" || b.kind === "mine")
        .reduce((n, b) => n + (buildingStats(b.kind, b.level).coins ?? 0), 0);
    dorm.coins += income;
    // 游戏机产出闪电（矿石机用闪电购买）
    dorm.lightning += dorm.buildings
      .filter((b) => b.kind === "console")
      .reduce((n, b) => n + (buildingStats("console", b.level).lightning ?? 0), 0);
    const repairs = dorm.buildings.filter((b) => b.kind === "repair");
    if (dorm.doorHp > 0 && repairs.length > 0) {
      const critical = dorm.doorHp < dorm.doorMaxHp * 0.3;
      const repair = repairs.reduce((n, b) => {
        const amount = buildingStats("repair", b.level).repair ?? 0;
        // Lv5【急救】：房门低于 30% 时修复量翻倍
        return n + (critical && b.level >= 5 ? amount * 2 : amount);
      }, 0);
      dorm.doorHp = Math.min(dorm.doorMaxHp, dorm.doorHp + repair);
    }
    // Lv3【全屋维护】：维修站顺带修复本宿舍受损建筑
    const buildingRepair = repairs.reduce((n, b) => n + (buildingStats("repair", b.level).repairBuildings ?? 0), 0);
    if (buildingRepair > 0) {
      for (const b of dorm.buildings) {
        if (b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + buildingRepair);
      }
    }
    if (dorm.frozen > 0) dorm.frozen--;
    if (s.pickLeft <= 0) aiAct(s, dorm);
  }

  // 准备阶段不刷怪、猛鬼不行动
  if (s.pickLeft > 0) return;

  if (s.interLeft > 0) {
    s.interLeft--;
    if (s.interLeft <= 0) spawnWave(s);
    return;
  }
  if (s.ghosts.length === 0) return;

  // 2) 炮塔齐射（被寒潮冻结的宿舍炮塔不工作；Lv3+ 激光炮抗冻，冻结时以 50% 威力开火）
  //    伤害与射程按 buildingStats 的等级曲线结算，Lv3/Lv5 里程碑特效在这里生效
  const freezePulse = s.elapsed % 6 === 0;
  for (const ghost of s.ghosts) {
    if (ghost.hp <= 0) continue;
    let dmg = 0;
    let hitBy: string | null = null;
    const lowHp = ghost.hp < ghost.maxHp * 0.3;
    for (const dorm of s.dorms) {
      if (dorm.status !== "active") continue;
      for (const b of dorm.buildings) {
        if (b.kind !== "turret" && b.kind !== "laser") continue;
        const st = buildingStats(b.kind, b.level);
        if (Math.hypot(b.x - ghost.x, b.y - ghost.y) > (st.range ?? 0)) continue;
        let hit = st.damage ?? 0;
        if (dorm.frozen > 0) {
          if (b.kind === "laser" && b.level >= 3) hit *= 0.5;
          else continue;
        }
        if (b.kind === "turret") {
          if (b.level >= 3 && ghost.summonKind) hit *= 2;
          if (b.level >= 5 && lowHp) hit *= 1.5;
        } else if (b.level >= 5 && !ghost.summonKind) {
          hit *= 1.3;
        }
        dmg += hit;
        hitBy = hitBy ?? dorm.id;
      }
    }
    if (dmg > 0) {
      if (frostBrittleAt(s, ghost.x, ghost.y)) dmg *= 1.15;
      ghost.hp = Math.max(0, ghost.hp - Math.round(dmg));
      if (hitBy) ghost.lastHitDorm = hitBy;
    }
    // Lv3+ 寒冰装置【冻结脉冲】：每 6 秒让范围内猛鬼僵直 1 秒
    if (freezePulse && ghost.hp > 0) {
      const chilled = s.dorms.some(
        (d) =>
          d.status === "active" &&
          d.buildings.some(
            (b) =>
              b.kind === "frost" &&
              b.level >= 3 &&
              Math.hypot(b.x - ghost.x, b.y - ghost.y) <= (buildingStats("frost", b.level).range ?? FROST_RANGE),
          ),
      );
      if (chilled) ghost.stun = Math.max(ghost.stun, 1);
    }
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
/**
 * 服务端权威建造：房间内除双人床以外的任意空地板格都可以建造任意建筑，
 * 校验位置、占用、数量上限与金币。
 */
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
    throw new Error("请先选择房间里的空地板");
  }
  const layout = layoutOf(s, dorm.id);
  if (!isDormInterior(layout, x, y) || mapOf(s).isBedSpot(x, y)) {
    throw new Error("只能建在自己房间的空地板上（床铺与房门除外）");
  }
  if (dorm.buildings.some((b) => b.x === x && b.y === y)) throw new Error("该位置已有建筑");
  if (dorm.buildings.length >= MAX_BUILDINGS) throw new Error("建筑数量已达上限");
  const info = buildingInfo[kind];
  if (!info) throw new Error("未知建筑类型");
  const lightningCost = info.lightningCost ?? 0;
  const techCost = info.techCost ?? 0;
  if (dorm.coins < info.cost) throw new Error(lightningCost > 0 ? "闪电不足" : "金币不足");
  if (dorm.lightning < lightningCost) throw new Error("闪电不足");
  if (dorm.tech < techCost) throw new Error("科技点不足");
  dorm.coins -= info.cost;
  dorm.lightning -= lightningCost;
  dorm.tech -= techCost;
  const maxHp = buildingMaxHp(kind, 1);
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
  const costText = [
    info.cost > 0 ? `${info.cost} 金币` : "",
    lightningCost > 0 ? `${lightningCost} 闪电` : "",
    techCost > 0 ? `${techCost} 科技` : "",
  ]
    .filter(Boolean)
    .join(" + ");
  pushLog(s, `${actorName ? `${actorName} 在 ` : ""}${dorm.name} 建造了${info.name}（${costText}）`);
  return building;
}

/** 服务端权威升级：校验等级上限与资源，按等级曲线提升属性并播报具体变化 */
export function upgradeBuilding(s: MatchState, dorm: DormState, building: Building, actorName?: string): void {
  if (building.level >= MAX_BUILDING_LEVEL) throw new Error("建筑已达到最高等级");
  const cost = buildingUpgradeCost(building.kind, building.level);
  const techCost = buildingTechCost(building.kind, building.level);
  if (dorm.coins < cost) throw new Error("金币不足");
  if (dorm.tech < techCost) throw new Error("科技点不足");
  const before = buildingStats(building.kind, building.level);
  dorm.coins -= cost;
  dorm.tech -= techCost;
  building.level++;
  const after = buildingStats(building.kind, building.level);
  const hpIncrease = Math.max(0, after.maxHp - before.maxHp);
  building.maxHp = Math.max(building.maxHp + hpIncrease, after.maxHp);
  building.hp = Math.min(building.maxHp, building.hp + hpIncrease);
  const gains: string[] = [];
  if (after.damage !== undefined) gains.push(`伤害 ${before.damage} → ${after.damage}/秒`);
  if (after.range !== undefined && after.range !== before.range) gains.push(`范围 ${before.range} → ${after.range} 格`);
  if (after.slow !== undefined) gains.push(`减速 ${Math.round((before.slow ?? 0) * 100)}% → ${Math.round(after.slow * 100)}%`);
  if (after.repair !== undefined) gains.push(`修门 ${before.repair} → ${after.repair}/秒`);
  if (after.coins !== undefined) gains.push(`金币 ${before.coins} → ${after.coins}/秒`);
  if (after.lightning !== undefined) gains.push(`闪电 ${before.lightning} → ${after.lightning}/秒`);
  if (building.kind === "wall") gains.push(`耐久上限 ${before.maxHp} → ${after.maxHp}`);
  const perk = after.perks.find((p) => !before.perks.includes(p));
  pushLog(
    s,
    `${actorName ? `${actorName}：` : ""}${dorm.name} 的${buildingInfo[building.kind].name}升级到 Lv${building.level}（${gains.join("，")}${perk ? `；解锁【${perk}】` : ""}）`,
  );
}

/**
 * 未入住宿舍的真人自动分房：优先与其他真人同宿舍，其次选人数最少的宿舍。
 * 游戏中新加入的真人会从走廊出生，再自行走进宿舍。
 */
export function autoAssignDorm(s: MatchState, p: PlayerState): void {
  if (s.duo) return seatDuo(s, p);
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
      playerCanStandAt(p, Math.floor(p.x), Math.floor(p.y), false, s);
    if (!valid) spawnPlayerInCorridor(s, p);
  }
}

/**
 * AI 选宿舍：只写入 aiTargetDormId（AI 走到床上后才写入 dormId 占用席位）。
 * 优先陪伴落单的真人，其次分散到空宿舍；计算占用时把其他 AI 的目标宿舍也算上，避免多个 AI 抢同一间。
 */
function assignDormToAI(s: MatchState, ai: PlayerState): void {
  const count = (dormId: string) =>
    s.players.filter(
      (p) =>
        p.id !== ai.id &&
        (p.dormId === dormId || (p.isAI && !p.dormId && p.aiTargetDormId === dormId)),
    ).length;
  const candidates = s.dorms.filter((d) => count(d.id) < DORM_CAPACITY);
  if (candidates.length === 0) {
    ai.aiTargetDormId = null;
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
  ai.aiTargetDormId = pool[Math.floor(nextRand(s) * pool.length)].id;
}

/**
 * 30 秒准备阶段结束：未选宿舍的真人自动分配（优先同住）、超员 AI 让位、未入住/未上床的 AI 分配目标宿舍并继续走向床铺；
 * 随后生成本关猛鬼（走廊奖励在准备阶段开始时已刷新，未拾取的仍在原地）。
 * 真人位置不变（还在走廊/床边的玩家仍可继续走进宿舍并上床）。
 */
export function finishDormPick(s: MatchState): void {
  if (s.status !== "playing") return;
  s.pickLeft = 0;
  // 已有猛鬼说明本关已经开战，避免重复触发
  if (s.ghosts.length > 0) return;
  const humans = s.players.filter((p) => !p.isAI);
  for (const h of humans) {
    if (h.dormId && s.dorms.some((d) => d.id === h.dormId)) continue;
    h.dormId = null;
    const other = humans.find((o) => o.id !== h.id && o.dormId);
    if (other && s.players.filter((x) => x.dormId === other.dormId && !x.isAI).length < DORM_CAPACITY) {
      h.dormId = other.dormId;
      continue;
    }
    // 优先空宿舍（不挤走已上床的 AI），其次真人最少的宿舍；都住人时优先有未上床 AI 的宿舍
    const occ = (id: string) => s.players.filter((x) => x.dormId === id).length;
    const humanOcc = (id: string) => s.players.filter((x) => x.dormId === id && !x.isAI).length;
    const idleAi = (id: string) => s.players.filter((x) => x.dormId === id && x.isAI && !x.inBed).length;
    const target = [...s.dorms].sort((a, b) => {
      const oa = occ(a.id);
      const ob = occ(b.id);
      if ((oa === 0) !== (ob === 0)) return oa === 0 ? -1 : 1;
      const ha = humanOcc(a.id);
      const hb = humanOcc(b.id);
      if (ha !== hb) return ha - hb;
      return idleAi(b.id) - idleAi(a.id);
    })[0];
    h.dormId = target.id;
  }
  // 超出容量的 AI 先让位（真人优先）
  for (const d of s.dorms) {
    const occ = s.players.filter((p) => p.dormId === d.id);
    if (occ.length > DORM_CAPACITY) {
      for (const ai of occ.filter((p) => p.isAI).slice(0, occ.length - DORM_CAPACITY)) {
        evictAI(s, ai);
      }
    }
  }
  // 还没有目标宿舍的 AI（被让位/目标已满）：分配目标，之后继续从当前位置走向床铺
  for (const ai of s.players.filter((p) => p.isAI)) {
    if (!ai.dormId && !ai.aiTargetDormId) assignDormToAI(s, ai);
  }
  // 有人入住的房间确认有床（AI 还在路上的目标房间也先铺好），没人住的房间收回床铺
  settleBeds(s);
  for (const ai of s.players.filter((p) => p.isAI && p.alive && !p.dormId && p.aiTargetDormId)) {
    const target = s.dorms.find((d) => d.id === ai.aiTargetDormId);
    if (target) target.bedPlaced = true;
  }
  spawnWave(s);
  pushLog(s, "准备时间结束，猛鬼来袭！还没上床的玩家请尽快走到床边");
}

/** 本关扩建房间的随机种子：取自对局随机源的当前值（只读，不推进主随机序列）与房间号 */
function roomSeed(s: MatchState): number {
  let h = s.rngState | 0;
  for (let i = 0; i < s.roomId.length; i++) h = Math.imul(h ^ s.roomId.charCodeAt(i), 16777619);
  return h | 0;
}

/** 每关开局重新生成地图：六间固定宿舍 + 随机扩建房间；所有宿舍按新地图重建并重置 */
function rollLevelMap(s: MatchState): void {
  s.extraRooms = generateExtraRooms(roomSeed(s), s.wave);
  const view = mapOf(s);
  s.dorms = view.rooms.map((layout) => {
    const prev = s.dorms.find((d) => d.id === layout.id);
    const dorm = prev ? { ...prev, name: layout.name, index: layout.index } : createDorm(layout);
    resetDormForLevel(dorm);
    return dorm;
  });
  syncBank(s);
  const names = view.rooms.filter((r) => r.extra).map((r) => r.name);
  if (names.length > 0) pushLog(s, `本关新开放扩建房间：${names.join("、")}（房间形状每关随机，有人走进才会铺床）`);
}

function startMatch(s: MatchState): void {
  // 1) 真人回到走廊，本关重新选房/准备（每关开局都有 30 秒准备时间；wave 已在过关时 +1，首次开局为 1）
  for (const h of s.players.filter((p) => !p.isAI)) {
    h.dormId = null;
    h.aiTargetDormId = null;
    h.inBed = false;
    h.alive = true;
  }
  // 2) 生成本关地图（固定宿舍 + 随机扩建房间）
  rollLevelMap(s);
  // 3) 四名 AI 伙伴：首次开局创建，之后复用；全部从走廊出生，各自走向预先分配的目标宿舍（尽量分散）。
  //    AI 默认住六间固定宿舍，扩建房间留给真人挑选（被挤走/满员时才会改去扩建房间）
  const pool = s.dorms.filter((d) => DORM_LAYOUTS.some((l) => l.id === d.id));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand(s) * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  for (let i = 0; i < AI_NAMES.length; i++) {
    let ai = s.players.find((p) => p.isAI && p.id === `ai-${i + 1}`);
    if (!ai) {
      ai = {
        id: `ai-${i + 1}`,
        name: AI_NAMES[i],
        ready: true,
        alive: true,
        connected: false,
        isAI: true,
        dormId: null,
        aiTargetDormId: null,
        pickupsThisWave: 0,
        spectatingDormId: null,
      };
      s.players.push(ai);
    }
    ai.alive = true;
    ai.dormId = null;
    ai.inBed = false;
    ai.pickupsThisWave = 0;
    ai.spectatingDormId = null;
    ai.aiTargetDormId = pool[i % pool.length]?.id ?? null;
  }
  // 3) 重置全部宿舍并进入 30 秒准备阶段：走廊奖励开局即刷新，期间不刷怪
  s.status = "playing";
  s.endReason = null;
  s.elapsed = 0;
  s.interLeft = 0;
  s.pickLeft = DORM_PICK_SECONDS;
  s.ghosts = [];
  s.groundLoot = [];
  for (const p of s.players) {
    p.alive = true;
    p.pickupsThisWave = 0;
    p.spectatingDormId = null;
    spawnPlayerInCorridor(s, p);
  }
  spawnCorridorLoot(s);
  pushLog(s, `第 ${s.wave} 关准备开始！${DORM_PICK_SECONDS} 秒内走进想住的宿舍、走到床边点击上床；走廊奖励已刷新，走到奖励旁点击奖励拾取（不会自动拾取）`);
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
      moveTarget: null,
      moveAt: Date.now(),
    }));
  const keep = { collection: s.collection, pity: s.pity, rngState: s.rngState, boxesOpened: s.boxesOpened };
  const fresh = createMatch(s.roomId, s.duo ? "duo" : "classic");
  if (s.duo) for (const h of humans) {
    delete h.coins;
    delete h.duoSeat;
  }
  delete s.exploreClock;
  delete s.eventSecret;
  Object.assign(s, fresh, keep, { players: humans });
  s.log.unshift(s.duo ? "宿舍已重置，点击继续即可开始守夜" : "宿舍已重置，点击继续即可开始守夜（每关开局有 30 秒准备时间）");
}

/* ------------------------------------------------------------------ */
/* 动作处理（服务端权威校验）                                          */
/* ------------------------------------------------------------------ */
function requirePlayer(s: MatchState, id: string): PlayerState {
  const p = s.players.find((x) => x.id === id);
  if (!p) throw new Error("玩家不在房间");
  return p;
}

export function applyAction(s: MatchState, id: string, a: ClientAction, now = s.elapsed * 1000): void {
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
    if (!humans.every((x) => x.connected !== false && x.ready)) throw new Error("等待双方都准备好");
    if (s.duo) {
      for (const h of humans) seatDuo(s, h);
      s.status = "playing";
      if (a.night) return beginNight(s, a.blind, a.p9, a.p9b, a.p10, a.p12, a.mix, a.field);
      s.interLeft = DUO_WAVES[0];
      pushLog(s, "两人已入住，每人 80 金币。快升级床铺、建造防线！");
    } else startMatch(s);
    return;
  }
  if (a.type === "restart") {
    const humans = s.players.filter((x) => !x.isAI);
    if (humans.length !== 2) throw new Error("需要两位真人玩家");
    if (s.status !== "ended") throw new Error("本局尚未结束");
    resetMatch(s);
    return;
  }
  if (a.type === "endless") {
    if (!s.duo) throw new Error("旧版不支持此指令");
    return continueEndless(s);
  }
  if (s.duo) return actDuo(s, p, a, now);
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
    p.moveTarget = null;
    p.moveAt = Date.now();
    return;
  }
  // 点击移动（手机触屏与桌面通用）：服务端 BFS 寻路，走到点击位置（不可站立格自动走到最近可达位置）
  if (a.type === "move-to") {
    if (p.inBed) throw new Error("已上床，本关内不能再移动");
    const tx = Math.round(Number(a.x));
    const ty = Math.round(Number(a.y));
    if (!Number.isFinite(tx) || !Number.isFinite(ty) || tx < 0 || ty < 0 || tx >= GRID_COLS || ty >= GRID_ROWS) {
      throw new Error("目标位置超出地图");
    }
    const allowAnyDorm = s.pickLeft > 0 || !p.dormId;
    const fx = Math.floor(p.x as number);
    const fy = Math.floor(p.y as number);
    const { dist } = playerReach(s, p, fx, fy, allowAnyDorm);
    // 选择离点击位置最近的可达站立格：点床会走到床边、点墙会走到墙外最近的地板/走廊、点其他宿舍会走到可达的最近处
    let bestKey: string | null = null;
    let bestD = Infinity;
    dist.forEach((_d, key) => {
      const [cx, cy] = key.split(",").map(Number);
      const d = Math.hypot(cx - tx, cy - ty);
      if (d < bestD - 1e-9) {
        bestD = d;
        bestKey = key;
      }
    });
    if (!bestKey) throw new Error("无法到达该位置");
    const [gx, gy] = (bestKey as string).split(",").map(Number);
    p.moveDx = 0;
    p.moveDy = 0;
    p.moveAt = Date.now();
    p.moveTarget = gx === fx && gy === fy ? null : { x: gx, y: gy };
    return;
  }
  const dorm = dormOfPlayer(s, p);
  if (!dorm) throw new Error("尚未进入宿舍");
  if (dorm.status !== "active") throw new Error("本宿舍已失守，只能观战");
  // 上床前触控只负责移动：建造 / 升级 / 拆除都必须先走到床边并上床（参考躺平发育）
  const needsBed = a.type === "build" || a.type === "upgrade-building" || a.type === "sell" || a.type === "upgrade-door" || a.type === "upgrade-bed";
  if (needsBed && !p.inBed) throw new Error("请先走到床边点击上床，上床后才能建造/升级/拆除");

  switch (a.type) {
    case "bed": {
      if (p.inBed) throw new Error("你已经在床上了");
      const px = p.x as number;
      const py = p.y as number;
      const nearest = nearestBedDistance(dorm.id, px, py, mapOf(s));
      if (nearest.distance > BED_REACH) throw new Error("请先走到床边再上床");
      placeBed(s, dorm, p);
      p.inBed = true;
      p.x = nearest.cell.x + 0.5;
      p.y = nearest.cell.y + 0.5;
      p.moveDx = 0;
      p.moveDy = 0;
      p.moveTarget = null;
      p.moveAt = Date.now();
      pushLog(s, `${p.name} 上床了（本关内不可自由移动；点击房间里的空地可建造，点击房门/床/建筑可升级或拆除）`);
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
      pushLog(
        s,
        `${dorm.name} 房门升级到 Lv${dorm.doorLevel}（耐久上限 +${DOOR_UPGRADE_HP}，耐久回满；${doorBuffText(dorm.doorLevel)}）`,
      );
      break;
    }
    case "upgrade-bed": {
      // 床铺升级只提升金币产出，不增加床铺耐久（床不是主要防线，靠房门与防御塔抵挡猛鬼）
      const cost = bedUpgradeCost(dorm.bedLevel);
      if (dorm.coins < cost) throw new Error("金币不足");
      const before = bedIncomePerSecond(dorm.bedLevel);
      dorm.coins -= cost;
      dorm.bedLevel++;
      const after = bedIncomePerSecond(dorm.bedLevel);
      pushLog(s, `${dorm.name} 双人床升级到 Lv${dorm.bedLevel}（金币产出 ${before} → ${after}/秒）`);
      break;
    }
    case "upgrade-building": {
      const building = dorm.buildings.find((b) => b.x === a.x && b.y === a.y);
      if (!building) throw new Error("这里没有建筑");
      upgradeBuilding(s, dorm, building);
      break;
    }
    case "build": {
      buildStructure(s, dorm, a.kind, a.x, a.y, p.name);
      break;
    }
    case "sell": {
      // 只能拆自己房间的建筑；其他人全部阵亡/失守的宿舍也可以点进去拆除，返还金币归自己宿舍
      const otherId = a.dormId && a.dormId !== dorm.id ? a.dormId : null;
      let targetDorm = dorm;
      if (otherId) {
        const other = s.dorms.find((d) => d.id === otherId);
        if (!other) throw new Error("宿舍不存在");
        if (s.players.some((o) => o.dormId === other.id && o.alive)) {
          throw new Error("只能拆除自己宿舍或已无人存活宿舍的建筑");
        }
        targetDorm = other;
      }
      const b = targetDorm.buildings.find((x) => x.x === a.x && x.y === a.y);
      if (!b) throw new Error("这里没有建筑");
      const refund = Math.floor(buildingInfo[b.kind].cost * 0.5);
      const refundLightning = Math.floor((buildingInfo[b.kind].lightningCost ?? 0) * 0.5);
      targetDorm.buildings = targetDorm.buildings.filter((x) => x.id !== b.id);
      dorm.coins += refund;
      dorm.lightning += refundLightning;
      const refundText = [refund > 0 ? `${refund} 金币` : "", refundLightning > 0 ? `${refundLightning} 闪电` : ""]
        .filter(Boolean)
        .join(" + ");
      pushLog(
        s,
        otherId
          ? `拆除了 ${targetDorm.name} 的${buildingInfo[b.kind].name}，返还 ${refundText} 到 ${dorm.name}`
          : `拆除了 ${dorm.name} 的${buildingInfo[b.kind].name}，返还 ${refundText}`,
      );
      break;
    }
    case "open-box": {
      const info = boxInfo[a.box];
      if (dorm.coins < info.coins || dorm.tech < info.tech || dorm.teamEnergy < info.energy || dorm.abyssShards < info.shards) {
        throw new Error("资源不足");
      }
      dorm.coins -= info.coins;
      dorm.tech -= info.tech;
      if (info.energy > 0 || info.shards > 0) {
        // 团队能量 / 深渊碎片是全队共享的跨关奖励：所有宿舍显示同一份，消耗时一起扣
        const bank = s.bank ?? { teamEnergy: 0, abyssShards: 0 };
        bank.teamEnergy = Math.max(0, bank.teamEnergy - info.energy);
        bank.abyssShards = Math.max(0, bank.abyssShards - info.shards);
        s.bank = bank;
        for (const d of s.dorms) {
          d.teamEnergy = Math.max(0, d.teamEnergy - info.energy);
          d.abyssShards = Math.max(0, d.abyssShards - info.shards);
        }
      }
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
        for (const g of targets) {
          g.hp = Math.max(0, g.hp - x.value);
          g.lastHitDorm = dorm.id;
        }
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
