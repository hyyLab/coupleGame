import { buildingMaxHp } from "../../src/game/catalog";
import { DUO_FINAL_WAVE, duoFloor } from "../../src/game/duo";
import {
  BATTLE, GOODS, LOCK_COST, REST, equipped, interest, rare, rerollCost, stock, wearable,
  type Good, type Run, type Shop,
} from "../../src/game/run";
import type { ClientAction, DuoStats, MatchState, PlayerState } from "../../src/game/types";
import { nextRand, pushLog } from "./shared";

const fresh = (): Shop => ({ revision: 0, offers: [], locked: 0, rolls: 0, gear: [] });
export function newRun(): Run {
  return { serial: 0, shops: [fresh(), fresh()], crystals: 0, start: [], hurt: false, early: 0, drops: 0, rich: [-1, -1] };
}

export function nextBuilding(s: MatchState) {
  const run = s.duo!.run;
  return "base-" + (run ? run.serial++ : s.dorms[0].buildings.length);
}

export function payNight(s: MatchState, p: PlayerState, gold: number, bolt: number) {
  const d = s.dorms[0];
  if (p.coins === undefined || p.coins < gold) throw new Error("金币不足");
  if (d.lightning < bolt) throw new Error("共享闪电不足");
  p.coins -= gold;
  d.lightning -= bolt;
}

function draw(s: MatchState, shop: Shop) {
  const run = s.duo!.run!;
  const offers = Array.from({ length: 4 }, (_, i) => shop.locked & (1 << i) ? shop.offers[i] : null);
  for (let i = 0; i < offers.length; i++) {
    if (offers[i]) continue;
    const special = nextRand(s) < 0.055;
    const available = stock.filter(k => !offers.includes(k) && !equipped(run, k));
    const pool = available.filter(k => rare(k) === special);
    const candidates = pool.length ? pool : available;
    offers[i] = candidates[Math.floor(nextRand(s) * candidates.length)];
  }
  shop.offers = offers;
  shop.revision++;
}

// 休整与下一轮战斗共用同一批商品，提前开波不额外刷新。
export function restock(s: MatchState) {
  const run = s.duo!.run!;
  const e = s.duo!.night!.explore!;
  const site = Math.floor(nextRand(s) * (run.last ? 4 : 2));
  const wave = (run.last?.wave ?? 0) + 1;
  if (wave === 3 || wave === 5) e.taken = 0;
  e.taken &= ~(1 << site);
  run.cache = { site, gold: 80 * wave + Math.floor(nextRand(s) * 4) * 40 };
  for (const shop of run.shops) {
    shop.rolls = 0;
    draw(s, shop);
  }
}

function buildOffer(s: MatchState, p: PlayerState, key: Good) {
  const d = s.dorms[0], kind = key === "rig" ? "mine" : "turret";
  const distance = (v: {x:number; y:number}) => (v.x - 32) ** 2 + (v.y - 15) ** 2;
  const cell = duoFloor(s.duo).filter(c => !d.buildings.some(b => b.x === c.x && b.y === c.y))
    .sort((a, b) => (distance(a) - distance(b)) * (kind === "mine" ? -1 : 1))[0];
  if (!cell) throw new Error("房间已满，先腾出一格");
  const hp = buildingMaxHp(kind, 2);
  d.buildings.push({ id: nextBuilding(s), x: cell.x, y: cell.y, kind, level: 2, hp, maxHp: hp,
    builtBy: p.duoSeat, paid: { cost: GOODS[key].cost, bolt: 0 } });
}

export function trade(s: MatchState, p: PlayerState, a: Extract<ClientAction, {type:"market"}>) {
  const duo = s.duo!, run = duo.run, d = s.dorms[0], seat = p.duoSeat!;
  if (!run || !p.alive || !p.inBed || s.pickLeft) throw new Error("请先回床购物");
  const shop = run.shops[seat];
  if (a.revision !== shop.revision) throw new Error("货架已更新，请重新选择");
  if (a.op === "roll") {
    if (shop.locked === 15) throw new Error("请先解锁商品");
    payNight(s, p, rerollCost(shop), 0);
    shop.rolls++;
    return draw(s, shop);
  }
  const i = a.slot;
  if (i === undefined || !Number.isInteger(i) || i < 0 || i >= 4) throw new Error("无效的货位");
  const key = shop.offers[i];
  if (!key) throw new Error("已售罄");
  if (a.op === "lock") {
    payNight(s, p, shop.locked & (1 << i) ? 0 : LOCK_COST, 0);
    shop.locked ^= 1 << i;
    shop.revision++;
    return;
  }
  if (a.op !== "buy") throw new Error("未知交易");
  const item = GOODS[key];
  if ((p.coins ?? 0) < item.cost) throw new Error("金币不足");
  const kit = duo.night!.explore!.p10!;
  // 所有可能失败的校验都在扣款与消耗货位之前，整个操作没有异步间隙。
  if (wearable(key)) {
    if (equipped(run, key)) throw new Error("队伍已有该装备");
    if (shop.gear.length < 2) shop.gear.push(key);
    else if (a.replace === 0 || a.replace === 1) shop.gear[a.replace] = key;
    else throw new Error("请选择要替换的装备");
    for (const other of run.shops) {
      if (shop === other) continue;
      const index = other.offers.indexOf(key);
      if (index >= 0) {
        other.offers[index] = null;
        other.locked &= ~(1 << index);
        other.revision++;
      }
    }
  } else switch (key) {
    case "gun": case "rig": buildOffer(s, p, key); break;
    case "kit": {
      if (!d.doorHp || d.doorHp === d.doorMaxHp) throw new Error("房门无法维修");
      const hp = Math.min(d.doorMaxHp - d.doorHp, Math.ceil(d.doorMaxHp * .35));
      d.doorHp += hp;
      duo.team.stats[seat].repair += hp;
      break;
    }
    case "surge": duo.team.rapidUntil = Math.max(duo.team.rapidUntil, s.elapsed + 10); break;
    case "cell": d.lightning += 24; break;
    case "scrap": kit.parts += 2; break;
    case "heart": run.crystals += 6; kit.parts += 3; d.lightning += 80; break;
    default: throw new Error("商品暂不可用");
  }
  p.coins! -= item.cost;
  shop.offers[i] = null;
  shop.locked &= ~(1 << i);
  shop.revision++;
  pushLog(s, p.name + " 买下了「" + item.name + "」");
}

export function reward(s: MatchState, p: PlayerState, amount: number) {
  p.coins = (p.coins ?? 0) + amount;
  s.duo!.team.stats[p.duoSeat!].income += amount;
}

export function groupReward(s: MatchState, amount: number) {
  for (const p of s.players) if (p.alive) reward(s, p, amount);
}

export function beginLedger(s: MatchState, early: number) {
  const duo = s.duo!, run = duo.run!;
  run.start = duo.team.stats.map(st => ({ ...st }));
  run.hurt = s.dorms[0].doorHp <= 0;
  run.early = early;
  run.drops = 0;
  if (early) {
    groupReward(s, early);
    pushLog(s, "抢先开波 · 每人 +" + early + " 金");
  }
}

function difference(after: DuoStats, before: DuoStats): DuoStats {
  return { income: after.income - before.income, damage: after.damage - before.damage,
    repair: after.repair - before.repair, revives: after.revives - before.revives };
}

export function closeLedger(s: MatchState, defeated: boolean, failed = false) {
  const duo = s.duo!, run = duo.run!;
  const bounty = defeated ? 60 + 35 * s.wave : 0;
  const speed = defeated ? (BATTLE - (s.elapsed - duo.waveStartedAt)) * (s.wave + 2) : 0;
  const flawless = run.hurt || failed ? 0 : 40 + s.wave * 20;
  const gains = [0, 0];
  if (!failed) {
    let crystals = 0;
    for (const p of s.players) {
      if (!p.alive) continue;
      const bonus = interest(run, p.coins ?? 0);
      gains[p.duoSeat!] = bonus;
      crystals = Math.max(crystals, Math.min(4, Math.floor((p.coins ?? 0) / 500)));
      reward(s, p, bonus + bounty + speed + flawless);
    }
    run.crystals += crystals;
  }
  run.last = { wave: s.wave, at: s.elapsed, defeated, early: run.early, drops: run.drops, flawless, bounty, speed,
    interest: gains, stats: duo.team.stats.map((st, i) => difference(st, run.start[i])) };
  if (failed) return;
  pushLog(s, "第 " + s.wave + " 波 · " + (defeated ? "击杀首领 +" + bounty + " · 速杀 +" + speed : "守住了") +
    (flawless ? " · 无伤 +" + flawless : "") + " · 利息 " + gains.join("/"));
  s.ghosts = [];
  s.dorms[0].corrosion = 0;
  for (const b of s.dorms[0].buildings) if (b.frozen) b.frozen = 0;
  if (duo.endless || s.wave < DUO_FINAL_WAVE) {
    s.interLeft = REST;
    restock(s);
  }
}
