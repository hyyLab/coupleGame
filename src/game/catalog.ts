import type { BoxKind, BuildingKind, GhostPath, LootQuality, Rarity } from "./types";

/* ------------------------------------------------------------------ */
/* 固定六宿舍地图布局（服务端权威，客户端仅用于渲染）                    */
/* ------------------------------------------------------------------ */
export interface Cell {
  x: number;
  y: number;
}

/** 全局网格：24 列 × 19 行，中间是纵向走廊（x=9..14），两侧各 3 间宿舍 */
export const GRID_COLS = 24;
export const GRID_ROWS = 19;
export const CELL = 32;

export const DORM_COUNT = 6;
export const DORM_CAPACITY = 2;
export const DORM_INTERIOR_W = 7;
export const DORM_INTERIOR_H = 5;

/** 走廊范围（猛鬼入口与主要通道） */
export const CORRIDOR_MIN_X = 9;
export const CORRIDOR_MAX_X = 14;

/** 猛鬼出生点：走廊最上方 */
export const GHOST_SPAWNS: Cell[] = [
  { x: 10, y: 0 },
  { x: 11, y: 0 },
  { x: 12, y: 0 },
  { x: 13, y: 0 },
  { x: 10, y: 1 },
  { x: 11, y: 1 },
  { x: 12, y: 1 },
  { x: 13, y: 1 },
];

/** 开局选房时长（秒）：开局后所有角色出生在走廊，限时走进想住的宿舍 */
export const DORM_PICK_SECONDS = 30;

/** 玩家（真人与 AI）出生点：走廊最下方，远离上方猛鬼入口 */
export const CORRIDOR_PLAYER_SPAWNS: Cell[] = [
  { x: 10, y: 17 },
  { x: 11, y: 17 },
  { x: 12, y: 17 },
  { x: 13, y: 17 },
  { x: 10, y: 16 },
  { x: 11, y: 16 },
  { x: 12, y: 16 },
  { x: 13, y: 16 },
];

/** 走廊公共奖励可生成的格：避开顶部猛鬼入口（y<=1）与底部玩家出生区（y>=16） */
export const CORRIDOR_LOOT_MIN_Y = 2;
export const CORRIDOR_LOOT_MAX_Y = 15;

export function corridorLootCells(): Cell[] {
  const cells: Cell[] = [];
  for (let y = CORRIDOR_LOOT_MIN_Y; y <= CORRIDOR_LOOT_MAX_Y; y++) {
    for (let x = CORRIDOR_MIN_X; x <= CORRIDOR_MAX_X; x++) {
      cells.push({ x, y });
    }
  }
  return cells;
}

export interface DormLayout {
  id: string;
  name: string;
  index: number;
  /** 宿舍内部地板左上角（全局格坐标），内部 7×5 格 */
  ox: number;
  oy: number;
  /** 房门所在格（位于墙体上，连接走廊） */
  door: Cell;
  /** 房门外侧紧邻的走廊格 */
  entry: Cell;
  /** 双人床占用的两格（靠内侧墙） */
  bed: Cell[];
  /** 固定建筑位（10 个，单间最多 6 座建筑） */
  slots: Cell[];
}

const DORM_NAMES = ["101 宿舍", "102 宿舍", "201 宿舍", "202 宿舍", "301 宿舍", "302 宿舍"];

/**
 * 宿舍内部局部坐标（7×5，局部 x=0..6, y=0..4，右侧为门的方向）。
 * 门的入口在局部 (6,2)；双人床在局部 (0,2)(1,2)；其余 10 格为建筑位。
 */
const LOCAL_SLOTS: Cell[] = [
  { x: 6, y: 1 },
  { x: 6, y: 3 },
  { x: 5, y: 1 },
  { x: 5, y: 2 },
  { x: 5, y: 3 },
  { x: 4, y: 1 },
  { x: 4, y: 3 },
  { x: 3, y: 1 },
  { x: 3, y: 3 },
  { x: 2, y: 2 },
];

function buildDormLayouts(): DormLayout[] {
  const layouts: DormLayout[] = [];
  for (let row = 0; row < 3; row++) {
    const oy = 1 + row * 6;
    const midY = oy + 2; // 3 / 9 / 15：每间宿舍的门与床所在行
    // 左侧宿舍：门在右墙 (8, midY)，走廊入口在 (9, midY)
    {
      const index = row * 2;
      const ox = 1;
      layouts.push({
        id: `dorm-${index + 1}`,
        name: DORM_NAMES[index],
        index,
        ox,
        oy,
        door: { x: 8, y: midY },
        entry: { x: 9, y: midY },
        bed: [
          { x: ox, y: midY },
          { x: ox + 1, y: midY },
        ],
        slots: LOCAL_SLOTS.map((sl) => ({ x: ox + sl.x, y: oy + sl.y })),
      });
    }
    // 右侧宿舍：门在左墙 (15, midY)，走廊入口在 (14, midY)，内部布局左右镜像
    {
      const index = row * 2 + 1;
      const ox = 16;
      layouts.push({
        id: `dorm-${index + 1}`,
        name: DORM_NAMES[index],
        index,
        ox,
        oy,
        door: { x: 15, y: midY },
        entry: { x: 14, y: midY },
        bed: [
          { x: ox + 5, y: midY },
          { x: ox + 6, y: midY },
        ],
        slots: LOCAL_SLOTS.map((sl) => ({ x: ox + (6 - sl.x), y: oy + sl.y })),
      });
    }
  }
  return layouts;
}

export const DORM_LAYOUTS: DormLayout[] = buildDormLayouts();
export const DORM_IDS: string[] = DORM_LAYOUTS.map((d) => d.id);

export function dormLayout(id: string): DormLayout {
  const layout = DORM_LAYOUTS.find((d) => d.id === id);
  if (!layout) throw new Error(`未知宿舍：${id}`);
  return layout;
}

export function isDormInterior(layout: DormLayout, x: number, y: number): boolean {
  return (
    x >= layout.ox &&
    x < layout.ox + DORM_INTERIOR_W &&
    y >= layout.oy &&
    y < layout.oy + DORM_INTERIOR_H
  );
}

export function isCorridorCell(x: number, y: number): boolean {
  return x >= CORRIDOR_MIN_X && x <= CORRIDOR_MAX_X && y >= 0 && y < GRID_ROWS;
}

/** 格子所属宿舍（内部或房门格）；走廊/墙外返回 undefined */
export function dormAtCell(x: number, y: number): DormLayout | undefined {
  for (const layout of DORM_LAYOUTS) {
    if (isDormInterior(layout, x, y)) return layout;
    if (layout.door.x === x && layout.door.y === y) return layout;
  }
  return undefined;
}

export function isDoorCell(x: number, y: number): boolean {
  return DORM_LAYOUTS.some((d) => d.door.x === x && d.door.y === y);
}

export function isBedCell(x: number, y: number): boolean {
  return DORM_LAYOUTS.some((d) => d.bed.some((b) => b.x === x && b.y === y));
}

export function isBuildSlot(x: number, y: number): boolean {
  return DORM_LAYOUTS.some((d) => d.slots.some((sl) => sl.x === x && sl.y === y));
}

/** 宿舍内可放置地面奖励的空地板格：排除床铺与建筑位 */
export function dormFreeCells(dormId: string): Cell[] {
  const layout = dormLayout(dormId);
  const cells: Cell[] = [];
  for (let x = layout.ox; x < layout.ox + DORM_INTERIOR_W; x++) {
    for (let y = layout.oy; y < layout.oy + DORM_INTERIOR_H; y++) {
      if (layout.bed.some((b) => b.x === x && b.y === y)) continue;
      if (layout.slots.some((sl) => sl.x === x && sl.y === y)) continue;
      cells.push({ x, y });
    }
  }
  return cells;
}

/** 全局格子是否可通行（走廊 / 房门 / 任意宿舍内部）；墙体与外部不可通行 */
export function isWalkableCell(x: number, y: number): boolean {
  if (isCorridorCell(x, y)) return true;
  return dormAtCell(x, y) !== undefined;
}

/* ------------------------------------------------------------------ */
/* 建筑与经济常量                                                       */
/* ------------------------------------------------------------------ */
export const MAX_BUILDINGS = 6;
export const MAX_BUILDING_LEVEL = 5;
export const TURRET_RANGE = 3.5;
export const FROST_RANGE = 2.5;

/** 每关开局基础资源（每间宿舍独立） */
export const DORM_BASE_COINS = 300;
export const DORM_BASE_DOOR_HP = 1000;
export const DORM_BASE_BED_HP = 400;
export const BED_UPGRADE_HP = 150;
export const DOOR_UPGRADE_HP = 200;

/** 床铺升级费用：当前等级 × 150 */
export function bedUpgradeCost(level: number): number {
  return 150 * level;
}

/** 房门升级费用：当前等级 × 150（与床铺一致） */
export function doorUpgradeCost(level: number): number {
  return 150 * level;
}

/** 每关每人地面奖励拾取额度：每 3 关增加 1 件 */
export function pickupLimit(wave: number): number {
  return 1 + Math.floor((wave - 1) / 3);
}

/** 玩家移动速度（格/秒，服务端按真实时间积分，客户端仅发方向） */
export const PLAYER_SPEED = 4;
/** 拾取地面奖励的最大距离（格，欧氏距离：同格/正交相邻/对角相邻均可） */
export const PICKUP_RANGE = 1.5;
/** 上床交互距离（到床格中心的最大距离，格） */
export const BED_REACH = 1.5;

export const buildingInfo: Record<
  BuildingKind,
  { name: string; cost: number; desc: string }
> = {
  turret: { name: "自动炮塔", cost: 80, desc: "每秒对 3.5 格内猛鬼造成 12×等级 伤害" },
  frost: { name: "寒冰装置", cost: 110, desc: "2.5 格内减速 45%；升级可持续增强，最高 80%" },
  repair: { name: "维修站", cost: 100, desc: "每秒修复本宿舍房门 2×等级 点" },
  generator: { name: "金币发生器", cost: 120, desc: "每秒为本宿舍额外产出 2×等级 金币" },
  wall: { name: "强化屏障", cost: 90, desc: "阻挡猛鬼路线，耐久 160×等级" },
};

/** 建筑升级费用：当前等级 × 初始造价。 */
export function buildingUpgradeCost(kind: BuildingKind, currentLevel: number): number {
  return buildingInfo[kind].cost * currentLevel;
}

/** 建筑每级增加的耐久；屏障比普通建筑更坚固。 */
export function buildingBaseHp(kind: BuildingKind): number {
  return kind === "wall" ? 160 : 100;
}

/* ------------------------------------------------------------------ */
/* 盲盒与掉落物                                                         */
/* ------------------------------------------------------------------ */
export const boxInfo: Record<
  BoxKind,
  { name: string; desc: string; coins: number; tech: number; energy: number; shards: number; weights: number[] }
> = {
  normal: {
    name: "普通盲盒",
    desc: "基础物资与装饰，金币直购",
    coins: 100, tech: 0, energy: 0, shards: 0,
    weights: [6500, 2500, 800, 180, 20],
  },
  advanced: {
    name: "高级盲盒",
    desc: "更稳定的稀有产出，消耗科技点",
    coins: 0, tech: 2, energy: 0, shards: 0,
    weights: [3000, 3500, 2500, 800, 200],
  },
  dream: {
    name: "梦境盲盒",
    desc: "偏向史诗与传说，消耗科技点",
    coins: 0, tech: 5, energy: 0, shards: 0,
    weights: [1000, 2500, 3500, 2400, 600],
  },
  team: {
    name: "双人共享盲盒",
    desc: "一次开出两件，同宿舍玩家共同获得",
    coins: 0, tech: 0, energy: 3, shards: 0,
    weights: [0, 1000, 3000, 4000, 2000],
  },
  abyss: {
    name: "猛鬼深渊盲盒",
    desc: "深渊碎片兑换，高产出但可能强化猛鬼",
    coins: 0, tech: 0, energy: 0, shards: 5,
    weights: [0, 0, 2000, 5000, 3000],
  },
};

export const rarityColor: Record<Rarity, string> = {
  common: "#aab3c2",
  uncommon: "#62d68b",
  rare: "#62b8ff",
  epic: "#bd83ff",
  legendary: "#ffd36a",
};

export const pathColor: Record<GhostPath, number> = {
  brute: 0xe05a5a,
  shade: 0xa86ee0,
  corrosive: 0x7ac74f,
  frost: 0x5fd4e8,
};

/* 地面奖励品质配色（四档：普通 / 稀有 / 史诗 / 传说） */
export const lootQualityColor: Record<LootQuality, number> = {
  common: 0xaab3c2,
  rare: 0x62b8ff,
  epic: 0xbd83ff,
  legendary: 0xffd36a,
};

export const lootQualityCss: Record<LootQuality, string> = {
  common: "#aab3c2",
  rare: "#62b8ff",
  epic: "#bd83ff",
  legendary: "#ffd36a",
};

/** 地面奖励品质权重（随关卡提升，高级奖励更常见） */
export function lootQualityWeights(wave: number): Record<LootQuality, number> {
  const legendary = Math.min(0.12, 0.02 + wave * 0.006);
  const epic = Math.min(0.25, 0.08 + wave * 0.01);
  const rare = Math.min(0.4, 0.25 + wave * 0.01);
  return {
    legendary,
    epic,
    rare,
    common: Math.max(0.1, 1 - legendary - epic - rare),
  };
}

export interface LootDef {
  id: string;
  name: string;
  rarity: Rarity;
  description: string;
  kind: "resource" | "item" | "ghost" | "decor";
  value: number;
  boxes: BoxKind[];
}

/** 全部掉落物：resource/ghost 开盒即结算，item 进入背包，decor 直接入图鉴 */
export const LOOT_POOL: LootDef[] = [
  { id: "repair-kit", name: "紧急维修包", rarity: "common", description: "修复房门120点", kind: "item", value: 120, boxes: ["normal", "advanced", "dream", "team", "abyss"] },
  { id: "coin-cache", name: "金币袋", rarity: "common", description: "获得90金币", kind: "resource", value: 90, boxes: ["normal", "advanced"] },
  { id: "night-lamp", name: "情侣夜灯", rarity: "common", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "star-sticker", name: "星星贴纸", rarity: "common", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced"] },
  { id: "tech-chip", name: "科技芯片", rarity: "uncommon", description: "获得2科技点", kind: "resource", value: 2, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "soft-carpet", name: "柔软地毯", rarity: "uncommon", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "duo-poster", name: "组合海报", rarity: "uncommon", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream"] },
  { id: "frost-bomb", name: "冰冻炸弹", rarity: "rare", description: "冻结本宿舍的猛鬼5秒", kind: "item", value: 5, boxes: ["normal", "advanced", "dream", "team", "abyss"] },
  { id: "neon-sign", name: "霓虹灯牌", rarity: "rare", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "figure-toy", name: "限定手办", rarity: "rare", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["advanced", "dream", "team"] },
  { id: "cursed-tooth", name: "腐蚀之牙", rarity: "rare", description: "猛鬼攻击+12、生命+96（危险！）", kind: "ghost", value: 12, boxes: ["abyss"] },
  { id: "pulse", name: "电磁脉冲", rarity: "epic", description: "对本宿舍的猛鬼造成240点伤害", kind: "item", value: 240, boxes: ["normal", "advanced", "dream", "team", "abyss"] },
  { id: "star-ceiling", name: "星空天花板", rarity: "epic", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["dream", "team", "abyss"] },
  { id: "ghost-buddy", name: "幽灵伙伴", rarity: "epic", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["dream", "team", "abyss"] },
  { id: "dream-core", name: "梦境核心", rarity: "legendary", description: "获得500金币和5科技点", kind: "resource", value: 500, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "abyss-heart", name: "深渊之心", rarity: "legendary", description: "猛鬼攻击+25、生命+200（危险！）", kind: "ghost", value: 25, boxes: ["abyss"] },
  { id: "moon-bed", name: "月光床榻", rarity: "legendary", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["dream", "team", "abyss"] },
  { id: "eternal-light", name: "不灭心灯", rarity: "legendary", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["dream", "team", "abyss"] },
];

/** 重复物品的自动转化金币（按稀有度） */
export const dupeCoins: Record<Rarity, number> = {
  common: 20,
  uncommon: 40,
  rare: 80,
  epic: 160,
  legendary: 320,
};
