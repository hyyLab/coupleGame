import type { Building, DormState, DuoStats } from "./types";

export const PREP = 40;
export const REST = 32;
export const BOSS_AT = 36;
export const BATTLE = 76;
export const YIELD = {
  bed: [3, 5, 8, 12, 18], mine: [1, 2, 4, 6, 9],
  generator: [2, 3, 5, 8, 12], console: [1, 2, 3, 4, 6],
};
export const BOSS_LIFE = [1100, 5400, 16500, 38000, 82000, 165000, 300000, 480000];
export const BOSS_POWER = [18, 40, 75, 140, 245, 460, 860, 1380];
export const IMP_LIFE = [90, 270, 700, 1500, 3200, 6400, 12000, 23000];

export const GOODS = {
  gun: { name: "双管炮组", type: "建筑", cost: 125, desc: "门前自动安放 Lv2 连发炮塔" },
  rig: { name: "便携钻机", type: "建筑", cost: 150, desc: "后排安放 Lv2 矿石机，离床也产金" },
  kit: { name: "急修箱", type: "消耗", cost: 90, desc: "立即回复未破房门 35% 耐久" },
  surge: { name: "超频罐", type: "消耗", cost: 175, desc: "立即火力全开 10 秒，取较长时间" },
  cell: { name: "电池包", type: "消耗", cost: 95, desc: "立得 24 共享电" },
  scrap: { name: "零件袋", type: "特殊", cost: 250, desc: "奇物升级组件 +2" },
  spikes: { name: "棘轮门钉", type: "装备", cost: 280, desc: "撞门反弹承伤 × 门等级，最高 12 倍。荆棘门再加 60%" },
  ruby: { name: "吸血宝石", type: "装备", cost: 360, desc: "反伤吸取 6% 修门，每击至多回补本次损失的 70%" },
  vein: { name: "黄金矿脉", type: "装备", cost: 320, desc: "暴富率 +12%。22 矿晶和满级矿机进化，每 3 秒用存款轰击全场" },
  scope: { name: "猎星瞄镜", type: "装备", cost: 390, desc: "炮火暴击率 +22%，暴击伤害由 2 倍升至 2.5 倍" },
  ice: { name: "冰裂弹", type: "装备", cost: 340, desc: "减速目标多受 35% 炮伤，可叠加极寒梦境" },
  vault: { name: "复利存折", type: "装备", cost: 240, desc: "结息每百金从 6 提升至 10，最高 250 金" },
  prism: { name: "折光棱镜", type: "遗物", cost: 1250, desc: "暴击炮火追加目标生命上限 2% 伤害" },
  heart: { name: "地心熔炉", type: "核心", cost: 1350, desc: "矿晶 +6，获得 3 组件和 80 电" },
  storm: { name: "雷鸣门环", type: "遗物", cost: 1200, desc: "每次反伤再附加敌方最大生命的 2%" },
} as const;

export type Good = keyof typeof GOODS;
export const stock = Object.keys(GOODS) as Good[];
export const rare = (key: Good) => GOODS[key].type === "遗物" || GOODS[key].type === "核心";
export const wearable = (key: Good) => GOODS[key].type === "装备" || GOODS[key].type === "遗物";
export interface Shop {
  revision: number;
  offers: (Good | null)[];
  locked: number; // 位图，锁到购买或主动解锁
  rolls: number;
  gear: Good[];
}
export interface Report {
  wave: number;
  at: number;
  defeated: boolean;
  stats: DuoStats[];
  early: number;
  flawless: number;
  bounty: number;
  speed: number;
  interest: number[];
  drops: number;
}

export interface Run {
  visitor?: boolean;
  cache?: { site: number; gold: number };
  serial: number;
  shops: [Shop, Shop];
  crystals: number;
  start: DuoStats[];
  hurt: boolean;
  early: number;
  drops: number;
  last?: Report;
  reflected?: { at: number; damage: number };
  pulse?: { at: number; damage: number };
  crit?: { at: number; id: string; damage: number };
  rich: [number, number];
  loot?: { at: number; id: string; gold: number; chest: boolean };
}

export const equipped = (run: Run, key: Good) => run.shops.some(s => s.gear.includes(key));
export const evolved = (run: Run, dorm: DormState) => equipped(run, "vein") && run.crystals >= 22 &&
  dorm.buildings.some(b => b.kind === "mine" && b.level === 5);
export const interest = (run: Run, coins: number) => Math.min(25, Math.floor(coins / 100)) * (equipped(run, "vault") ? 10 : 6);
export const rerollCost = (shop: Shop) => 45 + 35 * shop.rolls;
export const LOCK_COST = 15;
export const summonBonus = (left: number, wave: number) => left * (3 + 2 * wave);
export const refund = (b: Building) => ({
  cost: Math.floor((b.paid?.cost ?? 0) * 0.65), bolt: Math.floor((b.paid?.bolt ?? 0) * 0.65),
});
