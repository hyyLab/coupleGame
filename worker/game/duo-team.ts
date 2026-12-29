import { COMBO_CD, DUO_LAYOUT, DUO_SIGNALS, DUO_SKILLS, hasBoon, SKILL_CD } from "../../src/game/duo";
import type { DuoSignal, DuoSkill, DuoStats, DuoTeam, MatchState, PlayerState } from "../../src/game/types";
import { pushLog } from "./shared";

export function newTeam(): DuoTeam {
  const stats = (): DuoStats => ({ income: 0, damage: 0, repair: 0, revives: 0 });
  return {
    skills: ["guard", "rapid"], readyAt: { guard: 0, rapid: 0 },
    guardUntil: 0, rapidUntil: 0, comboReadyAt: 0, swapped: false,
    revives: 2, crisisUntil: 0, bedShieldUntil: 0,
    picks: [], incomeTenths: [0, 0], signalReadyAt: [0, 0], stats: [stats(), stats()],
  };
}

export function swapSkill(s: MatchState, p: PlayerState) {
  const t = s.duo!.team;
  if (t.swapped) throw new Error("每局只能交换一次");
  if (s.players.length !== 2 || !s.players.every(x => x.connected)) throw new Error("等待搭档上线");
  if (!t.swap || t.swap.until <= s.elapsed) {
    t.swap = { seat: p.duoSeat!, until: s.elapsed + 10 };
    pushLog(s, p.name + " 请求交换技能，10 秒内确认");
    return;
  }
  if (t.swap.seat === p.duoSeat) throw new Error("等待搭档确认");
  t.skills.reverse();
  t.swapped = true;
  delete t.swap;
  pushLog(s, "双方已交换技能，技能冷却保留");
}

/** 按技能存储冷却，交换不会刷新技能。独立施法始终有效，返回本次是否同时触发合击。 */
export function castSkill(s: MatchState, p: PlayerState, skill: DuoSkill, now: number): boolean {
  const t = s.duo!.team;
  const seat = p.duoSeat!;
  if (skill !== t.skills[seat]) throw new Error("技能已变化");
  if (s.elapsed < t.readyAt[skill]) throw new Error("技能冷却中");
  t.readyAt[skill] = s.elapsed + SKILL_CD;
  if (skill === "guard") {
    const d = s.dorms[0];
    if (d.doorHp > 0) {
      const hp = Math.min(d.doorMaxHp - d.doorHp, Math.ceil(d.doorMaxHp * 0.2));
      d.doorHp += hp;
      t.stats[seat].repair += hp;
      t.guardUntil = Math.max(t.guardUntil, s.elapsed + 5);
    } else {
      t.bedShieldUntil = Math.max(t.bedShieldUntil, s.elapsed + 5);
    }
  } else {
    t.rapidUntil = Math.max(t.rapidUntil, s.elapsed + 6);
  }
  pushLog(s, p.name + " 释放了" + DUO_SKILLS[skill].name);
  const last = t.lastCast;
  if (last && last.seat !== seat && last.skill !== skill && s.elapsed >= t.comboReadyAt
    && now >= last.ms && now - last.ms <= 3000) {
    delete t.lastCast;
    t.comboAt = s.elapsed;
    t.comboReadyAt = s.elapsed + (hasBoon(s.duo, "sync") ? SKILL_CD : COMBO_CD);
    return true;
  }
  t.lastCast = { seat, skill, at: s.elapsed, ms: now };
  return false;
}

export function revive(s: MatchState, p: PlayerState) {
  const t = s.duo!.team;
  const partner = s.players.find(x => x !== p);
  const d = s.dorms[0];
  if (!p.alive || !partner || partner.alive || d.bedHp <= 0 || d.doorHp > 0) throw new Error("当前无法救援");
  if (t.revives <= 0) throw new Error("本局救援次数已用尽");
  t.revives--;
  t.stats[p.duoSeat!].revives++;
  partner.alive = partner.inBed = true;
  t.bedShieldUntil = Math.max(t.bedShieldUntil, s.elapsed + 5);
  // 让入侵者退回火力范围，救起后能重新组织防守。
  for (const g of s.ghosts) {
    if (g.mode !== "attack" || g.y <= DUO_LAYOUT.entry.y) continue;
    g.y = DUO_LAYOUT.entry.y;
    g.killCd = 3;
  }
  pushLog(s, p.name + " 救起了" + partner.name + "，击退闯入者，护床 5 秒");
}

export function sendSignal(s: MatchState, p: PlayerState, kind: DuoSignal) {
  if (typeof kind !== "string" || !Object.hasOwn(DUO_SIGNALS, kind)) throw new Error("不支持的信号");
  const seat = p.duoSeat!;
  const t = s.duo!.team;
  if (t.signalReadyAt[seat] > s.elapsed) throw new Error("信号冷却中");
  t.signalReadyAt[seat] = s.elapsed + 3;
  t.signal = { seat, kind, until: s.elapsed + 5 };
  pushLog(s, p.name + " · " + DUO_SIGNALS[kind]);
}
