import { ghostKillBounty } from "../../src/game/catalog";
import { DUO_DAWN, DUO_FINAL_WAVE, DUO_WAVES } from "../../src/game/duo";
import type { GhostPath, MatchState, PlayerState } from "../../src/game/types";
import { fightDuo, spawnDuoWave } from "./duo-combat";
import { awardDuo, produceDuo } from "./duo-economy";
import { nextRand, pushLog } from "./shared";

const ROUTES: GhostPath[] = ["brute", "frost", "corrosive", "shade"];
const ENDLESS_BREAK = 6;

/** 床铺和存活判定优先于同一秒的天亮结算。 */
function lost(s: MatchState): boolean {
  const d = s.dorms[0];
  if (d.bedHp > 0 && s.players.some(p => p.alive)) return false;
  d.status = "failed";
  for (const p of s.players) p.alive = p.inBed = false;
  s.status = "ended";
  s.endReason = d.bedHp <= 0 ? "bed-destroyed" : "all-humans-dead";
  s.interLeft = 0;
  pushLog(s, `${d.bedHp <= 0 ? "双人床被摧毁" : "守夜人全部倒下"}，第 ${s.wave} 波失守。`);
  return true;
}

export function vacateDuo(s: MatchState, removed: PlayerState[]): void {
  if (s.status === "lobby") return;
  for (const p of removed) s.duo!.vacancies.push({ alive: p.alive, coins: p.coins ?? 0 });
  if (s.status === "playing") lost(s);
}

function beginWave(s: MatchState, wave: number): void {
  const duo = s.duo!;
  s.wave = wave;
  s.highestWave = Math.max(s.highestWave, wave);
  s.interLeft = 0;
  duo.waveStartedAt = s.elapsed;
  if (wave > 1) duo.path ??= ROUTES[Math.floor(nextRand(s) * ROUTES.length)];
  pushLog(s, `第 ${wave} 波来袭！`);
  spawnDuoWave(s, duo.path ?? "brute");
}

function breakBeforeEndlessWave(s: MatchState): void {
  s.ghosts = [];
  s.interLeft = ENDLESS_BREAK;
  pushLog(s, `休整 ${ENDLESS_BREAK} 秒，准备迎接无尽第 ${s.wave + 1} 波。`);
}

export function continueEndless(s: MatchState): void {
  if (s.status !== "ended" || (s.endReason !== "dawn" && s.endReason !== "boss-defeated")) {
    throw new Error("守夜成功后才可继续无尽");
  }
  if (s.players.length !== 2 || !s.players.every(p => p.connected)) throw new Error("需要两位真人在线才能继续");
  s.duo!.endless = true;
  s.status = "playing";
  s.endReason = null;
  breakBeforeEndlessWave(s);
}

/** 普通模式按整局时钟发波。无尽模式由击退触发下一波，不再受天亮时间影响。 */
export function tickDuo(s: MatchState): void {
  if (lost(s)) return;
  const duo = s.duo!;
  produceDuo(s);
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

  const defeated = boss && boss.hp <= 0 && s.wave >= DUO_FINAL_WAVE;
  if (defeated || (attacking && boss?.mode === "retreat")) {
    const bonus = ghostKillBounty(s.wave).coins;
    awardDuo(s, bonus);
    pushLog(s, `击退猛鬼，每人获得 ${bonus} 金币！`);
  }
  if (duo.endless) {
    if (defeated) breakBeforeEndlessWave(s);
  } else if (defeated || s.elapsed >= DUO_DAWN) {
    s.status = "ended";
    s.endReason = defeated ? "boss-defeated" : "dawn";
    s.ghosts = [];
    s.interLeft = 0;
    pushLog(s, defeated ? "最终猛鬼已被击退，守夜成功！" : "天亮了，守夜成功！");
  } else if (next && !s.ghosts.some(g => g.mode === "attack")) {
    s.interLeft = next - s.elapsed;
  }
}
