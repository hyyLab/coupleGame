import { YIELD } from "./run";
import { buildRoomLayout, buildingInfo, buildingStats, buildingUpgradeCost, doorUpgradeCost, DOOR_UPGRADE_HP, MapView } from "./catalog";
import type { DormState, DuoBoon, DuoSkill, DuoState, HallItem, DuoNight, GhostPath, NightRoom, NightSeat, Fixture, Relic, Mod } from "./types";

export const DUO_DAWN = 420;
export const DUO_WAVES = [8, 48, 90, 135, 180, 225, 270, 315] as const;
export const DUO_FINAL_WAVE = DUO_WAVES.length;
export const DUO_ROUTES: Record<GhostPath, string> = {
  brute: "狂暴", frost: "寒霜", corrosive: "腐蚀", shade: "诡影",
};

export const DUO_LAYOUT = buildRoomLayout({
  id: "duo", name: "双人宿舍", rects: [[28, 16, 36, 22]],
  doorSide: "north", door: { x: 32, y: 15 },
  bed: [{ x: 32, y: 21 }, { x: 33, y: 21 }], bedApproach: { x: 32, y: 20 },
}, 0);
// 留出正中破门后的路径。近门六位可用一级炮塔，后排两翼适合激光、工厂和维修。
DUO_LAYOUT.slots = [16, 17].flatMap(y => [31, 33, 30, 34].map(x => ({ x, y })));
export const DUO_MAP = new MapView([], [DUO_LAYOUT], (x, y) => x >= 30 && x <= 34 && y >= 3 && y <= 14);

export const ROOMS = {
  nook: { name: "暖灯阁", width: 2, limit: 9, shield: 250 },
  loft: { name: "星空厅", width: 3, limit: 12, shield: 0 },
} as const;
export const PICK_SECONDS = 20;
export const PICK_LIMIT = 2;
export const RELICS = {
  needle: { name: "织梦针", effect: (lv: number) => "每秒修门 " + lv * 2 },
  coil: { name: "蓄电瓶", effect: (lv: number) => "每 5 秒 +" + lv + " 电" },
  lens: { name: "萤火镜", effect: (lv: number) => "炮塔和激光伤害 +" + lv * 5 + "%" },
};
export const RELIC_KEYS = Object.keys(RELICS) as Relic[];
export const RELIC_MAX = 3;
export const MIRRORS = ["未获得", "绯枝铃", "流萤花冠", "焰蕊星灯"];
export const MIRROR_DURATION = [0, 5, 7, 8];
export const MIRROR_CD = 35;
export const BOX_RECOVERY = 20;
export const BOXES = [
  { name: "福袋", cost: 10, bolt: 0, desc: "随机装备或绯枝铃" },
  { name: "电光盒", cost: 40, bolt: 5, desc: "随机装备或绯枝铃" },
  { name: "奇物盒", cost: 90, bolt: 8, desc: "随机道具，首轮另送绯枝铃" },
  { name: "改造盒", cost: 150, bolt: 12, desc: "随机改造全队炮塔" },
];
export const MODS: Record<Mod, string> = {
  power: "重弹 +25% 伤害", speed: "速射 每3秒多一轮", side: "副炮 追加40%单伤", chase: "追踪 全路锁敌",
};

export const NEIGHBORS = [
  { name: "栗子巷", pair: "豆豆和阿米", hp: 48, interval: 12 },
  { name: "月牙湾", pair: "圆圆和小满", hp: 60, interval: 18 },
];
export const ADVANCED_CHANCE = 0.2;
export const HALL_COINS = 160;
export const HALL_ITEMS: Record<HallItem, string> = {
  turret: "连发炮塔", console: "游戏机", mine: "矿石机", ice: "雪糕",
};
// 房门右侧墙上的补给龛，占用独立的墙格，不与地板格或门共用热区。
export const SUPPLY = { x: 410, y: 135, width: 64, height: 56, cell: { x: 34, y: 15 } } as const;
export function supplyHit(x: number, y: number) {
  return Math.abs(x - SUPPLY.x) <= SUPPLY.width / 2 && Math.abs(y - SUPPLY.y) <= SUPPLY.height / 2;
}

export const HALL_GATES = { nook: { x: 30, y: 8 }, loft: { x: 34, y: 8 } };
export function hallCell(x: number, y: number) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 28 && x <= 36 && y >= 9 && y <= 14;
}

// 按宽度缓存。先保留 P5/P6 的编号，扩出的侧翼从外一列继续编号。
function floor(width: number) {
  const cells = [];
  for (let y = 16; y <= 19; y++) {
    for (let offset = y < 18 ? 1 : 2; offset <= width; offset++) {
      for (const x of [32 - offset, 32 + offset]) cells.push({ x, y });
    }
  }
  const band = (x: number) => Math.max(2, Math.abs(x - 32));
  return cells.sort((a, b) => band(a.x) - band(b.x));
}
const byWidth = [0, 1, 2, 3, 4, 5].map(floor);
export const floors = { nook: byWidth[2], loft: byWidth[3] };
const roomIncome = (width: number) => Math.max(0, 4 - width);
export function roomPlan(n: DuoNight, key = n.room!) {
  const base = ROOMS[key];
  const width = n.widths?.[key] ?? base.width;
  const shield = n.blind ? (5 - width) * 100 : base.shield;
  const income = n.blind ? roomIncome(width) : 0;
  return { ...base, width, shield, income, cells: byWidth[width], limit: n.explore?.p10 ? byWidth[width].length : width === 2 ? 9 : width * 4 };
}
export function duoFloor(duo?: DuoState) {
  return duo?.night?.room ? roomPlan(duo.night).cells : DUO_LAYOUT.slots;
}
export function fixtureAt(n: DuoNight | undefined, slot: number) {
  if (!n?.fixtures) return;
  return (Object.keys(n.fixtures) as Fixture[]).find(key => n.fixtures![key] === slot);
}

export function occupied(d: DormState, n?: DuoNight) {
  return d.buildings.length + (n?.fixtures ? Object.keys(n.fixtures).length : 0);
}

export function freeFloor(d: DormState, duo: DuoState) {
  return duoFloor(duo).filter((c,i) => !fixtureAt(duo.night, i) && !d.buildings.some(b => b.x === c.x && b.y === c.y));
}

export function supplySpace(n: DuoNight, seat: NightSeat) {
  if (!n.fixtures) return 1;
  if (seat.boxes >= BOXES.length) return 0;
  const passive = (seat.boxes === 0 || seat.boxes === 2) && RELIC_KEYS.some(key => !n.explore!.p10!.levels[key]);
  return 1 + Number(passive) + Number(!n.mirror && !!seat.bell);
}

export function boltRate(d: DormState, duo?: DuoState) {
  return d.buildings.reduce((n, b) => n + (b.kind === "console" ? (duo?.run ? YIELD.console[b.level - 1] : buildingStats("console", b.level).lightning!) : 0),
    duo?.night?.gear.console ?? 0);
}

export const DUO_START_COINS = 80;
export const DUO_BEDS = [
  { name: "破旧木床", income: 2, cost: 80 },
  { name: "舒适软床", income: 4, cost: 180 },
  { name: "豪华大床", income: 8, cost: 400 },
  { name: "梦境之床", income: 16, cost: 900 },
  // 保留方案表中的下一档报价。星空睡舱已满级，不能再扣款。
  { name: "星空睡舱", income: 32, cost: 2000 },
] as const;

export type DuoKind = "turret" | "frost" | "laser" | "repair" | "generator" | "console" | "mine";
export const DUO_BUILDINGS: Record<DuoKind, { name: string; cost: number; bolt?: number; desc: string }> = {
  turret: { ...buildingInfo.turret, name: "连发炮塔" },
  frost: buildingInfo.frost,
  laser: { name: "激光炮", cost: buildingInfo.laser.cost, desc: "远程单体高伤害，Lv3 抗冻，Lv5 对主猛鬼增伤" },
  repair: { name: "维修站", cost: buildingInfo.repair.cost, desc: "自动维修未被撞破的房门，Lv5 在门耐久低于 30% 时修复翻倍" },
  console: { name: "游戏机", cost: 200, desc: "每秒产生共享闪电，开盒或造矿石机" },
  mine: { name: "矿石机", cost: 0, bolt: 20, desc: "用电建造和升级，每秒直接产金币" },
  generator: { name: "梦境工厂", cost: buildingInfo.generator.cost, desc: "每秒为每位躺下的玩家增加金币" },
};

// 床的增长已是指数曲线。扩建后的高阶建筑和反复修满门额外耗金，旧局沿用旧表。
const steps = [0, 1, 2, 4, 7];
export function duoUpgradeCost(kind: DuoKind, level: number, duo?: DuoState) {
  if (duo?.run) return buildingUpgradeCost(kind, 1) * ([0, 1, 2, 7, 18][level] ?? 0);
  return duo?.night?.widths && level < steps.length
    ? buildingUpgradeCost(kind, 1) * steps[level] : buildingUpgradeCost(kind, level);
}
export function duoDoorCost(level: number, duo?: DuoState) {
  return doorUpgradeCost(level) + (duo?.night?.widths ? 30 * Math.max(0, level - 3) ** 2 : 0);
}

// 沿用修满、铁壁和递增门价，限制无尽模式下每次升级的增量。
export function doorGain(level: number, duo?: DuoState) {
  return duo?.night?.explore?.p10 ? Math.min(500, 300 + 50 * level) : DOOR_UPGRADE_HP;
}

// 同一份报价用于面板和 DO 的原子扣款。level 是升级前等级。
export function upgradePrice(kind: DuoKind | "bed" | "door", level: number, duo?: DuoState) {
  const modern = duo?.night?.blind;
  if (duo?.run && kind === "mine") return { cost: 0, bolt: [0, 20, 45, 90, 160][level] ?? 0 };
  if (modern && kind === "mine") return { cost: 0, bolt: 12 * (steps[level] ?? 0) };
  const cost = kind === "door" ? duoDoorCost(level, duo) : kind === "bed"
    ? DUO_BEDS[level - 1].cost : duoUpgradeCost(kind, level, duo);
  const bolt = modern && kind !== "console" ? 8 * Math.max(0, level - 2) : 0;
  return { cost, bolt };
}

export const SKILL_CD = 24;
export const COMBO_CD = 40;
export const DUO_SKILLS: Record<DuoSkill, { name: string; desc: string }> = {
  guard: { name: "紧急加固", desc: "修复 20% 门耐久，5 秒免伤。门破后改为护床 5 秒" },
  rapid: { name: "火力全开", desc: "连发炮塔和激光炮攻速翻倍，持续 6 秒" },
};
export const DUO_BOONS: Record<DuoBoon, { name: string; desc: string }> = {
  supply: { name: "补给到达", desc: "两人各得 500 金币" },
  shelter: { name: "静夜守护", desc: "房门与床铺同时免伤 10 秒" },
  rally: { name: "乘胜追击", desc: "立即获得 12 秒火力全开" },
  sleep: { name: "睡得更香", desc: "双人床基础收入提高 40%" },
  thorns: { name: "荆棘门", desc: "向攻击者反弹房门实际承伤的 60%" },
  double: { name: "双重射击", desc: "输出塔每次开火有 30% 概率多射一发" },
  ice: { name: "极寒梦境", desc: "被寒冰装置减速的敌人多受 35% 炮火伤害" },
  lastStand: { name: "绝处逢生", desc: "门耐久首次跌至 25% 时锁住 1 点耐久并免伤 8 秒" },
  sync: { name: "心有灵犀", desc: "合击冷却从 40 秒缩短至 24 秒" },
};

export function hasBoon(duo: DuoState | undefined, boon: DuoBoon): boolean {
  return duo?.team.picks.some(p => p.boon === boon) ?? false;
}

export function duoBedIncome(level: number, duo?: DuoState): number {
  return (duo?.run ? YIELD.bed[level - 1] : DUO_BEDS[level - 1].income) * (hasBoon(duo, "sleep") ? 14 : 10) / 10;
}

/** 仅双人模式压低工厂后几级的复利，旧版建筑表不变。 */
export function duoFactoryIncome(level: number, duo?: DuoState): number {
  return duo?.run ? YIELD.generator[level - 1] : 3 * level;
}

export function mineRate(dorm: DormState, duo?: DuoState) {
  return dorm.buildings.reduce((sum, b) => sum + (b.kind === "mine" ? (duo?.run ? YIELD.mine[b.level - 1] : buildingStats("mine", b.level).coins!) : 0), 0);
}

export function duoIncome(dorm: DormState, duo?: DuoState): number {
  const extra = dorm.buildings.reduce((sum, b) => b.kind === "generator"
    ? sum + duoFactoryIncome(b.level, duo) : sum, mineRate(dorm, duo));
  const n = duo?.night;
  const bonus = (n?.gear.ore ?? 0) + (n?.blind && n.room ? roomIncome(n.widths?.[n.room] ?? ROOMS[n.room].width) : 0);
  return Math.round((extra + bonus + duoBedIncome(dorm.bedLevel, duo)) * 10) / 10;
}
