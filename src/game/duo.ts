import { buildRoomLayout, buildingInfo, buildingStats, MapView } from "./catalog";
import type { DormState, GhostPath } from "./types";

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

export const DUO_START_COINS = 80;
export const DUO_BEDS = [
  { name: "破旧木床", income: 2, cost: 80 },
  { name: "舒适软床", income: 4, cost: 180 },
  { name: "豪华大床", income: 8, cost: 400 },
  { name: "梦境之床", income: 16, cost: 900 },
  // 保留方案表中的下一档报价。星空睡舱已满级，不能再扣款。
  { name: "星空睡舱", income: 32, cost: 2000 },
] as const;

export type DuoKind = "turret" | "frost" | "laser" | "repair" | "generator";
export const DUO_BUILDINGS: Record<DuoKind, { name: string; cost: number; desc: string }> = {
  turret: { ...buildingInfo.turret, name: "连发炮塔" },
  frost: buildingInfo.frost,
  laser: { name: "激光炮", cost: buildingInfo.laser.cost, desc: "远程单体高伤害，Lv3 抗冻，Lv5 对主猛鬼增伤" },
  repair: { name: "维修站", cost: buildingInfo.repair.cost, desc: "自动维修未被撞破的房门，Lv5 在门耐久低于 30% 时修复翻倍" },
  generator: { name: "梦境工厂", cost: buildingInfo.generator.cost, desc: "每秒为每位躺下的玩家增加金币" },
};

export function duoIncome(dorm: DormState): number {
  return dorm.buildings.reduce((sum, b) => b.kind === "generator"
    ? sum + (buildingStats(b.kind, b.level).coins ?? 0) : sum, DUO_BEDS[dorm.bedLevel - 1].income as number);
}
