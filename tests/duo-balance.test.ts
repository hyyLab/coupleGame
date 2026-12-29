import { describe, expect, it } from "vitest";
import { buildingUpgradeCost, doorUpgradeCost, MAX_BUILDING_LEVEL } from "../src/game/catalog";
import {
  DUO_BEDS, DUO_BUILDINGS, DUO_DAWN, DUO_FINAL_WAVE, DUO_LAYOUT, DUO_WAVES, duoIncome, type DuoKind,
} from "../src/game/duo";
import type { ClientAction, MatchState } from "../src/game/types";
import { applyAction, createMatch, setSeed, tick } from "../worker/game";
import { spawnDuoWave } from "../worker/game/duo-combat";

// 仅设置初始种子，路线和超时后的强化都由服务端选择。
const routes = [[7, "brute"], [12, "frost"], [1, "corrosive"], [4, "shade"]] as const;

function start(seed: number) {
  const s = createMatch("AB12", "duo");
  setSeed(s, seed);
  s.players = ["a", "b"].map(id => ({ id, name: id, connected: true, alive: true, ready: true }));
  applyAction(s, "a", { type: "start" });
  return s;
}

function dSummary(s: MatchState) {
  return { door: s.dorms[0].doorLevel, wallets: s.players.map(p => p.coins) };
}

type Purchase = { cost: number; action: ClientAction };

function build(slot: number, kind: DuoKind): Purchase[] {
  const { x, y } = DUO_LAYOUT.slots[slot];
  const items: Purchase[] = [{ cost: DUO_BUILDINGS[kind].cost, action: { type: "build", kind, x, y } }];
  for (let level = 1; level < MAX_BUILDING_LEVEL; level++) {
    items.push({
      cost: buildingUpgradeCost(kind, level),
      action: { type: "upgrade-building", x, y, expectedLevel: level },
    });
  }
  return items;
}

// 一人升床，一人先建塔后发展工厂。各自按钱包依次购买，每人每秒至多操作一次。
function strategy(style: "defense" | "offense") {
  const bed: Purchase[] = DUO_BEDS.slice(0, -1).map(({ cost }, i) => ({
    cost, action: { type: "upgrade-bed", expectedLevel: i + 1 },
  }));
  const turret = build(0, "turret");
  const factory = build(7, "generator");
  // 防守用一级工厂和两座维修站，进攻用满级工厂和四座激光炮。
  const a = [...bed, ...build(1, "frost")];
  const b = [turret[0], ...factory.slice(0, style === "offense" ? MAX_BUILDING_LEVEL : 1),
    ...turret.slice(1), ...build(5, "repair")];
  if (style === "offense") {
    a.push(...build(2, "laser"), ...build(3, "laser"), ...build(4, "laser"));
    b.push(...build(6, "laser"));
  } else {
    a.push(...build(2, "repair"));
  }
  const queues = [a, b];
  return (s: MatchState) => {
    const d = s.dorms[0];
    for (const [i, p] of s.players.entries()) {
      if (!p.alive || d.doorHp <= 0) continue;
      const coins = p.coins!;
      if (d.doorHp < d.doorMaxHp * 0.6 && coins >= doorUpgradeCost(d.doorLevel)) {
        applyAction(s, p.id, { type: "upgrade-door", expectedLevel: d.doorLevel });
      } else if (queues[i].length && coins >= queues[i][0].cost) {
        applyAction(s, p.id, queues[i].shift()!.action);
      }
    }
  };
}

describe("双人守夜 · 固定种子整局模拟", () => {
  it("升床与工厂分别增加双方每秒收入，购买只从操作人钱包扣费", () => {
    const s = start(7);
    const d = s.dorms[0];
    const wallets = () => s.players.map(p => p.coins!);
    expect(wallets()).toEqual([80, 80]);
    expect(duoIncome(d, s.duo)).toBe(2);
    applyAction(s, "a", { type: "upgrade-bed", expectedLevel: 1 });
    expect(wallets()).toEqual([0, 80]);
    for (let i = 0; i < 10; i++) tick(s);
    expect(wallets()).toEqual([40, 120]);
    const factory = build(7, "generator");
    applyAction(s, "b", factory[0].action);
    expect(wallets()).toEqual([40, 0]);
    expect(duoIncome(d, s.duo)).toBe(7);
    tick(s);
    expect(wallets()).toEqual([47, 7]);
  });

  it.each(routes)("种子 %i · %s 路线守至第 420 秒", (seed, path) => {
    const s = start(seed);
    const play = strategy("defense");
    const waves: number[] = [];
    for (let second = 1; second <= DUO_DAWN && s.status === "playing"; second++) {
      play(s);
      tick(s);
      if (s.duo!.waveStartedAt === second) {
        waves.push(second);
        if (s.wave > 1) {
          expect(s.duo!.path).toBe(path);
          expect(s.ghosts.find(g => !g.summonKind)?.path).toBe(path);
        }
      }
    }
    if (import.meta.env.CG_BALANCE_REPORT) console.log("defense", path, s.elapsed, dSummary(s));
    expect(waves).toEqual(DUO_WAVES);
    expect(s).toMatchObject({ status: "ended", endReason: "dawn", elapsed: 420 });
    expect(s.players.every(p => p.alive)).toBe(true);
    expect(s.dorms[0].bedLevel).toBe(DUO_BEDS.length);
    expect(s.dorms[0].buildings).toHaveLength(5);
  });

  it("天亮同秒攻击摧毁床铺，判定失守", () => {
    const s = start(7);
    s.elapsed = DUO_DAWN - 1;
    s.wave = DUO_FINAL_WAVE;
    s.duo!.waveStartedAt = DUO_WAVES[DUO_FINAL_WAVE - 1];
    spawnDuoWave(s, "brute");
    const boss = s.ghosts.find(g => !g.summonKind)!;
    boss.y = DUO_LAYOUT.bed[0].y;
    s.dorms[0].doorHp = 0;
    s.dorms[0].bedHp = 1;
    tick(s);
    expect(s.dorms[0].bedHp).toBe(0);
    expect(s).toMatchObject({ status: "ended", endReason: "bed-destroyed", elapsed: 420 });
  });

  it.each(routes)("种子 %i · %s 路线用激光击退首领，继续无尽并连续击退两波", (seed, path) => {
    const s = start(seed);
    const play = strategy("offense");
    for (let i = 0; i < DUO_DAWN && s.status === "playing"; i++) {
      play(s);
      tick(s);
    }
    expect(s.duo!.path).toBe(path);
    if (import.meta.env.CG_BALANCE_REPORT) console.log("offense", path, s.elapsed, dSummary(s));
    expect(s.endReason).toBe("boss-defeated");
    expect(s.elapsed).toBeLessThan(DUO_DAWN);
    const d = s.dorms[0];
    const wallets = s.players.map(p => p.coins);
    const buildings = d.buildings.map(b => b.id);
    expect(buildings).toHaveLength(8);
    applyAction(s, "a", { type: "endless" });
    expect(s.players.map(p => p.coins)).toEqual(wallets);
    const seen: number[] = [];
    let hp = 0, attack = 0;
    for (let i = 0; i < 300 && s.status === "playing" && seen.length < 3; i++) {
      play(s);
      tick(s);
      if (s.duo!.waveStartedAt === s.elapsed) {
        const boss = s.ghosts.find(g => !g.summonKind)!;
        expect(boss.path).toBe(path);
        expect(boss.maxHp).toBeGreaterThan(hp);
        expect(boss.attack).toBeGreaterThan(attack);
        hp = boss.maxHp;
        attack = boss.attack;
        expect(s.dorms[0].buildings.map(b => b.id)).toEqual(buildings);
        seen.push(s.wave);
      }
    }
    if (import.meta.env.CG_BALANCE_REPORT) console.log("endless", path, s.elapsed, s.wave);
    expect(seen).toEqual([9, 10, 11]);
    expect(s).toMatchObject({ status: "playing", endReason: null, duo: { endless: true } });
  });
});
