import { buildRoomLayout, buildingInfo, buildingStats, MapView } from "./catalog";
import type { DormState, DuoBoon, DuoSignal, DuoSkill, DuoState, GhostPath, NightRoom, Mod } from "./types";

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
export const MIRRORS = ["未获得", "照妖镜", "玉米镜", "玉米炮"];
export const MIRROR_DURATION = [0, 5, 7, 8];
export const MIRROR_CD = 35;
export const BOX_RECOVERY = 20;
export const BOXES = [
  { name: "福袋", cost: 10, bolt: 0, desc: "随机装备或照妖镜" },
  { name: "电光盒", cost: 40, bolt: 5, desc: "随机装备或照妖镜" },
  { name: "奇物盒", cost: 90, bolt: 8, desc: "随机道具，首轮另送照妖镜" },
  { name: "改造盒", cost: 150, bolt: 12, desc: "随机改造全队炮塔" },
];
export const MODS: Record<Mod, string> = {
  power: "重弹 +25% 伤害", speed: "速射 每3秒多一轮", side: "副炮 追加40%单伤", chase: "追踪 全路锁敌",
};

// 两翼均是连续地板。保留门到床的中线和床两侧的床头柜，编号兼容原门前八格。
function floor(room: NightRoom) {
  const cells = [];
  for (let y = 16; y <= 19; y++) {
    for (let offset = y < 18 ? 1 : 2; offset <= ROOMS[room].width; offset++) {
      for (const x of [32 - offset, 32 + offset]) cells.push({ x, y });
    }
  }
  return cells.sort((a, b) => Number(Math.abs(a.x - 32) === 3) - Number(Math.abs(b.x - 32) === 3));
}
export const floors = { nook: floor("nook"), loft: floor("loft") };
export function duoFloor(duo?: DuoState) {
  return duo?.night?.room ? floors[duo.night.room] : DUO_LAYOUT.slots;
}
export function boltRate(d: DormState, duo?: DuoState) {
  return d.buildings.reduce((n, b) => n + (b.kind === "console" ? buildingStats("console", b.level).lightning! : 0),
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
  mine: { name: "矿石机", cost: 0, bolt: 20, desc: "消耗共享闪电，增加两人金币收入" },
  generator: { name: "梦境工厂", cost: buildingInfo.generator.cost, desc: "每秒为每位躺下的玩家增加金币" },
};

export const SKILL_CD = 24;
export const COMBO_CD = 40;
export const DUO_SKILLS: Record<DuoSkill, { name: string; desc: string }> = {
  guard: { name: "紧急加固", desc: "修复 20% 门耐久，5 秒免伤。门破后改为护床 5 秒" },
  rapid: { name: "火力全开", desc: "连发炮塔和激光炮攻速翻倍，持续 6 秒" },
};
export const DUO_SIGNALS: Record<DuoSignal, string> = {
  bed: "先升床", door: "帮我守门", combo: "一起放技能",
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
  return DUO_BEDS[level - 1].income * (hasBoon(duo, "sleep") ? 14 : 10) / 10;
}

/** 仅双人模式压低工厂后几级的复利，旧版建筑表不变。 */
export function duoFactoryIncome(level: number): number {
  return 3 * level;
}

export function duoIncome(dorm: DormState, duo?: DuoState): number {
  const extra = dorm.buildings.reduce((sum, b) => b.kind === "generator"
    ? sum + duoFactoryIncome(b.level) : b.kind === "mine" ? sum + buildingStats("mine", b.level).coins! : sum, 0);
  const bonus = duo?.night?.gear.ore ?? 0;
  return Math.round((extra + bonus + duoBedIncome(dorm.bedLevel, duo)) * 10) / 10;
}
