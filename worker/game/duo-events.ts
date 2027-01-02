import {
  BEATS, EVENTS, GESTURES, INCIDENTS, JOBS,
  type Cooperation, type Incident, type NightEvent,
} from "../../src/game/coop";
import { mapFor } from "../../src/game/explore";
import type { ClientAction, DuoSeat, Explorer, MatchState, PlayerState } from "../../src/game/types";
import { nextRand, pushLog } from "./shared";

const seats = [0, 1] as const;
const games = ["choice", "pulse", "code", "relay"] as const;
const together = (s: MatchState) => s.players.length === 2 && s.players.every(p => p.alive && p.connected);

function earn(s: MatchState, p: PlayerState, gold: number) {
  p.coins = (p.coins ?? 0) + gold;
  s.duo!.team.stats[p.duoSeat!].income += gold;
}

function finish(s: MatchState, c: Cooperation, result: string, success = false) {
  pushLog(s, EVENTS[c.event!.kind][0] + " · " + result);
  c.result = { text: result, until: s.elapsed + 4 };
  if (success) c.synced = true;
  delete c.event;
  s.eventSecret = { pool: s.eventSecret!.pool };
}

function win(s: MatchState, c: Cooperation, amount = 100) {
  for (const p of s.players) earn(s, p, amount);
  finish(s, c, "配合成功！各得 " + amount + " 金", true);
}

// 第一次是暗选，之后每两次抽签穿插一场挑战。事件牌堆和未揭晓的答案只落在 DO 中。
function start(s: MatchState, c: Cooperation) {
  const secret = s.eventSecret!;
  if (!secret.pool.length) secret.pool = Object.keys(INCIDENTS) as Incident[];
  const round = c.round++;
  const kind = round % 3 === 0 ? games[round / 3 % games.length]
    : secret.pool.splice(Math.floor(nextRand(s) * secret.pool.length), 1)[0];
  const duration = kind === "outage" ? 10 : kind === "relay" || kind === "code" ? 20 : 16;
  const ev: NightEvent = { kind, at: s.elapsed, until: s.elapsed + duration, taken: 0 };
  if (kind === "knock" || kind === "vault") {
    secret.danger = nextRand(s) < 0.4;
    if (c.jobs.includes("medium")) ev.danger = secret.danger;
  }
  if (kind === "auction") ev.votes = [-1, -1];
  if (kind === "code") {
    secret.code = Array.from({ length: 3 }, () => Math.floor(nextRand(s) * 3));
    ev.step = 0;
  }
  const { patrolEnd } = mapFor(s.duo!.night!.explore!);
  if (kind === "meteor") ev.thief = patrolEnd;
  if (kind === "mimic") ev.fake = patrolEnd;
  c.event = ev;
  c.next = s.elapsed + (s.duo?.run ? 84 : 36);
  pushLog(s, EVENTS[kind][0] + " · " + duration + " 秒");
}

export function expireEvent(s: MatchState) {
  const c = s.duo?.night?.coop;
  if (c?.event && c.event.until <= s.elapsed) finish(s, c, "时间到");
}

export function tickEvents(s: MatchState) {
  const n = s.duo!.night, c = n?.coop;
  if (!c) return;
  expireEvent(s);
  if (c.event?.kind === "red" && c.event.at + 7 === s.elapsed) {
    pushLog(s, "捉迷藏鬼来了，5 秒内回床或躲进柜子！");
  }
  if (s.elapsed >= c.next && !c.event) start(s, c);
  if (c.hands && (c.hands.until <= s.elapsed || !together(s))) delete c.hands;
  const out = n.explore!.out;
  const visit = c.inspection;
  if (visit) {
    if (s.elapsed >= visit.at + 10 || visit.caught === 0) delete c.inspection;
    else if (s.elapsed >= visit.at && visit.caught === undefined) {
      visit.caught = 0;
      for (const i of seats) {
        const r = out[i];
        if (!r || r.downUntil) continue;
        delete r.hidden;
        visit.caught |= 1 << i;
      }
      if (!visit.caught) delete c.inspection;
      pushLog(s, visit.caught ? "宿管追来了，躲柜没用，快回床！" : "查寝通过，宿管走了");
    }
  } else if ((!s.duo?.run || !s.interLeft) && s.elapsed >= c.inspectReady && out.every(r => r && !r.downUntil)
      && c.event?.kind !== "relay" && c.event?.kind !== "freeze") {
    c.inspection = { at: s.elapsed + 6, cell: mapFor(n.explore!).warden };
    c.inspectReady = s.elapsed + (s.duo?.run ? 150 : 65);
    pushLog(s, "宿管查寝！所有人立即回床！");
  }
}

function gesture(s: MatchState, c: Cooperation, p: PlayerState, kind: keyof typeof GESTURES, building?: string) {
  const seat = p.duoSeat!, other = s.players.find(q => q !== p);
  if (typeof kind !== "string" || !Object.hasOwn(GESTURES, kind)) throw new Error("未知互动");
  if (!p.alive || !other?.connected || (!other.alive && kind !== "aid")) throw new Error("需要两位在线的守夜人");
  if (s.elapsed < c.ready[seat]) throw new Error("互动冷却中");
  const e = s.duo!.night!.explore!, team = s.duo!.team, d = s.dorms[0];
  const { adjacent } = mapFor(e);
  const a = e.out[seat], b = e.out[seat ? 0 : 1];
  if (kind === "aid") {
    if (c.jobs[seat] !== "nurse" || !a || a.carry || a.hidden || !b?.downUntil || !adjacent(a.cell, b.cell)) {
      throw new Error("护士需走到倒下的搭档身边，背人时无法急救");
    }
    delete b.downUntil;
    other.alive = true;
    e.stunnedUntil = Math.max(e.stunnedUntil, s.elapsed + 4);
    team.stats[seat].revives++;
  } else if (kind === "hand") {
    if (!a || !b || a.hidden || b.hidden || !adjacent(a.cell, b.cell)) throw new Error("走到搭档身边再牵手");
    c.hands = { leader: seat, until: s.elapsed + 6 };
    b.target = a.target;
  } else {
    if (!p.inBed || !other.inBed) throw new Error("两人都在床上才能互动");
    switch (kind) {
      case "pat": earn(s, other, 6); break;
      case "quilt": team.bedShieldUntil = Math.max(team.bedShieldUntil, s.elapsed + 3); break;
      case "pillow": e.stunnedUntil = Math.max(e.stunnedUntil, s.elapsed + 2); break;
      case "hug": {
        const boost = c.jobs[seat] === "nurse" ? 2 : 1;
        d.bedHp = Math.min(d.bedMaxHp, d.bedHp + 60 * boost);
        const repair = d.doorHp > 0 ? Math.min(d.doorMaxHp - d.doorHp, 40 * boost) : 0;
        d.doorHp += repair;
        team.stats[seat].repair += repair;
        break;
      }
      case "equipment": {
        const item = d.buildings.find(b => b.id === building && b.builtBy === seat);
        if (!item || !["turret", "console", "mine"].includes(item.kind)) throw new Error("只能赠送自己的炮塔、游戏机或矿石机");
        item.builtBy = other.duoSeat!;
        break;
      }
      case "gift":
        if ((p.coins ?? 0) < 50) throw new Error("金币不足");
        p.coins! -= 50;
        other.coins! += 50;
        break;
    }
  }
  c.ready[seat] = s.elapsed + (kind === "aid" ? 30 : 12);
  c.gesture = { from: seat, at: s.elapsed, kind };
  pushLog(s, p.name + " · " + GESTURES[kind][0]);
}

export function coopAction(s: MatchState, p: PlayerState,
  a: Extract<ClientAction, { type: "job" | "gesture" | "event" }>, now: number) {
  const n = s.duo!.night, c = n?.coop, seat = p.duoSeat!;
  if (!c) throw new Error("本局未开启意外与合作");
  if (a.type === "job") {
    if (!s.pickLeft || typeof a.job !== "string" || !Object.hasOwn(JOBS, a.job)) throw new Error("只能在走廊选择职业");
    c.jobs[seat] = a.job;
    return;
  }
  if (s.pickLeft) throw new Error("请先入住房间");
  if (a.type === "gesture") return gesture(s, c, p, a.kind, a.building);
  const ev = c.event, v = a.value, secret = s.eventSecret!;
  if (!ev || ev.at !== a.at || s.elapsed >= ev.until || !Number.isInteger(v)) throw new Error("事件已变化");
  if (v === 4 && (ev.kind === "outage" || ev.kind === "help")) {
    const e = n.explore!, r = e.out[seat];
    if (!r || !p.alive || r.carry || r.hidden || ev.diversion) throw new Error("请在走廊使用，每次事件限一次");
    const food = ev.kind === "help";
    const { routes, patrolEnd: east, patrolStart: west } = mapFor(e);
    const dist = routes(r.cell);
    ev.diversion = { cell: food || dist[east] > dist[west] ? east : west, until: s.elapsed + 5 };
    delete e.chase;
    pushLog(s, food ? "夜宵引走了贪吃鬼" : "手电照跑了胆小鬼");
    return;
  }
  if (ev.kind === "auction" && v === -1) {
    ev.votes![seat] = -1;
    return;
  }
  if (!together(s) || !s.players.every(q => q.inBed)) throw new Error("两人在床时才能参加");
  const d = s.dorms[0], t = s.duo!.team;
  const bit = 1 << seat;
  switch (ev.kind) {
    case "knock":
      if (v !== 0) break;
      if (secret.danger) {
        finish(s, c, "伪装的猛鬼闯到门前！");
        return "ambush";
      }
      for (const q of s.players) earn(s, q, 100);
      return finish(s, c, "商人送来每人 100 金");
    case "leak":
      if (v !== seat || ev.taken & bit) break;
      ev.taken |= bit;
      if (ev.taken === 3) {
        d.lightning += 15;
        finish(s, c, "排干积水，+15 电");
      }
      return;
    case "auction": {
      if (v !== 0 && v !== 1) break;
      const agreed = ev.votes![1 - seat] === v;
      if ((p.coins ?? 0) < 60 || agreed && s.players.some(q => (q.coins ?? 0) < 60)) throw new Error("两人各需 60 金");
      ev.votes![seat] = v;
      if (!agreed) return;
      for (const q of s.players) q.coins! -= 60;
      if (v === 0) t.rapidUntil = Math.max(t.rapidUntil, s.elapsed) + 20;
      else {
        t.guardUntil = Math.max(t.guardUntil, s.elapsed) + 15;
        t.bedShieldUntil = Math.max(t.bedShieldUntil, s.elapsed) + 15;
      }
      return finish(s, c, v ? "月光护符 · 门床免伤 15 秒" : "流火铃 · 速射 20 秒");
    }
    case "choice": {
      if ((v !== 0 && v !== 1) || ev.taken & bit) break;
      if (!ev.taken) {
        secret.vote = v;
        ev.taken = bit;
        return;
      }
      const same = secret.vote === v;
      for (const q of s.players) {
        if ((q === p ? v : secret.vote) === 0) earn(s, q, same ? 120 : 60);
        else d.lightning += same ? 12 : 6;
      }
      return finish(s, c, same ? v ? "双倍！共 +24 电" : "双倍！各 +120 金" : "各取所选 · 60 金与 6 电", same);
    }
    case "pulse": {
      const beat = s.elapsed - ev.at;
      if (beat !== v || !BEATS.includes(beat)) break;
      if (ev.beat !== beat) {
        ev.beat = beat;
        ev.taken = 0;
        secret.tap = now;
      }
      if (ev.taken & bit) break;
      ev.taken |= bit;
      if (ev.taken === 3 && now >= secret.tap! && now - secret.tap! <= 600) {
        ev.step = (ev.step ?? 0) + 1;
        if (ev.step === 2) win(s, c);
      }
      return;
    }
    case "code":
      if (a.step !== ev.step) break;
      if (seat === 0 && v === 3 && ev.hint === undefined) {
        ev.hint = secret.code![ev.step!];
        return;
      }
      if (seat !== 1 || ev.hint === undefined || v < 0 || v >= 3) break;
      if (v !== ev.hint) return finish(s, c, "输错了，锁芯弹回");
      delete ev.hint;
      if (++ev.step! === 3) win(s, c);
      return;
  }
  throw new Error("请按当前提示操作");
}

// 只有主动走到终点才拾取。高价值物资走独立的暂存栏，与普通背包一起到家结算。
export function arrive(s: MatchState, seat: DuoSeat, r: Explorer) {
  const c = s.duo!.night!.coop;
  if (!c) return;
  const ev = c.event;
  const { CHEST, HIDDEN, SITES } = mapFor(s.duo!.night!.explore!);
  const stash = (gold: number) => {
    r.treasure = (r.treasure ?? 0) + gold;
    pushLog(s, "宝物入包 · 回家可领 " + gold + " 金");
  };
  if (r.cell === CHEST && c.chest === "open") {
    c.chest = "taken";
    stash(260);
  }
  if (r.cell === HIDDEN && !c.found && c.jobs[seat] === "medium") {
    c.found = true;
    stash(180);
  }
  if (!ev) return;
  const index = SITES[ev.kind]?.indexOf(r.cell) ?? -1;
  if (index < 0 || ev.taken & (1 << index)) return;
  ev.taken |= 1 << index;
  switch (ev.kind) {
    case "outage":
      s.dorms[0].lightning += 12;
      finish(s, c, "电箱修好！+12 电");
      break;
    case "help":
      s.duo!.team.rapidUntil = Math.max(s.duo!.team.rapidUntil, s.elapsed) + 10;
      finish(s, c, "邻居支援速射 10 秒");
      break;
    case "vault": {
      const trap = s.eventSecret!.danger;
      if (!trap) stash(320);
      finish(s, c, trap ? "踩到陷阱！" : "带上 320 金快回家！");
      return trap;
    }
    case "red":
    case "meteor":
      stash(ev.kind === "red" ? 200 : 100);
      if (ev.taken === (1 << SITES[ev.kind]!.length) - 1) finish(s, c, "已全部拾取");
      break;
    case "relay":
      ev.holder = seat;
      pushLog(s, "拿到大箱，去家门上方交接！");
      break;
  }
}

export function leaveMap(s: MatchState, seat: DuoSeat, safe: boolean) {
  const c = s.duo!.night!.coop;
  if (!c) return;
  delete c.hands;
  if (c.inspection?.caught) c.inspection.caught &= ~(1 << seat);
  const ev = c.event;
  if (ev?.kind === "relay" && ev.holder === seat) {
    if (safe && ev.step === 1 && together(s)) win(s, c, 160);
    else finish(s, c, "大箱遗失");
  }
}

export function stepCoop(s: MatchState, step: number, hit: (i: DuoSeat, source: string) => void) {
  const n = s.duo!.night!, c = n.coop;
  if (!c) return;
  const e = n.explore!, out = e.out, ev = c.event;
  const { PLATES, TRANSFER, HOME, SITES, routes, nextCell } = mapFor(e);
  if (together(s) && out.every(r => r && !r.hidden && !r.carry && r.target === undefined)) {
    if (c.chest === "locked" && PLATES.every(at => out.some(r => r!.cell === at))) {
      c.chest = "open";
      pushLog(s, "机关解锁！点走廊中央的宝箱，搭档帮忙引鬼");
    }
    if (ev?.kind === "relay" && ev.holder !== undefined && !ev.step && out.every(r => r!.cell === TRANSFER)) {
      ev.holder = ev.holder ? 0 : 1;
      ev.step = 1;
      pushLog(s, "交接成功，接箱的人快回家！");
    }
  }
  if (ev?.kind === "red" && !ev.searched && s.elapsed === ev.at + 12) {
    ev.searched = true;
    for (const i of seats) {
      const r = out[i];
      if (r && !r.hidden && !r.downUntil && r.cell !== HOME) hit(i, "捉迷藏鬼");
    }
  }
  if (ev?.thief !== undefined && step % 5 === 0) {
    const loot = SITES.meteor!;
    const from = routes(ev.thief);
    const left = loot.filter((_, i) => !(ev.taken & (1 << i)));
    const target = left.sort((a,b) => from[a] - from[b])[0];
    if (target !== undefined) {
      ev.thief = nextCell(ev.thief, target);
      if (ev.thief === target) {
        ev.taken |= 1 << loot.indexOf(target);
        pushLog(s, "小偷鬼顺走了一颗星");
        if (ev.taken === (1 << loot.length) - 1) finish(s, c, "流星已被捡光");
      }
    }
  }
  // 宿管的名单在预警结束那一秒锁定。已回床再出门不会二次入列。
  const visit = c.inspection;
  if (visit?.caught) {
    const target = seats.find(i => (visit.caught! & (1 << i)) && out[i] && !out[i]!.downUntil);
    if (target !== undefined) {
      const r = out[target]!;
      visit.cell = nextCell(visit.cell, r.cell);
      if (visit.cell === r.cell) hit(target, "宿管");
    }
  }
  if (ev?.fake !== undefined && e.stunnedUntil <= s.elapsed) {
    const target = seats.filter(i => out[i] && !out[i]!.downUntil && !out[i]!.hidden && out[i]!.cell !== HOME)
      .sort((a, b) => routes(out[a]!.cell)[ev.fake!] - routes(out[b]!.cell)[ev.fake!])[0];
    if (target !== undefined) {
      c.chased = true;
      if (step % 3 === 0) ev.fake = nextCell(ev.fake, out[target]!.cell);
      if (ev.fake === out[target]!.cell) hit(target, "冒牌搭档");
    }
  }
}
