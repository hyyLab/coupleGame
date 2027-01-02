import {
  buildingStats, doorDefenseMult, ghostKillBounty, GHOST_HEAL_RATE, GHOST_RETREAT_RATIO,
} from "../../src/game/catalog";
import { DUO_FINAL_WAVE, DUO_LAYOUT, DUO_ROUTES, NEIGHBORS, hasBoon } from "../../src/game/duo";
import type { Building, DormState, GhostPath, GhostState, GhostSummonKind, MatchState } from "../../src/game/types";
import { exposed, ARMOR, SALVO, TACTIC_PERCENT } from "../../src/game/explore";
import { BOSS_AT, BOSS_LIFE, BOSS_POWER, IMP_LIFE, ammoPower, equipped, evolved, springPower, voltage } from "../../src/game/run";
import { groupReward, repairDoor } from "./run";
import { awardDuo } from "./duo-economy";
import { nextRand, pushLog } from "./shared";

// 每波的压力与双方可用的发育时间对应。第一波只有小鬼，最后一波后进入无尽成长。
const BOSS_HP = [0, 2200, 5200, 9800, 16000, 24000, 34000, 52000];
const BOSS_ATTACK = [0, 24, 36, 54, 72, 96, 128, 164];
const IMP_HP = [180, 240, 450, 750, 1000, 1350, 1700, 2200];
// 狂暴有重击、诡影有分身，略降普攻。寒霜控制期间仍可修门，补强后期压力。
const ROUTE_POWER: Record<GhostPath, number> = { brute: 0.94, frost: 1.18, corrosive: 1.08, shade: 0.95 };
const WARNING: Record<GhostPath, string> = {
  brute: "重击房门", frost: "冻结半数炮塔", corrosive: "腐蚀房门", shade: "突进并召唤分身",
};
const ENTRY = DUO_LAYOUT.entry.y;
const BED = DUO_LAYOUT.bed[0].y;

function enemy(s: MatchState, path: GhostPath, kind?: GhostSummonKind, index = 0): GhostState {
  const n = Math.min(s.wave, DUO_FINAL_WAVE) - 1;
  const endless = Math.max(0, s.wave - DUO_FINAL_WAVE);
  const modern = s.duo!.run;
  const bossHp = modern ? BOSS_LIFE[n] : BOSS_HP[n];
  const hp = Math.round((kind === "imp" ? (modern ? IMP_LIFE[n] : IMP_HP[n]) : bossHp * (kind ? 0.1 : 1)) * 1.2 ** endless);
  const atk = kind === "imp" ? (modern ? 8 + n * n : 10 + n * 2) : (modern ? BOSS_POWER[n] : BOSS_ATTACK[n]) * ROUTE_POWER[path] * (kind ? 0.45 : 1);
  return {
    id: kind ? `${kind}-${s.wave}-${s.elapsed}-${index}` : "boss",
    hp, maxHp: hp, attack: Math.round(atk * 1.15 ** endless),
    path, level: s.wave, evolution: kind ? 0 : s.wave - 1,
    x: DUO_LAYOUT.entry.x, y: 5 + index * 1.25, speed: kind ? 1.5 : 1,
    homeX: DUO_LAYOUT.entry.x, homeY: 5, targetDormId: DUO_LAYOUT.id,
    mode: "attack", summonKind: kind, summonerId: kind && s.wave > 1 ? "boss" : null,
    rage: path === "shade" ? 75 : 35, chargeLeft: 0, killCd: 3, summonCd: 18,
    growth: 0, growCd: 0, retargetCd: 0, healCd: 0, stun: 0, boost: 0,
  };
}

export function ambush(s: MatchState) {
  const g = enemy(s, s.duo!.path ?? "brute", "imp");
  g.id = "visitor-" + s.elapsed;
  g.y = ENTRY;
  if (s.duo?.run && s.interLeft) {
    pushLog(s, "敲门鬼记住了房号，开波时来袭");
    s.duo.run.visitor = true;
  } else s.ghosts.push(g);
}

function sendImps(s: MatchState, path: GhostPath, count: number) {
  if (s.duo?.run) count = Math.min(count, 9 - s.ghosts.length);
  for (let i = 0; i < count; i++) s.ghosts.push(enemy(s, path, "imp", i));
}

// 四批前锋，第二批必带战利品。每波首领是新实体，残兵不会替它挡结算。
export function reinforce(s: MatchState) {
  const age = s.elapsed - s.duo!.waveStartedAt;
  const path = s.duo!.path ?? "brute";
  if (age === BOSS_AT) {
    s.ghosts.push(enemy(s, path));
    pushLog(s, DUO_ROUTES[path] + "首领出现！越早击杀，赏金越高");
  } else if (age === 0 || age === 9 || age === 18 || age === 27) {
    const count = s.ghosts.length;
    sendImps(s, path, 1 + Math.floor(s.wave / 3));
    const g = s.ghosts[count];
    if (g && (age === 9 || nextRand(s) < .18)) {
      g.treasure = nextRand(s) < .6 ? "gold" : "chest";
      g.hp = g.maxHp = Math.ceil(g.maxHp * 1.4);
    }
  }
}

export function spawnDuoWave(s: MatchState, path: GhostPath): void {
  const prior = s.ghosts.find(g => !g.summonKind);
  s.ghosts = [];
  s.dorms[0].corrosion = 0;
  for (const b of s.dorms[0].buildings) if (b.frozen) b.frozen = 0;
  if (s.duo!.run) {
    reinforce(s);
    if (s.duo!.run.visitor) {
      ambush(s);
      delete s.duo!.run.visitor;
    }
    return;
  }
  if (s.wave > 1) {
    const boss = enemy(s, path);
    s.ghosts.push(prior ? Object.assign(prior, boss) : boss);
    pushLog(s, `${DUO_ROUTES[path]}猛鬼进化至第 ${boss.evolution} 阶`);
  }
  sendImps(s, path, Math.max(1, Math.min(4, Math.floor(s.wave / 2))));
}

function distance(b: Building, g: GhostState) {
  return Math.hypot(b.x - g.x, b.y - g.y);
}

/** 只计实际损失。齐射按各席位伤害占比分摊，反伤、合击及旧存档建筑平分。 */
function damageGhost(s: MatchState, g: GhostState, amount: number, share = 0.5) {
  const floor = !s.duo!.run && !g.summonKind && s.wave < DUO_FINAL_WAVE ? 1 : 0;
  const hit = Math.min(Math.max(0, g.hp - floor), Math.round(amount));
  g.hp -= hit;
  const first = Math.round(hit * share);
  const stats = s.duo!.team.stats;
  stats[0].damage += first;
  stats[1].damage += hit - first;
  return hit;
}

function globalSlow(s: MatchState) {
  const { night, run } = s.duo!;
  const frost = run?.mix && run.mix.frostUntil > 0 && run.mix.frostUntil >= s.elapsed && equipped(run, "rime") ? .25 : 0;
  return Math.max((night?.gear.ice ?? 0) / 100, frost);
}

// 先结算全部装置，再让存活的鬼行动。激光只选一个目标，连发炮塔覆盖范围内所有目标。
function fire(s: MatchState) {
  const buildings = s.dorms[0].buildings;
  const targets = s.ghosts.filter(g => g.mode === "attack" && g.hp > 0);
  const night = s.duo!.night;
  const mods = night?.mods;
  const chill = new Map<GhostState, number>();
  const slow = globalSlow(s);
  if (slow) for (const g of targets) chill.set(g, slow);
  const brittle = new Set<GhostState>();
  const hits = new Map<GhostState, { damage: number; first: number }>();
  function aim(b: Building, g: GhostState, damage: number) {
    const hit = hits.get(g) ?? { damage: 0, first: 0 };
    hit.damage += damage;
    hit.first += b.builtBy === undefined ? damage / 2 : b.builtBy === 0 ? damage : 0;
    hits.set(g, hit);
  }
  for (const b of buildings) {
    if (b.kind !== "frost" && b.kind !== "turret" && b.kind !== "laser") continue;
    const stats = buildingStats(b.kind, b.level);
    const near = mods?.includes("chase") && b.kind !== "frost"
      ? targets.slice() : targets.filter(g => distance(b, g) <= stats.range!);
    if (b.kind === "frost") {
      for (const g of near) {
        chill.set(g, Math.max(chill.get(g) ?? 0, stats.slow!));
        if (b.level >= 3 && s.elapsed % 6 === 0) g.stun = 1;
        if (b.level >= 5) brittle.add(g);
      }
      continue;
    }
    if (night?.coop?.event?.kind === "outage") {
      if (b.frozen) b.frozen--;
      continue;
    }
    let damage = stats.damage! * (1 + (night?.explore?.p10?.levels.lens ?? 0) * 0.05);
    if (b.frozen) {
      b.frozen--;
      if (b.kind !== "laser" || b.level < 3) continue;
      damage *= 0.5;
    }
    let shots = s.duo!.team.rapidUntil > 0 && s.duo!.team.rapidUntil >= s.elapsed ? 2 : 1;
    if (mods?.includes("power")) damage *= 1.25;
    if (mods?.includes("speed") && s.elapsed % 3 === 0) shots++;
    if (mods?.includes("side") && near.length) {
      const closest = near.reduce((a, c) => distance(b, a) <= distance(b, c) ? a : c);
      aim(b, closest, damage * 0.4);
    }
    if (near.length && hasBoon(s.duo, "double")) {
      const base = shots;
      for (let i = 0; i < base; i++) if (nextRand(s) < 0.3) shots++;
    }
    damage *= shots;
    if (b.kind === "laser") {
      const g = near.sort((a, c) => distance(b, a) - distance(b, c))[0];
      if (!g) continue;
      if (b.level >= 5 && !g.summonKind) damage *= 1.3;
      aim(b, g, damage);
    } else {
      for (const g of near) {
        let hit = damage;
        if (b.level >= 3 && g.summonKind) hit *= 2;
        if (b.level >= 5 && g.hp < g.maxHp * 0.3) hit *= 1.5;
        aim(b, g, hit);
      }
    }
  }
  const run = s.duo!.run;
  const scope = run && equipped(run, "scope");
  const m = run?.mix, d = s.dorms[0];
  // 一秒一轮，先锁定整轮倍率。暴击回电不改变同一轮后续目标的伤害。
  let power = 1;
  if (run && m && hits.size) {
    power += voltage(run, d) / 100;
    if (m.ammo && equipped(run, "magazine")) {
      m.ammo--;
      power *= 1 + ammoPower(run, d) / 100;
    }
  }
  if (run?.expedition && (run.expedition.active & SALVO)) power *= 1 + TACTIC_PERCENT / 100;
  const comet = run && equipped(run, "comet") && s.duo!.team.rapidUntil > 0 && s.duo!.team.rapidUntil >= s.elapsed;
  for (const [g, { damage, first }] of hits) {
    const ice = chill.has(g) && hasBoon(s.duo, "ice") ? 1.35 : 1;
    let amount = damage * power * ice * (brittle.has(g) ? 1.15 : 1);
    if (run && chill.has(g) && equipped(run, "ice")) amount *= 1.35;
    const crit = run && nextRand(s) < (scope ? .30 : .08);
    if (crit) amount = amount * (scope ? 2.5 : 2) + (equipped(run, "prism") ? g.maxHp * .02 : 0);
    if (comet) amount += Math.min(4000, g.maxHp * .01);
    const hit = damageGhost(s, g, amount, first / damage);
    if (crit && hit && m && m.sparks < 6 && m.sparkAt !== s.elapsed && equipped(run, "dynamo")) {
      m.sparks++;
      m.sparkAt = s.elapsed;
      d.lightning += 4;
    }
    if (crit && (run.crit?.at !== s.elapsed || hit > run.crit.damage)) run.crit = { at: s.elapsed, id: g.id, damage: hit };
  }
  if (run && s.elapsed % 3 === 0 && evolved(run, s.dorms[0])) {
    const bank = s.players.reduce((sum, p) => sum + (p.coins ?? 0), 0);
    let damage = 0;
    for (const g of targets) damage += damageGhost(s, g, Math.min(14000, bank * .45));
    if (damage) run.pulse = { at: s.elapsed, damage };
  }
  if (night?.treeUntil && night.treeUntil >= s.elapsed) {
    for (const g of targets) {
      damageGhost(s, g, Math.ceil(g.maxHp * 0.03) + (night.mirror === 3 ? 24 : 6), night.caster === 0 ? 1 : 0);
    }
  }
  return chill;
}

// 小栗不占床、建筑格或钱包。先救急，否则仅能补刀已被玩家打伤的召唤物。
function assist(s: MatchState, d: DormState) {
  const night = s.duo!.night;
  if (!night || s.elapsed % 6 !== 0) return;
  if (d.doorHp > 0 && d.doorHp < d.doorMaxHp * 0.6) {
    const amount = repairDoor(s, 12);
    night.helperRepair += amount;
    night.helper = { at: s.elapsed, amount };
    return;
  }
  const target = s.ghosts.filter(g => g.summonKind && g.mode === "attack" && g.hp > 0 && g.hp < g.maxHp)
    .sort((a, b) => a.hp - b.hp)[0];
  if (!target) return;
  const amount = Math.min(4, target.hp);
  target.hp -= amount;
  night.helperDamage += amount;
  night.helper = { at: s.elapsed, amount, target: target.id };
}

// 邻居两人同床，共用一扇小门。固定时间建两座小炮，不升级、不维修、不占真人格。
function buildNextDoor(s: MatchState) {
  if (s.wave > 3) return;
  s.duo!.night?.neighbors?.forEach((room, i) => {
    const plan = NEIGHBORS[i];
    if (!room.hp || room.towers >= 2 || s.elapsed < (room.towers + 1) * plan.interval) return;
    room.towers++;
    pushLog(s, plan.pair + "在" + plan.name + "建了第 " + room.towers + " 座小炮。");
  });
}

// 仅前三波，偶数秒到门的小鬼会先攻击一间邻居房，每间每秒最多拦一次。
// 支援伤害单列，击杀仍走 removeSlain 一次性发放赏金。
function divertImp(s: MatchState, g: GhostState) {
  if (g.summonKind !== "imp" || s.wave > 3 || s.elapsed % 2) return false;
  const room = s.duo!.night?.neighbors?.find(r => r.hp > 0 && r.lastHit !== s.elapsed);
  if (!room) return false;
  const hit = Math.min(room.hp, g.attack);
  room.hp -= hit;
  room.blocked += hit;
  room.lastHit = s.elapsed;
  const damage = Math.min(g.hp, 3 * room.towers);
  room.damage += damage;
  g.hp -= damage;
  return true;
}

function armor(s: MatchState) {
  return ((s.duo?.run?.expedition?.active ?? 0) & ARMOR) ? 1 - TACTIC_PERCENT / 100 : 1;
}

function hitDoor(s: MatchState, d: DormState, g: GhostState, damage: number) {
  if (s.duo!.team.guardUntil > 0 && s.duo!.team.guardUntil >= s.elapsed) return;
  const red = s.duo!.night?.coop?.event?.kind === "red";
  const amount = damage * (red ? 1.2 : 1) * doorDefenseMult(d.doorLevel) * (exposed(s.duo!.night?.explore, s.elapsed) ? 1.5 : 1);
  const t = s.duo!.team;
  const run = s.duo!.run, m = run?.mix;
  const before = d.doorHp;
  let incoming = Math.round(amount * armor(s));
  if (m?.ward) {
    const blocked = Math.min(incoming, m.ward);
    m.ward -= blocked;
    incoming -= blocked;
    if (!incoming) return;
  }
  d.doorHp = Math.max(0, before - incoming);
  if (!t.lastStandUsed && d.doorHp <= d.doorMaxHp / 4 && hasBoon(s.duo, "lastStand")) {
    t.lastStandUsed = true;
    d.doorHp = Math.max(1, d.doorHp);
    t.guardUntil = s.elapsed + 8;
    pushLog(s, "绝处逢生！房门免伤 8 秒");
  }
  const loss = before - d.doorHp;
  if (m && !loss) return;
  const charge = m?.charge ?? 0;
  if (m) m.charge = 0;
  const thorns = hasBoon(s.duo, "thorns");
  if (run && loss > 0) run.hurt = true;
  if (run && (thorns || equipped(run, "spikes"))) {
    const mult = equipped(run, "spikes") ? Math.min(12, d.doorLevel) * (thorns ? 1.6 : 1) : .6;
    const reflected = damageGhost(s, g, loss * mult * (1 + voltage(run, d) / 100) + (equipped(run, "storm") ? g.maxHp * .02 : 0));
    if (run.reflected?.at === s.elapsed) run.reflected.damage += reflected;
    else run.reflected = { at: s.elapsed, damage: reflected };
    if (d.doorHp && equipped(run, "ruby")) {
      const heal = Math.floor(Math.min(loss * .7, reflected * .06));
      repairDoor(s, heal);
      t.stats[0].repair += Math.ceil(heal / 2);
      t.stats[1].repair += Math.floor(heal / 2);
    }
  } else if (thorns) {
    damageGhost(s, g, loss * 0.6);
    if (!g.summonKind) withdrawing(s, g);
  }
  if (m && charge && g.hp > 0) {
    const hit = damageGhost(s, g, charge * springPower(d));
    if (m.counter?.at === s.elapsed) m.counter.damage += hit;
    else m.counter = { at: s.elapsed, damage: hit };
  }
  if (!d.doorHp) {
    t.crisisUntil = s.elapsed + 8;
    pushLog(s, "房门被撞破！8 秒危机期内床铺减伤 75%");
  }
}

function cast(s: MatchState, g: GhostState, d: DormState) {
  pushLog(s, `${DUO_ROUTES[g.path]}猛鬼发动${WARNING[g.path]}`);
  switch (g.path) {
    case "brute":
      hitDoor(s, d, g, g.attack * 6);
      break;
    case "frost": {
      const towers = d.buildings.filter(b => b.kind === "turret" || b.kind === "laser");
      for (let i = 0; i < towers.length; i += 2) towers[i].frozen = 3;
      break;
    }
    case "corrosive":
      d.corrosion = 6;
      break;
    case "shade": {
      const clone = enemy(s, g.path, "clone");
      clone.y = g.y;
      s.ghosts.push(clone);
      g.y = Math.min(ENTRY, g.y + 3);
      break;
    }
  }
}

// 蓄力时停止普攻。房门在蓄力期间被小鬼撞破时，取消技能，不能隔空伤床。
function charging(s: MatchState, g: GhostState, d: DormState): boolean {
  if (d.doorHp <= 0) {
    g.chargeLeft = 0;
    return false;
  }
  if (g.chargeLeft) {
    if (--g.chargeLeft === 0) {
      cast(s, g, d);
      g.rage = 0;
    }
    return true;
  }
  g.rage = Math.min(100, g.rage + 9);
  if (g.rage < 100 || (g.y < ENTRY && g.path !== "shade")) return false;
  g.chargeLeft = 3;
  pushLog(s, `${DUO_ROUTES[g.path]}猛鬼蓄力，3 秒后${WARNING[g.path]}`);
  return true;
}

function withdrawing(s: MatchState, g: GhostState): boolean {
  if (s.duo!.run) return false;
  if (g.mode === "retreat") {
    g.y = Math.max(g.homeY, g.y - 3);
    if (g.y === g.homeY) g.mode = "heal";
    return true;
  }
  if (g.mode === "heal") {
    g.hp = Math.min(g.maxHp, g.hp + Math.ceil(g.maxHp * GHOST_HEAL_RATE));
    return true;
  }
  if (s.wave >= DUO_FINAL_WAVE || g.hp > g.maxHp * GHOST_RETREAT_RATIO) return false;
  g.hp = Math.max(1, g.hp);
  g.mode = "retreat";
  g.chargeLeft = g.rage = 0;
  pushLog(s, "猛鬼受重创，撤退回血！");
  return true;
}

// 合击可在两次走秒之间结算，此时按当前位置检查减速来源。
function rewind(s: MatchState, g: GhostState, chill?: Map<GhostState, number>) {
  const { run, team } = s.duo!;
  const m = run?.mix;
  if (!run || !m || m.rewinds >= 4 || !equipped(run, "watch")) return;
  const slowed = chill ? chill.has(g) : globalSlow(s) || s.dorms[0].buildings.some(b =>
    b.kind === "frost" && distance(b, g) <= buildingStats("frost", b.level).range!);
  const cd = team.readyAt;
  if (!slowed || Math.max(cd.guard, cd.rapid) <= s.elapsed) return;
  for (const key of ["guard", "rapid"] as const) {
    if (cd[key] > s.elapsed) cd[key] = Math.max(s.elapsed, cd[key] - 2);
  }
  m.rewinds++;
}

function removeSlain(s: MatchState, chill?: Map<GhostState, number>) {
  s.ghosts = s.ghosts.filter(g => {
    if (!g.summonKind || g.hp > 0) return true;
    const run = s.duo!.run;
    if (run) {
      rewind(s, g, chill);
      const chest = g.treasure === "chest";
      const gold = g.treasure === "gold" ? 55 + 12 * s.wave : 6 + s.wave * 2;
      if (chest) {
        s.duo!.night!.explore!.p10!.parts++;
        run.crystals++;
        s.dorms[0].lightning += 8;
      }
      if (g.treasure) pushLog(s, chest ? "宝箱鬼 · 组件、矿晶各 +1，电 +8" : "黄金鬼 · 每人 +" + gold + " 金");
      if (run.loot?.at !== s.elapsed || g.treasure) run.loot = { id: g.id, at: s.elapsed, gold, chest };
      run.drops += gold;
      groupReward(s, gold);
    } else awardDuo(s, ghostKillBounty(g.level, g.summonKind).coins);
    return false;
  });
}

/** 仅命中门外正在进攻的目标。立即结算，避免指令与下一波刷怪同秒时丢失击退。 */
export function comboStrike(s: MatchState) {
  let damage = 0;
  for (const g of s.ghosts) {
    if (g.mode !== "attack" || g.y > ENTRY || g.hp <= 0) continue;
    damage += damageGhost(s, g, 120 + 60 * s.wave);
    if (!g.summonKind) withdrawing(s, g);
  }
  removeSlain(s);
  pushLog(s, "双人合击！门外共造成 " + damage + " 伤害");
}

/** 一秒的战斗。主猛鬼保留在列表中，外层根据它的模式和血量推进波次、结算胜负。 */
export function fightDuo(s: MatchState): void {
  const d = s.dorms[0];
  buildNextDoor(s);
  const chill = fire(s);
  assist(s, d);
  removeSlain(s, chill);
  const boss = s.ghosts.find(g => !g.summonKind);
  if (boss && !boss.hp && (s.duo!.run || s.wave >= DUO_FINAL_WAVE)) return;

  const team = s.duo!.team;
  // 避免高波多只鬼同秒毁满血床，先留出第一次击倒与搭档响应的时间。
  let damageLeft = Math.ceil(d.bedMaxHp / 5);
  let atBed = false;

  // 同一秒的所有普通攻击使用施法前的腐蚀状态。狂暴重击与腐蚀属于互斥进化路线。
  const wasCorroded = Boolean(d.corrosion);
  for (const g of [...s.ghosts]) {
    if (s.duo!.run && boss?.hp === 0) break;
    if (!g.summonKind && withdrawing(s, g)) continue;
    if (s.duo!.night?.coop?.event?.kind === "freeze") continue;
    if (g.stun > 0) {
      g.stun--;
      continue;
    }
    if (!g.summonKind) {
      if (s.wave >= 5 && --g.summonCd === 0) {
        sendImps(s, g.path, s.wave >= DUO_FINAL_WAVE ? 2 : 1);
        g.summonCd = Math.max(10, 24 - s.wave);
      }
      if (charging(s, g, d)) continue;
    }
    // 出生点、门外、床铺在同一条直线上，所有建筑避开这条通道。
    const target = d.doorHp > 0 ? ENTRY : BED;
    if (g.y < target) {
      g.y = Math.min(target, g.y + g.speed * (1 - (chill.get(g) ?? 0)));
    } else if (d.doorHp > 0) {
      if (divertImp(s, g)) continue;
      hitDoor(s, d, g, g.attack * (wasCorroded ? 1.5 : 1));
    } else {
      if (team.bedShieldUntil > 0 && team.bedShieldUntil >= s.elapsed) continue;
      const hit = Math.min(s.duo!.night?.coop?.event?.kind === "red" ? Math.round(g.attack * 1.2) : g.attack, damageLeft);
      damageLeft -= hit;
      const crisis = team.crisisUntil > 0 && team.crisisUntil >= s.elapsed;
      d.bedHp = Math.max(0, d.bedHp - Math.ceil(hit * armor(s) / (crisis ? 4 : 1)));
      if (d.bedHp <= 0) break;
      // 多只鬼会叠加啃床伤害，每秒只推进一只鬼的击倒计时。
      const victim = s.players.find(p => p.alive && p.inBed);
      if (!atBed && victim && --g.killCd <= 0) {
        victim.alive = false;
        victim.inBed = false;
        g.killCd = 6;
        if (team.revives > 0 && s.players.some(p => p.alive)) team.bedShieldUntil = s.elapsed + 4;
        pushLog(s, `${victim.name} 被击倒了`);
      }
      atBed = true;
    }
  }
  if (s.duo!.run || hasBoon(s.duo, "thorns") || s.duo!.night?.neighbors && s.wave <= 3) removeSlain(s, chill);
  if (wasCorroded && d.corrosion) d.corrosion--;
}
