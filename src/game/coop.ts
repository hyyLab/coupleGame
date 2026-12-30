import { cell, BAG_LIMIT } from "./explore";
import type { DuoNight, DuoSeat } from "./types";

export const JOBS = {
  engineer: ["工程师", "建造金币八五折，自己的维修站快 50%"],
  scout: ["探险家", "独行快 25%，多一格背包"],
  merchant: ["商人", "在床每秒多 2 金，补给盒金币八折"],
  nurse: ["护士", "拥抱双倍，可就地急救，背人和救援多 4 秒保护"],
  medium: ["灵媒", "看破伪装和陷阱，发现北侧秘宝"],
  guardian: ["守护者", "施放任一技能，额外保护门床和走廊队友 3 秒"],
} as const;
export type Job = keyof typeof JOBS;
export const GESTURES = {
  pat: ["摸摸头", "搭档 +6 金"], quilt: ["盖被子", "护床 3 秒"],
  pillow: ["丢枕头", "巡逻鬼晕 2 秒"], hug: ["拥抱", "双人床 +60，修门 40"],
  hand: ["牵手", "并肩同行 6 秒"], gift: ["送金币", "从钱包送 50 金"],
  aid: ["走廊急救", "拉起搭档 · 保护 4 秒"], equipment: ["送装备", "转交设施归属"],
} as const;
export type Gesture = keyof typeof GESTURES;
export const INCIDENTS = {
  outage: ["全楼停电", "炮塔和激光停机。出门可用一次手电吓退胆小鬼，再点东边电箱抢修，得 12 电。"],
  knock: ["神秘敲门声", "「我是隔壁的，开门拿夜宵！」两人在床时可应门。商人送每人 100 金，也可能是冒充邻居的敲门鬼。"],
  red: ["红月降临", "猛鬼伤害提高 20%。中路两只宝箱，每只带回 200 金。捉迷藏鬼会在倒数 4 秒时点名，提前躲柜或回家！"],
  meteor: ["幸运流星雨", "走廊落下三颗星，每颗带回 100 金。小偷鬼也在捡，先到先得！"],
  help: ["邻居求救", "出门可往东扔一次夜宵引开贪吃鬼，再赶到西侧走廊救邻居，换 10 秒双倍射速。"],
  leak: ["宿舍漏水", "床上收入减半。两人在床各做一步排水，完成得 15 电。"],
  mimic: ["真假搭档", "冒牌搭档会追人，碰到就倒地。灵媒可以识破它。"],
  freeze: ["时间冻结", "进攻的鬼和巡逻鬼停止行动，趁机去开宝箱！"],
  auction: ["午夜拍卖", "两人在床，各付 60 金。同意同一件才成交，可改选。"],
  vault: ["隐藏密室", "北侧出现限时密室，可能带回 320 金，也可能踩中陷阱倒地。"],
} as const;
export const CHALLENGES = {
  choice: ["默契选择", "各自暗选一份奖励，选中同一项各拿双倍。"],
  pulse: ["心跳同步", "亮心时两人各按一次，间隔不超过 600 毫秒。四拍合上两拍，各得 100 金。"],
  code: ["密码解锁", "一人传提示，一人按顺序输入三枚图案。成功各得 100 金。"],
  relay: ["接力搬运", "一人点西侧大箱，再到家门上方的交接点。另一人来接箱并送回家，各得 160 金。"],
} as const;
export const EVENTS = { ...INCIDENTS, ...CHALLENGES };
export type Incident = keyof typeof INCIDENTS;
export type EventKind = keyof typeof EVENTS;
export const PLATES = [cell(4, 5), cell(6, 5)];
export const CHEST = cell(5, 3), HIDDEN = cell(5, 0), TRANSFER = cell(5, 5);
const west = cell(2, 3), east = cell(8, 3);
export const SITES: Partial<Record<EventKind, number[]>> = {
  outage: [east], red: [west, east], meteor: [cell(2, 1), cell(8, 5), cell(2, 5)],
  help: [west], vault: [cell(5, 2)], relay: [west],
};
export const BEATS = [4, 7, 10, 13];
export const SYMBOLS = ["月", "星", "心"];
export interface NightEvent {
  kind: EventKind;
  at: number;
  until: number;
  taken: number;
  votes?: [number, number];
  step?: number;
  holder?: DuoSeat;
  fake?: number;
  thief?: number;
  diversion?: { cell: number; until: number };
  searched?: boolean;
  danger?: boolean;
  hint?: number;
  beat?: number;
}
export interface Cooperation {
  jobs: [Job, Job];
  next: number;
  round: number;
  event?: NightEvent;
  inspection?: { at: number; cell: number; caught?: number };
  inspectReady: number;
  chest: "locked" | "open" | "taken";
  found?: boolean;
  ready: [number, number];
  gesture?: { kind: Gesture; from: DuoSeat; at: number };
  hands?: { leader: DuoSeat; until: number };
  result?: { text: string; until: number };
  synced?: boolean;
  carried?: boolean;
  chased?: boolean;
}
export function capacity(n: DuoNight, seat: DuoSeat) {
  return BAG_LIMIT + Number(n.coop?.jobs[seat] === "scout");
}
export function price<T extends { cost: number }>(item: T, n: DuoNight | undefined, seat: DuoSeat, shop: "build" | "box") {
  const job = n?.coop?.jobs[seat];
  const percent = shop === "build" && job === "engineer" ? 85 : shop === "box" && job === "merchant" ? 80 : 100;
  return percent === 100 ? item : { ...item, cost: Math.ceil(item.cost * percent / 100) };
}
export function income(base: number, n: DuoNight | undefined, seat: DuoSeat) {
  const rate = base + (n?.coop?.jobs[seat] === "merchant" ? 2 : 0);
  return n?.coop?.event?.kind === "leak" ? Math.round(rate * 5) / 10 : rate;
}
