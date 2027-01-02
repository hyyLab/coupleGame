import { room } from "./run-sim";
import { describe, expect, it } from "vitest";
import { DUO_DAWN, supplySpace, upgradePrice, duoIncome, boltRate, duoFloor, roomPlan, duoDoorCost, duoUpgradeCost } from "../src/game/duo";
import type { ClientAction, MatchState, NightRoom } from "../src/game/types";
import { applyAction, autoAssignDorm, createMatch, normalizeMatchState, releaseSeats, setSeed, syncMovement, tick } from "../worker/game";
import { fightDuo, spawnDuoWave } from "../worker/game/duo-combat";

function hall(seed = 1, blind = false) {
  const s = createMatch("AB12", "duo");
  setSeed(s, seed);
  s.players = ["a", "b"].map(id => ({ id, name: id, connected: true, alive: true, ready: true }));
  applyAction(s, "a", { type: "start", night: true, blind });
  return s;
}
function enter(s: MatchState, room: NightRoom = "loft", now = 0) {
  applyAction(s, "a", { type: "check-in", room, side: 0 }, now);
  for (let i = 1; i <= 25 && s.pickLeft; i++) syncMovement(s, now + 200 * i);
  expect(s.pickLeft).toBe(0);
}
function play(room: NightRoom = "loft", seed = 1) {
  const s = hall(seed);
  enter(s, room);
  return s;
}
const run = (s: MatchState, seconds: number) => {
  for (let i = 0; i < seconds; i++) tick(s);
};
const box = (s: MatchState, expected: number) => applyAction(s, "a", { type: "night-box", expected });

describe("P7 · 走廊与同住", () => {
  it("旧开局指令缺少 blind 时保留实物与预生成的房型", () => {
    const s = createMatch("AB12", "duo");
    s.players = ["a", "b"].map(id => ({ id, name: id, connected: true, alive: true, ready: true }));
    applyAction(s, "a", { type: "start", night: true });
    expect(s.duo!.night!.blind).toBeUndefined();
    expect(s.duo!.night!.widths).toMatchObject({ nook: expect.any(Number), loft: expect.any(Number) });
    expect(s.groundLoot.filter(l => l.equipment)).toHaveLength(8);
  });

  it("先发意图后到达，同拍按实际到达时刻抢一件，不能重复捡或越界", () => {
    const s = hall();
    const loot = s.groundLoot[6]; // (33,12)，二号席更近
    const grab = { type: "pickup-loot", lootId: loot.id } as const;
    for (const id of ["a", "b"]) applyAction(s, id, grab, 100);
    expect(s.players.map(p => p.y)).toEqual([14.5, 14.5]);
    syncMovement(s, 300);
    expect(s.players[1].y).toBeCloseTo(13.7);
    expect(loot.claimedBy).toBeUndefined();
    syncMovement(s, 900);
    expect(loot.claimedBy).toBe("b");
    expect(s.duo!.night!.seats.map(t => t.pickups)).toEqual([0, 1]);
    expect(() => applyAction(s, "a", grab)).toThrow(/捡走/);
    expect(() => applyAction(s, "b", grab)).toThrow(/一件/);
    for (const x of [0, 31.1, Infinity]) expect(() => applyAction(s, "a", { type: "move-to", x, y: 10 })).toThrow();
    expect(s.players.map(p => p.coins)).toEqual([160, 160]);
    expect(s.dorms[0].lightning).toBe(0);
  });
  it("可改目的地，一人选房后全队经门槛入房，保留正在取的物品", () => {
    const s = hall();
    applyAction(s, "a", { type: "move-to", x: 28, y: 14 }, 0);
    syncMovement(s, 250);
    expect(s.players[0].x).toBeCloseTo(30.5);
    for (const [id, kind] of [["a", "turret"], ["b", "mine"]]) {
      applyAction(s, id, { type: "pickup-loot", lootId: s.groundLoot.find(l => l.equipment === kind)!.id }, 250);
    }
    applyAction(s, "b", { type: "check-in", room: "nook", side: 0 }, 300);
    expect(() => applyAction(s, "a", { type: "check-in", room: "loft", side: 1 })).toThrow(/一起入住/);
    expect(() => applyAction(s, "a", { type: "upgrade-bed", expectedLevel: 1 })).toThrow();
    expect(s.players.every(p => !p.inBed)).toBe(true);
    for (let i = 1; i <= 25 && s.pickLeft; i++) syncMovement(s, 300 + i * 200);
    expect(s.players.map(p => p.x)).toEqual([32.5, 33.5]);
    expect(s.players.every(p => p.inBed && !p.moveTarget)).toBe(true);
    expect(s.dorms[0].doorMaxHp).toBe(1250);
    expect(s.dorms[0].buildings).toMatchObject([
      { kind: "turret", builtBy: 0, x: 31, y: 16 }, { kind: "mine", builtBy: 1, y: 19 },
    ]);
    expect(s.groundLoot).toEqual([]);
    expect(s.interLeft).toBe(8);
    tick(s);
    expect(s.players.map(p => p.coins)).toEqual([166, 166]);
  });
  it("准备期换人继承手中游戏机，休眠恢复和超时进大房不挤占战斗时钟", () => {
    const s = hall();
    applyAction(s, "a", { type: "pickup-loot", lootId: s.groundLoot.find(l => l.equipment === "console")!.id });
    syncMovement(s, 2000);
    releaseSeats(s, new Set(["a"]), "leave");
    const c = { id: "c", name: "c", alive: true, ready: true, connected: true };
    s.players.push(c);
    autoAssignDorm(s, c);
    expect(() => applyAction(s, "c", { type: "pickup-loot", lootId: s.groundLoot[0].id })).toThrow(/一件/);
    for (let i = 1; i <= 20; i++) tick(s, i * 1000);
    const t = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    expect(t.duo!.night!.room).toBe("loft");
    for (let i = 1; i <= 20 && t.pickLeft; i++) syncMovement(t, 20000 + i * 200);
    expect(t.elapsed).toBe(0);
    expect(t.players.every(p => p.inBed)).toBe(true);
    expect(t.players.find(p => p.id === "c")!.coins).toBe(160);
    expect(t.dorms[0].buildings).toMatchObject([{ kind: "console", builtBy: 0 }]);
    run(t, 8);
    expect(t.dorms[0].lightning).toBe(8);
    expect(t.ghosts).toHaveLength(1);
  });
  it("每种实物两件，房型按种子复现，至少一间大房，双雪糕升为高级", () => {
    const sizes = new Set<number>();
    for (let i = 1; i <= 64; i++) {
      const s = hall(i), n = s.duo!.night!;
      expect(n.widths).toEqual(hall(i).duo!.night!.widths);
      expect(s.groundLoot.map(l => l.equipment).sort().join()).toBe("console,console,ice,ice,mine,mine,turret,turret");
      for (const k of ["nook", "loft"] as const) sizes.add(roomPlan(n, k).cells.length);
      expect(roomPlan(n, "loft").cells.length).toBeGreaterThanOrEqual(28);
      s.groundLoot.filter(l => l.equipment === "ice").forEach((l, j) =>
        applyAction(s, j ? "b" : "a", { type: "pickup-loot", lootId: l.id }));
      enter(s);
      expect(n.gear.ice).toBe(22);
      expect(s.dorms[0].buildings).toHaveLength(0);
    }
    expect(sizes).toEqual(new Set([12, 20, 28, 36]));
  });
  it("不选床也能空手入房，掉线搭档自动同住且晚到的选房不能二次发放", () => {
    const s = hall();
    s.players[0].connected = false;
    applyAction(s, "b", { type: "check-in", room: "nook" }, 1000);
    for (let i = 1; i <= 15; i++) syncMovement(s, 1000 + 200 * i);
    expect(s.players.every(p => p.inBed)).toBe(true);
    expect(s.dorms[0].buildings).toHaveLength(0);
    expect(() => applyAction(s, "b", { type: "check-in", room: "loft" })).toThrow();
    expect(s.dorms[0].doorMaxHp).toBe(1250);
    expect(s.duo!.night!.room).toBe("nook");
  });
  it("P6 已开局的走廊从存档继续，仍能分别选床、领取资源", () => {
    const s = hall();
    delete s.duo!.night!.widths;
    s.groundLoot = ["a", "b"].map((id, x) => ({ id, x, y: 9, kind: "coins", quality: "common", amount: 50 }));
    const t = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    for (const [i, id] of ["a", "b"].entries()) {
      applyAction(t, id, { type: "pickup-loot", lootId: id });
      applyAction(t, id, { type: "check-in", room: "loft", side: i ? 0 : 1 });
    }
    expect(t.players.map(p => p.coins)).toEqual([210, 210]);
    expect(t.players.map(p => p.x)).toEqual([33.5, 32.5]);
    expect(duoFloor(t.duo)).toHaveLength(20);
  });
  it.each(["loft", "nook"] as const)("%s 地板、容量、移动归属、位置过期与占用", room => {
    const s = play(room);
    const cells = duoFloor(s.duo);
    const d = s.dorms[0];
    const { width, limit } = roomPlan(s.duo!.night!);
    expect(cells).toHaveLength(width * 8 - 4);
    const build = { type: "build", kind: "turret", x: 32, y: 16 } as const;
    for (const x of [32, 31.5, 31 - width])
      expect(() => applyAction(s, "a", { ...build, x })).toThrow(/合法/);
    applyAction(s, "a", { ...build, ...cells[0] });
    const move = { type: "relocate", id: d.buildings[0].id, fromX: 31, fromY: 16, ...cells.at(-1)! } as const;
    expect(() => applyAction(s, "b", move)).toThrow(/自己/);
    applyAction(s, "a", move);
    expect(() => applyAction(s, "a", { ...move, ...cells[1] })).toThrow();
    expect(() => applyAction(s, "b", { ...build, ...cells.at(-1)! })).toThrow(/已有/);
    s.players[0].coins = 9999;
    for (const cell of cells.slice(0, limit - 1)) applyAction(s, "a", { ...build, ...cell });
    expect(() => applyAction(s, "a", {
      type: "upgrade-building", ...cells[0], expectedLevel: 1, expectedId: move.id,
    })).toThrow(/搬迁/);
    expect(new Set(d.buildings.map(b => b.id)).size).toBe(limit);
    expect(() => applyAction(s, "a", { ...build, ...cells.at(-2)! })).toThrow(/已满/);
  });
  it("200 金游戏机、共享电、矿石机、盲盒的扣费与过期校验", () => {
    const s = play();
    const d = s.dorms[0];
    box(s, 0);
    expect(s.players[0].coins).toBe(150);
    expect(() => box(s, 0)).toThrow(/已开启/);
    expect(() => box(s, 1)).toThrow(/闪电/);
    expect(s.players[0].coins).toBe(150);
    run(s, 20);
    const wallet = s.players[1].coins!;
    applyAction(s, "b", { type: "build", kind: "console", x: 30, y: 19 });
    expect(s.players[1].coins).toBe(wallet - 200);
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

describe("P7 · 经济和战斗", () => {
  it("高阶报价等于实扣，前三次修门价格保留，旧模式不涨价", () => {
    const s = play();
    const balance = () => s.players[0].coins!;
    s.players[0].coins = 10000;
    applyAction(s, "a", { type: "build", kind: "generator", x: 31, y: 16 });
    for (const [i, cost] of [120, 240, 480, 840].entries()) {
      const before = balance();
      expect(duoUpgradeCost("generator", i + 1, s.duo)).toBe(cost);
      applyAction(s, "a", { type: "upgrade-building", x: 31, y: 16, expectedLevel: i + 1 });
      expect(before - balance()).toBe(cost);
    }
    for (const [i, cost] of [150, 300, 450, 630, 870, 1170].entries()) {
      const before = balance();
      expect(duoDoorCost(i + 1, s.duo)).toBe(cost);
      applyAction(s, "a", { type: "upgrade-door", expectedLevel: i + 1 });
      expect(before - balance()).toBe(cost);
    }
    delete s.duo!.night!.widths;
    expect(duoDoorCost(6, s.duo)).toBe(900);
    expect(duoUpgradeCost("generator", 4, s.duo)).toBe(480);
  });
  it("两对 AI 各自建造，分担早期小鬼、独立记账，第四波退场", () => {
    const s = play();
    const d = s.dorms[0], rooms = s.duo!.night!.neighbors!;
    run(s, 18);
    expect(rooms.map(r => r.towers)).toEqual([1, 1]);
    expect(rooms[0].blocked).toBeGreaterThan(0);
    expect(rooms[0].damage).toBeGreaterThan(0);
    expect(s.duo!.team.stats.map(t => t.damage)).toEqual([0, 0]);
    expect(d.buildings).toHaveLength(0);
    expect(s.players.map(p => p.coins)).toEqual([196, 196]);
    run(s, 18);
    expect(rooms[0].hp).toBe(0);
    expect(rooms[1].blocked).toBeGreaterThan(0);
    expect(rooms.every(r => r.towers <= 2)).toBe(true);
    s.wave = 4;
    spawnDuoWave(s, "brute");
    s.ghosts = [s.ghosts[1]];
    s.ghosts[0].y = 14;
    const before = d.doorHp;
    fightDuo(s);
    expect(d.doorHp).toBeLessThan(before);
  });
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
    expect(s.players.map(p => p.coins)).toEqual([176, 176]);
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
  it("绯枝铃五次按最大血量灼烧并产金，冷却共享且不能跨存档重置", () => {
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
    expect(t.players[0].coins).toBe(160 + 12 + 15);
    expect(t.duo!.night!.readyAt).toBe(350);
  });
  it("完全挂机会输，AI 不能通关", () => {
    const s = play();
    run(s, DUO_DAWN);
    expect(s.endReason).toBe("bed-destroyed");
    expect(s.duo!.night!.neighbors!.every(r => r.hp === 0)).toBe(true);
  });
  it.each([1, 4, 7, 12])("种子 %i 无注资整局，造机器、开盒、放镜、八波结算", seed => {
    const s = hall(seed);
    applyAction(s, "b", { type: "pickup-loot", lootId: s.groundLoot.find(l => l.equipment === "turret")!.id });
    // 一号席捡游戏机，二号席捡炮塔。
    applyAction(s, "a", { type: "pickup-loot", lootId: s.groundLoot.find(l => l.equipment === "console")!.id });
    enter(s);
    const d = s.dorms[0], n = s.duo!.night!;
    const act = (id: string, action: ClientAction) => applyAction(s, id, action);
    act("a", { type: "upgrade-bed", expectedLevel: 1 });
    const gun = d.buildings.find(b => b.kind === "turret")!;
    act("b", { type: "relocate", id: gun.id, fromX: gun.x, fromY: gun.y, x: 31, y: 16 });
    act("b", { type: "build", kind: "generator", x: 29, y: 19 });
    const build = (kind: "laser" | "repair" | "console", x: number, y: number): ClientAction => ({ type: "build", kind, x, y });
    const max = (x: number, y: number): ClientAction[] => [1, 2, 3, 4].map(expectedLevel => ({ type: "upgrade-building", x, y, expectedLevel }));
    const queues: ClientAction[][] = [
      [...[2, 3, 4].map(expectedLevel => ({ type: "upgrade-bed" as const, expectedLevel })),
        ...[0, 1, 2, 3].map(expected => ({ type: "night-box" as const, expected })),
        build("laser", 33, 16), ...max(33, 16), build("laser", 34, 16), ...max(34, 16)],
      [...max(31, 16), build("repair", 30, 18), ...max(30, 18), build("laser", 30, 16), ...max(30, 16)],
    ];
    for (let i = 0; i < DUO_DAWN && s.status === "playing"; i++) {
      for (const [j, queue] of queues.entries()) {
        if (d.doorHp > 0 && d.doorHp < d.doorMaxHp * 0.6 && s.players[j].coins! >= duoDoorCost(d.doorLevel, s.duo)) {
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

describe("P8 · 盲盒与双币", () => {
  function start(seed = 1, gate: NightRoom = "nook") {
    const s = hall(seed, true);
    enter(s, gate);
    return s;
  }

  it("超时才抽房，过门前重建不会重抽或消耗发育时间", () => {
    const s = hall(1, true);
    for (let i = 1; i < 20; i++) tick(s, i * 1000);
    expect(s.duo!.night!.widths).toEqual({});
    expect(s.pickLeft).toBe(1);
    tick(s, 20000);
    const n = s.duo!.night!;
    expect(n.gate).toBe("loft");
    expect(Object.keys(n.widths!)).toEqual([n.room]);
    const t = normalizeMatchState(structuredClone(s))!;
    for (let i = 1; i <= 20 && t.pickLeft; i++) syncMovement(t, 20000 + i * 200);
    expect(t.duo!.night).toMatchObject({ blind: true, room: n.room, gate: n.gate, widths: n.widths });
    expect(t.rngState).toBe(s.rngState);
    expect([t.pickLeft, t.elapsed, t.interLeft]).toEqual([0, 0, 8]);
    expect(t.players.every(p => p.inBed && p.coins === 160)).toBe(true);
    expect(t.dorms[0].buildings).toHaveLength(0);
  });

  it.each([[10, 12], [4, 20], [7, 28], [2, 36]])("种子 %i，%i 格房从走廊到八波结算，全程只用正常收入", (seed, cells) => {
    const s = hall(seed, true);
    for (const [i, p] of s.players.entries()) {
      applyAction(s, p.id, { type: "pickup-loot", lootId: s.groundLoot[i ? 3 : 0].id }, 0);
    }
    syncMovement(s, 2000);
    enter(s, "loft", 2000);
    const n = s.duo!.night!, d = s.dorms[0];
    expect(n.seats.map(t => t.pickups)).toEqual([1, 1]);
    expect(duoFloor(s.duo)).toHaveLength(cells);
    // 根据实际带入的装备补齐供电和火力，在开盒自动占格之前先安排维修站。
    const gun = d.buildings.find(b => b.kind === "turret");
    const economy: ClientAction[] = [{ type: "upgrade-bed", expectedLevel: 1 }];
    const defense: ClientAction[] = [];
    if (!d.buildings.some(b => b.kind === "console")) economy.push({ type: "build", kind: "console", x: 30, y: 17 });
    if (!gun) defense.push({ type: "build", kind: "turret", x: 30, y: 16 });
    defense.push({ type: "build", kind: "repair", x: 34, y: 16 });
    for (let level = 1; level <= 4; level++) {
      if (level >= (gun?.level ?? 1)) defense.push({ type: "upgrade-building", x: gun?.x ?? 30, y: 16, expectedLevel: level });
      defense.push({ type: "upgrade-building", x: 34, y: 16, expectedLevel: level });
      if (level > 1) economy.push({ type: "upgrade-bed", expectedLevel: level });
      economy.push({ type: "night-box", expected: level - 1 });
    }
    for (let i = 0; i < DUO_DAWN && s.status === "playing"; i++) {
      for (const [j, queue] of [economy, defense].entries()) {
        const p = s.players[j];
        const { cost, bolt } = upgradePrice("door", d.doorLevel, s.duo);
        if (d.doorHp > 0 && d.doorHp < d.doorMaxHp * .6 && p.coins! >= cost && d.lightning >= bolt) {
          applyAction(s, p.id, { type: "upgrade-door", expectedLevel: d.doorLevel });
        } else if (queue.length) {
          try { applyAction(s, p.id, queue[0]); queue.shift(); }
          catch (error) { expect(String(error)).toMatch(/金币不足|闪电不足/); }
        }
      }
      if (n.mirror && n.readyAt <= s.elapsed && s.ghosts.some(g => g.mode === "attack" && g.hp > 0)) {
        applyAction(s, "a", { type: "mirror" });
      }
      tick(s);
    }
    expect(s.wave).toBe(8);
    expect(s.endReason).toMatch(/boss-defeated|dawn/);
    expect([economy, defense]).toEqual([[], []]);
    expect(n.seats[0].boxes).toBe(4);
    expect(n.readyAt).toBeGreaterThan(0);
  });

  it("走到才抽，争抢只发一次，离线恢复后高级实物等级和雪糕减速正确", () => {
    const pool = new Set<string>();
    for (let seed = 1; seed <= 160; seed++) {
      const s = hall(seed, true);
      const loot = s.groundLoot[6];
      expect(s.groundLoot).toHaveLength(8);
      expect(s.groundLoot.every(l => !l.equipment && l.quality === "common")).toBe(true);
      const before = s.rngState;
      for (const id of ["a", "b"]) applyAction(s, id, { type: "pickup-loot", lootId: loot.id }, 0);
      syncMovement(s, 400);
      expect(s.rngState).toBe(before);
      syncMovement(s, 1000);
      const [a, b] = s.duo!.night!.seats;
      expect([a.pickups, b.pickups, loot.claimedBy]).toEqual([0, 1, "b"]);
      const level = b.advanced ? 2 : 1;
      pool.add(b.carrying + "-" + level);
      const t = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
      enter(t, "loft", 1000);
      expect(t.duo!.night!.seats[1].advanced).toBeUndefined();
      if (b.carrying === "ice") {
        expect(t.duo!.night!.gear.ice).toBe(level === 2 ? 22 : 10);
        expect(t.dorms[0].buildings).toHaveLength(0);
      } else {
        expect(t.dorms[0].buildings).toMatchObject([{ kind: b.carrying, level, builtBy: 1, y: b.carrying === "turret" ? 16 : 19 }]);
      }
    }
    expect(pool.size).toBe(8);
  });

  it.each(["loft", "nook"] as const)("门 %s 可抽到所有大小，过门与房型独立，实际门血、收入符合公布值", gate => {
    const sizes = new Set<number>();
    for (let seed = 1; seed <= 64; seed++) {
      const s = hall(seed, true), n = s.duo!.night!;
      expect(n.widths).toEqual({});
      expect(n.room).toBeUndefined();
      applyAction(s, "a", { type: "check-in", room: gate }, 0);
      expect(s.players[1].moveTarget?.x).toBe(gate === "loft" ? 34 : 30);
      expect(() => applyAction(s, "b", { type: "check-in", room: "loft" })).toThrow(/入住/);
      for (let i = 1; i <= 25 && s.pickLeft; i++) syncMovement(s, i * 200);
      const { width, income, limit } = roomPlan(n);
      sizes.add(width);
      expect(n.room).toBe(width > 3 ? "loft" : "nook");
      expect(duoFloor(s.duo)).toHaveLength(width * 8 - 4);
      expect(limit).toBe([9, 12, 16, 20][width - 2]);
      expect(s.dorms[0].doorMaxHp).toBe([1300, 1200, 1100, 1000][width - 2]);
      expect(income).toBe([2, 1, 0, 0][width - 2]);
      tick(s);
      expect(s.players.map(p => p.coins)).toEqual([162 + income, 162 + income]);
    }
    expect(sizes).toEqual(new Set([2, 3, 4, 5]));
  });

  it("每盒只落一座炮塔或矿，第三盒保底奇物、第四盒改造，满房与过期不扣款或重抽", () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 64; seed++) {
      const s = start(seed), d = s.dorms[0], n = s.duo!.night!;
      s.players[0].coins = d.lightning = 3000;
      for (let i = 0; i < 4; i++) {
        box(s, i);
        const b = d.buildings[i];
        expect(b.builtBy).toBe(0);
        expect(b.level).toBe(1);
        expect(duoFloor(s.duo)).toContainEqual({ x: b.x, y: b.y });
        if (!i) expect(b.y).toBe(b.kind === "mine" ? 19 : 16);
        kinds.add(b.kind);
        expect(() => box(s, i)).toThrow(/开启/);
        if (i === 2) expect(n.mirror).toBe(1);
      }
      expect([s.players[0].coins, d.lightning, n.mods.length]).toEqual([2710, 2975, 1]);
      expect(() => box(s, 4)).toThrow(/补货/);
      applyAction(s, "b", { type: "night-box", expected: 0 });
      s.players[0].coins = d.lightning = 20000;
      const limit = roomPlan(n).limit;
      for (let j = 4; j < limit - 1; j++) {
        if (j % 4 === 0) s.elapsed += 20;
        box(s, j);
      }
      expect(new Set(d.buildings.map(b => [b.x,b.y].join())).size).toBe(limit);
      const before = structuredClone(s);
      expect(() => applyAction(s, "b", { type: "night-box", expected: 1 })).toThrow(/已满/);
      expect(s).toEqual(before);
    }
    expect(kinds).toEqual(new Set(["mine", "turret"]));
  });

  it.each(["bed","door","turret","repair","laser","frost","generator","mine","console"] as const)(
    "%s 升级报价等于实扣，任一货币不足都不改状态", kind => {
      const s = start(), d = s.dorms[0], p = s.players[0];
      p.coins = d.lightning = 1000;
      const at = { x: 31, y: 16 };
      if (kind !== "bed" && kind !== "door") applyAction(s, "b", { type: "upgrade-bed", expectedLevel: 1 });
      if (kind !== "bed" && kind !== "door") applyAction(s, "a", { type: "build", kind, ...at });
      for (let level = 1; level <= (kind === "door" ? 6 : 4); level++) {
        const { cost, bolt } = upgradePrice(kind, level, s.duo);
        expect(bolt).toBe(kind === "mine" ? [12, 24, 48, 84][level - 1] : kind === "console" ? 0 : [0,0,8,16,24,32][level - 1]);
        expect(cost === 0).toBe(kind === "mine");
        const action: ClientAction = kind === "bed" ? { type: "upgrade-bed", expectedLevel: level }
          : kind === "door" ? { type: "upgrade-door", expectedLevel: level }
          : { type: "upgrade-building", expectedLevel: level, ...at, expectedId: d.buildings[0].id };
        for (const [gold, power] of [[cost - 1, bolt], [cost, bolt - 1]]) {
          if (gold < 0 || power < 0) continue;
          p.coins = gold;
          d.lightning = power;
          const before = structuredClone(s);
          expect(() => applyAction(s, "a", action)).toThrow(/不足/);
          expect(s).toEqual(before);
        }
        p.coins = cost;
        d.lightning = bolt;
        applyAction(s, "a", action);
        expect([p.coins, d.lightning]).toEqual([0,0]);
        if (kind === "mine") expect(duoIncome(d,s.duo)).toBe(4 + roomPlan(s.duo!.night!).income + [9,15,22,30][level - 1]);
        if (kind === "console") expect(boltRate(d,s.duo)).toBe([2,4,6,9][level - 1]);
      }
    });
});

describe("P10 · 宿舍", () => {
  function modern(seed = 1) {
    const s = createMatch("AB12", "duo");
    setSeed(s, seed);
    s.players = ["a","b"].map(id => ({ id, name:id, connected:true, alive:true, ready:true }));
    applyAction(s, "a", { type:"start", night:true, blind:true, p9:true, p9b:true, p10:true });
    enter(s);
    s.players[0].coins = s.dorms[0].lightning = 20000;
    return s;
  }
  it("门价不变、按级加耐久、回满只记实际维修，破门与旧指令不扣费", () => {
    const s = modern(), d = s.dorms[0], p = s.players[0];
    for (const [i, gain] of [350,400,450,500,500,500].entries()) {
      const price = upgradePrice("door", i+1, s.duo), max = d.doorMaxHp;
      const gold = p.coins!, bolt = d.lightning;
      d.doorHp -= 111;
      const a = { type:"upgrade-door", expectedLevel:i+1 } as const;
      applyAction(s,"a",a);
      expect(() => applyAction(s,"b",a)).toThrow(/等级/);
      expect([d.doorHp, d.doorMaxHp]).toEqual([max+gain,max+gain]);
      expect([gold-p.coins!, bolt-d.lightning]).toEqual([price.cost,price.bolt]);
      expect(s.duo!.team.stats[0].repair).toBe(111*(i+1));
    }
    d.doorHp = 0;
    const before = structuredClone(s);
    expect(() => applyAction(s,"a",{type:"upgrade-door", expectedLevel:7})).toThrow(/撞破/);
    expect(s).toEqual(before);
    const old = play(), oldMax = old.dorms[0].doorMaxHp;
    applyAction(old,"a",{type:"upgrade-door",expectedLevel:1});
    expect(old.dorms[0].doorMaxHp).toBe(oldMax + 200);
  });
  it("所有四种房间都能用光地板，最后一格开盒，满房不重抽", () => {
    const sizes = new Set<number>();
    for (let seed = 1; seed <= 64 && sizes.size < 4; seed++) {
      const s = modern(seed), d = s.dorms[0], n = s.duo!.night!;
      const { cells, limit } = roomPlan(n);
      sizes.add(limit);
      expect(limit).toBe(cells.length);
      for (const pos of cells.slice(0,-1)) applyAction(s,"a",{type:"build",kind:"mine",...pos});
      box(s,0);
      expect(d.buildings.at(-1)).toMatchObject(cells.at(-1)!);
      const before = structuredClone(s);
      expect(() => box(s,1)).toThrow(/已满/);
      expect(() => applyAction(s,"a",{type:"build",kind:"mine",...cells[0]})).toThrow(/已有/);
      expect(s).toEqual(before);
    }
    expect(sizes).toEqual(new Set([12,20,28,36]));
  });
  it("每人首盒及第三盒另得不重复的奇物，集齐换电，旧保底和改造仍发放", () => {
    const first = new Set<string>();
    for (let seed = 1; seed <= 48; seed++) {
      const s = modern(seed), n = s.duo!.night!, kit = n.explore!.p10!;
      box(s,0);
      first.add(Object.keys(kit.levels).find(key => kit.levels[key as keyof typeof kit.levels])!);
      box(s,1);
      expect(Object.values(kit.levels).filter(Boolean)).toHaveLength(1);
      box(s,2);
      box(s,3);
      expect(n.mirror).toBe(1);
      expect(n.mods).toHaveLength(1);
      applyAction(s,"b",{type:"night-box",expected:0});
      expect(Object.values(kit.levels)).toEqual([1,1,1]);
      s.elapsed += 20;
      const power = s.dorms[0].lightning;
      box(s,4);
      expect(s.dorms[0].lightning).toBe(power+5);
    }
    expect(first.size).toBe(3);
  });
  it("组件升级校验所有权、等级与余额，双端抢升只消费一次，效果参与实战", () => {
    const s = modern(), kit = s.duo!.night!.explore!.p10!, d = s.dorms[0];
    const a = {type:"upgrade-relic",relic:"lens",expectedLevel:1} as const;
    expect(() => applyAction(s,"a",a)).toThrow();
    kit.levels = {lens:1,needle:2,coil:3};
    expect(() => applyAction(s,"b",a)).toThrow(/组件/);
    kit.parts = 4;
    applyAction(s,"b",a);
    expect(() => applyAction(s,"a",a)).toThrow();
    expect(() => applyAction(s,"b",{...a,relic:"constructor" as "lens"})).toThrow();
    applyAction(s,"a",{...a,expectedLevel:2});
    expect(() => applyAction(s,"a",{...a,expectedLevel:3})).toThrow();
    expect([kit.parts,kit.levels.lens]).toEqual([1,3]);
    const power = d.lightning;
    d.doorHp -= 40;
    run(s,5);
    expect([d.doorMaxHp-d.doorHp,d.lightning-power]).toEqual([20,3]);
    applyAction(s,"a",{type:"build",kind:"turret",x:31,y:16});
    spawnDuoWave(s,"brute");
    s.ghosts[0].y = 14;
    fightDuo(s);
    expect(s.ghosts[0].hp).toBe(180-Math.round(12*1.15));
    d.doorHp = 0;
    tick(s);
    expect(d.doorHp).toBe(0);
  });
  it("矿石机外出照常产金，商人和床收益暂停，倒地无收入", () => {
    const s = modern(), n = s.duo!.night!;
    n.coop!.jobs[1] = "merchant";
    applyAction(s,"a",{type:"build",kind:"mine",x:31,y:16});
    applyAction(s,"a",{type:"upgrade-building",x:31,y:16,expectedLevel:1});
    applyAction(s,"b",{type:"leave-bed"});
    n.coop!.event = {kind:"leak",at:0,until:10,taken:0};
    tick(s);
    expect([s.players[1].coins,s.duo!.team.stats[1].income]).toEqual([169,9]);
    s.players[1].alive = false;
    tick(s);
    expect(s.players[1].coins).toBe(169);
  });
});

describe("实物奇物与四盒终点", () => {
  function prepared(seed = 7) {
    const s = room(seed, false, true, true);
    run(s, 8);
    applyAction(s, "b", { type: "build", kind: "console", x: 30, y: 18 });
    run(s, 29);
    return s;
  }
  it("每席四盒，换波、等待、恢复与补位都不补货", () => {
    const s = prepared();
    for (let i = 0; i < 4; i++) box(s, i);
    const n = s.duo!.night!;
    expect(n.seats[0].nextBoxAt).toBeUndefined();
    expect(supplySpace(n,n.seats[0])).toBe(0);
    expect(() => box(s, 4)).toThrow("已开完");
    run(s, 21);
    expect(s.interLeft).toBe(0);
    const t = normalizeMatchState(structuredClone(s))!;
    expect(() => box(t, 4)).toThrow("已开完");
    releaseSeats(t, new Set(["a"]), "leave");
    const p = { id:"c", name:"c", connected:true, ready:true, alive:true };
    t.players.push(p);
    autoAssignDorm(t, p);
    const before = structuredClone(t);
    expect(() => applyAction(t, "c", { type:"night-box", expected:4 })).toThrow("已开完");
    expect(t).toEqual(before);
    applyAction(t, "b", { type:"night-box", expected:0 });
    expect(t.duo!.night!.seats.map(v=>v.boxes)).toEqual([4,1]);
    expect(Object.keys(t.duo!.night!.fixtures!)).toHaveLength(4);
  });
  it("最小房每件占一个不同的合法格，不能建造、搬入或出售，进化不换格", () => {
    const s = prepared(), d = s.dorms[0], n = s.duo!.night!;
    expect(duoFloor(s.duo)).toHaveLength(12);
    for (let i=0; i<3; i++) box(s,i);
    const fixtures = structuredClone(n.fixtures!);
    expect(Object.keys(fixtures)).toHaveLength(3);
    const slots = Object.values(fixtures);
    const floor = duoFloor(s.duo);
    expect(new Set(slots).size).toBe(3);
    for (const i of slots) {
      const cell = floor[i];
      expect(cell).toBeDefined();
      expect(d.buildings.some(b=>b.x===cell.x && b.y===cell.y)).toBe(false);
      const before = structuredClone(s);
      const b = d.buildings[0];
      expect(()=>applyAction(s,"b",{ type:"build",kind:"turret",...cell })).toThrow("奇物");
      expect(()=>applyAction(s,"b",{ type:"relocate",id:b.id,fromX:b.x,fromY:b.y,...cell })).toThrow("奇物");
      expect(()=>applyAction(s,"b",{ type:"sell",expectedId:b.id,expectedLevel:1,...cell })).toThrow();
      expect(s).toEqual(before);
    }
    applyAction(s,"a",{type:"evolve-mirror"});
    expect(n.fixtures).toEqual(fixtures);
    expect(normalizeMatchState(structuredClone(s))!.duo!.night!.fixtures).toEqual(fixtures);
  });
  it("双方各开四盒，第四次被动转电，场上仅有四件，升级不新增格位",()=>{
    const s=prepared(), d=s.dorms[0], n=s.duo!.night!;
    for(let i=0;i<4;i++) box(s,i);
    const power=d.buildings.find(b=>b.kind==="console")!;
    // 利用正常生产与回收留出第十二格。
    run(s,29);
    applyAction(s,"b",{type:"sell",x:power.x,y:power.y,expectedId:power.id,expectedLevel:power.level});
    for(let i=0;i<4;i++) {
      const bolt=d.lightning;
      applyAction(s,"b",{type:"night-box",expected:i});
      if(i===2) expect(d.lightning).toBe(bolt-8+5);
    }
    expect(d.buildings).toHaveLength(8);
    expect(new Set(Object.values(n.fixtures!)).size).toBe(4);
    expect(n.seats.map(v=>v.boxes)).toEqual([4,4]);
    const kit=n.explore!.p10!, occupied=structuredClone(n.fixtures);
    applyAction(s,"b",{type:"leave-bed",site:3},70000);
    for(let i=1;i<=15;i++) syncMovement(s,70000+i*200);
    const action={type:"upgrade-relic",relic:"lens",expectedLevel:1} as const;
    applyAction(s,"a",action);
    const before=structuredClone(s);
    expect(()=>applyAction(s,"b",action)).toThrow("等级");
    expect(s).toEqual(before);
    expect(n.fixtures).toEqual(occupied);
    expect(kit.levels.lens).toBe(2);
  });
  it.each([0,1,2])("仅剩 %i 格，按实际奖品一次成交，拒绝不改变任何状态", left => {
    const seen = new Set<number>();
    for (let seed=1; seed<=100 && seen.size<2; seed++) {
      const s = room(seed, false, true, true), d = s.dorms[0], n = s.duo!.night!;
      const needed = supplySpace(n,n.seats[0]);
      expect([2,3]).toContain(needed);
      seen.add(needed);
      const floor = duoFloor(s.duo);
      d.buildings = floor.slice(left).map((c,i)=>({ ...c, id:"existing-"+i, builtBy:1, kind:"turret", level:1, hp:1, maxHp:1 }));
      const before = structuredClone(s);
      if (left < needed) {
        expect(()=>box(s,0)).toThrow("空格");
        expect(()=>box(s,0)).toThrow("空格");
        expect(s).toEqual(before);
        d.buildings.splice(0,needed-left);
      }
      box(s,0);
      expect(Object.keys(n.fixtures!)).toHaveLength(needed-1);
      expect(d.buildings.length+needed-1).toBe(floor.length);
      const full = structuredClone(s);
      expect(()=>applyAction(s,"b",{type:"night-box",expected:0})).toThrow("空格");
      expect(s).toEqual(full);
    }
    expect(seen.size).toBe(2);
  });
});
