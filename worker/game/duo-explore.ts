import { DUO_LAYOUT } from "../../src/game/duo";
import { arrive, expireEvent, leaveMap, stepCoop } from "./duo-events";
import { repairDoor } from "./run";
import { equipped } from "../../src/game/run";
import { capacity } from "../../src/game/coop";
import { campus, cargo, tacticsText, legacy, mapFor, WALK_MS } from "../../src/game/explore";
import type { ClientAction, DuoSeat, Explorer, ExploreState, MatchState, PlayerState } from "../../src/game/types";
import { pushLog } from "./shared";

const seats = [0, 1] as const;
export function newExplore(p10 = false): ExploreState {
  const { patrolStart, patrolEnd } = p10 ? campus : legacy;
  const e: ExploreState = { out: [null, null], patrol: patrolStart, goal: patrolEnd, stunnedUntil: 0, openUntil: 0, taken: 0 };
  if (p10) e.p10 = { parts: 0, levels: { needle: 0, coil: 0, lens: 0 }, delivered: 0 };
  return e;
}

// 旧端接管时投影到旧地标或最近通道。保留背包、已取位、倒地时限、背人和事件进度。
export function downgradeMap(s: MatchState) {
  const n = s.duo?.night, e = n?.explore;
  if (!e?.p10) return;
  const project = (i: number) => {
    const x = Math.round(i % campus.COLS * (legacy.COLS - 1) / (campus.COLS - 1));
    const y = Math.round(Math.floor(i / campus.COLS) * (legacy.MAP.length - 1) / (campus.MAP.length - 1));
    const at = legacy.cell(x, y);
    return legacy.walkable(at) ? at : at + (y ? -legacy.COLS : legacy.COLS);
  };
  for (const r of e.out) {
    if (!r) continue;
    r.cell = r.hidden ? legacy.LOCKERS[Math.min(3, campus.LOCKERS.indexOf(r.cell))] ?? legacy.LOCKERS[3] : project(r.cell);
    if (r.carry?.burst) r.target = legacy.HOME;
    else delete r.target;
  }
  e.patrol = project(e.patrol);
  e.goal = e.goal === campus.patrolEnd ? legacy.patrolEnd : legacy.patrolStart;
  const c = n?.coop, ev = c?.event;
  if (c?.inspection) c.inspection.cell = project(c.inspection.cell);
  if (ev?.thief !== undefined) ev.thief = project(ev.thief);
  if (ev?.fake !== undefined) ev.fake = project(ev.fake);
  if (ev?.diversion) ev.diversion.cell = ev.diversion.cell === campus.patrolEnd ? legacy.patrolEnd : legacy.patrolStart;
  delete e.p10;
  pushLog(s, "旧版页面加入，切回旧地图和经济规则，保留背包，停用组件奇物");
}

function owner(s: MatchState, seat: DuoSeat) {
  return s.players.find(p => p.duoSeat === seat) ?? s.duo!.vacancies.find(v => v.seat === seat)!;
}

function home(s: MatchState, e: ExploreState, seat: DuoSeat, safe: boolean) {
  const runner = e.out[seat]!;
  const p = owner(s, seat);
  const stats = s.duo!.team.stats[seat];
  const name = "name" in p ? p.name : "空席";
  leaveMap(s, seat, safe);
  if (safe && (runner.bag.length || runner.treasure)) {
    const run = s.duo!.run, expedition = run?.expedition, d = s.dorms[0];
    const stored = run?.mix?.parcels ?? 0;
    const { gold: base, bolt, repair, parts, tactics } = cargo(e,runner.bag,d.doorMaxHp,!!expedition);
    if (e.p10 && parts) {
      e.p10.parts += parts;
      if (run) run.crystals += parts;
      if (run?.mix && equipped(run, "lantern")) run.mix.parcels = Math.min(3, run.mix.parcels + parts);
      e.p10.delivered |= 1 << seat;
    }
    const gold = base + (runner.treasure ?? 0);
    const fixed = repairDoor(s, repair);
    d.lightning += bolt;
    p.coins = (p.coins ?? 0) + gold;
    stats.income += gold;
    stats.repair += fixed;
    if (expedition) {
      const wave = s.interLeft ? (run!.last?.wave ?? 0) + 1 : s.wave + 1;
      const added = tactics & ~expedition.queued;
      expedition.queued |= tactics;
      expedition.receipts[seat] = { at:s.elapsed, gold, bolt, fixed, parts, wave, tactics:added,
        parcels:(run!.mix?.parcels ?? 0) - stored };
      if (added) pushLog(s, "第 " + wave + " 波 · " + tacticsText(added));
    }
    pushLog(s, name + " 带回 " + gold + " 金 · " + bolt + " 电 · 修门 " + fixed + (parts ? " · 组件 +" + parts : ""));
  }
  if (runner.carry) {
    home(s, e, seat ? 0 : 1, safe);
    if (safe) {
      stats.revives++;
      pushLog(s, name + " 背回了搭档，两人重新上床！");
    }
  }
  p.alive = true;
  if ("id" in p) {
    const bed = DUO_LAYOUT.bed[s.duo!.night!.seats[seat].side!];
    Object.assign(p, { inBed: true, dormId: DUO_LAYOUT.id, x: bed.x + .5, y: bed.y + .5 });
  }
  e.out[seat] = null;
  if (e.chase === seat) delete e.chase;
  e.openUntil = s.elapsed + 3;
  if (!e.out.some(Boolean)) delete s.exploreClock;
}

// 旧端中途补位时撤回外出者，整局降到 P8。结算同样不兑现留在外面的背包。
export function recall(s: MatchState) {
  const e = s.duo?.night?.explore;
  if (!e) return;
  const c = s.duo?.night?.coop;
  if (c) {
    delete c.inspection;
    delete c.event;
    delete c.hands;
    s.eventSecret = { pool: s.eventSecret!.pool };
  }
  for (const seat of seats) if (e.out[seat]?.carry) home(s, e, seat, false);
  for (const seat of seats) if (e.out[seat]) home(s, e, seat, false);
  e.openUntil = 0;
}

export function exploreAction(s: MatchState, p: PlayerState, a: ClientAction, now: number) {
  const e = s.duo!.night?.explore;
  if (!e || s.pickLeft) throw new Error("本局未开启探索");
  const { HOME, walkable, adjacent } = mapFor(e);
  const seat = p.duoSeat!;
  const r = e.out[seat], other = e.out[seat ? 0 : 1];
  if (!p.alive) throw new Error("倒下后请等待救援");
  if (a.type === "leave-bed") {
    if (r || !p.inBed) throw new Error("已经出门");
    const runner: Explorer = { cell: HOME, bag: [] };
    if (a.site !== undefined) {
      if (!s.duo!.run?.expedition || !Number.isInteger(a.site) || !campus.FINDS[a.site] || e.taken & (1 << a.site))
        throw new Error("该路线已取完，请重选");
      runner.target = campus.FINDS[a.site].at;
      runner.returnTrip = true;
    }
    s.exploreClock ??= { at: now, step: 0 };
    e.out[seat] = runner;
    p.inBed = false;
    p.dormId = null;
    delete p.x;
    delete p.y;
    e.openUntil = s.elapsed + 3;
    pushLog(s, p.name + " 下床探索，房门暂时易损");
    return;
  }
  if (!r) throw new Error("请先下床出门");
  if (a.type === "explore-move") {
    if (a.wide && !e.p10) throw new Error("地图已切换，请重新选择");
    if (!walkable(a.cell)) throw new Error("请选择通道或房间地板");
    if (r.carry?.burst) throw new Error("正在冲刺回家");
    delete r.returnTrip;
    delete r.hidden;
    r.target = a.cell;
    const c = s.duo!.night!.coop;
    if (c?.hands && other) {
      if (c.hands.leader !== seat || c.hands.until <= s.elapsed) delete c.hands;
      else {
        delete other.returnTrip;
        delete other.hidden;
        other.target = a.cell;
      }
    }
  } else if (a.type === "carry") {
    if (r.carry || !other?.downUntil || !adjacent(r.cell, other.cell)) {
      throw new Error("请走到倒下的搭档身边");
    }
    delete r.returnTrip;
    delete r.target;
    delete r.hidden;
    r.carry = {};
    const c = s.duo!.night!.coop;
    if (c) {
      c.carried = true;
      if (c.jobs[seat] === "nurse") e.stunnedUntil = Math.max(e.stunnedUntil, s.elapsed) + 4;
    }
    other.cell = r.cell;
    pushLog(s, p.name + " 背起搭档，可冲刺回家一次");
  } else if (a.type === "sprint") {
    if (!r.carry || r.carry.burst !== undefined) throw new Error("没有可用的冲刺");
    r.carry.burst = 6;
    r.target = HOME;
  }
}

function move(s: MatchState, e: ExploreState, seat: DuoSeat, step: number) {
  const r = e.out[seat];
  if (!r || r.downUntil || r.target === undefined) return;
  if (r.carry && !r.carry.burst && step % 3) return;
  const { HOME, nextCell, LOCKERS, FINDS } = mapFor(e);
  r.cell = nextCell(r.cell, r.target);
  if (r.carry) {
    e.out[seat ? 0 : 1]!.cell = r.cell;
    if (r.carry.burst) r.carry.burst--;
  }
  if (r.cell !== r.target) return;
  delete r.target;
  if (r.cell === HOME) return home(s, e, seat, true);
  if (r.carry) return;
  if (arrive(s, seat, r)) return knock(s, e, seat, r, "密室陷阱");
  const caught = s.duo!.night?.coop?.inspection?.caught ?? 0;
  if (LOCKERS.includes(r.cell) && !(caught & (1 << seat))) {
    r.hidden = true;
    if (e.chase === seat) delete e.chase;
    return;
  }
  if (r.returnTrip) {
    delete r.returnTrip;
    r.target = HOME; // 另一席抢先取走也照常回家。
  }
  const i = FINDS.findIndex(f => f.at === r.cell);
  if (i < 0 || (e.taken & (1 << i)) || r.bag.length >= capacity(s.duo!.night!, seat)) return;
  e.taken |= 1 << i;
  r.bag.push(i);
  const run = s.duo?.run;
  if (run?.cache?.site === i) {
    r.treasure = (r.treasure ?? 0) + run.cache.gold;
    pushLog(s, "星标宝藏 +" + run.cache.gold + " 金，回床结算");
    delete run.cache;
  }
  pushLog(s, FINDS[i].name + " · 物资已装包，回宿舍后入账");
}

function knock(s: MatchState, e: ExploreState, seat: DuoSeat, r: Explorer, source = "巡逻鬼") {
  leaveMap(s, seat, false);
  delete r.hidden;
  delete r.returnTrip;
  delete r.target;
  delete r.carry;
  r.downUntil = s.elapsed + 24;
  owner(s, seat).alive = false;
  delete e.chase;
  e.stunnedUntil = s.elapsed + 7;
  pushLog(s, source + "击倒了队友，24 秒内背回可保住背包！");
}

function patrol(s: MatchState, e: ExploreState, step: number) {
  const c = s.duo!.night!.coop;
  if (s.elapsed < e.stunnedUntil || c?.event?.kind === "freeze") return;
  const { nextCell, HOME, routes, patrolStart, patrolEnd } = mapFor(e);
  const diversion = c?.event?.diversion;
  if (diversion && s.elapsed < diversion.until) {
    if (step % 2 === 0) e.patrol = nextCell(e.patrol, diversion.cell);
    return;
  }
  let closest = s.wave >= 7 ? 6 : 4;
  const searching = e.chase === undefined;
  for (const seat of seats) {
    const r = e.out[seat];
    if (!r || r.hidden || r.downUntil || r.cell === HOME) continue;
    const distance = routes(r.cell)[e.patrol];
    if (distance === 0) return knock(s, e, seat, r);
    if (searching && distance <= closest) {
      closest = distance;
      e.chase = seat;
      if (c) c.chased = true;
    }
  }
  const target = e.chase === undefined ? undefined : e.out[e.chase];
  if (step % (target ? 2 : 4)) return;
  e.patrol = nextCell(e.patrol, target?.cell ?? e.goal);
  if (e.patrol === e.goal) e.goal = e.goal === patrolEnd ? patrolStart : patrolEnd;
  for (const seat of seats) {
    const r = e.out[seat];
    if (r && !r.downUntil && !r.hidden && r.cell !== HOME && r.cell === e.patrol) return knock(s, e, seat, r);
  }
}

// 移动按服务器时间离散推进，无人外出时不调度。每次最多追赶两秒，双断由 DO 重置起点。
export function advanceExplore(s: MatchState, now: number) {
  const e = s.duo?.night?.explore, clock = s.exploreClock;
  if (!e || !clock) return;
  expireEvent(s);
  clock.at = Math.max(clock.at, now - 2000);
  while (clock.at + WALK_MS <= now && e.out.some(Boolean)) {
    clock.at += WALK_MS;
    clock.step++;
    const c = s.duo!.night!.coop;
    for (const seat of seats) {
      move(s, e, seat, clock.step);
      const r = e.out[seat];
      if (c?.jobs[seat] === "scout" && !c.hands && !r?.carry && clock.step % 4 === 0 && r?.target !== undefined) {
        if (r.cell === e.patrol && s.elapsed >= e.stunnedUntil && c.event?.kind !== "freeze" &&
            (c.event?.diversion?.until ?? 0) <= s.elapsed) knock(s, e, seat, r);
        else move(s, e, seat, clock.step);
      }
    }
    if (c) stepCoop(s, clock.step, (i, source) => knock(s, e, i, e.out[i]!, source));
    patrol(s, e, clock.step);
  }
  for (const seat of seats) {
    const r = e.out[seat];
    if (r?.downUntil && r.downUntil <= s.elapsed) {
      const carrier = e.out[seat ? 0 : 1];
      if (carrier) delete carrier.carry;
      home(s, e, seat, false);
      pushLog(s, "医务室送回倒下的队友，遗失未带回的物资");
    }
  }
}
