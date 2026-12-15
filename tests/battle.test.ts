import { describe, expect, it } from "vitest";
import { applyAction, createGame, bfs, setSeed, spawnWave, tick } from "../worker/game";
import {
  BED_CELLS,
  BUILD_SLOTS,
  MAX_BUILDING_LEVEL,
  buildingInfo,
  buildingUpgradeCost,
  LOOT_POOL,
} from "../src/game/catalog";
import type { GameState, Loot } from "../src/game/types";

function playing(seed = 1): GameState {
  const s = createGame("ROOM1");
  s.players = [
    { id: "a", name: "A", ready: true, alive: true },
    { id: "b", name: "B", ready: true, alive: true },
  ];
  setSeed(s, seed);
  applyAction(s, "a", { type: "start" });
  return s;
}

function item(baseId: string): Loot {
  const def = LOOT_POOL.find((p) => p.id === baseId)!;
  return { ...def, baseId: def.id, id: def.id + "-t" };
}

describe("建造系统", () => {
  it("不指定位置时自动分配建筑位", () => {
    const s = playing();
    applyAction(s, "a", { type: "build", kind: "turret" });
    expect(s.buildings).toHaveLength(1);
    expect(BUILD_SLOTS.some((sl) => sl.x === s.buildings[0].x && sl.y === s.buildings[0].y)).toBe(true);
  });

  it("指定位置建造，重复位置被拒绝", () => {
    const s = playing();
    applyAction(s, "a", { type: "build", kind: "wall", x: 5, y: 1 });
    expect(s.buildings[0]).toMatchObject({ kind: "wall", x: 5, y: 1 });
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: 5, y: 1 })).toThrow("该位置已有建筑");
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: 99, y: 99 })).toThrow("该位置不能建造");
  });

  it("超过 6 个建筑后拒绝建造", () => {
    const s = playing();
    s.coins = 10000;
    for (let i = 0; i < 6; i++) applyAction(s, "a", { type: "build", kind: "wall" });
    expect(() => applyAction(s, "a", { type: "build", kind: "wall" })).toThrow("建筑位已满");
  });

  it("建筑可升级，效果等级与耐久同步提升，最高五级", () => {
    const s = playing();
    applyAction(s, "a", { type: "build", kind: "turret", x: 5, y: 1 });
    const turret = s.buildings[0];
    const cost = buildingUpgradeCost("turret", turret.level);
    const before = s.coins;
    applyAction(s, "b", { type: "upgrade-building", x: turret.x, y: turret.y });
    expect(turret.level).toBe(2);
    expect(turret.maxHp).toBe(200);
    expect(turret.hp).toBe(200);
    expect(s.coins).toBe(before - cost);

    s.coins = 10000;
    while (turret.level < MAX_BUILDING_LEVEL) {
      applyAction(s, "a", { type: "upgrade-building", x: turret.x, y: turret.y });
    }
    expect(turret.level).toBe(MAX_BUILDING_LEVEL);
    expect(() => applyAction(s, "a", { type: "upgrade-building", x: turret.x, y: turret.y })).toThrow("建筑已达到最高等级");
  });

  it("拆除返还一半造价", () => {
    const s = playing();
    applyAction(s, "a", { type: "build", kind: "wall", x: 5, y: 1 });
    const coins = s.coins;
    applyAction(s, "a", { type: "sell", x: 5, y: 1 });
    expect(s.buildings).toHaveLength(0);
    expect(s.coins).toBe(coins + Math.floor(buildingInfo.wall.cost * 0.5));
  });

  it("未指定墙封住门口时猛鬼每秒撞击房门", () => {
    const s = playing();
    s.ghost.path = "brute";
    applyAction(s, "a", { type: "build", kind: "wall", x: 5, y: 1 });
    applyAction(s, "a", { type: "build", kind: "wall", x: 6, y: 1 });
    const door0 = s.doorHp;
    tick(s);
    const door1 = s.doorHp;
    tick(s);
    const door2 = s.doorHp;
    expect(door0 - door1).toBeGreaterThanOrEqual(s.ghost.attack * 0.9);
    expect(door1 - door2).toBeGreaterThanOrEqual(s.ghost.attack * 0.9);
    expect(Math.round(s.ghost.y)).toBe(0); // 仍被挡在门口
  });

  it("寻路会优先绕过高代价屏障，而不是错误地先穿墙", () => {
    const s = playing();
    applyAction(s, "a", { type: "build", kind: "wall", x: 5, y: 1 });
    const route = bfs(s, { x: 5, y: 0 }, true);
    expect(route.length).toBeGreaterThan(0);
    expect(route.some((step) => step.x === 5 && step.y === 1)).toBe(false);
    expect([{ x: 5, y: 3 }, { x: 6, y: 3 }]).toContainEqual(route[route.length - 1]);
  });

  it("墙封路时寻路失败，撤墙后恢复", () => {
    const s = playing();
    applyAction(s, "a", { type: "build", kind: "wall", x: 5, y: 1 });
    applyAction(s, "a", { type: "build", kind: "wall", x: 6, y: 1 });
    const blocked = bfs(s, { x: 5, y: 0 }, false);
    expect(blocked).toEqual([]);
    applyAction(s, "a", { type: "sell", x: 5, y: 1 });
    const open = bfs(s, { x: 5, y: 0 }, false);
    expect(open.length).toBeGreaterThan(0);
  });
});

describe("猛鬼行为", () => {
  it("开路时猛鬼破门而入并啃咬床铺直至判负", () => {
    const s = playing();
    s.ghost.path = "brute";
    let guard = 0;
    while (s.status === "playing" && guard++ < 100) tick(s);
    expect(s.status).toBe("lost");
    expect(s.bedHp).toBeLessThanOrEqual(0);
    expect(s.doorHp).toBeGreaterThan(0); // 只破一次门，其余时间啃床
  });

  it("寒冰装置降低猛鬼移速", () => {
    const a = playing();
    a.ghost.path = "brute";
    tick(a);
    const b = playing();
    b.ghost.path = "brute";
    applyAction(b, "a", { type: "build", kind: "frost", x: 5, y: 1 });
    tick(b);
    expect(b.ghost.y).toBeLessThan(a.ghost.y);
    expect(b.ghost.y).toBeGreaterThan(0);
  });

  it("炮塔击杀猛鬼进入下一波并发放奖励", () => {
    const s = playing();
    s.ghost.path = "brute";
    applyAction(s, "a", { type: "build", kind: "turret", x: 4, y: 3 });
    s.ghost.hp = 10;
    const wave = s.wave;
    tick(s);
    expect(s.ghost.hp).toBe(0);
    expect(s.wave).toBe(wave + 1);
    expect(s.interLeft).toBe(3);
    // 每关重置局内资源，再发放击退奖励（团队能量 +1、深渊碎片 +1）。
    expect(s.coins).toBe(300);
    expect(s.teamEnergy).toBe(1);
    expect(s.abyssShards).toBe(1);
  });

  it("维修站每秒修复房门（扣除猛鬼破门伤害）", () => {
    const s = playing();
    s.ghost.path = "brute";
    s.doorHp = 500;
    applyAction(s, "a", { type: "build", kind: "repair", x: 4, y: 3 });
    tick(s);
    // 猛鬼第一秒在门口撞击一次，维修站 +2
    expect(s.doorHp).toBe(500 + 2 - s.ghost.attack);
  });

  it("金币发生器提高每秒收入", () => {
    const s = playing();
    applyAction(s, "a", { type: "build", kind: "generator", x: 2, y: 2 });
    const coins = s.coins;
    tick(s);
    expect(s.coins).toBe(coins + 3 * s.bedLevel + 2);
  });

  it("升级寒冰装置后减速效果增强", () => {
    const base = playing();
    applyAction(base, "a", { type: "build", kind: "frost", x: 5, y: 1 });
    tick(base);

    const upgraded = playing();
    applyAction(upgraded, "a", { type: "build", kind: "frost", x: 5, y: 1 });
    applyAction(upgraded, "b", { type: "upgrade-building", x: 5, y: 1 });
    tick(upgraded);
    expect(upgraded.ghost.y).toBeLessThan(base.ghost.y);
  });

  it("猛鬼技能：狂怒", () => {
    const s = playing();
    s.ghost.path = "brute";
    s.ghost.rage = 100;
    tick(s);
    expect(s.ghost.boost).toBe(3);
    expect(s.ghost.rage).toBe(0);
  });

  it("猛鬼技能：寒潮冻结炮塔", () => {
    const s = playing();
    s.ghost.path = "frost";
    s.ghost.rage = 100;
    applyAction(s, "a", { type: "build", kind: "turret", x: 4, y: 3 });
    tick(s);
    expect(s.ghost.chill).toBe(2);
  });

  it("猛鬼技能：诡影步无视屏障闪现", () => {
    const s = playing();
    s.ghost.path = "shade";
    applyAction(s, "a", { type: "build", kind: "wall", x: 5, y: 1 });
    applyAction(s, "a", { type: "build", kind: "wall", x: 6, y: 1 });
    s.ghost.rage = 100;
    tick(s);
    // 闪现后应越过门口至少 1 格
    expect(Math.round(s.ghost.y)).toBeGreaterThanOrEqual(2);
  });

  it("猛鬼技能：腐蚀喷涌损伤屏障", () => {
    const s = playing();
    s.ghost.path = "corrosive";
    applyAction(s, "a", { type: "build", kind: "wall", x: 4, y: 3 });
    s.ghost.x = 4;
    s.ghost.y = 2;
    s.ghost.rage = 100;
    tick(s);
    const wall = s.buildings.find((b) => b.kind === "wall");
    expect(wall?.hp).toBe(160 - 45);
  });
});

describe("道具使用", () => {
  it("维修包修复房门", () => {
    const s = playing();
    s.doorHp = 300;
    s.inventory.push(item("repair-kit"));
    applyAction(s, "a", { type: "use-item", itemId: s.inventory[0].id });
    expect(s.doorHp).toBe(420);
    expect(s.inventory).toHaveLength(0);
  });

  it("没有猛鬼时使用冰冻炸弹失败但不消耗道具", () => {
    const s = playing();
    s.ghost.hp = 0;
    s.inventory.push(item("frost-bomb"));
    expect(() => applyAction(s, "a", { type: "use-item", itemId: s.inventory[0].id })).toThrow("当前没有猛鬼");
    expect(s.inventory).toHaveLength(1);
  });

  it("冰冻炸弹冻结猛鬼", () => {
    const s = playing();
    s.inventory.push(item("frost-bomb"));
    applyAction(s, "a", { type: "use-item", itemId: s.inventory[0].id });
    expect(s.ghost.stun).toBe(5);
  });

  it("电磁脉冲击杀残血猛鬼并结算波次", () => {
    const s = playing();
    s.ghost.hp = 100;
    s.inventory.push(item("pulse"));
    applyAction(s, "a", { type: "use-item", itemId: s.inventory[0].id });
    expect(s.ghost.hp).toBe(0);
    expect(s.wave).toBe(2);
    expect(s.interLeft).toBe(3);
  });
});

describe("波次与胜负", () => {
  it("无尽模式：第 10 波后仍继续进入下一关，不再判定胜利", () => {
    const s = playing();
    applyAction(s, "a", { type: "build", kind: "turret", x: 4, y: 3 });
    s.wave = 10;
    spawnWave(s);
    s.ghost.hp = 1;
    tick(s);
    expect(s.wave).toBe(11);
    expect(s.status).toBe("playing");
    expect(s.interLeft).toBe(3);
  });

  it("波次递增：猛鬼生命随波次成长", () => {
    const s = playing();
    const hp1 = 500 * (0.75 + 0.45 * 0.6);
    s.wave = 5;
    spawnWave(s);
    expect(s.ghost.maxHp).toBeGreaterThan(hp1);
    expect(s.ghost.evolution).toBeGreaterThan(0);
  });

  it("游戏未开始时不能建造", () => {
    const s = createGame("ROOM2");
    s.players = [
      { id: "a", name: "A", ready: true, alive: true },
      { id: "b", name: "B", ready: true, alive: true },
    ];
    expect(() => applyAction(s, "a", { type: "build", kind: "wall" })).toThrow("当前不在游戏中");
  });
});

describe("地面奖励（第一阶段校验）", () => {
  it("地面奖励不会落在床铺或建筑位上", () => {
    const s = playing(7);
    expect(s.groundLoot.length).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const loot of s.groundLoot) {
      expect(BED_CELLS.some((b) => b.x === loot.x && b.y === loot.y)).toBe(false);
      expect(BUILD_SLOTS.some((sl) => sl.x === loot.x && sl.y === loot.y)).toBe(false);
      const key = `${loot.x},${loot.y}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it("地面奖励先到先得，重复领取被拒绝", () => {
    const s = playing(7);
    const loot = s.groundLoot[0];
    const before = { coins: s.coins, tech: s.tech, door: s.doorHp };
    applyAction(s, "a", { type: "pickup-loot", lootId: loot.id });
    expect(s.groundLoot.find((l) => l.id === loot.id)?.claimedBy).toBe("a");
    if (loot.kind === "coins") expect(s.coins).toBe(before.coins + loot.amount);
    else if (loot.kind === "tech") expect(s.tech).toBe(before.tech + loot.amount);
    else expect(s.doorHp).toBe(Math.min(s.doorMaxHp, before.door + loot.amount));
    expect(() => applyAction(s, "b", { type: "pickup-loot", lootId: loot.id })).toThrow("奖励已被其他玩家拾取");
  });

  it("拾取额度随关卡提高，超出额度被拒绝", () => {
    const s = playing(7);
    const first = s.groundLoot[0];
    applyAction(s, "a", { type: "pickup-loot", lootId: first.id });
    const second = s.groundLoot[1];
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: second.id })).toThrow("本关拾取额度已用完");
    expect(s.groundLoot.find((l) => l.id === second.id)?.claimedBy).toBeUndefined();

    // 第 4 关起每人每关额度提高到 2 件
    s.wave = 4;
    spawnWave(s);
    applyAction(s, "a", { type: "pickup-loot", lootId: s.groundLoot[0].id });
    applyAction(s, "a", { type: "pickup-loot", lootId: s.groundLoot[1].id });
    expect(s.groundLoot.filter((l) => l.claimedBy === "a")).toHaveLength(2);
  });

  it("阵亡玩家不能继续建造、升级、领取奖励或使用道具", () => {
    const s = playing(7);
    s.players[0].alive = false;
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: 5, y: 1 })).toThrow("你已阵亡");
    expect(() => applyAction(s, "a", { type: "upgrade-bed" })).toThrow("你已阵亡");
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: s.groundLoot[0].id })).toThrow("你已阵亡");
    s.inventory.push(item("repair-kit"));
    expect(() => applyAction(s, "a", { type: "use-item", itemId: s.inventory[0].id })).toThrow("你已阵亡");
  });
});
