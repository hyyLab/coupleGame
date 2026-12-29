import {
  BOXES, BOX_RECOVERY, DUO_LAYOUT, DUO_WAVES, MIRROR_CD, MIRROR_DURATION, MIRRORS, MODS, PICK_LIMIT, PICK_SECONDS, ROOMS,
} from "../../src/game/duo";
import type { ClientAction, DuoNight, DuoSeat, MatchState, Mod, PlayerState } from "../../src/game/types";
import { nextRand, pushLog } from "./shared";

export function beginNight(s: MatchState) {
  s.duo!.night = {
    seats: [{ pickups: 0, boxes: 0 }, { pickups: 0, boxes: 0 }],
    gear: { console: 0, ore: 0, ice: 0 }, mods: [], mirror: 0, treeUntil: 0, readyAt: 0,
    helperDamage: 0, helperRepair: 0,
  };
  s.pickLeft = PICK_SECONDS;
  const pool = [70, 70, 50, 50, 35, 35, -3, -3];
  s.groundLoot = Array.from({ length: pool.length }, (_, i) => {
    const n = pool.splice(Math.floor(nextRand(s) * pool.length), 1)[0];
    return {
      id: "hall-" + i, x: 30 + i % 4, y: 9 + Math.floor(i / 4),
      kind: n < 0 ? "lightning" : "coins", amount: Math.abs(n),
      quality: n < 0 ? "epic" : n === 70 ? "legendary" : "common",
    };
  });
  for (const p of s.players) positionResident(s, p);
  pushLog(s, "点地上的资源，每人最多两件。先选床的搭档决定房间！");
}

// 床左右与协作席位分开，换人继承原来的床、拾取次数和开盒进度。
export function positionResident(s: MatchState, p: PlayerState) {
  const n = s.duo!.night!;
  const seat = p.duoSeat!;
  const side = n.seats[seat].side;
  if (side === undefined) {
    Object.assign(p, { dormId: null, inBed: false, x: 31.5 + seat, y: 12.5 });
    return;
  }
  const bed = DUO_LAYOUT.bed[side];
  Object.assign(p, { dormId: DUO_LAYOUT.id, inBed: p.alive, x: bed.x + 0.5, y: bed.y + 0.5 });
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
  for (const p of s.players) positionResident(s, p);
  s.groundLoot = [];
  s.pickLeft = 0;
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

export function hallAction(s: MatchState, p: PlayerState, a: ClientAction) {
  const n = s.duo!.night!;
  const seat = n.seats[p.duoSeat!];
  if (!p.alive || seat.side !== undefined) throw new Error("已选好床位，等待搭档");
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
