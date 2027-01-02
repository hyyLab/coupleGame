import { DUO_LAYOUT, DUO_WAVES } from "./duo";
import { campus, cargo, WALK_MS, exposed, patrolDistance } from "./explore";
import type { DuoSeat, ExploreState, PublicMatchState } from "./types";

// 医务室往返约 2.4 秒，留出点选和进出门的时间。只提示，不自动操作。
const SHORT_TRIP = 5;
export function sortie(s: PublicMatchState, seat: DuoSeat) {
  const n = s.duo!.night!, e = n.explore!, c = n.coop;
  const me = e.out[seat], friend = e.out[1-seat], d = s.dorms[0];
  const defend = (reason: string) => ({ safe: false, text: (me ? "回家" : "守家") + "·" + reason });
  const go = (reason: string) => ({ safe: true, text: (me ? "探索" : "可出门") + "·" + reason });
  if (me?.downUntil) return { safe: false, text: friend?.carry ? "搭档护送中" : "倒地待救" };
  if (me?.carry) return defend("背人");
  if (!s.players.find(p => p.duoSeat === seat)?.alive) return { safe: false, text: "技能支援" };
  if (d.doorHp <= 0) return defend("护床");
  if (d.doorHp <= d.doorMaxHp * .4) return defend("门危");
  if (friend?.downUntil) return { safe: false, text: "搭档待救" };
  if (e.chase === seat) return { safe: false, text: "被追·躲柜" };
  if (friend && c?.event?.kind !== "relay" && c?.event?.kind !== "freeze") return defend("搭档在外");
  const incident = c?.event;
  if (incident?.kind === "red") return defend("红月");
  if (d.corrosion) return defend("腐蚀");
  const next = s.interLeft || (s.duo?.run ? Infinity : (DUO_WAVES.find(t => t > s.elapsed) ?? Infinity) - s.elapsed);
  if (next <= SHORT_TRIP) return defend(next + "s来袭");
  if (incident?.kind === "freeze" && incident.until - s.elapsed >= SHORT_TRIP) return go("时停");
  const attacking = s.ghosts.filter(g => g.hp > 0 && g.mode === "attack");
  if (attacking.some(g => g.chargeLeft)) return defend("蓄力");
  if (attacking.length && s.duo!.team.guardUntil - s.elapsed >= SHORT_TRIP) return go("有盾");
  if (attacking.some(g => g.y >= DUO_LAYOUT.entry.y)) return defend("撞门");
  if (attacking.some(g => DUO_LAYOUT.entry.y - g.y <= g.speed * SHORT_TRIP)) return defend("逼近");
  if (exposed(e, s.elapsed) && !me) return defend("门易损");
  if (attacking.length) return go("短途");
  return go(s.ghosts.length ? "撤退" : "空档");
}

export function firstStop(e: ExploreState, seat: DuoSeat) {
  if (!e.p10 || e.p10.delivered & (1 << seat)) return;
  return [3, 2, 1, 0].find(i => !(e.taken & (1 << i)));
}

export function routeOptions(s: PublicMatchState, seat: DuoSeat) {
  const n = s.duo!.night!, e = n.explore!, run = s.duo!.run!;
  const speed = n.coop?.jobs[seat] === "scout" && !n.coop.hands ? 1.25 : 1;
  return campus.FINDS.map((find,site) => {
    const distance = campus.routes(campus.HOME)[find.at];
    // 在步行时间上留一秒操作余量，按自然倒计时估计，抢开、改道或遇险可改变结果。
    const seconds = Math.ceil(distance * 2 * WALK_MS / (1000 * speed)) + 1;
    const wave = s.interLeft ? (run.last?.wave ?? 0) + 1 : s.wave + 1;
    const late = s.interLeft > 0 && seconds >= s.interLeft;
    const loot = cargo(e,[site],s.dorms[0].doorMaxHp,true);
    const near = e.stunnedUntil <= s.elapsed && n.coop?.event?.kind !== "freeze" &&
      patrolDistance(e,site) <= (s.wave >= 7 ? 6 : 4);
    const star = run.cache?.site === site;
    if (star) loot.gold += run.cache!.gold;
    return { ...loot, site, near, name:find.name, taken:!!(e.taken & (1<<site)), seconds, star, late, wave:wave + Number(late) };
  });
}
