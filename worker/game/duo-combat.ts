import {
  buildingStats, doorDefenseMult, ghostKillBounty, GHOST_HEAL_RATE, GHOST_RETREAT_RATIO,
} from "../../src/game/catalog";
import { DUO_FINAL_WAVE, DUO_LAYOUT, DUO_ROUTES } from "../../src/game/duo";
import type { Building, DormState, GhostPath, GhostState, GhostSummonKind, MatchState } from "../../src/game/types";
import { awardDuo } from "./duo-economy";
import { pushLog } from "./shared";

// 每波的压力与双方可用的发育时间对应。第一波只有小鬼，最后一波后进入无尽成长。
const BOSS_HP = [0, 2200, 5200, 9800, 16000, 24000, 34000, 52000];
const BOSS_ATTACK = [0, 24, 36, 54, 72, 96, 128, 164];
const IMP_HP = [180, 240, 450, 750, 1000, 1350, 1700, 2200];
const WARNING: Record<GhostPath, string> = {
  brute: "重击房门", frost: "冻结半数炮塔", corrosive: "腐蚀房门", shade: "突进并召唤分身",
};
const ENTRY = DUO_LAYOUT.entry.y;
const BED = DUO_LAYOUT.bed[0].y;

function enemy(s: MatchState, path: GhostPath, kind?: GhostSummonKind, index = 0): GhostState {
  const n = Math.min(s.wave, DUO_FINAL_WAVE) - 1;
  const endless = Math.max(0, s.wave - DUO_FINAL_WAVE);
  const hp = Math.round((kind === "imp" ? IMP_HP[n] : BOSS_HP[n] * (kind ? 0.1 : 1)) * 1.2 ** endless);
  const atk = kind === "imp" ? 10 + n * 2 : BOSS_ATTACK[n] * (kind ? 0.45 : 1);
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

function sendImps(s: MatchState, path: GhostPath, count: number) {
  for (let i = 0; i < count; i++) s.ghosts.push(enemy(s, path, "imp", i));
}

export function spawnDuoWave(s: MatchState, path: GhostPath): void {
  const prior = s.ghosts.find(g => !g.summonKind);
  s.ghosts = [];
  s.dorms[0].corrosion = 0;
  for (const b of s.dorms[0].buildings) if (b.frozen) b.frozen = 0;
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

// 先结算全部装置，再让存活的鬼行动。激光只选一个目标，连发炮塔覆盖范围内所有目标。
function fire(s: MatchState) {
  const buildings = s.dorms[0].buildings;
  const targets = s.ghosts.filter(g => g.mode === "attack" && g.hp > 0);
  const chill = new Map<GhostState, number>();
  const brittle = new Set<GhostState>();
  const hits = new Map<GhostState, number>();
  for (const b of buildings) {
    if (b.kind !== "frost" && b.kind !== "turret" && b.kind !== "laser") continue;
    const stats = buildingStats(b.kind, b.level);
    const near = targets.filter(g => distance(b, g) <= stats.range!);
    if (b.kind === "frost") {
      for (const g of near) {
        chill.set(g, Math.max(chill.get(g) ?? 0, stats.slow!));
        if (b.level >= 3 && s.elapsed % 6 === 0) g.stun = 1;
        if (b.level >= 5) brittle.add(g);
      }
      continue;
    }
    let damage = stats.damage!;
    if (b.frozen) {
      b.frozen--;
      if (b.kind !== "laser" || b.level < 3) continue;
      damage *= 0.5;
    }
    if (b.kind === "laser") {
      const g = near.sort((a, c) => distance(b, a) - distance(b, c))[0];
      if (!g) continue;
      if (b.level >= 5 && !g.summonKind) damage *= 1.3;
      hits.set(g, (hits.get(g) ?? 0) + damage);
    } else {
      for (const g of near) {
        let hit = damage;
        if (b.level >= 3 && g.summonKind) hit *= 2;
        if (b.level >= 5 && g.hp < g.maxHp * 0.3) hit *= 1.5;
        hits.set(g, (hits.get(g) ?? 0) + hit);
      }
    }
  }
  for (const [g, damage] of hits) {
    g.hp = Math.max(0, g.hp - Math.round(damage * (brittle.has(g) ? 1.15 : 1)));
  }
  return chill;
}

function hitDoor(s: MatchState, d: DormState, damage: number) {
  const amount = damage * doorDefenseMult(d.doorLevel);
  d.doorHp = Math.max(0, d.doorHp - Math.round(amount));
  if (!d.doorHp) pushLog(s, "房门被撞破，猛鬼闯入宿舍！");
}

function cast(s: MatchState, g: GhostState, d: DormState) {
  pushLog(s, `${DUO_ROUTES[g.path]}猛鬼发动${WARNING[g.path]}`);
  switch (g.path) {
    case "brute":
      hitDoor(s, d, g.attack * 6);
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

/** 一秒的战斗。主猛鬼保留在列表中，外层根据它的模式和血量推进波次、结算胜负。 */
export function fightDuo(s: MatchState): void {
  const d = s.dorms[0];
  const chill = fire(s);
  s.ghosts = s.ghosts.filter(g => {
    if (!g.summonKind || g.hp > 0) return true;
    awardDuo(s, ghostKillBounty(g.level, g.summonKind).coins);
    return false;
  });
  const boss = s.ghosts.find(g => !g.summonKind);
  if (boss && !boss.hp && s.wave >= DUO_FINAL_WAVE) return;

  let atBed = false;
  // 同一秒的所有普通攻击使用施法前的腐蚀状态。狂暴重击与腐蚀属于互斥进化路线。
  const wasCorroded = Boolean(d.corrosion);
  for (const g of [...s.ghosts]) {
    if (!g.summonKind && withdrawing(s, g)) continue;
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
    // 出生点、门外、床铺在同一条直线上，八处建筑位全部避开这条通道。
    const target = d.doorHp > 0 ? ENTRY : BED;
    if (g.y < target) {
      g.y = Math.min(target, g.y + g.speed * (1 - (chill.get(g) ?? 0)));
    } else if (d.doorHp > 0) {
      hitDoor(s, d, g.attack * (wasCorroded ? 1.5 : 1));
    } else {
      d.bedHp = Math.max(0, d.bedHp - g.attack);
      if (d.bedHp <= 0) break;
      // 多只鬼会叠加啃床伤害，每秒只推进一只鬼的击倒计时。
      if (!atBed && --g.killCd <= 0) {
        const victim = s.players.find(p => p.alive);
        if (!victim) break;
        victim.alive = false;
        victim.inBed = false;
        g.killCd = 6;
        pushLog(s, `${victim.name} 被击倒了`);
      }
      atBed = true;
    }
  }
  if (wasCorroded && d.corrosion) d.corrosion--;
}
