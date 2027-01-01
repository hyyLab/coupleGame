import {
  buildingMaxHp, buildingStats, MAX_BUILDING_LEVEL,
} from "../../src/game/catalog";
import {
  DUO_BEDS, DUO_BUILDINGS, DUO_LAYOUT, DUO_START_COINS, duoIncome, duoFloor, boltRate, roomPlan, doorGain, upgradePrice, type DuoKind,
} from "../../src/game/duo";
import type { ClientAction, MatchState, PlayerState } from "../../src/game/types";
import { personalRate, price } from "../../src/game/coop";
import { payNight, positionResident } from "./duo-night";
import { pushLog } from "./shared";

export function seatDuo(s: MatchState, p: PlayerState): void {
  const seat = s.duo!.vacancies.shift();
  p.duoSeat = seat?.seat ?? (s.players.some(other => other !== p && other.duoSeat === 0) ? 1 : 0);
  const bed = DUO_LAYOUT.bed[p.duoSeat];
  Object.assign(p, {
    coins: seat?.coins ?? DUO_START_COINS, alive: seat?.alive ?? true, inBed: seat?.alive ?? true,
    dormId: DUO_LAYOUT.id, x: bed.x + 0.5, y: bed.y + 0.5, moveDx: 0, moveDy: 0, moveTarget: null,
  });
  if (s.duo!.night) positionResident(s, p);
}

/** 金币只进个人钱包，搭档的操作不接触本人的余额。 */
export function awardDuo(s: MatchState, amount: number): void {
  for (const p of s.players) {
    if (p.alive && p.inBed && p.dormId === DUO_LAYOUT.id) {
      p.coins = (p.coins ?? 0) + amount;
      s.duo!.team.stats[p.duoSeat!].income += amount;
    }
  }
}

export function produceDuo(s: MatchState): void {
  const d = s.dorms[0];
  const night = s.duo!.night;
  if (night) {
    d.lightning += boltRate(d, s.duo);
    if (night.treeUntil >= s.elapsed && night.treeUntil > 0) awardDuo(s, 3);
  }
  // 用十分之一金币累计床铺加成，钱包始终为整数，小数余量随席位保存。
  const tenths = s.duo!.team.incomeTenths;
  const levels = night?.explore?.p10?.levels;
  if (levels && s.elapsed % 5 === 0) d.lightning += levels.coil;
  for (const p of s.players) {
    if (!p.alive || (!p.inBed && !night?.explore?.out[p.duoSeat!])) continue;
    const seat = p.duoSeat!;
    const total = tenths[seat] + Math.round(personalRate(d, s.duo!, seat, !!p.inBed) * 10);
    tenths[seat] = total % 10;
    const earned = Math.floor(total / 10);
    p.coins = (p.coins ?? 0) + earned;
    s.duo!.team.stats[seat].income += earned;
  }
  if (d.doorHp <= 0) return;
  if (levels?.needle) d.doorHp = Math.min(d.doorMaxHp, d.doorHp + 2 * levels.needle);
  const critical = d.doorHp < d.doorMaxHp * 0.3;
  for (const b of d.buildings) {
    if (b.kind !== "repair") continue;
    const fast = b.builtBy !== undefined && night?.coop?.jobs[b.builtBy] === "engineer";
    const hp = Math.ceil(buildingStats(b.kind, b.level).repair! * (fast ? 1.5 : 1));
    const repaired = Math.min(d.doorMaxHp - d.doorHp, hp * (b.level >= 5 && critical ? 2 : 1));
    d.doorHp += repaired;
    const first = b.builtBy === undefined ? Math.ceil(repaired / 2) : b.builtBy === 0 ? repaired : 0;
    s.duo!.team.stats[0].repair += first;
    s.duo!.team.stats[1].repair += repaired - first;
  }
}

function upgrade(s: MatchState, p: PlayerState, kind: DuoKind | "bed" | "door", level: number) {
  const { cost, bolt } = upgradePrice(kind, level, s.duo);
  payNight(s, p, cost, bolt);
}

function checkLevel(expected: number | undefined, current: number): void {
  if (expected !== current) throw new Error("等级已变化，请重新确认升级价格");
}

function isDuoKind(value: unknown): value is DuoKind {
  return typeof value === "string" && Object.hasOwn(DUO_BUILDINGS, value);
}

/** DO 在第一次 await 前同步执行位置、等级、余额校验和写入。 */
export function spendDuo(s: MatchState, p: PlayerState, a: ClientAction): void {
  const d = s.dorms[0];
  if (s.status !== "playing" || d.status !== "active") throw new Error("当前不在游戏中");
  if (!p.alive || !p.inBed || p.dormId !== d.id) throw new Error("仅躺下的存活玩家可以操作");
  const room = s.duo!.night?.room;
  switch (a.type) {
    case "relocate":
    case "build": {
      if (!duoFloor(s.duo).some(c => c.x === a.x && c.y === a.y)) throw new Error("请选择合法建筑位");
      if (d.buildings.some(b => b.x === a.x && b.y === a.y)) throw new Error("该位置已有建筑");
      if (a.type === "relocate") {
        const b = d.buildings.find(b => b.id === a.id && b.x === a.fromX && b.y === a.fromY);
        if (!room || !b || b.builtBy !== p.duoSeat) throw new Error("只能移动自己的原建筑");
        b.x = a.x;
        b.y = a.y;
        return;
      }
      if (!isDuoKind(a.kind) || (!room && (a.kind === "mine" || a.kind === "console"))) throw new Error("此建筑不可用");
      if (room && d.buildings.length >= roomPlan(s.duo!.night!).limit) throw new Error("房内建筑已满");
      const info = price(DUO_BUILDINGS[a.kind], s.duo!.night, p.duoSeat!, "build");
      const hp = buildingMaxHp(a.kind, 1);
      payNight(s, p, info.cost, info.bolt ?? 0);
      d.buildings.push({ builtBy: p.duoSeat, id: room ? "base-" + d.buildings.length : `duo-${a.x}-${a.y}`, kind: a.kind, x: a.x, y: a.y, level: 1, hp, maxHp: hp });
      pushLog(s, `${p.name} 建造了${info.name}`);
      return;
    }
    case "upgrade-building": {
      const b = d.buildings.find(b => b.x === a.x && b.y === a.y);
      if (!b || !isDuoKind(b.kind)) throw new Error("这里没有建筑");
      if (a.expectedId !== undefined && b.id !== a.expectedId) throw new Error("建筑已搬迁，请重新选择");
      checkLevel(a.expectedLevel, b.level);
      if (b.level >= MAX_BUILDING_LEVEL) throw new Error("建筑已满级");
      upgrade(s, p, b.kind, b.level);
      b.level++;
      b.hp = b.maxHp = buildingMaxHp(b.kind, b.level);
      pushLog(s, `${p.name} 把${DUO_BUILDINGS[b.kind].name}升到了 Lv${b.level}`);
      return;
    }
    case "upgrade-bed": {
      checkLevel(a.expectedLevel, d.bedLevel);
      if (d.bedLevel >= DUO_BEDS.length) throw new Error("床铺已满级");
      upgrade(s, p, "bed", d.bedLevel);
      const from = duoIncome(d, s.duo);
      d.bedLevel++;
      s.duo!.team.bedUp = { seat: p.duoSeat!, from, to: duoIncome(d, s.duo), until: s.elapsed + 5 };
      pushLog(s, `${p.name} 升级到${DUO_BEDS[d.bedLevel - 1].name}，每人 +${duoIncome(d, s.duo)} 金币/秒`);
      return;
    }
    case "upgrade-door": {
      checkLevel(a.expectedLevel, d.doorLevel);
      if (d.doorHp <= 0) throw new Error("房门已被撞破，无法升级");
      upgrade(s, p, "door", d.doorLevel);
      s.duo!.team.stats[p.duoSeat!].repair += d.doorMaxHp - d.doorHp;
      const gain = doorGain(d.doorLevel, s.duo);
      d.doorMaxHp += gain;
      d.doorLevel++;
      d.doorHp = d.doorMaxHp;
      pushLog(s, `${p.name} 升级房门至 Lv${d.doorLevel}，上限 +${gain}，耐久回满`);
      return;
    }
    default:
      throw new Error("双人守夜不支持此操作");
  }
}
