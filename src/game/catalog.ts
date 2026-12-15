import type { BoxKind, BuildingKind, GhostPath, Rarity } from "./types";

/** 房间网格与建筑位（服务端权威，客户端仅用于渲染） */
export const GRID_COLS = 12;
export const GRID_ROWS = 7;
export const CELL = 52;
export const DOOR_CELLS = [
  { x: 5, y: 0 },
  { x: 6, y: 0 },
];
export const BED_CELLS = [
  { x: 5, y: 3 },
  { x: 6, y: 3 },
];
/** 可建造的固定建筑位（10 个槽位，最多 6 个建筑） */
export const BUILD_SLOTS: { x: number; y: number }[] = [
  { x: 5, y: 1 },
  { x: 6, y: 1 },
  { x: 4, y: 2 },
  { x: 7, y: 2 },
  { x: 4, y: 3 },
  { x: 7, y: 3 },
  { x: 2, y: 2 },
  { x: 3, y: 2 },
  { x: 8, y: 2 },
  { x: 9, y: 2 },
];
export const MAX_BUILDINGS = 6;
/** 无尽模式不设固定通关波数；该常量仅供旧 UI/调用方兼容。 */
export const WIN_WAVE = Number.POSITIVE_INFINITY;
export const TURRET_RANGE = 3.5;
export const FROST_RANGE = 2.5;

export const buildingInfo: Record<
  BuildingKind,
  { name: string; cost: number; desc: string }
> = {
  turret: { name: "自动炮塔", cost: 80, desc: "每秒对 3.5 格内猛鬼造成 12×等级 伤害" },
  frost: { name: "寒冰装置", cost: 110, desc: "2.5 格内减速 45%；升级可持续增强，最高 80%" },
  repair: { name: "维修站", cost: 100, desc: "每秒修复房门 2×等级 点" },
  generator: { name: "金币发生器", cost: 120, desc: "每秒额外产出 2×等级 金币" },
  wall: { name: "强化屏障", cost: 90, desc: "阻挡猛鬼路线，耐久 160×等级" },
};

export const MAX_BUILDING_LEVEL = 5;

/** 建筑升级费用：当前等级 × 初始造价。 */
export function buildingUpgradeCost(kind: BuildingKind, currentLevel: number): number {
  return buildingInfo[kind].cost * currentLevel;
}

/** 建筑每级增加的耐久；屏障比普通建筑更坚固。 */
export function buildingBaseHp(kind: BuildingKind): number {
  return kind === "wall" ? 160 : 100;
}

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
    desc: "一次开出两件，双方共同获得",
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
  { id: "frost-bomb", name: "冰冻炸弹", rarity: "rare", description: "冻结猛鬼5秒", kind: "item", value: 5, boxes: ["normal", "advanced", "dream", "team", "abyss"] },
  { id: "neon-sign", name: "霓虹灯牌", rarity: "rare", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "figure-toy", name: "限定手办", rarity: "rare", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["advanced", "dream", "team"] },
  { id: "cursed-tooth", name: "腐蚀之牙", rarity: "rare", description: "猛鬼攻击+12、生命+96（危险！）", kind: "ghost", value: 12, boxes: ["abyss"] },
  { id: "pulse", name: "电磁脉冲", rarity: "epic", description: "对猛鬼造成240点伤害", kind: "item", value: 240, boxes: ["normal", "advanced", "dream", "team", "abyss"] },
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
