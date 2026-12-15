import {
  BED_CELLS,
  BUILD_SLOTS,
  DOOR_CELLS,
  FROST_RANGE,
  MAX_BUILDINGS,
  TURRET_RANGE,
  boxInfo,
  buildingInfo,
  buildingBaseHp,
  buildingUpgradeCost,
  MAX_BUILDING_LEVEL,
  dupeCoins,
  LOOT_POOL,
} from "../src/game/catalog";
import type {
  BoxKind,
  Building,
  ClientAction,
  GameState,
  GhostPath,
  GhostState,
  Loot,
  PlayerState,
  Rarity,
} from "../src/game/types";
import { rarityNames } from "../src/game/types";

const RARITIES: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];
const SEED = 20261215;
const MAX_LOG = 40;

/* ------------------------------------------------------------------ */
/* 可控随机数（mulberry32）：随机源保存在游戏状态里，可注入可复现        */
/* ------------------------------------------------------------------ */
export function nextRand(s: GameState): number {
  s.rngState = (s.rngState + 0x6d2b79f5) | 0;
  let t = s.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function setSeed(s: GameState, seed: number): void {
  s.rngState = seed | 0;
}

/* ------------------------------------------------------------------ */
/* 网格                                                                */
/* ------------------------------------------------------------------ */
export const FLOOR_MIN_X = 1;
export const FLOOR_MAX_X = 10;
export const FLOOR_MIN_Y = 1;
export const FLOOR_MAX_Y = 5;

export function isDoor(x: number, y: number): boolean {
  return DOOR_CELLS.some((d) => d.x === x && d.y === y);
}

function inFloor(x: number, y: number): boolean {
  return x >= FLOOR_MIN_X && x <= FLOOR_MAX_X && y >= FLOOR_MIN_Y && y <= FLOOR_MAX_Y;
}

function isBed(x: number, y: number): boolean {
  return BED_CELLS.some((b) => b.x === x && b.y === y);
}

function wallAt(s: GameState, x: number, y: number): Building | undefined {
  return s.buildings.find((b) => b.kind === "wall" && b.x === x && b.y === y && b.hp > 0);
}

function walkable(s: GameState, x: number, y: number): boolean {
  return isDoor(x, y) || (inFloor(x, y) && !wallAt(s, x, y));
}

/**
 * 网格寻路：passWall=false 时屏障不可通行；passWall=true 时屏障可通行
 * 但代价更高（猛鬼会选择绕行，绕不开就撞墙拆墙）。返回从 from 出发的路径格子。
 */
export function bfs(
  s: GameState,
  from: { x: number; y: number },
  passWall: boolean,
): { x: number; y: number }[] {
  // Dijkstra：普通地面代价为 1，屏障在 passWall 模式下代价为 10。
  // 旧实现比较队首时始终拿 frontier[0] 作基准，可能弹出非最短节点。
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const startKey = `${from.x},${from.y}`;
  const targetKeys = new Set(BED_CELLS.map((b) => `${b.x},${b.y}`));
  const frontier: { x: number; y: number; cost: number }[] = [{ ...from, cost: 0 }];
  dist.set(startKey, 0);
  let best: string | null = null;

  while (frontier.length > 0) {
    frontier.sort((a, b) => a.cost - b.cost);
    const cur = frontier.shift()!;
    const ck = `${cur.x},${cur.y}`;
    if (cur.cost !== dist.get(ck)) continue; // 丢弃已过期的队列项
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
      if (!isDoor(n.x, n.y) && !inFloor(n.x, n.y)) continue;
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
  const path: { x: number; y: number }[] = [];
  let cursor: string | undefined = best;
  while (cursor && cursor !== startKey) {
    const [x, y] = cursor.split(",").map(Number);
    path.unshift({ x, y });
    cursor = prev.get(cursor);
  }
  return path;
}

/* ------------------------------------------------------------------ */
/* 建局                                                                */
/* ------------------------------------------------------------------ */
export function createGame(roomId: string): GameState {
  return {
    roomId,
    status: "lobby",
    wave: 1,
    elapsed: 0,
    interLeft: 0,
    doorHp: 1000,
    doorMaxHp: 1000,
    bedHp: 400,
    bedMaxHp: 400,
    bedLevel: 1,
    coins: 300,
    tech: 0,
    teamEnergy: 0,
    abyssShards: 0,
    buildings: [],
    groundLoot: [],
    players: [],
    ghost: {
      hp: 0,
      maxHp: 0,
      attack: 0,
      path: "brute",
      evolution: 0,
      rage: 0,
      x: 5,
      y: 0,
      speed: 1,
      stun: 0,
      boost: 0,
      chill: 0,
    },
    inventory: [],
    collection: {},
    pity: { epic: 0, legendary: 0 },
    rngState: SEED,
    dropSeq: 0,
    lastDrops: [],
    boxesOpened: 0,
    log: ["宿舍已生成，等待两位玩家。"],
  };
}

function pushLog(s: GameState, msg: string): void {
  s.log.unshift(msg);
  if (s.log.length > MAX_LOG) s.log.length = MAX_LOG;
}

/* ------------------------------------------------------------------ */
/* 猛鬼                                                                */
/* ------------------------------------------------------------------ */
function pickRoute(s: GameState): GhostPath {
  const n = (kind: string) => s.buildings.filter((b) => b.kind === kind).length;
  let pool: GhostPath[];
  if (n("wall") >= 2) pool = ["corrosive", "shade", "brute", "corrosive", "frost"];
  else if (n("turret") >= 3) pool = ["brute", "brute", "frost", "shade"];
  else if (n("repair") >= 1) pool = ["corrosive", "brute", "shade", "frost"];
  else pool = ["brute", "shade", "corrosive", "frost"];
  return pool[Math.floor(nextRand(s) * pool.length)];
}

/** 兼容保留：外部仍可调用 evolve 提升猛鬼（测试与老接口） */
export function evolve(s: GameState, p: GhostPath): void {
  s.ghost.path = p;
  s.ghost.evolution++;
  s.ghost.maxHp = Math.round(s.ghost.maxHp * 1.12);
  s.ghost.hp = Math.min(s.ghost.maxHp, s.ghost.hp + Math.round(s.ghost.maxHp * 0.12));
  s.ghost.attack += p === "brute" ? 8 : p === "corrosive" ? 5 : 3;
  pushLog(s, "猛鬼进化：" + p);
}

/** 每关生成独立地面奖励；奖励先到先得，高关卡提高每人拾取额度。 */
function spawnGroundLoot(s: GameState): void {
  // 只从可用地板格中抽取：排除建筑位与床铺，避免奖励落在不可达/不可交互的格子上。
  const candidates: { x: number; y: number }[] = [];
  for (let x = 1; x <= 10; x++) {
    for (let y = 1; y <= 5; y++) {
      if (BUILD_SLOTS.some((slot) => slot.x === x && slot.y === y)) continue;
      if (BED_CELLS.some((bed) => bed.x === x && bed.y === y)) continue;
      candidates.push({ x, y });
    }
  }
  const drops: GameState["groundLoot"] = [];
  const count = Math.min(8, candidates.length);
  for (let i = 0; i < count; i++) {
    const cell = candidates.splice(Math.floor(nextRand(s) * candidates.length), 1)[0];
    const roll = nextRand(s);
    drops.push({
      id: `loot-${s.wave}-${i}-${Math.floor(nextRand(s) * 1679616).toString(36)}`,
      kind: roll < 0.62 ? "coins" : roll < 0.88 ? "tech" : "repair",
      amount: roll < 0.62 ? 35 + s.wave * 5 : roll < 0.88 ? 1 + Math.floor(s.wave / 4) : 60 + s.wave * 8,
      x: cell.x,
      y: cell.y,
    });
  }
  s.groundLoot = drops;
  for (const player of s.players) player.pickupsThisWave = 0;
}

/** 波次生成：动态难度 + AI 自选进化路线 */
export function spawnWave(s: GameState): void {
  const power =
    s.buildings.reduce((n, b) => n + buildingInfo[b.kind].cost * b.level, 0) +
    s.bedLevel * 120 +
    s.coins * 0.3;
  const ratio = Math.min(1.8, Math.max(0.6, power / (900 + 450 * s.wave)));
  const route = pickRoute(s);
  const prevEvo = s.ghost.evolution;
  const prevPath = s.ghost.path;
  const ghost: GhostState = {
    hp: 0,
    maxHp: Math.round(500 * Math.pow(1.25, s.wave - 1) * (0.75 + 0.45 * ratio)),
    attack: Math.round((16 + 4 * (s.wave - 1)) * (0.85 + 0.25 * ratio)),
    path: route,
    evolution: prevEvo + (route !== prevPath ? 1 : 0),
    rage: 0,
    x: 5,
    y: 0,
    speed: s.wave >= 6 ? 1.15 : 1,
    stun: 0,
    boost: 0,
    chill: 0,
  };
  ghost.hp = ghost.maxHp;
  s.ghost = ghost;
  spawnGroundLoot(s);
  pushLog(s, `第 ${s.wave} 波：猛鬼逼近（路线：${route}），地面奖励已刷新`);
}

function onGhostDown(s: GameState): void {
  s.wave++;
  // 每一关独立开局：所有局内资源、建筑、床门等级与背包全部归零重置。
  // 永久图鉴、保底统计、对局随机数流与玩家身份不跨关清除。
  s.coins = 300;
  s.tech = 0;
  s.teamEnergy = 0;
  s.abyssShards = 0;
  s.buildings = [];
  s.bedLevel = 1;
  s.doorMaxHp = 1000;
  s.doorHp = s.doorMaxHp;
  s.bedMaxHp = 400;
  s.bedHp = s.bedMaxHp;
  s.inventory = [];
  s.groundLoot = [];
  s.lastDrops = [];
  s.ghost.hp = 0;
  s.ghost.maxHp = 0;
  s.ghost.rage = 0;
  s.ghost.stun = 0;
  s.ghost.boost = 0;
  s.ghost.chill = 0;
  s.interLeft = 3;
  // 击退奖励：每清一关发放 1 点团队能量与 1 枚深渊碎片，供下一关兑换盲盒。
  s.teamEnergy += 1;
  s.abyssShards += 1;
  pushLog(s, `击退猛鬼！第 ${s.wave} 关开始前，局内资源与建筑已重置`);
  pushLog(s, `获得击退奖励：团队能量 +1、深渊碎片 +1；第 ${s.wave} 关将在 3 秒后来袭`);
}

function castSkill(s: GameState): void {
  const g = s.ghost;
  if (g.path === "brute") {
    g.boost = 3;
    pushLog(s, "猛鬼技能【狂怒】：攻击提升 50%，持续 3 秒");
  } else if (g.path === "shade") {
    const p = bfs(s, { x: Math.round(g.x), y: Math.round(g.y) }, true);
    for (let i = 0; i < 3; i++) {
      const c = p.shift();
      if (!c) break;
      g.x = c.x;
      g.y = c.y;
    }
    pushLog(s, "猛鬼技能【诡影步】：无视屏障闪现 3 格");
  } else if (g.path === "corrosive") {
    let target: Building | undefined;
    let bestD = Infinity;
    for (const b of s.buildings) {
      if (b.kind !== "wall" || b.hp <= 0) continue;
      const d = Math.hypot(b.x - g.x, b.y - g.y);
      if (d < bestD) {
        bestD = d;
        target = b;
      }
    }
    if (target && bestD <= 4) {
      target.hp -= 45;
      pushLog(s, "猛鬼技能【腐蚀喷涌】：屏障受损");
      if (target.hp <= 0) destroyBuilding(s, target);
    } else {
      s.doorHp -= 30;
      pushLog(s, "猛鬼技能【腐蚀喷涌】：房门被侵蚀 30 点");
    }
  } else {
    g.chill = 2;
    pushLog(s, "猛鬼技能【寒潮】：炮塔冻结 2 秒");
  }
}

function destroyBuilding(s: GameState, b: Building): void {
  s.buildings = s.buildings.filter((x) => x.id !== b.id);
  pushLog(s, `${buildingInfo[b.kind].name}被猛鬼摧毁`);
}

/* ------------------------------------------------------------------ */
/* 主循环 tick（服务端 alarm 每秒调用一次）                             */
/* ------------------------------------------------------------------ */
export function tick(s: GameState): void {
  if (s.status !== "playing") return;
  s.elapsed++;
  s.coins += 3 * s.bedLevel + s.buildings.filter((b) => b.kind === "generator").reduce((n, b) => n + b.level * 2, 0);

  // AI 假人会尝试拾取地面奖励；每人每关额度随关卡提升。
  const pickupLimit = 1 + Math.floor((s.wave - 1) / 3);
  if (s.elapsed % 5 === 0) {
    for (const player of s.players.filter((x) => x.isAI && x.alive)) {
      if ((player.pickupsThisWave ?? 0) >= pickupLimit) continue;
      const loot = s.groundLoot.find((x) => !x.claimedBy);
      if (!loot) break;
      loot.claimedBy = player.id;
      player.pickupsThisWave = (player.pickupsThisWave ?? 0) + 1;
      if (loot.kind === "coins") s.coins += loot.amount;
      else if (loot.kind === "tech") s.tech += loot.amount;
      else s.doorHp = Math.min(s.doorMaxHp, s.doorHp + loot.amount);
      pushLog(s, `${player.name} 拾取地面奖励`);
    }
  }

  // 弱 AI 假人每隔一段时间尝试补一座基础炮塔，不进行复杂策略决策。
  if (s.elapsed % 18 === 0 && s.buildings.length < MAX_BUILDINGS && s.coins >= buildingInfo.turret.cost) {
    const used = new Set(s.buildings.map((b) => `${b.x},${b.y}`));
    const slot = BUILD_SLOTS.find((candidate) => !used.has(`${candidate.x},${candidate.y}`));
    if (slot) {
      const maxHp = buildingBaseHp("turret");
      s.coins -= buildingInfo.turret.cost;
      s.buildings.push({
        id: `ai-turret-${s.wave}-${s.elapsed}`,
        kind: "turret",
        level: 1,
        x: slot.x,
        y: slot.y,
        hp: maxHp,
        maxHp,
      });
      pushLog(s, "AI 队友建造了一座自动炮塔");
    }
  }

  if (s.interLeft > 0) {
    s.interLeft--;
    if (s.interLeft <= 0) spawnWave(s);
    return;
  }
  const g = s.ghost;
  if (g.hp <= 0) return; // 猛鬼休整中（防御性：正常流程由 interLeft 调度）

  // 炮塔齐射（被寒潮冻结时跳过）
  if (g.chill > 0) {
    g.chill--;
  } else {
    const dmg = s.buildings
      .filter((b) => b.kind === "turret")
      .filter((b) => Math.hypot(b.x - g.x, b.y - g.y) <= TURRET_RANGE)
      .reduce((n, b) => n + b.level * 12, 0);
    g.hp = Math.max(0, g.hp - dmg);
  }
  // 维修站修门
  s.doorHp = Math.min(s.doorMaxHp, s.doorHp + s.buildings.filter((b) => b.kind === "repair").reduce((n, b) => n + b.level * 2, 0));

  if (g.stun > 0) {
    g.stun--;
  } else if (g.hp > 0) {
    // 本 tick 已被炮塔击杀则不再行动
    if (g.boost > 0) g.boost--;
    g.rage = Math.min(100, g.rage + 6);
    if (g.rage >= 100) {
      castSkill(s);
      g.rage = 0;
    }
    const atk = g.attack * (g.boost > 0 ? 1.5 : 1);
    const cx = Math.round(g.x);
    const cy = Math.round(g.y);
    // 站在门口：每秒撞击房门
    if (isDoor(cx, cy)) {
      s.doorHp -= atk * (g.path === "corrosive" ? 1.25 : 1);
    }
    const free = bfs(s, { x: cx, y: cy }, false);
    const activeFrost = s.buildings
      .filter((b) => b.kind === "frost" && Math.hypot(b.x - g.x, b.y - g.y) <= FROST_RANGE)
      .sort((a, b) => b.level - a.level)[0];
    // Lv1 降低 45% 移速；每级增强，Lv5 封顶降低 80%。
    const slow = activeFrost ? Math.max(0.2, 0.55 - (activeFrost.level - 1) * 0.09) : 1;
    if (free.length > 0) {
      advance(g, free[0], g.speed * slow);
    } else if (!isDoor(cx, cy)) {
      // 无自由路径：撞墙拆墙
      const brk = bfs(s, { x: cx, y: cy }, true);
      const next = brk[0];
      if (next) {
        const wall = wallAt(s, next.x, next.y);
        if (wall) {
          wall.hp -= atk;
          if (wall.hp <= 0) destroyBuilding(s, wall);
        } else {
          advance(g, next, g.speed * slow);
        }
      }
    }
    // 扑到床边：啃咬床铺
    if (BED_CELLS.some((b) => Math.hypot(b.x - g.x, b.y - g.y) < 0.35)) {
      s.bedHp -= atk * 1.2;
    }
  }

  if (s.doorHp <= 0) {
    s.doorHp = 0;
    s.status = "lost";
    pushLog(s, "房门被攻破，守夜失败");
    return;
  }
  if (s.bedHp <= 0) {
    s.bedHp = 0;
    s.status = "lost";
    pushLog(s, "床铺被猛鬼吞噬，守夜失败");
    return;
  }
  if (g.hp <= 0) onGhostDown(s);
}

function advance(g: GhostState, target: { x: number; y: number }, speed: number): void {
  const dx = target.x - g.x;
  const dy = target.y - g.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= speed) {
    g.x = target.x;
    g.y = target.y;
  } else {
    g.x += (dx / dist) * speed;
    g.y += (dy / dist) * speed;
  }
}

/* ------------------------------------------------------------------ */
/* 盲盒                                                                */
/* ------------------------------------------------------------------ */
export function rollRarity(s: GameState, box: BoxKind): number {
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

export function drawLoot(box: BoxKind, s: GameState): Loot {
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

/** 发放奖励：入图鉴、自动结算资源、重复转化金币、可用道具进背包 */
function grant(s: GameState, prize: Loot): void {
  const owned = s.collection[prize.baseId] ?? 0;
  s.collection[prize.baseId] = owned + 1;
  if (prize.kind === "resource") {
    if (prize.id.startsWith("coin-cache")) s.coins += prize.value;
    if (prize.id.startsWith("tech-chip")) s.tech += prize.value;
    if (prize.id.startsWith("dream-core")) {
      s.coins += prize.value;
      s.tech += 5;
    }
    pushLog(s, `盲盒开出：${rarityNames[prize.rarity]} · ${prize.name}（即时生效）`);
  } else if (prize.kind === "ghost") {
    s.ghost.attack += prize.value;
    s.ghost.maxHp += prize.value * 8;
    s.ghost.hp = Math.min(s.ghost.maxHp, s.ghost.hp + prize.value * 8);
    pushLog(s, `深渊低语：${prize.name}强化了猛鬼！`);
  } else if (prize.kind === "decor") {
    pushLog(s, `盲盒开出：${rarityNames[prize.rarity]} · ${prize.name}（已入图鉴）`);
    prize.dupCoins = owned > 0 ? dupeCoins[prize.rarity] : undefined;
    if (owned > 0) {
      s.coins += dupeCoins[prize.rarity];
      pushLog(s, `重复装饰转化为 ${dupeCoins[prize.rarity]} 金币`);
    }
  } else {
    if (owned > 0) {
      s.coins += dupeCoins[prize.rarity];
      prize.dupCoins = dupeCoins[prize.rarity];
      pushLog(s, `重复道具「${prize.name}」转化为 ${dupeCoins[prize.rarity]} 金币`);
    } else {
      s.inventory.push(prize);
      pushLog(s, `盲盒开出：${rarityNames[prize.rarity]} · ${prize.name}（已入背包）`);
    }
  }
  s.lastDrops.push(prize);
}

/* ------------------------------------------------------------------ */
/* 动作处理（服务端权威校验）                                          */
/* ------------------------------------------------------------------ */
function requirePlayer(s: GameState, id: string): PlayerState {
  const p = s.players.find((x) => x.id === id);
  if (!p) throw new Error("玩家不在房间");
  return p;
}

export function applyAction(s: GameState, id: string, a: ClientAction): void {
  const p = requirePlayer(s, id);
  if (a.type === "ready") {
    if (s.status !== "lobby") throw new Error("游戏已开始，无法切换准备");
    p.ready = !p.ready;
    return;
  }
  if (a.type === "start") {
    const humans = s.players.filter((x) => !x.isAI);
    if (humans.length !== 2) throw new Error("需要两位真人玩家");
    if (!humans.every((x) => x.ready)) throw new Error("等待双方都准备好");
    if (s.status !== "lobby") throw new Error("游戏已开始");
    // 两名真人之外补足四名弱 AI 假人；AI 不占用真人连接席位。
    const aiNames = ["小筑", "阿盾", "喵喵", "团团"];
    for (let i = 0; i < aiNames.length; i++) {
      s.players.push({
        id: `ai-${i + 1}`,
        name: aiNames[i],
        ready: true,
        alive: true,
        connected: false,
        isAI: true,
      });
    }
    s.status = "playing";
    spawnWave(s);
    pushLog(s, "双人守夜开始！四名 AI 假人已加入宿舍");
    return;
  }
  if (a.type === "restart") {
    if (s.players.filter((x) => !x.isAI).length !== 2) throw new Error("需要两位真人玩家");
    if (s.status !== "won" && s.status !== "lost") throw new Error("本局尚未结束");
    // 重新开局时保留真人身份与连接状态；AI 假人会在 start 时重新生成。
    const players = s.players.filter((pl) => !pl.isAI).map((pl) => ({ ...pl, ready: false }));
    const keep = { collection: s.collection, pity: s.pity, rngState: s.rngState, boxesOpened: s.boxesOpened };
    Object.assign(s, createGame(s.roomId), keep, { players });
    pushLog(s, "宿舍已重置，双方重新准备后开始守夜");
    return;
  }

  if (s.status !== "playing" && a.type !== "open-box") throw new Error("当前不在游戏中");
  if (a.type !== "open-box" && !p.alive) throw new Error("你已阵亡，只能观战");

  switch (a.type) {
    case "pickup-loot": {
      const loot = s.groundLoot.find((x) => x.id === a.lootId);
      if (!loot) throw new Error("地面奖励不存在");
      if (loot.claimedBy) throw new Error("奖励已被其他玩家拾取");
      const limit = 1 + Math.floor((s.wave - 1) / 3);
      if ((p.pickupsThisWave ?? 0) >= limit) throw new Error(`本关拾取额度已用完（${limit} 件）`);
      loot.claimedBy = p.id;
      p.pickupsThisWave = (p.pickupsThisWave ?? 0) + 1;
      if (loot.kind === "coins") s.coins += loot.amount;
      else if (loot.kind === "tech") s.tech += loot.amount;
      else s.doorHp = Math.min(s.doorMaxHp, s.doorHp + loot.amount);
      pushLog(s, `${p.name} 抢到地面奖励：${loot.kind === "coins" ? "金币" : loot.kind === "tech" ? "科技" : "维修物资"}`);
      break;
    }
    case "upgrade-bed": {
      const n = 150 * s.bedLevel;
      if (s.coins < n) throw new Error("金币不足");
      s.coins -= n;
      s.bedLevel++;
      s.bedMaxHp += 150;
      s.bedHp = Math.min(s.bedMaxHp, s.bedHp + 150);
      pushLog(s, `双人床升级到 ${s.bedLevel} 级`);
      break;
    }
    case "upgrade-building": {
      const building = s.buildings.find((b) => b.x === a.x && b.y === a.y);
      if (!building) throw new Error("这里没有建筑");
      if (building.level >= MAX_BUILDING_LEVEL) throw new Error("建筑已达到最高等级");
      const cost = buildingUpgradeCost(building.kind, building.level);
      if (s.coins < cost) throw new Error("金币不足");
      const hpIncrease = buildingBaseHp(building.kind);
      s.coins -= cost;
      building.level++;
      building.maxHp += hpIncrease;
      building.hp = Math.min(building.maxHp, building.hp + hpIncrease);
      pushLog(s, `${buildingInfo[building.kind].name}升级到 Lv${building.level}`);
      break;
    }
    case "build": {
      if (s.coins < buildingInfo[a.kind].cost) throw new Error("金币不足");
      if (s.buildings.length >= MAX_BUILDINGS) throw new Error("建筑位已满");
      let x = a.x;
      let y = a.y;
      if (x === undefined || y === undefined) {
        const used = new Set(s.buildings.map((b) => `${b.x},${b.y}`));
        const slot = BUILD_SLOTS.find((sl) => !used.has(`${sl.x},${sl.y}`));
        if (!slot) throw new Error("没有可用的建筑位");
        x = slot.x;
        y = slot.y;
      } else {
        if (!BUILD_SLOTS.some((sl) => sl.x === x && sl.y === y)) throw new Error("该位置不能建造");
        if (s.buildings.some((b) => b.x === x && b.y === y)) throw new Error("该位置已有建筑");
      }
      s.coins -= buildingInfo[a.kind].cost;
      const maxHp = buildingBaseHp(a.kind);
      s.buildings.push({ id: `${a.kind}-${Math.floor(nextRand(s) * 1679616).toString(36)}`, kind: a.kind, level: 1, x, y, hp: maxHp, maxHp });
      pushLog(s, `${buildingInfo[a.kind].name}建造完成`);
      break;
    }
    case "sell": {
      const b = s.buildings.find((x) => x.x === a.x && x.y === a.y);
      if (!b) throw new Error("这里没有建筑");
      s.coins += Math.floor(buildingInfo[b.kind].cost * 0.5);
      s.buildings = s.buildings.filter((x) => x.id !== b.id);
      pushLog(s, `拆除了${buildingInfo[b.kind].name}，返还一半造价`);
      break;
    }
    case "open-box": {
      const info = boxInfo[a.box];
      if (s.coins < info.coins || s.tech < info.tech || s.teamEnergy < info.energy || s.abyssShards < info.shards) {
        throw new Error("资源不足");
      }
      s.coins -= info.coins;
      s.tech -= info.tech;
      s.teamEnergy -= info.energy;
      s.abyssShards -= info.shards;
      s.boxesOpened++;
      s.lastDrops = [];
      const times = a.box === "team" ? 2 : 1;
      for (let i = 0; i < times; i++) grant(s, drawLoot(a.box, s));
      s.dropSeq++;
      break;
    }
    case "use-item": {
      const i = s.inventory.findIndex((x) => x.id === a.itemId);
      if (i < 0) throw new Error("道具不存在");
      const x = s.inventory[i];
      // 先校验使用条件，再消耗道具；无目标时不能吞掉玩家的道具。
      if ((x.id.startsWith("frost-bomb") || x.id.startsWith("pulse")) && s.ghost.hp <= 0) {
        throw new Error("当前没有猛鬼");
      }
      s.inventory.splice(i, 1);
      if (x.id.startsWith("repair-kit")) {
        s.doorHp = Math.min(s.doorMaxHp, s.doorHp + x.value);
        pushLog(s, "使用维修包，房门修复 120 点");
      } else if (x.id.startsWith("frost-bomb")) {
        if (s.ghost.hp <= 0) throw new Error("当前没有猛鬼");
        s.ghost.stun += x.value;
        pushLog(s, "冰冻炸弹命中，猛鬼被冻结");
      } else if (x.id.startsWith("pulse")) {
        if (s.ghost.hp <= 0) throw new Error("当前没有猛鬼");
        s.ghost.hp = Math.max(0, s.ghost.hp - x.value);
        pushLog(s, "电磁脉冲对猛鬼造成 240 点伤害");
        if (s.ghost.hp <= 0) onGhostDown(s);
      } else {
        throw new Error("该道具无法在此使用");
      }
      break;
    }
    default:
      throw new Error("未知操作");
  }
}
