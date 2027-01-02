import { BATTLE, REST, summonBonus } from "../../src/game/run";
import { beginLedger, closeLedger, restock, trade } from "./run";
import { ghostKillBounty } from "../../src/game/catalog";
import { DUO_DAWN, DUO_FINAL_WAVE, DUO_WAVES } from "../../src/game/duo";
import type { ClientAction, GhostPath, GhostState, MatchState, PlayerState } from "../../src/game/types";
import { expireBoons, offerBoons, pickBoon } from "./duo-boons";
import { castSkill, revive, swapSkill } from "./duo-team";
import { ambush, comboStrike, fightDuo, spawnDuoWave, reinforce } from "./duo-combat";
import { awardDuo, produceDuo, spendDuo } from "./duo-economy";
import { tickHall, hallAction, useNight } from "./duo-night";
import { exploreAction, advanceExplore, recall } from "./duo-explore";
import { coopAction, tickEvents } from "./duo-events";
import { nextRand, pushLog } from "./shared";

const ROUTES: GhostPath[] = ["brute", "frost", "corrosive", "shade"];
// 诡影还会掉落分身赏金，狂暴的瞬时撞门压力最高。
const ROUTE_REWARD: Record<GhostPath, number> = { brute: 1.2, frost: 1, corrosive: 1.1, shade: 0.9 };
const ENDLESS_BREAK = 6;

/** 两人都倒下仍可支援，只有床毁判负，优先于同一秒的天亮结算。 */
function lost(s: MatchState): boolean {
  const d = s.dorms[0];
  if (d.bedHp > 0) return false;
  if (s.duo?.run?.start.length && !s.interLeft) closeLedger(s, false, true);
  recall(s);
  d.status = "failed";
  for (const p of s.players) p.alive = p.inBed = false;
  s.status = "ended";
  s.endReason = "bed-destroyed";
  s.interLeft = 0;
  pushLog(s, `双人床被摧毁，第 ${s.wave} 波失守。`);
  return true;
}

export function vacateDuo(s: MatchState, removed: PlayerState[]): void {
  if (s.status === "lobby") return;
  for (const p of removed) s.duo!.vacancies.push({ seat: p.duoSeat, alive: p.alive, coins: p.coins ?? 0 });
  const c = s.duo!.night?.coop;
  if (c) {
    delete c.hands;
    // 补位者不继承消费授权或半次投票。
    if (c.event?.votes) c.event.votes = [-1, -1];
    if (c.event?.kind === "choice") {
      c.event.taken = 0;
      delete s.eventSecret!.vote;
    }
  }
  delete s.duo!.team.bedUp;
  delete s.duo!.team.swap;
  delete s.duo!.team.lastCast;
  if (s.status === "playing") lost(s);
}

function beginWave(s: MatchState, wave: number, early = 0): void {
  const duo = s.duo!;
  s.wave = wave;
  s.highestWave = Math.max(s.highestWave, wave);
  s.interLeft = 0;
  duo.waveStartedAt = s.elapsed;
  if (duo.run) beginLedger(s, early);
  if (!duo.run && duo.night?.explore && (wave === 3 || wave === 5)) {
    duo.night.explore.taken = 0;
    pushLog(s, "走廊四处物资已补齐");
  }
  if (wave > 1) duo.path ??= ROUTES[Math.floor(nextRand(s) * ROUTES.length)];
  pushLog(s, `第 ${wave} 波来袭！`);
  spawnDuoWave(s, duo.path ?? "brute");
  offerBoons(s);
}

function breakBeforeEndlessWave(s: MatchState): void {
  s.ghosts = [];
  s.interLeft = s.duo!.run ? REST : ENDLESS_BREAK;
  if (s.duo!.run) restock(s);
  pushLog(s, `休整 ${s.interLeft} 秒，准备迎接无尽第 ${s.wave + 1} 波。`);
}

export function continueEndless(s: MatchState): void {
  if (s.status !== "ended" || (s.endReason !== "dawn" && s.endReason !== "boss-defeated")) {
    throw new Error("守夜成功后才可继续无尽");
  }
  if (s.players.length !== 2 || !s.players.every(p => p.connected)) throw new Error("需要两位真人在线才能继续");
  s.duo!.endless = true;
  const c = s.duo!.night?.coop;
  if (c) {
    delete c.synced;
    delete c.carried;
    delete c.chased;
  }
  s.status = "playing";
  s.endReason = null;
  breakBeforeEndlessWave(s);
}

/** 普通模式按整局时钟发波。无尽模式由击退触发下一波，不再受天亮时间影响。 */
export function tickDuo(s: MatchState, now: number): void {
  if (s.duo!.night && s.pickLeft > 0) {
    tickHall(s, now);
    return;
  }
  if (lost(s)) return;
  const duo = s.duo!;
  if (s.exploreClock) advanceExplore(s, now);
  tickEvents(s);
  expireBoons(s);
  produceDuo(s);
  if (duo.run) {
    if (s.interLeft > 0) {
      if (--s.interLeft === 0) beginWave(s, (duo.run.last?.wave ?? 0) + 1);
      return;
    }
    reinforce(s);
    fightDuo(s);
    if (!lost(s)) settleRun(s);
    return;
  }
  if (duo.endless && s.interLeft > 0) {
    if (--s.interLeft === 0) beginWave(s, s.wave + 1);
    return;
  }
  if (!duo.waveStartedAt) {
    s.interLeft = DUO_WAVES[0] - s.elapsed;
    if (s.interLeft <= 0) beginWave(s, 1);
    return;
  }

  const next = DUO_WAVES[s.wave];
  if (next && s.elapsed >= next) return beginWave(s, s.wave + 1);
  const boss = s.ghosts.find(g => !g.summonKind);
  if (next && next - s.elapsed <= 5 && boss?.mode === "attack") {
    boss.mode = "retreat";
    boss.chargeLeft = boss.rage = 0;
    pushLog(s, "猛鬼正在撤退，准备下一次进化。");
  }
  const attacking = boss?.mode === "attack";
  fightDuo(s);
  if (lost(s)) return;

  settleCombat(s, boss, attacking);
}

export function actDuo(s: MatchState, p: PlayerState, a: ClientAction, now: number) {
  if (s.status !== "playing" || p.duoSeat === undefined || p.connected === false) throw new Error("请先进入对局");
  if (a.type === "job" || a.type === "event" || a.type === "gesture") {
    if (coopAction(s, p, a, now) === "ambush") ambush(s);
    return;
  }
  if (s.duo!.night && s.pickLeft > 0) return hallAction(s, p, a, now);
  switch (a.type) {
    case "market": return trade(s, p, a);
    case "summon": {
      const run = s.duo!.run;
      if (!run || !s.interLeft || !p.alive || !p.inBed || a.wave !== (run.last?.wave ?? 0) + 1)
        throw new Error("已开波或不在床上");
      return beginWave(s, a.wave, summonBonus(s.interLeft, a.wave));
    }
    case "leave-bed":
    case "explore-move":
    case "carry":
    case "sprint": return exploreAction(s, p, a, now);
    case "upgrade-relic":
    case "night-box":
    case "mirror":
    case "evolve-mirror": return useNight(s, p, a);
    case "revive": return revive(s, p);
    case "pick-boon": return pickBoon(s, p, a.wave, a.boon);
    case "swap-skill": return swapSkill(s, p);
    case "skill": {
      if (!castSkill(s, p, a.skill, now)) return;
      const boss = s.ghosts.find(g => !g.summonKind);
      const attacking = boss?.mode === "attack";
      comboStrike(s);
      if (s.duo!.run) return settleRun(s);
      if (s.duo!.waveStartedAt) settleCombat(s, boss, attacking);
      return;
    }
    default: return spendDuo(s, p, a);
  }
}

function settleRun(s: MatchState) {
  const duo = s.duo!;
  if (s.interLeft || s.status !== "playing") return;
  const defeated = s.ghosts.some(g => !g.summonKind && g.hp <= 0);
  if (!defeated && s.elapsed - duo.waveStartedAt < BATTLE) return;
  closeLedger(s, defeated);
  if (!duo.endless && s.wave === DUO_FINAL_WAVE) {
    recall(s);
    s.status = "ended";
    s.endReason = defeated ? "boss-defeated" : "dawn";
  }
}

function settleCombat(s: MatchState, boss: GhostState | undefined, attacking: boolean) {
  const next = DUO_WAVES[s.wave];
  const duo = s.duo!;
  const defeated = boss && boss.hp <= 0 && s.wave >= DUO_FINAL_WAVE;
  if (defeated || (attacking && boss?.mode === "retreat")) {
    const bonus = Math.round(ghostKillBounty(s.wave).coins * ROUTE_REWARD[boss!.path]);
    awardDuo(s, bonus);
    pushLog(s, `击退猛鬼，每人获得 ${bonus} 金币！`);
  }
  if (duo.endless) {
    if (defeated) breakBeforeEndlessWave(s);
  } else if (defeated || s.elapsed >= DUO_DAWN) {
    recall(s);
    s.status = "ended";
    s.endReason = defeated ? "boss-defeated" : "dawn";
    s.ghosts = [];
    s.interLeft = 0;
    pushLog(s, defeated ? "最终猛鬼已被击退，守夜成功！" : "天亮了，守夜成功！");
  } else if (next && !s.ghosts.some(g => g.mode === "attack")) {
    s.interLeft = next - s.elapsed;
  }
}
