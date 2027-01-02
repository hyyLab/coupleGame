import { buildingMaxHp } from "../../src/game/catalog";
import { DUO_FINAL_WAVE, freeFloor } from "../../src/game/duo";
import {
  BATTLE, FOCUS, GOODS, LOCK_COST, REST, baseStock, equipped, interest, rare, rerollCost, stock, wearable,
  type Good, type Run, type Shop,
} from "../../src/game/run";
import type { ClientAction, DuoStats, MatchState, PlayerState } from "../../src/game/types";
import { nextRand, pushLog } from "./shared";

const fresh = (): Shop => ({ revision: 0, offers: [], locked: 0, rolls: 0, gear: [] });
export function newRun(mix = false): Run {
  const run: Run = { serial: 0, shops: [fresh(), fresh()], crystals: 0, start: [], hurt: false, early: 0, drops: 0, rich: [-1, -1] };
  if (mix) run.mix = { charge: 0, ammo: 0, parcels: 0, ward: 0, frostUntil: 0, rewinds: 0, sparks: 0 };
  return run;
}

// 建造、升级回满不算维修。吸血只给下一击蓄力，发条伤害本身不吸血。
export function repairDoor(s: MatchState, requested: number) {
  const d = s.dorms[0], run = s.duo!.run;
  const hp = d.doorHp > 0 ? Math.min(requested, d.doorMaxHp - d.doorHp) : 0;
  d.doorHp += hp;
  if (hp && run?.mix && equipped(run, "spring")) run.mix.charge = Math.min(400, run.mix.charge + hp);
  return hp;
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
  const catalog = run.mix ? stock : baseStock;
  const wishes: Good[] = FOCUS[shop.focus ?? "any"].items;
  let regular = 0;
  for (let i = 0; i < offers.length; i++) {
    if (offers[i]) continue;
    const special = nextRand(s) < 0.055;
    const available = catalog.filter(k => !offers.includes(k) && !equipped(run, k));
    const pool = available.filter(k => rare(k) === special);
    let candidates = pool.length ? pool : available;
    // 先抽稀有度，意向只影响第一件新普通货。第二件保留低价补给，锁货不参与。
    if (run.mix && !special) {
      if (regular === 0) {
        const preferred = pool.filter(k => wishes.includes(k));
        candidates = preferred.length ? preferred : pool.filter(wearable);
      } else if (regular === 1) {
        const budget = pool.filter(k => GOODS[k].cost <= 150);
        if (budget.length) candidates = budget;
      }
      regular++;
    }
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
  // 同一侧补齐一条近线和一条远线，不改变星标和货架的随机序列。
  if (run.expedition) e.taken &= ~(1 << (site ^ 2));
  run.cache = { site, gold: 80 * wave + Math.floor(nextRand(s) * 4) * 40 };
  for (const shop of run.shops) {
    shop.rolls = 0;
    draw(s, shop);
  }
}

function buildOffer(s: MatchState, p: PlayerState, key: Good) {
  const d = s.dorms[0], kind = key === "rig" ? "mine" : "turret";
  const distance = (v: {x:number; y:number}) => (v.x - 32) ** 2 + (v.y - 15) ** 2;
  const cell = freeFloor(d, s.duo!)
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
  if (a.op === "focus") {
    if (!run.mix || typeof a.focus !== "string" || !Object.hasOwn(FOCUS, a.focus)) throw new Error("无效的进货意向");
    shop.focus = a.focus;
    shop.revision++;
    return;
  }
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
    else {
      if (a.replace !== 0 && a.replace !== 1) throw new Error("请选择要替换的装备");
      const old = shop.gear[a.replace], m = run.mix;
      // 换下即清空蓄能；每波次数独立于装备，不能来回换装重置。
      if (m) {
        if (old === "spring") m.charge = 0;
        if (old === "magazine") m.ammo = 0;
        if (old === "lantern") m.parcels = m.ward = 0;
        if (old === "rime") m.frostUntil = 0;
      }
      shop.gear[a.replace] = key;
    }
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
      const hp = repairDoor(s, Math.ceil(d.doorMaxHp * .35));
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
  if (run.expedition) {
    run.expedition.active = run.expedition.queued;
    run.expedition.queued = 0;
  }
  run.drops = 0;
  const m = run.mix;
  if (m) {
    m.rewinds = m.sparks = 0;
    m.ward = !run.hurt && equipped(run, "lantern") ? Math.floor(s.dorms[0].doorMaxHp * m.parcels / 10) : 0;
    m.parcels = 0;
    if (m.ward) pushLog(s, "归途灯笼 · 本波门盾 +" + m.ward);
  }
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
  if (run.mix) run.mix.ward = 0;
  if (run.expedition) run.expedition.active = 0;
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
