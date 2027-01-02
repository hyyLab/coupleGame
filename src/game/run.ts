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

const baseGoods = {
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

export const GOODS = {
  ...baseGoods,
  spring: { name: "回震发条", type: "装备", cost: 300, desc: "实修存力 400 点，下次门受伤打出 4 倍。门 Lv6 和维修站 Lv3 进化至 8 倍" },
  magazine: { name: "聚宝弹匣", type: "装备", cost: 310, desc: "暴富装一弹，最多 4 弹。每轮齐射耗一弹增伤 35%，床 Lv4 和 12 晶升至 55%" },
  watch: { name: "融雪怀表", type: "装备", cost: 330, desc: "击杀减速小鬼，两项技能冷却各减 2 秒。每波最多 4 次" },
  lantern: { name: "归途灯笼", type: "装备", cost: 240, desc: "带回每个探索组件，下一波加 10% 门盾，最多 30%。挡伤不反弹" },
  dynamo: { name: "引雷铜钱", type: "装备", cost: 280, desc: "炮火暴击得 4 电，每秒一次，每波最多 6 次" },
  rime: { name: "霜花印", type: "装备", cost: 290, desc: "任一人施放技能，全场减速 25% 持续 7 秒，减速取最强" },
  anvil: { name: "蓄电砧", type: "遗物", cost: 1150, desc: "每存 100 电，炮火和反伤提高 4%，最高 20%，不耗电" },
  comet: { name: "追星信标", type: "遗物", cost: 1250, desc: "火力全开时炮击追加目标生命上限 1%，每秒每目标最多 4000" },
} as const;

export type Good = keyof typeof GOODS;
export const baseStock = Object.keys(baseGoods) as Good[];
export const FOCUS = {
  any: { name: "随缘", items: [] },
  fortune: { name: "生财", items: ["vein", "vault", "magazine"] },
  guns: { name: "炮火", items: ["scope", "ice", "dynamo"] },
  gate: { name: "守门", items: ["spikes", "ruby", "spring"] },
  travel: { name: "奇术", items: ["lantern", "watch", "rime"] },
} satisfies Record<string, { name: string; items: Good[] }>;
export type Focus = keyof typeof FOCUS;
export const stock = Object.keys(GOODS) as Good[];
export const rare = (key: Good) => GOODS[key].type === "遗物" || GOODS[key].type === "核心";
export const wearable = (key: Good) => GOODS[key].type === "装备" || GOODS[key].type === "遗物";
export interface Shop {
  revision: number;
  offers: (Good | null)[];
  locked: number; // 位图，锁到购买或主动解锁
  rolls: number;
  gear: Good[];
  focus?: Focus;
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

export interface Delivery {
  at: number; gold: number; bolt: number; fixed: number; parts: number; parcels: number;
  wave: number; tactics: number;
}

export interface Run {
  /** 北侧两处物资各用一位。战斗中带回的留到下次开波。 */
  expedition?: { active: number; queued: number; receipts: [Delivery | null, Delivery | null] };
  // 缺少 mix 的已开局 P12 继续用原目录与抽取顺序。
  mix?: {
    charge: number; ammo: number; parcels: number; ward: number; frostUntil: number;
    rewinds: number; sparks: number; sparkAt?: number;
    counter?: { at: number; damage: number };
  };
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
export const springPower = (d: DormState) => d.doorLevel >= 6 &&
  d.buildings.some(b => b.kind === "repair" && b.level >= 3) ? 8 : 4;
export const ammoPower = (run: Run, d: DormState) => d.bedLevel >= 4 && run.crystals >= 12 ? 55 : 35;
export const voltage = (run: Run, d: DormState) => equipped(run, "anvil") ? Math.min(5, Math.floor(d.lightning / 100)) * 4 : 0;
export const interest = (run: Run, coins: number) => Math.min(25, Math.floor(coins / 100)) * (equipped(run, "vault") ? 10 : 6);
export const rerollCost = (shop: Shop) => 45 + 35 * shop.rolls;
export const LOCK_COST = 15;
export const summonBonus = (left: number, wave: number) => left * (3 + 2 * wave);
export const refund = (b: Building) => ({
  cost: Math.floor((b.paid?.cost ?? 0) * 0.65), bolt: Math.floor((b.paid?.bolt ?? 0) * 0.65),
});
