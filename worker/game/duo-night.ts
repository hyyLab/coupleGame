import { buildingMaxHp, PLAYER_SPEED } from "../../src/game/catalog";
import {
  BOXES, BOX_RECOVERY, DUO_LAYOUT, DUO_WAVES, MIRROR_CD, MIRROR_DURATION, MIRRORS, MODS, PICK_LIMIT, PICK_SECONDS, ROOMS,
  HALL_COINS, HALL_GATES, HALL_ITEMS, NEIGHBORS, hallCell, roomPlan,
} from "../../src/game/duo";
import type { ClientAction, DuoNight, DuoSeat, HallItem, NightRoom, MatchState, Mod, PlayerState } from "../../src/game/types";
import { nextRand, pushLog } from "./shared";

export function beginNight(s: MatchState) {
  s.duo!.night = {
    seats: [{ pickups: 0, boxes: 0 }, { pickups: 0, boxes: 0 }],
    gear: { console: 0, ore: 0, ice: 0 }, mods: [], mirror: 0, treeUntil: 0, readyAt: 0,
    neighbors: NEIGHBORS.map(({ hp }) => ({ hp, towers: 0, blocked: 0, damage: 0 })),
    helperDamage: 0, helperRepair: 0,
  };
  const n = s.duo!.night;
  n.widths = { nook: 2 + Math.floor(nextRand(s) * 2), loft: 4 + Math.floor(nextRand(s) * 2) };
  s.pickLeft = PICK_SECONDS;
  const pool: HallItem[] = ["turret", "console", "mine", "ice", "turret", "console", "mine", "ice"];
  s.groundLoot = Array.from({ length: pool.length }, (_, i) => ({
    id: "hall-" + i, x: 29 + i % 4 * 2, y: 10 + Math.floor(i / 4) * 2,
    kind: "item", amount: 1, quality: "rare",
    equipment: pool.splice(Math.floor(nextRand(s) * pool.length), 1)[0],
  }));
  for (const p of s.players) {
    p.coins = HALL_COINS;
    positionResident(s, p);
  }
  pushLog(s, "点装备走过去抱起，每人一件。一人选房，两人一起入住。");
}

// 床左右与协作席位分开，换人继承原来的床、拾取次数和开盒进度。
export function positionResident(s: MatchState, p: PlayerState) {
  const n = s.duo!.night!;
  const seat = p.duoSeat!;
  const side = n.seats[seat].side;
  if (n.widths && s.pickLeft) {
    Object.assign(p, { dormId: null, inBed: false, x: 31.5 + 2 * seat, y: 14.5 });
    if (n.room) walkTo(p, HALL_GATES[n.room], Date.now());
    return;
  }
  if (side === undefined) {
    Object.assign(p, { dormId: null, inBed: false, x: 31.5 + seat, y: 12.5 });
    return;
  }
  const bed = DUO_LAYOUT.bed[side];
  Object.assign(p, { dormId: DUO_LAYOUT.id, inBed: p.alive, moveTarget: null, x: bed.x + 0.5, y: bed.y + 0.5 });
}

export function finishHall(s: MatchState) {
  const n = s.duo!.night!;
  n.room ??= "nook";
  const room = ROOMS[n.room];
  const d = s.dorms[0];
  d.name = room.name;
  d.doorMaxHp += room.shield;
  d.doorHp = d.doorMaxHp;
  for (const seat of [0, 1] as const) n.seats[seat].side ??= freeSide(n, seat);
  s.pickLeft = 0;
  for (const p of s.players) positionResident(s, p);
  s.groundLoot = [];
  if (n.widths) unpack(s, n);
  s.interLeft = DUO_WAVES[0];
  pushLog(s, room.name + "亮灯！室友小栗每 6 秒帮忙修门或补刀。点地板建造。");
}

function freeSide(n: DuoNight, seat: DuoSeat): DuoSeat {
  return n.seats[seat ? 0 : 1].side === 0 ? 1 : 0;
}

function credit(s: MatchState, p: PlayerState, coins: number) {
  p.coins = (p.coins ?? 0) + coins;
  s.duo!.team.stats[p.duoSeat!].income += coins;
}

// 开阔走廊没有障碍，先走直线到门，再经门槛入房。只接受格子意图，不接受客户端坐标或时长。
function walkTo(p: PlayerState, cell: { x: number; y: number }, now: number) {
  p.moveTarget = { x: cell.x, y: cell.y };
  p.moveAt = now;
}

function chooseRoom(s: MatchState, room: NightRoom, now: number) {
  const n = s.duo!.night!;
  n.room = room;
  for (const p of s.players) {
    // 搭档选房时，已在路上的玩家取完装备自动转向。
    if (!p.moveTarget || !s.groundLoot.some(l => !l.claimedBy && l.x === p.moveTarget!.x && l.y === p.moveTarget!.y)) {
      walkTo(p, HALL_GATES[room], now);
    }
  }
  pushLog(s, "一起走进" + ROOMS[room].name + "，装备进房自动安放。");
}

function walkAction(s: MatchState, p: PlayerState, a: ClientAction, now: number) {
  const n = s.duo!.night!;
  if (n.room) throw new Error("正在一起入住");
  if (a.type === "check-in") {
    if (a.room !== "nook" && a.room !== "loft") throw new Error("请选择房间");
    return chooseRoom(s, a.room, now);
  }
  if (a.type === "move-to" && hallCell(a.x, a.y)) return walkTo(p, a, now);
  if (a.type !== "pickup-loot") throw new Error("请点走廊、装备或房间");
  if (n.seats[p.duoSeat!].carrying) throw new Error("一次只能抱一件");
  const loot = s.groundLoot.find(l => l.id === a.lootId);
  if (!loot || loot.claimedBy) throw new Error("装备已被捡走");
  walkTo(p, loot, now);
}

export function advanceHall(s: MatchState, now: number) {
  const n = s.duo!.night!;
  const arrivals: { player: PlayerState; at: number }[] = [];
  for (const p of s.players) {
    const dest = p.moveTarget;
    if (!dest) continue;
    const dx = dest.x + 0.5 - p.x!, dy = dest.y + 0.5 - p.y!;
    const distance = Math.hypot(dx, dy);
    const dt = Math.max(0, Math.min(2000, now - (p.moveAt ?? now)));
    const step = dt * PLAYER_SPEED / 1000;
    p.moveAt = now;
    if (distance > step + 1e-8) {
      p.x! += dx * step / distance;
      p.y! += dy * step / distance;
      continue;
    }
    p.x = dest.x + 0.5;
    p.y = dest.y + 0.5;
    p.moveTarget = null;
    arrivals.push({ player: p, at: now - dt + distance * 1000 / PLAYER_SPEED });
  }
  // 同一同步周期内也按实际到达时刻裁决，不能由收包先后直接抢占。
  for (const { player: p } of arrivals.sort((a, b) => a.at - b.at)) {
    const seat = n.seats[p.duoSeat!];
    const loot = s.groundLoot.find(l => !l.claimedBy && l.x + 0.5 === p.x && l.y + 0.5 === p.y);
    if (loot?.equipment && !seat.carrying) {
      seat.carrying = loot.equipment;
      seat.pickups++;
      loot.claimedBy = p.id;
      pushLog(s, p.name + " 抱起了" + HALL_ITEMS[seat.carrying]);
    }
    if (!n.room) continue;
    const gate = HALL_GATES[n.room];
    if (p.y === gate.y + 0.5) walkTo(p, { x: gate.x, y: gate.y - 1 }, now);
    else if (p.y !== gate.y - 0.5) walkTo(p, gate, now);
  }
  if (n.room && s.players.every(p => !p.moveTarget)) finishHall(s);
}

export function tickHall(s: MatchState, now: number) {
  const n = s.duo!.night!;
  if (!n.widths) {
    if (--s.pickLeft === 0) finishHall(s);
    return;
  }
  advanceHall(s, now);
  if (n.room) return;
  // pickLeft 非零表示仍在走廊，走过门槛才开始发育期。
  if (s.pickLeft > 1) s.pickLeft--;
  else chooseRoom(s, "loft", now);
}

function unpack(s: MatchState, n: DuoNight) {
  const d = s.dorms[0];
  const { width } = roomPlan(n);
  for (const i of [0, 1] as const) {
    const seat = n.seats[i];
    const kind = seat.carrying;
    if (!kind) continue;
    delete seat.carrying;
    if (kind === "ice") {
      n.gear.ice = n.gear.ice ? 22 : 10;
      continue;
    }
    const front = kind === "turret";
    const x = 32 + (i ? 1 : -1) * (front ? 1 : width);
    const hp = buildingMaxHp(kind, 1);
    d.buildings.push({ id: "base-" + d.buildings.length, x, y: front ? 16 : 19,
      kind, level: 1, builtBy: i, hp, maxHp: hp });
    pushLog(s, HALL_ITEMS[kind] + "已安放在" + (i ? "右" : "左") + (front ? "侧门前" : "侧后排") + "，可免费搬迁。");
  }
}

export function hallAction(s: MatchState, p: PlayerState, a: ClientAction, now: number) {
  const n = s.duo!.night!;
  const seat = n.seats[p.duoSeat!];
  if (!p.alive || seat.side !== undefined) throw new Error("已选好床位，等待搭档");
  if (n.widths) return walkAction(s, p, a, now);
  // P6 仍在走廊的持久化对局。
  if (a.type === "pickup-loot") {
    const loot = s.groundLoot.find(l => l.id === a.lootId);
    if (!loot || loot.claimedBy) throw new Error("资源已被捡走");
    if (seat.pickups >= PICK_LIMIT) throw new Error("口袋已满，请选床");
    seat.pickups++;
    loot.claimedBy = p.id;
    p.x = loot.x + 0.5;
    p.y = loot.y + 0.5;
    if (loot.kind === "coins") credit(s, p, loot.amount);
    else s.dorms[0].lightning += loot.amount;
    pushLog(s, p.name + " 捡到 " + loot.amount + (loot.kind === "coins" ? " 金币" : " 共享闪电"));
    return;
  }
  if (a.type !== "check-in" || !seat.pickups) throw new Error("先拾取资源，再选房上床");
  if ((a.room !== "nook" && a.room !== "loft") || (n.room && n.room !== a.room)) throw new Error("请和搭档同住");
  if ((a.side !== 0 && a.side !== 1) || n.seats.some(t => t.side === a.side)) throw new Error("请选择空床");
  n.room = a.room;
  seat.side = a.side;
  positionResident(s, p);
  pushLog(s, p.name + " 选了" + ROOMS[a.room].name + (a.side ? "右床" : "左床"));
  if (n.seats.every(t => t.side !== undefined)) finishHall(s);
}

function gear(s: MatchState, n: DuoNight) {
  const roll = nextRand(s);
  if (roll < 0.1) {
    if (n.mirror) {
      s.dorms[0].lightning += 8;
      return "照妖镜 · 重复换 8 闪电";
    }
    n.mirror = 1;
    return "特殊 · 照妖镜";
  }
  const key = roll < 0.4 ? "console" : roll < 0.7 ? "ore" : "ice";
  const high = nextRand(s) < 0.5;
  const [name, value] = key === "console" ? ["游戏机", high ? 2 : 1] as const
    : key === "ore" ? ["矿石", high ? 4 : 1] as const : ["雪糕", high ? 22 : 10] as const;
  const title = (high ? "高级" : "初级") + name;
  if (n.gear[key] >= value) {
    s.dorms[0].lightning += 8;
    return title + " · 重复换 8 闪电";
  }
  n.gear[key] = value;
  return title + (key === "ice" ? " · 减速 " + value + "%" : " · +" + value + (key === "ore" ? " 金/秒" : " 闪电/秒"));
}

function item(s: MatchState, n: DuoNight, p: PlayerState) {
  const prefix = n.mirror ? "" : "照妖镜 + ";
  n.mirror ||= 1;
  const roll = nextRand(s);
  if (roll < 1 / 3) {
    credit(s, p, 200);
    return prefix + "金猪 +200 金";
  }
  const team = s.duo!.team;
  if (roll < 2 / 3) {
    team.rapidUntil = Math.max(team.rapidUntil, s.elapsed) + 10;
    return prefix + "辣椒 · 速射 10 秒";
  }
  team.guardUntil = Math.max(team.guardUntil, s.elapsed) + 8;
  team.bedShieldUntil = Math.max(team.bedShieldUntil, s.elapsed) + 8;
  return prefix + "护符 · 门床免伤 8 秒";
}

function mod(s: MatchState, n: DuoNight) {
  const pool = (Object.keys(MODS) as Mod[]).filter(m => !n.mods.includes(m));
  if (!pool.length) {
    const t = s.duo!.team;
    t.rapidUntil = Math.max(t.rapidUntil, s.elapsed) + 15;
    return "全改造 · 速射 15 秒";
  }
  const key = pool[Math.floor(nextRand(s) * pool.length)];
  n.mods.push(key);
  return MODS[key];
}

export function payNight(s: MatchState, p: PlayerState, gold: number, bolt: number) {
  const d = s.dorms[0];
  if (p.coins === undefined || p.coins < gold) throw new Error("金币不足");
  if (d.lightning < bolt) throw new Error("共享闪电不足");
  p.coins -= gold;
  d.lightning -= bolt;
}

export function useNight(s: MatchState, p: PlayerState, a: ClientAction) {
  const n = s.duo!.night;
  if (!n || !p.alive || !p.inBed) throw new Error("当前无法使用道具");
  const seat = n.seats[p.duoSeat!];
  if (a.type === "night-box") {
    if (seat.boxes !== a.expected) throw new Error("盲盒已开启");
    if ((seat.nextBoxAt ?? 0) > s.elapsed) throw new Error("下一轮盲盒还在补货");
    const index = seat.boxes % BOXES.length;
    const box = BOXES[index];
    payNight(s, p, box.cost, box.bolt);
    seat.boxes++;
    if (index === BOXES.length - 1) seat.nextBoxAt = s.elapsed + BOX_RECOVERY;
    seat.prize = index < 2 ? gear(s, n) : index === 2 ? item(s, n, p) : mod(s, n);
    pushLog(s, p.name + " 打开" + box.name + "，获得" + seat.prize);
    return;
  }
  if (!n.mirror) throw new Error("请先获得照妖镜");
  if (a.type === "evolve-mirror") {
    if (n.mirror !== 1) throw new Error("只能进化一次");
    if (n.treeUntil > s.elapsed) throw new Error("特效结束后可进化");
    payNight(s, p, 120, 10);
    n.mirror = nextRand(s) < 0.35 ? 3 : 2;
    pushLog(s, p.name + " 将照妖镜进化为" + MIRRORS[n.mirror]);
    return;
  }
  if (n.readyAt > s.elapsed) throw new Error("宝镜冷却中");
  if (!s.ghosts.some(g => g.mode === "attack" && g.hp > 0)) throw new Error("等待猛鬼来袭");
  n.readyAt = s.elapsed + MIRROR_CD;
  n.treeUntil = s.elapsed + MIRROR_DURATION[n.mirror];
  n.caster = p.duoSeat;
  pushLog(s, p.name + " 启动" + MIRRORS[n.mirror] + "！梅花树开花，每秒烧掉 3% 血量");
}
