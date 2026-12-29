import { DUO_BOONS, hasBoon, SKILL_CD } from "../../src/game/duo";
import type { DuoBoon, MatchState, PlayerState } from "../../src/game/types";
import { nextRand, pushLog } from "./shared";

const PERMANENT: DuoBoon[] = ["sleep", "thorns", "double", "ice", "lastStand", "sync"];
const SUPPLIES: DuoBoon[] = ["supply", "shelter", "rally"];

export function offerBoons(s: MatchState) {
  if (s.wave % 2) return;
  const t = s.duo!.team;
  const pool = PERMANENT.filter(b => !hasBoon(s.duo, b));
  // 无尽中永久强化不足三种时，用一次性补给补足，不叠加永久倍率。
  if (pool.length < 3) pool.push(...SUPPLIES);
  const choices: DuoBoon[] = [];
  while (choices.length < 3) choices.push(pool.splice(Math.floor(nextRand(s) * pool.length), 1)[0]);
  t.offer = { wave: s.wave, seat: s.wave % 4 === 2 ? 0 : 1, choices, until: s.elapsed + 15 };
}

export function pickBoon(s: MatchState, p: PlayerState, wave: number, boon: DuoBoon) {
  const offer = s.duo!.team.offer;
  if (!offer || offer.wave !== wave || offer.until <= s.elapsed) throw new Error("本轮选择已结束");
  if (offer.seat !== p.duoSeat) throw new Error("本次由搭档选择");
  if (!offer.choices.includes(boon)) throw new Error("请选择本轮提供的强化");
  grant(s, boon, false);
}

export function expireBoons(s: MatchState) {
  const offer = s.duo!.team.offer;
  if (offer && offer.until <= s.elapsed) grant(s, offer.choices[0], true);
}

function grant(s: MatchState, boon: DuoBoon, auto: boolean) {
  const t = s.duo!.team;
  const { wave, seat } = t.offer!;
  const name = s.players.find(p => p.duoSeat === seat)?.name ?? (seat ? "二号床" : "一号床");
  delete t.offer;
  // 反复出现的无尽补给只保留最近一条，避免快照无限增长。
  t.picks = t.picks.filter(p => p.boon !== boon);
  t.picks.push({ wave, seat, name, boon, auto });
  if (boon === "sync" && t.comboAt !== undefined) t.comboReadyAt = t.comboAt + SKILL_CD;
  if (boon === "shelter") {
    t.guardUntil = Math.max(t.guardUntil, s.elapsed + 10);
    t.bedShieldUntil = Math.max(t.bedShieldUntil, s.elapsed + 10);
  }
  if (boon === "rally") t.rapidUntil = Math.max(t.rapidUntil, s.elapsed + 12);
  if (boon === "supply") {
    for (const p of s.players) {
      p.coins = (p.coins ?? 0) + 500;
      t.stats[p.duoSeat!].income += 500;
    }
  }
  pushLog(s, name + (auto ? " 超时自动选择" : " 选择了") + "「" + DUO_BOONS[boon].name + "」，全队生效");
}
