import { describe, expect, it } from "vitest";
import { doorUpgradeCost } from "../src/game/catalog";
import { DUO_DAWN, duoFloor, ROOMS } from "../src/game/duo";
import type { ClientAction, MatchState, NightRoom } from "../src/game/types";
import { applyAction, autoAssignDorm, createMatch, normalizeMatchState, releaseSeats, setSeed, tick } from "../worker/game";
import { fightDuo, spawnDuoWave } from "../worker/game/duo-combat";

function hall(seed = 1) {
  const s = createMatch("AB12", "duo");
  setSeed(s, seed);
  s.players = ["a", "b"].map(id => ({ id, name: id, connected: true, alive: true, ready: true }));
  applyAction(s, "a", { type: "start", night: true });
  return s;
}
function pick(s: MatchState, id: string, amount = 70) {
  const loot = s.groundLoot.find(l => !l.claimedBy && l.amount === amount)!;
  applyAction(s, id, { type: "pickup-loot", lootId: loot.id });
  return loot;
}
function play(room: NightRoom = "loft", seed = 1) {
  const s = hall(seed);
  for (const [i, id] of ["a", "b"].entries()) {
    pick(s, id);
    pick(s, id, 50);
    applyAction(s, id, { type: "check-in", room, side: i ? 0 : 1 });
  }
  return s;
}
const run = (s: MatchState, seconds: number) => {
  for (let i = 0; i < seconds; i++) tick(s);
};
const box = (s: MatchState, expected: number) => applyAction(s, "a", { type: "night-box", expected });

describe("P6 · 入住与资源", () => {
  it("争抢、上限、抢床和房间冲突均由服务端裁决", () => {
    const s = hall();
    const enter = { type: "check-in", room: "nook", side: 1 } as const;
    expect(() => applyAction(s, "a", enter)).toThrow(/拾取/);
    const loot = pick(s, "a");
    expect(() => applyAction(s, "b", { type: "pickup-loot", lootId: loot.id })).toThrow(/捡走/);
    pick(s, "a", 3);
    expect(() => pick(s, "a")).toThrow(/已满/);
    expect(s.dorms[0].lightning).toBe(3);
    applyAction(s, "a", enter);
    expect(() => pick(s, "a")).toThrow(/等待/);
    expect(() => applyAction(s, "a", { type: "upgrade-bed", expectedLevel: 1 })).toThrow();
    pick(s, "b");
    expect(() => applyAction(s, "b", enter)).toThrow(/空床/);
    expect(() => applyAction(s, "b", { ...enter, room: "loft", side: 0 })).toThrow(/同住/);
    applyAction(s, "b", { ...enter, side: 0 });
    expect(s.players.map(p => p.x)).toEqual([33.5, 32.5]);
    expect(s.dorms[0].doorMaxHp).toBe(1250);
    expect(s.groundLoot).toEqual([]);
    expect(s.interLeft).toBe(8);
  });
  it("准备期换人不能重复拾取，休眠恢复和超时分床不挤占战斗时钟", () => {
    const s = hall();
    pick(s, "a");
    pick(s, "a", 50);
    releaseSeats(s, new Set(["a"]), "leave");
    const c = { id: "c", name: "c", alive: true, ready: true, connected: true };
    s.players.push(c);
    autoAssignDorm(s, c);
    expect(() => pick(s, "c")).toThrow(/已满/);
    run(s, 19);
    const t = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    tick(t);
    expect(t.elapsed).toBe(0);
    expect(t.players.every(p => p.inBed)).toBe(true);
    expect(t.players.find(p => p.id === "c")!.coins).toBe(200);
    run(t, 8);
    expect(t.ghosts).toHaveLength(1);
  });
  it.each(["loft", "nook"] as const)("%s 地板、容量、移动归属、位置过期与占用", room => {
    const s = play(room);
    const cells = duoFloor(s.duo);
    const d = s.dorms[0];
    expect(cells).toHaveLength(room === "nook" ? 12 : 20);
    const build = { type: "build", kind: "turret", x: 32, y: 16 } as const;
    for (const x of [32, 31.5, 28, ...(room === "nook" ? [29] : [])])
      expect(() => applyAction(s, "a", { ...build, x })).toThrow(/合法/);
    applyAction(s, "a", { ...build, ...cells[0] });
    const move = { type: "relocate", id: d.buildings[0].id, fromX: 31, fromY: 16, ...cells.at(-1)! } as const;
    expect(() => applyAction(s, "b", move)).toThrow(/自己/);
    applyAction(s, "a", move);
    expect(() => applyAction(s, "a", { ...move, ...cells[1] })).toThrow();
    expect(() => applyAction(s, "b", { ...build, ...cells.at(-1)! })).toThrow(/已有/);
    s.players[0].coins = 9999;
    for (const cell of cells.slice(0, ROOMS[room].limit - 1)) applyAction(s, "a", { ...build, ...cell });
    expect(() => applyAction(s, "a", {
      type: "upgrade-building", ...cells[0], expectedLevel: 1, expectedId: move.id,
    })).toThrow(/搬迁/);
    expect(new Set(d.buildings.map(b => b.id)).size).toBe(ROOMS[room].limit);
    expect(() => applyAction(s, "a", { ...build, ...cells.at(-2)! })).toThrow(/已满/);
  });
  it("200 金游戏机、共享电、矿石机、盲盒的扣费与过期校验", () => {
    const s = play();
    const d = s.dorms[0];
    box(s, 0);
    expect(s.players[0].coins).toBe(190);
    expect(() => box(s, 0)).toThrow(/已开启/);
    expect(() => box(s, 1)).toThrow(/闪电/);
    expect(s.players[0].coins).toBe(190);
    applyAction(s, "b", { type: "build", kind: "console", x: 30, y: 19 });
    expect(s.players[1].coins).toBe(0);
    run(s, 5);
    const gold = s.players[0].coins!, bolt = d.lightning;
    expect(bolt).toBeGreaterThanOrEqual(5);
    box(s, 1);
    expect(s.players[0].coins).toBe(gold - 40);
    expect(d.lightning).toBe(bolt - 5);
    run(s, 20);
    const prior = d.lightning;
    applyAction(s, "a", { type: "build", kind: "mine", x: 34, y: 18 });
    expect(d.lightning).toBe(prior - 20);
    const balance = s.players[0].coins!;
    tick(s);
    expect(s.players[0].coins! - balance).toBe(6 + s.duo!.night!.gear.ore);
  });
  it("四盒补货计时按席位独立，无尽全改造后不会重复叠永久倍率", () => {
    const s = play();
    const n = s.duo!.night!;
    s.players[0].coins = s.dorms[0].lightning = 3000;
    for (let round = 0; round < 5; round++) {
      for (let j = 0; j < 4; j++) box(s, 4 * round + j);
      expect(() => box(s, n.seats[0].boxes)).toThrow(/补货/);
      if (!round) applyAction(s, "b", { type: "night-box", expected: 0 });
      expect(n.seats[0].nextBoxAt).toBe(s.elapsed + 20);
      s.elapsed += 20;
    }
    expect(new Set(n.mods).size).toBe(4);
    expect(n.mods).toHaveLength(4);
    expect(n.seats[0].prize).toMatch(/速射/);
  });
  it("多种子覆盖高低装备、特殊、随机物、全部改造和进化分支", () => {
    const prizes = new Set<string>(), mods = new Set<string>(), mirrors = new Set<number>();
    for (let i = 1; i <= 160; i++) {
      const s = play("loft", i);
      const n = s.duo!.night!;
      s.players[0].coins = s.dorms[0].lightning = 1000;
      for (let j = 0; j < 4; j++) {
        box(s, j);
        prizes.add(n.seats[0].prize!);
      }
      mods.add(n.mods[0]);
      expect(n.mirror).toBe(1);
      applyAction(s, "b", { type: "evolve-mirror" });
      mirrors.add(n.mirror);
      expect(() => applyAction(s, "a", { type: "evolve-mirror" })).toThrow(/一次/);
    }
    for (const name of ["高级矿石", "初级矿石", "高级雪糕", "初级雪糕", "高级游戏机", "初级游戏机", "特殊", "金猪", "辣椒", "护符"])
      expect([...prizes].some(text => text.includes(name))).toBe(true);
    expect(mods.size).toBe(4);
    expect(mirrors).toEqual(new Set([2, 3]));
  });
});

describe("P6 · 战斗", () => {
  it("AI 不打满血怪、不打首领、不花玩家金币，补刀给两人赏金，之后照常建造升级", () => {
    const s = play();
    s.wave = 2;
    spawnDuoWave(s, "brute");
    const [boss, imp] = s.ghosts;
    s.elapsed = 12;
    boss.hp -= 10;
    fightDuo(s);
    expect(boss.hp).toBe(boss.maxHp - 10);
    expect(imp.hp).toBe(imp.maxHp);
    imp.hp = 3;
    s.elapsed += 6;
    fightDuo(s);
    expect(s.ghosts).toEqual([boss]);
    expect(s.duo!.night!.helperDamage).toBe(3);
    expect(s.players.map(p => p.coins)).toEqual([216, 216]);
    expect(s.duo!.team.stats.map(t => t.damage)).toEqual([0, 0]);
    applyAction(s, "a", { type: "build", kind: "turret", x: 31, y: 16 });
    applyAction(s, "b", { type: "upgrade-building", x: 31, y: 16, expectedLevel: 1 });
    s.elapsed += 6;
    s.dorms[0].doorHp = 500;
    fightDuo(s);
    expect(s.dorms[0].doorHp).toBe(512);
    expect(s.dorms[0].buildings[0].level).toBe(2);
  });
  it("追踪、副炮、增伤、速射能从后排打到走廊远端", () => {
    const s = play();
    s.elapsed = 9;
    spawnDuoWave(s, "brute");
    applyAction(s, "a", { type: "build", kind: "turret", x: 29, y: 19 });
    s.duo!.night!.mods = ["chase", "side", "power", "speed"];
    fightDuo(s);
    expect(s.ghosts[0].hp).toBe(180 - 36);
  });
  it("照妖镜五次按最大血量灼烧并产金，冷却共享且不能跨存档重置", () => {
    const s = play();
    s.wave = 8;
    s.elapsed = s.duo!.waveStartedAt = 315;
    spawnDuoWave(s, "brute");
    s.duo!.night!.mirror = 1;
    applyAction(s, "a", { type: "mirror" });
    const t = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    expect(() => applyAction(t, "b", { type: "mirror" })).toThrow(/冷却/);
    run(t, 6);
    expect(t.ghosts[0].hp).toBe(52000 - 5 * (1560 + 6));
    expect(t.players[0].coins).toBe(200 + 12 + 15);
    expect(t.duo!.night!.readyAt).toBe(350);
  });
  it("完全挂机会输，AI 不能通关", () => {
    const s = play();
    run(s, DUO_DAWN);
    expect(s.endReason).toBe("bed-destroyed");
    expect(s.duo!.night!.helperDamage).toBe(0);
  });
  it.each([1, 4, 7, 12])("种子 %i 无注资整局，造机器、开盒、放镜、八波结算", seed => {
    const s = play("loft", seed);
    const d = s.dorms[0], n = s.duo!.night!;
    const act = (id: string, action: ClientAction) => applyAction(s, id, action);
    act("a", { type: "upgrade-bed", expectedLevel: 1 });
    act("b", { type: "build", kind: "turret", x: 31, y: 16 });
    act("b", { type: "build", kind: "generator", x: 29, y: 19 });
    const build = (kind: "laser" | "repair" | "console", x: number, y: number): ClientAction => ({ type: "build", kind, x, y });
    const max = (x: number, y: number): ClientAction[] => [1, 2, 3, 4].map(expectedLevel => ({ type: "upgrade-building", x, y, expectedLevel }));
    const queues: ClientAction[][] = [
      [build("console", 35, 19), ...[2, 3, 4].map(expectedLevel => ({ type: "upgrade-bed" as const, expectedLevel })),
        ...[0, 1, 2, 3].map(expected => ({ type: "night-box" as const, expected })),
        build("laser", 33, 16), ...max(33, 16), build("laser", 34, 16), ...max(34, 16)],
      [...max(31, 16), build("repair", 30, 18), ...max(30, 18), build("laser", 30, 16), ...max(30, 16)],
    ];
    for (let i = 0; i < DUO_DAWN && s.status === "playing"; i++) {
      for (const [j, queue] of queues.entries()) {
        if (d.doorHp > 0 && d.doorHp < d.doorMaxHp * 0.6 && s.players[j].coins! >= doorUpgradeCost(d.doorLevel)) {
          act(s.players[j].id, { type: "upgrade-door", expectedLevel: d.doorLevel });
          continue;
        }
        if (!queue.length) continue;
        try { act(s.players[j].id, queue[0]); queue.shift(); }
        catch (err) { expect(String(err)).toMatch(/金币不足|闪电不足/); }
      }
      if (n.mirror && n.readyAt <= s.elapsed && s.ghosts.some(g => g.mode === "attack")) act("a", { type: "mirror" });
      tick(s);
    }
    expect(s.wave).toBe(8);
    expect(n.seats[0].boxes).toBe(4);
    expect(n.readyAt).toBeGreaterThan(0);
    expect(s.endReason).toMatch(/boss-defeated|dawn/);
  });
});
