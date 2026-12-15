import { describe, expect, it } from "vitest";
import {
  activeDorms,
  applyAction,
  bfs,
  buildStructure,
  checkMatchEnd,
  createMatch,
  evolveGhost,
  failDorm,
  finishDormPick,
  pickupLoot,
  respawnPlayer,
  setSeed,
  spawnWave,
  tick,
} from "../worker/game";
import {
  DORM_PICK_SECONDS,
  DOOR_UPGRADE_HP,
  MAX_BUILDING_LEVEL,
  buildingInfo,
  buildingUpgradeCost,
  doorUpgradeCost,
  dormFreeCells,
  dormLayout,
  isCorridorCell,
  pickupLimit,
} from "../src/game/catalog";
import type { DormState, GhostState, GroundLoot, Loot, MatchState, PlayerState } from "../src/game/types";

/** 开局并跳过 30 秒选房阶段：两名真人分别入住指定宿舍，再结束选房刷新走廊奖励与猛鬼 */
function makePlaying(seed = 1, dormA = "dorm-1", dormB = "dorm-1"): MatchState {
  const s = createMatch("ROOM1");
  s.players = [
    { id: "a", name: "A", ready: true, alive: true, dormId: null },
    { id: "b", name: "B", ready: true, alive: true, dormId: null },
  ];
  setSeed(s, seed);
  applyAction(s, "a", { type: "start" });
  for (const [id, dormId] of [
    ["a", dormA],
    ["b", dormB],
  ] as const) {
    const p = s.players.find((x) => x.id === id)!;
    p.dormId = dormId;
    respawnPlayer(s, p);
  }
  finishDormPick(s);
  return s;
}

function dorm(s: MatchState, id = "dorm-1"): DormState {
  return s.dorms.find((d) => d.id === id)!;
}

function slot(id: string, index: number): { x: number; y: number } {
  return dormLayout(id).slots[index];
}

function ghost(s: MatchState, index = 0): GhostState {
  return s.ghosts[index];
}

/** 只保留第一只猛鬼，便于单鬼行为断言（多鬼行为单独测试） */
function singleGhost(s: MatchState): GhostState {
  s.ghosts.splice(1);
  return s.ghosts[0];
}

/** 让当前猛鬼锁定某一宿舍并站到指定格（默认只保留这一只鬼并关闭随机换目标） */
function placeGhost(s: MatchState, dormId: string, x: number, y: number, patch: Partial<GhostState> = {}): GhostState {
  s.ghosts.splice(1);
  const g = s.ghosts[0];
  g.targetDormId = dormId;
  g.x = x;
  g.y = y;
  g.path = "brute";
  g.rage = 0;
  g.stun = 0;
  g.boost = 0;
  g.retargetCd = 99;
  Object.assign(g, patch);
  return g;
}

function item(baseId: string): Loot {
  const defs: Record<string, { name: string; value: number; description: string }> = {
    "repair-kit": { name: "紧急维修包", value: 120, description: "修复房门120点" },
    "frost-bomb": { name: "冰冻炸弹", value: 5, description: "冻结本宿舍的猛鬼5秒" },
    pulse: { name: "电磁脉冲", value: 240, description: "对本宿舍的猛鬼造成240点伤害" },
  };
  const def = defs[baseId];
  return {
    id: `${baseId}-t`,
    baseId,
    name: def.name,
    rarity: baseId === "pulse" ? "epic" : baseId === "frost-bomb" ? "rare" : "common",
    description: def.description,
    kind: "item",
    value: def.value,
  };
}

function lootOf(s: MatchState, index = 0): GroundLoot {
  return s.groundLoot[index];
}

/** 把玩家放到奖励所在格中心（模拟玩家已走到奖励旁，满足真实位置拾取校验） */
function standAt(p: PlayerState, loot: GroundLoot): void {
  p.x = loot.x + 0.5;
  p.y = loot.y + 0.5;
}

describe("建造系统（六宿舍）", () => {
  it("必须先选择地图上的空建筑位，不能自动放置", () => {
    const s = makePlaying();
    expect(() =>
      applyAction(s, "a", { type: "build", kind: "turret" } as unknown as Parameters<typeof applyAction>[2]),
    ).toThrow("请先选择地图上的空建筑位");
    expect(dorm(s).buildings).toHaveLength(0);
  });

  it("指定本宿舍建筑位建造，重复位置、非法位置与其他宿舍位置均被拒绝", () => {
    const s = makePlaying();
    const own = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "wall", x: own.x, y: own.y });
    expect(dorm(s).buildings[0]).toMatchObject({ kind: "wall", x: own.x, y: own.y, level: 1 });
    expect(dorm(s).coins).toBe(300 - buildingInfo.wall.cost);
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: own.x, y: own.y })).toThrow("该位置已有建筑");
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: 99, y: 99 })).toThrow("该位置不能建造");
    const other = slot("dorm-2", 0);
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: other.x, y: other.y })).toThrow("该位置不能建造");
    // 不能建在床铺或走道上
    const bed = dormLayout("dorm-1").bed[0];
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: bed.x, y: bed.y })).toThrow("该位置不能建造");
  });

  it("金币不足时不能建造", () => {
    const s = makePlaying();
    dorm(s).coins = 10;
    const own = slot("dorm-1", 0);
    expect(() => applyAction(s, "a", { type: "build", kind: "turret", x: own.x, y: own.y })).toThrow("金币不足");
    expect(dorm(s).buildings).toHaveLength(0);
  });

  it("单间宿舍最多 6 座建筑，第 7 座被拒绝", () => {
    const s = makePlaying();
    dorm(s).coins = 10000;
    for (const sl of dormLayout("dorm-1").slots.slice(0, 6)) {
      applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y });
    }
    const extra = dormLayout("dorm-1").slots[6];
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: extra.x, y: extra.y })).toThrow("建筑位已满");
  });

  it("建筑可升级，等级与耐久同步提升，最高五级", () => {
    const s = makePlaying();
    const own = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "turret", x: own.x, y: own.y });
    const turret = dorm(s).buildings[0];
    const cost = buildingUpgradeCost("turret", turret.level);
    const before = dorm(s).coins;
    applyAction(s, "b", { type: "upgrade-building", x: turret.x, y: turret.y });
    expect(turret.level).toBe(2);
    expect(turret.maxHp).toBe(200);
    expect(turret.hp).toBe(200);
    expect(dorm(s).coins).toBe(before - cost);

    dorm(s).coins = 10000;
    while (turret.level < MAX_BUILDING_LEVEL) {
      applyAction(s, "a", { type: "upgrade-building", x: turret.x, y: turret.y });
    }
    expect(turret.level).toBe(MAX_BUILDING_LEVEL);
    expect(() => applyAction(s, "a", { type: "upgrade-building", x: turret.x, y: turret.y })).toThrow(
      "建筑已达到最高等级",
    );
  });

  it("拆除返还一半造价", () => {
    const s = makePlaying();
    const own = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "wall", x: own.x, y: own.y });
    const coins = dorm(s).coins;
    applyAction(s, "a", { type: "sell", x: own.x, y: own.y });
    expect(dorm(s).buildings).toHaveLength(0);
    expect(dorm(s).coins).toBe(coins + Math.floor(buildingInfo.wall.cost * 0.5));
  });

  it("墙封死门口时猛鬼停在门口每秒撞击房门", () => {
    const s = makePlaying();
    // dorm-1 门口周围三个建筑位全部建墙：门内入口 (7,3) 无路可走
    for (const idx of [0, 1, 3]) {
      const sl = slot("dorm-1", idx);
      applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y });
    }
    const door = dormLayout("dorm-1").door;
    const g = placeGhost(s, "dorm-1", door.x, door.y);
    const door0 = dorm(s).doorHp;
    tick(s);
    const door1 = dorm(s).doorHp;
    tick(s);
    const door2 = dorm(s).doorHp;
    expect(door0 - door1).toBeGreaterThanOrEqual(g.attack * 0.9);
    expect(door1 - door2).toBeGreaterThanOrEqual(g.attack * 0.9);
    expect(Math.round(g.x)).toBe(door.x);
    expect(Math.round(g.y)).toBe(door.y);
    // 门未破前猛鬼无法进入宿舍内部，床铺不受影响
    expect(dorm(s).bedHp).toBe(400);
  });

  it("寻路会优先绕过高代价屏障，而不是错误地先穿墙", () => {
    const s = makePlaying();
    const wallSlot = slot("dorm-1", 0);
    buildStructure(s, dorm(s), "wall", wallSlot.x, wallSlot.y);
    // 房门被撞破后猛鬼才会进入宿舍内部并寻路到床铺
    dorm(s).doorHp = 0;
    const route = bfs(s, dormLayout("dorm-1").door, "dorm-1", true);
    expect(route.length).toBeGreaterThan(0);
    expect(route.some((step) => step.x === wallSlot.x && step.y === wallSlot.y)).toBe(false);
    expect(dormLayout("dorm-1").bed).toContainEqual(route[route.length - 1]);
  });

  it("墙封路时寻路失败，撤墙后恢复（门未破时无论是否越墙都不可进入）", () => {
    const s = makePlaying();
    for (const idx of [0, 1, 3]) {
      const sl = slot("dorm-1", idx);
      applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y });
    }
    const door = dormLayout("dorm-1").door;
    // 门未破：门口出发无法进入宿舍内部
    expect(bfs(s, door, "dorm-1", false)).toEqual([]);
    expect(bfs(s, door, "dorm-1", true)).toEqual([]);
    // 门破后被屏障封死仍无路，撤掉封门屏障后恢复
    dorm(s).doorHp = 0;
    expect(bfs(s, door, "dorm-1", false)).toEqual([]);
    const blocker = slot("dorm-1", 3);
    applyAction(s, "a", { type: "sell", x: blocker.x, y: blocker.y });
    expect(bfs(s, door, "dorm-1", false).length).toBeGreaterThan(0);
  });
});

describe("房门升级与门未破阻挡", () => {
  it("房门可升级：消耗金币、等级与耐久上限提升并回满耐久", () => {
    const s = makePlaying();
    const d = dorm(s);
    d.doorHp = 500;
    const before = d.coins;
    applyAction(s, "a", { type: "upgrade-door" });
    expect(d.doorLevel).toBe(2);
    expect(d.doorMaxHp).toBe(1000 + DOOR_UPGRADE_HP);
    expect(d.doorHp).toBe(d.doorMaxHp);
    expect(d.coins).toBe(before - doorUpgradeCost(1));

    // 再次受损后升级同样回满
    d.coins = 10000;
    d.doorHp = 321;
    applyAction(s, "a", { type: "upgrade-door" });
    expect(d.doorLevel).toBe(3);
    expect(d.doorMaxHp).toBe(1000 + DOOR_UPGRADE_HP * 2);
    expect(d.doorHp).toBe(d.doorMaxHp);
    expect(d.coins).toBe(10000 - doorUpgradeCost(2));
  });

  it("金币不足或房门已破时不能升级房门", () => {
    const s = makePlaying();
    const d = dorm(s);
    d.coins = 10;
    expect(() => applyAction(s, "a", { type: "upgrade-door" })).toThrow("金币不足");
    expect(d.doorLevel).toBe(1);
    d.coins = 1000;
    d.doorHp = 0;
    expect(() => applyAction(s, "a", { type: "upgrade-door" })).toThrow("房门已被撞破");
    expect(d.doorLevel).toBe(1);
  });

  it("房门已破后维修站与维修包都无法恢复房门", () => {
    const s = makePlaying();
    const d = dorm(s);
    d.doorHp = 0;
    d.inventory.push(item("repair-kit"));
    expect(() => applyAction(s, "a", { type: "use-item", itemId: d.inventory[0].id })).toThrow("房门已被撞破");
    expect(d.inventory).toHaveLength(1);
    const repairSlot = slot("dorm-1", 0);
    d.buildings.push({
      id: "repair-broken-1",
      kind: "repair",
      level: 1,
      x: repairSlot.x,
      y: repairSlot.y,
      hp: 100,
      maxHp: 100,
    });
    tick(s);
    expect(d.doorHp).toBe(0);
  });

  it("房门未破时猛鬼只能停在门口撞门，无法进入宿舍内部", () => {
    const s = makePlaying();
    const door = dormLayout("dorm-1").door;
    const g = placeGhost(s, "dorm-1", door.x, door.y, { attack: 20, retargetCd: 99 });
    const bedHp = dorm(s).bedHp;
    for (let i = 0; i < 10; i++) tick(s);
    expect(dorm(s).doorHp).toBe(1000 - 20 * 10);
    expect(dorm(s).bedHp).toBe(bedHp);
    expect(g.x).toBe(door.x);
    expect(g.y).toBe(door.y);
    expect(dorm(s).status).toBe("active");
  });

  it("走廊里的猛鬼会走到门口撞门，房门未破前不会穿过房门", () => {
    const s = makePlaying();
    const door = dormLayout("dorm-1").door;
    const g = placeGhost(s, "dorm-1", 12, door.y, { attack: 20, retargetCd: 99 });
    for (let i = 0; i < 8; i++) tick(s);
    expect(Math.round(g.x)).toBe(door.x);
    expect(Math.round(g.y)).toBe(door.y);
    expect(dorm(s).bedHp).toBe(400);
    expect(dorm(s).doorHp).toBe(1000 - 20 * 4);
    expect(dorm(s).status).toBe("active");
  });
});

describe("猛鬼行为（六宿舍）", () => {
  it("开路时猛鬼破门而入并啃咬床铺，床铺被摧毁后宿舍失守", () => {
    const s = makePlaying();
    const door = dormLayout("dorm-1").door;
    placeGhost(s, "dorm-1", door.x, door.y, { path: "brute" });
    // 先撞破房门（1000 耐久）再闯入啃床，留足 tick 上限
    let guard = 0;
    while (s.status === "playing" && guard++ < 200) tick(s);
    expect(dorm(s).doorHp).toBe(0);
    expect(dorm(s).status).toBe("failed");
    expect(dorm(s).bedHp).toBe(0);
    expect(s.players.filter((p) => !p.isAI).every((p) => !p.alive)).toBe(true);
    expect(s.status).toBe("ended");
  });

  it("寒冰装置降低猛鬼移速，升级后减速增强", () => {
    const base = makePlaying();
    const door = dormLayout("dorm-1").door;
    const entryX = door.x + 1; // 房门外侧走廊格
    placeGhost(base, "dorm-1", entryX, door.y);
    tick(base);
    const baseX = ghost(base).x;
    expect(baseX).toBe(door.x); // 未减速时 1 tick 走到门口

    const slowed = makePlaying();
    const frostSlot = slot("dorm-1", 0);
    applyAction(slowed, "a", { type: "build", kind: "frost", x: frostSlot.x, y: frostSlot.y });
    placeGhost(slowed, "dorm-1", entryX, door.y);
    tick(slowed);
    const slowedX = ghost(slowed).x;
    expect(slowedX).toBeGreaterThan(baseX);
    expect(slowedX).toBeLessThan(entryX);

    const upgraded = makePlaying();
    applyAction(upgraded, "a", { type: "build", kind: "frost", x: frostSlot.x, y: frostSlot.y });
    applyAction(upgraded, "b", { type: "upgrade-building", x: frostSlot.x, y: frostSlot.y });
    placeGhost(upgraded, "dorm-1", entryX, door.y);
    tick(upgraded);
    expect(ghost(upgraded).x).toBeGreaterThan(slowedX);
  });

  it("炮塔击杀猛鬼进入下一关并重置宿舍、发放击退奖励", () => {
    const s = makePlaying();
    const turretSlot = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "turret", x: turretSlot.x, y: turretSlot.y });
    const door = dormLayout("dorm-1").door;
    placeGhost(s, "dorm-1", door.x, door.y, { hp: 10 });
    const wave = s.wave;
    tick(s);
    expect(s.ghosts).toHaveLength(0);
    expect(s.wave).toBe(wave + 1);
    expect(s.interLeft).toBe(3);
    // 局内资源与建筑重置，击退奖励发放
    expect(dorm(s).coins).toBe(300);
    expect(dorm(s).buildings).toHaveLength(0);
    expect(dorm(s).teamEnergy).toBe(1);
    expect(dorm(s).abyssShards).toBe(1);
    // 倒计时期间不会重复触发下一关
    tick(s);
    expect(s.wave).toBe(wave + 1);
    expect(s.interLeft).toBe(2);
  });

  it("维修站每秒修复本宿舍房门", () => {
    const s = makePlaying();
    const repairSlot = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "repair", x: repairSlot.x, y: repairSlot.y });
    dorm(s).doorHp = 500;
    const door = dormLayout("dorm-1").door;
    const g = placeGhost(s, "dorm-1", door.x, door.y);
    tick(s);
    expect(dorm(s).doorHp).toBe(500 + 2 - g.attack);
  });

  it("金币发生器提高本宿舍每秒收入，不影响其他宿舍", () => {
    const s = makePlaying();
    const genSlot = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "generator", x: genSlot.x, y: genSlot.y });
    const coins = dorm(s).coins;
    const otherCoins = dorm(s, "dorm-2").coins;
    tick(s);
    expect(dorm(s).coins).toBe(coins + 3 * dorm(s).bedLevel + 2);
    expect(dorm(s, "dorm-2").coins).toBe(otherCoins + 3);
  });

  it("波次递增：猛鬼生命随波次成长", () => {
    const s = makePlaying();
    s.wave = 5;
    spawnWave(s);
    const g = ghost(s);
    expect(g.maxHp).toBeGreaterThan(500 * (0.75 + 0.45 * 0.6));
    expect(g.evolution).toBeGreaterThan(0);
  });

  it("游戏未开始时不能建造", () => {
    const s = createMatch("ROOM2");
    s.players = [
      { id: "a", name: "A", ready: true, alive: true, dormId: "dorm-1" },
      { id: "b", name: "B", ready: true, alive: true, dormId: "dorm-1" },
    ];
    const sl = slot("dorm-1", 0);
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y })).toThrow("当前不在游戏中");
  });
});

describe("道具使用（按宿舍生效）", () => {
  it("维修包修复本宿舍房门", () => {
    const s = makePlaying();
    dorm(s).doorHp = 300;
    dorm(s).inventory.push(item("repair-kit"));
    applyAction(s, "a", { type: "use-item", itemId: dorm(s).inventory[0].id });
    expect(dorm(s).doorHp).toBe(420);
    expect(dorm(s).inventory).toHaveLength(0);
  });

  it("没有猛鬼袭击本宿舍时使用冰冻炸弹失败但不消耗道具", () => {
    const s = makePlaying();
    s.ghosts = [];
    dorm(s).inventory.push(item("frost-bomb"));
    expect(() => applyAction(s, "a", { type: "use-item", itemId: dorm(s).inventory[0].id })).toThrow(
      "当前没有猛鬼",
    );
    expect(dorm(s).inventory).toHaveLength(1);
  });

  it("冰冻炸弹冻结袭击本宿舍的猛鬼", () => {
    const s = makePlaying();
    singleGhost(s).targetDormId = "dorm-1";
    dorm(s).inventory.push(item("frost-bomb"));
    applyAction(s, "a", { type: "use-item", itemId: dorm(s).inventory[0].id });
    expect(ghost(s).stun).toBe(5);
    expect(dorm(s).inventory).toHaveLength(0);
  });

  it("电磁脉冲击杀残血猛鬼并结算下一关", () => {
    const s = makePlaying();
    const g = singleGhost(s);
    g.targetDormId = "dorm-1";
    g.hp = 100;
    dorm(s).inventory.push(item("pulse"));
    applyAction(s, "a", { type: "use-item", itemId: dorm(s).inventory[0].id });
    expect(s.ghosts).toHaveLength(0);
    expect(s.wave).toBe(2);
    expect(s.interLeft).toBe(3);
  });
});

describe("波次、宿舍失守与对局结束", () => {
  it("无尽模式：第 10 波后仍继续进入下一关，不再判定胜利", () => {
    const s = makePlaying();
    const turretSlot = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "turret", x: turretSlot.x, y: turretSlot.y });
    s.wave = 10;
    spawnWave(s);
    const door = dormLayout("dorm-1").door;
    for (const g of s.ghosts) {
      g.hp = 1;
      g.targetDormId = "dorm-1";
      g.x = door.x;
      g.y = door.y;
      g.path = "brute";
      g.rage = 0;
      g.stun = 0;
      g.retargetCd = 99;
    }
    tick(s);
    expect(s.wave).toBe(11);
    expect(s.status).toBe("playing");
    expect(s.interLeft).toBe(3);
  });

  it("一间宿舍失守不会结束对局；全部真人阵亡才结束并记录最高关卡", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    s.highestWave = 4;
    s.wave = 4;
    const d1 = dorm(s, "dorm-1");
    const d2 = dorm(s, "dorm-2");
    failDorm(s, d1, "bed");
    expect(d1.status).toBe("failed");
    expect(s.players.find((p) => p.id === "a")!.alive).toBe(false);
    expect(s.players.find((p) => p.id === "b")!.alive).toBe(true);
    expect(s.status).toBe("playing");
    expect(d2.status).toBe("active");

    failDorm(s, d2, "door");
    expect(s.status).toBe("ended");
    expect(s.endReason).toBe("all-humans-dead");
    expect(s.highestWave).toBeGreaterThanOrEqual(4);
  });

  it("AI 所在宿舍失守不会结束整局", () => {
    const s = makePlaying();
    const ai = s.players.find((p) => p.isAI)!;
    const aiDorm = dorm(s, ai.dormId!);
    failDorm(s, aiDorm, "bed");
    expect(aiDorm.status).toBe("failed");
    expect(ai.alive).toBe(false);
    expect(s.status).toBe("playing");
    expect(s.players.filter((p) => !p.isAI).every((p) => p.alive)).toBe(true);
  });

  it("房门耐久归零即被撞破，猛鬼随后闯入宿舍；床铺被毁后宿舍失守", () => {
    const s = makePlaying();
    const d = dorm(s);
    d.doorHp = 1;
    const door = dormLayout("dorm-1").door;
    const g = placeGhost(s, "dorm-1", door.x, door.y, { attack: 20, retargetCd: 99 });
    tick(s);
    expect(d.doorHp).toBe(0);
    expect(d.status).toBe("active");
    // 门破当 tick 即可穿过房门进入宿舍内部
    expect(g.x).toBeLessThan(door.x);
    // 继续推进：猛鬼啃咬床铺直至床毁，宿舍失守、整局结束
    let guard = 0;
    while (s.status === "playing" && guard++ < 80) tick(s);
    expect(d.status).toBe("failed");
    expect(d.bedHp).toBe(0);
    expect(s.status).toBe("ended");
  });
});

describe("走廊公共奖励（房间外）", () => {
  it("奖励刷新在走廊公共区域（房间外），坐标合法且 ID 唯一", () => {
    const s = makePlaying(7);
    expect(s.groundLoot.length).toBeGreaterThan(0);
    expect(s.groundLoot.length).toBe(4 + activeDorms(s).length * 2);
    for (const loot of s.groundLoot) {
      // 在走廊（房间外），不在任何宿舍内部/门/床上
      expect(isCorridorCell(loot.x, loot.y)).toBe(true);
      expect(loot.y).toBeGreaterThanOrEqual(2);
      expect(loot.y).toBeLessThanOrEqual(15);
      expect(loot.x).toBeGreaterThanOrEqual(9);
      expect(loot.x).toBeLessThanOrEqual(14);
      expect("dormId" in loot).toBe(false);
      expect(loot.claimedBy).toBeNull();
    }
    const ids = new Set(s.groundLoot.map((l) => l.id));
    expect(ids.size).toBe(s.groundLoot.length);
    // 坐标互不重叠
    const cells = new Set(s.groundLoot.map((l) => `${l.x},${l.y}`));
    expect(cells.size).toBe(s.groundLoot.length);
    // 旧版宿舍上的 groundLoot 字段已移除
    for (const d of s.dorms) expect((d as unknown as Record<string, unknown>).groundLoot).toBeUndefined();
  });

  it("先到先得：重复领取与他人领取同一奖励均被拒绝", () => {
    const s = makePlaying(7);
    const loot = lootOf(s, 0);
    const before = { coins: dorm(s).coins, tech: dorm(s).tech, door: dorm(s).doorHp };
    standAt(s.players.find((p) => p.id === "a")!, loot);
    applyAction(s, "a", { type: "pickup-loot", lootId: loot.id });
    expect(lootOf(s, 0).claimedBy).toBe("a");
    if (loot.kind === "coins") expect(dorm(s).coins).toBe(before.coins + loot.amount);
    else if (loot.kind === "tech") expect(dorm(s).tech).toBe(before.tech + loot.amount);
    else if (loot.kind === "repair") expect(dorm(s).doorHp).toBe(Math.min(dorm(s).doorMaxHp, before.door + loot.amount));
    expect(() => applyAction(s, "b", { type: "pickup-loot", lootId: loot.id })).toThrow("奖励已被其他玩家拾取");
  });

  it("走廊奖励所有已入住玩家都能拾取（计入自己宿舍），伪造 ID 被拒绝", () => {
    const s = makePlaying(7, "dorm-1", "dorm-2");
    const loot = lootOf(s, 0);
    expect(loot).toBeTruthy();
    const pa = s.players.find((p) => p.id === "a")!;
    const d1 = dorm(s, "dorm-1");
    const d2 = dorm(s, "dorm-2");
    const before = {
      coins1: d1.coins,
      tech1: d1.tech,
      door1: d1.doorHp,
      coins2: d2.coins,
      tech2: d2.tech,
      door2: d2.doorHp,
    };
    // A 属于 dorm-1，走到走廊奖励旁拾取 → 奖励计入 dorm-1，dorm-2 不受影响
    standAt(pa, loot);
    applyAction(s, "a", { type: "pickup-loot", lootId: loot.id });
    expect(loot.claimedBy).toBe("a");
    if (loot.kind === "coins") expect(d1.coins).toBe(before.coins1 + loot.amount);
    else if (loot.kind === "tech") expect(d1.tech).toBe(before.tech1 + loot.amount);
    else if (loot.kind === "repair") expect(d1.doorHp).toBe(Math.min(d1.doorMaxHp, before.door1 + loot.amount));
    else if (loot.kind === "tower") expect(d1.buildings).toHaveLength(1);
    else expect(d1.inventory).toHaveLength(1);
    expect(d2.coins).toBe(before.coins2);
    expect(d2.tech).toBe(before.tech2);
    expect(d2.doorHp).toBe(before.door2);
    expect(d2.buildings).toHaveLength(0);
    expect(d2.inventory).toHaveLength(0);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: "loot-fake-999" })).toThrow("地面奖励不存在");
  });

  it("拾取额度每关每人独立，随关卡提高", () => {
    expect(pickupLimit(1)).toBe(1);
    expect(pickupLimit(3)).toBe(1);
    expect(pickupLimit(4)).toBe(2);
    expect(pickupLimit(7)).toBe(3);

    const s = makePlaying(7);
    const first = lootOf(s, 0);
    const second = lootOf(s, 1);
    const pa = s.players.find((p) => p.id === "a")!;
    const pb = s.players.find((p) => p.id === "b")!;
    standAt(pa, first);
    applyAction(s, "a", { type: "pickup-loot", lootId: first.id });
    standAt(pa, second);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: second.id })).toThrow("本关拾取额度已用完");
    // 另一名玩家额度独立
    standAt(pb, second);
    applyAction(s, "b", { type: "pickup-loot", lootId: second.id });
    expect(second.claimedBy).toBe("b");
  });

  it("高关卡拾取额度提高后可拾取更多奖励", () => {
    const s = makePlaying(7);
    s.wave = 4;
    spawnWave(s);
    const first = lootOf(s, 0);
    const second = lootOf(s, 1);
    const pa = s.players.find((p) => p.id === "a")!;
    standAt(pa, first);
    applyAction(s, "a", { type: "pickup-loot", lootId: first.id });
    standAt(pa, second);
    applyAction(s, "a", { type: "pickup-loot", lootId: second.id });
    expect(s.groundLoot.filter((l) => l.claimedBy === "a")).toHaveLength(2);
  });

  it("阵亡玩家不能建造、升级、领取奖励或使用道具", () => {
    const s = makePlaying(7);
    s.players[0].alive = false;
    const sl = slot("dorm-1", 0);
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y })).toThrow("你已阵亡");
    expect(() => applyAction(s, "a", { type: "upgrade-bed" })).toThrow("你已阵亡");
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: lootOf(s, 0).id })).toThrow("你已阵亡");
    dorm(s).inventory.push(item("repair-kit"));
    expect(() => applyAction(s, "a", { type: "use-item", itemId: dorm(s).inventory[0].id })).toThrow("你已阵亡");
  });

  it("AI 会拾取走廊公共奖励且受额度限制，不会重复领取", () => {
    const s = makePlaying(7);
    const ai = s.players.find((p) => p.isAI)!;
    // 推进 4 秒触发 AI 拾取
    for (let i = 0; i < 4; i++) tick(s);
    const claimed = s.groundLoot.filter((l) => l.claimedBy === ai.id);
    expect(claimed.length).toBe(pickupLimit(s.wave));
    expect(ai.pickupsThisWave).toBe(pickupLimit(s.wave));
    // 再推进 4 秒，额度已用完，不会继续领取
    for (let i = 0; i < 4; i++) tick(s);
    expect(s.groundLoot.filter((l) => l.claimedBy === ai.id).length).toBe(pickupLimit(s.wave));
  });
});

describe("六宿舍隔离与共享", () => {
  it("同宿舍两名真人共享金币、建筑与升级", () => {
    const s = makePlaying();
    const own = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "turret", x: own.x, y: own.y });
    expect(dorm(s).buildings).toHaveLength(1);
    // B 在另一台客户端升级同一建筑（共享宿舍资源）
    applyAction(s, "b", { type: "upgrade-building", x: own.x, y: own.y });
    expect(dorm(s).buildings[0].level).toBe(2);
    expect(dorm(s).coins).toBe(300 - buildingInfo.turret.cost - buildingUpgradeCost("turret", 1));
  });

  it("不同宿舍资源、建筑与操作互相隔离", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const slot1 = slot("dorm-1", 0);
    const slot2 = slot("dorm-2", 0);
    applyAction(s, "a", { type: "build", kind: "turret", x: slot1.x, y: slot1.y });
    expect(dorm(s, "dorm-1").buildings).toHaveLength(1);
    expect(dorm(s, "dorm-2").buildings).toHaveLength(0);
    expect(dorm(s, "dorm-2").coins).toBe(300);

    // B 不能在 A 的宿舍操作
    expect(() => applyAction(s, "b", { type: "upgrade-building", x: slot1.x, y: slot1.y })).toThrow("这里没有建筑");
    expect(() => applyAction(s, "b", { type: "build", kind: "wall", x: slot1.x, y: slot1.y })).toThrow("该位置不能建造");
    // B 在自己的宿舍操作成功且不影响 dorm-1
    applyAction(s, "b", { type: "build", kind: "wall", x: slot2.x, y: slot2.y });
    expect(dorm(s, "dorm-2").buildings).toHaveLength(1);
    expect(dorm(s, "dorm-1").coins).toBe(300 - buildingInfo.turret.cost);
  });

  it("选房阶段：走进宿舍内部即入住，选房结束后归属锁定不能再换房", () => {
    const s = createMatch("ROOM3");
    s.players = [
      { id: "a", name: "A", ready: true, alive: true, dormId: null },
      { id: "b", name: "B", ready: true, alive: true, dormId: null },
    ];
    setSeed(s, 1);
    applyAction(s, "a", { type: "start" });
    expect(s.pickLeft).toBe(DORM_PICK_SECONDS);
    expect(s.players.every((p) => p.dormId === null)).toBe(true);
    const pa = s.players.find((p) => p.id === "a")!;
    const pb = s.players.find((p) => p.id === "b")!;
    const l4 = dormLayout("dorm-4");
    // A 走进 dorm-4 内部 → 入住
    pa.x = l4.ox + 0.5;
    pa.y = l4.oy + 0.5;
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(pa.dormId).toBe("dorm-4");
    // B 走进同一间（选房阶段可自由进入任意宿舍）
    pb.x = l4.ox + 1.5;
    pb.y = l4.oy + 0.5;
    applyAction(s, "b", { type: "move", dx: 0, dy: 0 });
    expect(pb.dormId).toBe("dorm-4");
    // 倒计时结束锁定
    const base = Date.now();
    for (let i = 0; i < DORM_PICK_SECONDS; i++) tick(s, base + (i + 1) * 1000);
    expect(s.pickLeft).toBe(0);
    expect(pa.dormId).toBe("dorm-4");
    expect(pb.dormId).toBe("dorm-4");
    // 锁定后 A 走到其他宿舍内部也不会改归属
    const l5 = dormLayout("dorm-5");
    pa.x = l5.ox + 0.5;
    pa.y = l5.oy + 0.5;
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(pa.dormId).toBe("dorm-4");
  });

  it("选房结束：未选房的两名真人自动同住，AI 分住其余宿舍并留 1 间空宿舍", () => {
    const s = createMatch("ROOM4");
    s.players = [
      { id: "a", name: "A", ready: true, alive: true, dormId: null },
      { id: "b", name: "B", ready: true, alive: true, dormId: null },
    ];
    setSeed(s, 3);
    applyAction(s, "a", { type: "start" });
    const base = Date.now();
    for (let i = 0; i < DORM_PICK_SECONDS; i++) tick(s, base + (i + 1) * 1000);
    const humans = s.players.filter((p) => !p.isAI);
    expect(humans[0].dormId).toBeTruthy();
    expect(humans[0].dormId).toBe(humans[1].dormId);
    // 每间宿舍最多 2 人
    for (const d of s.dorms) {
      expect(s.players.filter((p) => p.dormId === d.id).length).toBeLessThanOrEqual(2);
    }
    // 4 名 AI 分散到 4 间不同宿舍，仍留有 1 间空宿舍
    const aiDorms = new Set(s.players.filter((p) => p.isAI).map((p) => p.dormId));
    expect(aiDorms.size).toBe(4);
    expect(s.dorms.filter((d) => !s.players.some((p) => p.dormId === d.id))).toHaveLength(1);
  });

  it("落单的真人会与 AI 同宿舍，宿舍容量始终不超过 2", () => {
    const s = createMatch("ROOM5");
    s.players = [
      { id: "a", name: "A", ready: true, alive: true, dormId: null },
      { id: "b", name: "B", ready: true, alive: true, dormId: null },
    ];
    setSeed(s, 5);
    applyAction(s, "a", { type: "start" });
    // 选房阶段 A 走进 dorm-1、B 走进 dorm-2（各自单独入住）
    for (const [id, dormId] of [
      ["a", "dorm-1"],
      ["b", "dorm-2"],
    ] as const) {
      const p = s.players.find((x) => x.id === id)!;
      const layout = dormLayout(dormId);
      p.x = layout.ox + 0.5;
      p.y = layout.oy + 0.5;
      applyAction(s, id, { type: "move", dx: 0, dy: 0 });
      expect(p.dormId).toBe(dormId);
    }
    // 选房结束：AI 自动补位，落单的真人各配 1 名 AI 同住
    finishDormPick(s);
    const d1 = s.players.filter((p) => p.dormId === "dorm-1");
    const d2 = s.players.filter((p) => p.dormId === "dorm-2");
    expect(d1).toHaveLength(2);
    expect(d2).toHaveLength(2);
    expect(d1.some((p) => p.isAI)).toBe(true);
    expect(d2.some((p) => p.isAI)).toBe(true);
    for (const d of s.dorms) {
      expect(s.players.filter((p) => p.dormId === d.id).length).toBeLessThanOrEqual(2);
    }
  });

  it("重开游戏会删除旧 AI、保留真人身份，并清空宿舍选择", () => {
    const s = makePlaying();
    s.collection["pulse"] = 2;
    s.pity.epic = 5;
    s.players.forEach((p) => {
      if (!p.isAI) p.alive = false;
    });
    checkMatchEnd(s);
    expect(s.status).toBe("ended");
    applyAction(s, "a", { type: "restart" });
    expect(s.status).toBe("lobby");
    expect(s.players).toHaveLength(2);
    expect(s.players.every((p) => !p.isAI && !p.ready && p.alive && p.dormId === null)).toBe(true);
    expect(s.collection["pulse"]).toBe(2);
    expect(s.pity.epic).toBe(5);
    expect(s.dorms.every((d) => d.status === "active" && d.buildings.length === 0 && d.coins === 300)).toBe(true);
    expect(s.ghosts).toHaveLength(0);
  });
});

describe("多鬼战斗系统", () => {
  it("高关卡生成多只猛鬼：数量不固定、ID 唯一、目标均为存活宿舍", () => {
    const s = makePlaying();
    const counts = new Set<number>();
    let sample: GhostState[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      s.wave = 5;
      setSeed(s, seed);
      spawnWave(s);
      counts.add(s.ghosts.length);
      if (s.ghosts.length >= 3) sample = s.ghosts;
    }
    expect(counts.size).toBeGreaterThan(1);
    expect(Math.max(...counts)).toBeGreaterThanOrEqual(3);
    expect(sample.length).toBeGreaterThanOrEqual(3);
    const ids = new Set(sample.map((g) => g.id));
    expect(ids.size).toBe(sample.length);
    const activeIds = activeDorms(s).map((d) => d.id);
    for (const g of sample) {
      expect(activeIds).toContain(g.targetDormId);
      expect(g.maxHp).toBeGreaterThan(0);
      expect(g.attack).toBeGreaterThan(0);
      expect(g.level).toBe(5);
    }
  });

  it("多鬼同时移动：同一 tick 内每只鬼都朝自己的目标宿舍前进", () => {
    const s = makePlaying();
    s.wave = 5;
    let seed = 1;
    setSeed(s, seed);
    spawnWave(s);
    while (s.ghosts.length < 2 && seed < 60) {
      seed++;
      setSeed(s, seed);
      spawnWave(s);
    }
    expect(s.ghosts.length).toBeGreaterThanOrEqual(2);
    const before = s.ghosts.map((g) => ({ x: g.x, y: g.y }));
    tick(s);
    s.ghosts.forEach((g, i) => {
      const moved = Math.abs(g.x - before[i].x) + Math.abs(g.y - before[i].y);
      expect(moved).toBeGreaterThan(0);
    });
  });

  it("多鬼同时攻击同一扇门：伤害累积", () => {
    const s = makePlaying();
    const door = dormLayout("dorm-1").door;
    const g1 = placeGhost(s, "dorm-1", door.x, door.y, { attack: 20, retargetCd: 99 });
    s.ghosts.push({ ...g1, id: "ghost-extra-2", attack: 30 });
    tick(s);
    expect(dorm(s).doorHp).toBe(1000 - 20 - 30);
  });

  it("多鬼同时攻击同一间宿舍的床铺：伤害累积", () => {
    const s = makePlaying();
    const bed = dormLayout("dorm-1").bed[0];
    const g1 = placeGhost(s, "dorm-1", bed.x, bed.y, { attack: 10, retargetCd: 99, killCd: 99 });
    s.ghosts.push({ ...g1, id: "ghost-extra-2" });
    tick(s);
    // 每只 10 攻击 ×1.2 = 12，两只共 24
    expect(dorm(s).bedHp).toBe(400 - 24);
  });

  it("鬼被击杀后正确移除；同 tick 不会重复结算死亡，部分死亡不进入下一关", () => {
    const s = makePlaying();
    const turretSlot = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "turret", x: turretSlot.x, y: turretSlot.y });
    const door = dormLayout("dorm-1").door;
    const g1 = placeGhost(s, "dorm-1", door.x, door.y, { hp: 5, maxHp: 100, attack: 10, retargetCd: 99 });
    s.ghosts.push({ ...g1, id: "ghost-extra-2", hp: 500, maxHp: 500, x: 12, y: 0 });
    tick(s);
    expect(s.ghosts.map((g) => g.id)).toEqual(["ghost-extra-2"]);
    expect(s.wave).toBe(1);
    expect(s.log.filter((l) => l.includes("被击退")).length).toBe(1);
    tick(s);
    // 已移除的鬼不会再次结算死亡
    expect(s.log.filter((l) => l.includes("被击退")).length).toBe(1);
  });

  it("所有猛鬼死亡后进入下一关，且不会重复触发", () => {
    const s = makePlaying();
    const turretSlot = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "turret", x: turretSlot.x, y: turretSlot.y });
    const door = dormLayout("dorm-1").door;
    const g1 = placeGhost(s, "dorm-1", door.x, door.y, { hp: 5, maxHp: 100, attack: 10, retargetCd: 99 });
    s.ghosts.push({ ...g1, id: "ghost-extra-2", hp: 5, maxHp: 100 });
    tick(s);
    expect(s.ghosts).toHaveLength(0);
    expect(s.wave).toBe(2);
    expect(s.interLeft).toBe(3);
    expect(s.log.filter((l) => l.includes("被击退")).length).toBe(2);
    tick(s);
    expect(s.wave).toBe(2);
    expect(s.interLeft).toBe(2);
  });

  it("猛鬼会随机切换攻击目标宿舍", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const g = singleGhost(s);
    const start = g.targetDormId;
    let changed = false;
    for (let i = 0; i < 80 && !changed; i++) {
      g.retargetCd = 1;
      g.stun = 5;
      g.rage = 0;
      tick(s);
      changed = g.targetDormId !== start;
    }
    expect(changed).toBe(true);
  });

  it("目标宿舍失守后，攻击它的猛鬼立即重新选择目标", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const g = ghost(s);
    g.targetDormId = "dorm-1";
    failDorm(s, dorm(s, "dorm-1"), "bed");
    expect(g.targetDormId).not.toBe("dorm-1");
    expect(activeDorms(s).map((d) => d.id)).toContain(g.targetDormId);
  });

  it("猛鬼技能：狂怒（力量路线）", () => {
    const s = makePlaying();
    const door = dormLayout("dorm-1").door;
    const g = placeGhost(s, "dorm-1", door.x, door.y, { path: "brute", rage: 100, retargetCd: 99 });
    tick(s);
    expect(g.boost).toBe(3);
    expect(g.rage).toBe(0);
  });

  it("猛鬼技能：寒潮冻结目标宿舍的炮塔", () => {
    const s = makePlaying();
    const turretSlot = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "turret", x: turretSlot.x, y: turretSlot.y });
    const door = dormLayout("dorm-1").door;
    const g = placeGhost(s, "dorm-1", door.x, door.y, {
      path: "frost",
      rage: 100,
      hp: 1000,
      maxHp: 1000,
      retargetCd: 99,
    });
    tick(s); // 炮塔先开火 12 伤害；随后释放寒潮
    expect(dorm(s).frozen).toBe(2);
    const hp1 = g.hp;
    expect(hp1).toBe(1000 - 12);
    tick(s); // 冻结期间炮塔不工作
    expect(g.hp).toBe(hp1);
    tick(s); // 冻结结束，炮塔恢复
    expect(g.hp).toBe(hp1 - 12);
  });

  it("猛鬼技能：诡影步无法穿过未破的房门，门破后可越过屏障闪现", () => {
    const s = makePlaying();
    for (const idx of [0, 1, 3]) {
      const sl = slot("dorm-1", idx);
      applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y });
    }
    const door = dormLayout("dorm-1").door;
    const g = placeGhost(s, "dorm-1", door.x, door.y, { path: "shade", rage: 100, retargetCd: 99 });
    tick(s);
    // 房门完好：诡影步也不能进入宿舍内部
    expect(g.x).toBe(door.x);
    expect(Math.round(g.y)).toBe(door.y);
    // 房门被撞破后：诡影步无视封门屏障闪现进入内部（门在 x=8，封门墙在 x=6..7）
    g.rage = 100;
    dorm(s).doorHp = 0;
    tick(s);
    expect(g.x).toBeLessThan(6);
    expect(Math.round(g.y)).toBe(door.y);
  });

  it("猛鬼技能：腐蚀喷涌损伤屏障与房门", () => {
    const s = makePlaying();
    const wallSlot = slot("dorm-1", 7); // (4,2)
    applyAction(s, "a", { type: "build", kind: "wall", x: wallSlot.x, y: wallSlot.y });
    placeGhost(s, "dorm-1", 4, 3, { path: "corrosive", rage: 100, retargetCd: 99 });
    tick(s);
    const wall = dorm(s).buildings.find((b) => b.kind === "wall")!;
    expect(wall.hp).toBe(160 - 45);

    const s2 = makePlaying();
    const door = dormLayout("dorm-1").door;
    placeGhost(s2, "dorm-1", door.x, door.y, {
      path: "corrosive",
      rage: 100,
      attack: 20,
      retargetCd: 99,
    });
    tick(s2);
    // 腐蚀鬼在门口：撞击 20×1.25=25，技能再侵蚀房门 30
    expect(dorm(s2).doorHp).toBe(1000 - 25 - 30);
  });

  it("鬼强度随关卡提升：总生命与攻击成长", () => {
    const s = makePlaying();
    setSeed(s, 11);
    spawnWave(s);
    const wave1Total = s.ghosts.reduce((n, g) => n + g.maxHp, 0);
    s.wave = 5;
    setSeed(s, 11);
    spawnWave(s);
    const wave5Total = s.ghosts.reduce((n, g) => n + g.maxHp, 0);
    expect(wave5Total).toBeGreaterThan(wave1Total);
    expect(Math.max(...s.ghosts.map((g) => g.attack))).toBeGreaterThan(16);
  });

  it("evolveGhost 可提升指定猛鬼的路线与成长", () => {
    const s = makePlaying();
    const g = ghost(s);
    const hp = g.maxHp;
    const atk = g.attack;
    evolveGhost(s, g.id, "corrosive");
    expect(g.path).toBe("corrosive");
    expect(g.evolution).toBe(1);
    expect(g.maxHp).toBeGreaterThan(hp);
    expect(g.attack).toBe(atk + 5);
  });
});

describe("玩家死亡与观战", () => {
  it("猛鬼在床边逐个击倒角色：优先击倒 AI 并强化猛鬼，同宿舍真人仍可继续守夜", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const d1 = dorm(s, "dorm-1");
    const ai = s.players.find((p) => p.isAI && p.dormId === "dorm-1")!;
    expect(ai).toBeTruthy();
    const bed = dormLayout("dorm-1").bed[0];
    const g = placeGhost(s, "dorm-1", bed.x, bed.y, {
      attack: 10,
      hp: 50,
      maxHp: 100,
      killCd: 1,
      retargetCd: 99,
    });
    const atkBefore = g.attack;
    tick(s);
    // AI 被击倒，鬼获得强化
    expect(ai.alive).toBe(false);
    expect(g.attack).toBe(atkBefore + 3 + Math.floor(s.wave / 2));
    expect(g.maxHp).toBe(Math.round(100 * 1.08));
    expect(g.hp).toBeGreaterThan(50);
    // 同宿舍真人仍然存活，宿舍仍在守夜，可以继续操作
    const human = s.players.find((p) => p.id === "a")!;
    expect(human.alive).toBe(true);
    expect(d1.status).toBe("active");
    expect(s.status).toBe("playing");
    const sl = slot("dorm-1", 0);
    applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y });
    expect(d1.buildings).toHaveLength(1);
  });

  it("同宿舍最后一名真人被击倒后宿舍失守；另一宿舍真人存活时对局继续，阵亡者可观战", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const d1 = dorm(s, "dorm-1");
    const ai = s.players.find((p) => p.isAI && p.dormId === "dorm-1")!;
    ai.alive = false; // 先让 AI 阵亡，仅剩真人 A
    const bed = dormLayout("dorm-1").bed[0];
    placeGhost(s, "dorm-1", bed.x, bed.y, { attack: 5, killCd: 1, retargetCd: 99 });
    tick(s);
    expect(s.players.find((p) => p.id === "a")!.alive).toBe(false);
    expect(d1.status).toBe("failed");
    expect(s.players.find((p) => p.id === "b")!.alive).toBe(true);
    expect(s.status).toBe("playing");

    // A 已阵亡：不能操作，但可以切换观战宿舍
    const sl = slot("dorm-1", 0);
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y })).toThrow("你已阵亡");
    expect(() => applyAction(s, "a", { type: "spectate", dormId: "dorm-2" })).not.toThrow();
    expect(s.players.find((p) => p.id === "a")!.spectatingDormId).toBe("dorm-2");
    expect(() => applyAction(s, "a", { type: "spectate", dormId: "dorm-404" })).toThrow("宿舍不存在");
    // 存活真人不能观战
    expect(() => applyAction(s, "b", { type: "spectate", dormId: "dorm-2" })).toThrow("尚未阵亡");
  });

  it("床铺被摧毁后同宿舍所有真人一并阵亡，整局结束并记录最高关卡", () => {
    const s = makePlaying();
    s.wave = 6;
    s.highestWave = 6;
    const d = dorm(s);
    const bed = dormLayout("dorm-1").bed[0];
    placeGhost(s, "dorm-1", bed.x, bed.y, { attack: 10, killCd: 99, retargetCd: 99 });
    d.bedHp = 1;
    tick(s);
    expect(d.bedHp).toBe(0);
    expect(d.status).toBe("failed");
    expect(s.players.filter((p) => !p.isAI).every((p) => !p.alive)).toBe(true);
    expect(s.status).toBe("ended");
    expect(s.endReason).toBe("all-humans-dead");
    expect(s.highestWave).toBe(6);
    // 结束后不能再操作，只能重开
    expect(() => applyAction(s, "a", { type: "upgrade-bed" })).toThrow("当前不在游戏中");
  });

  it("AI 宿舍失守：AI 阵亡会强化攻击它的猛鬼，但不会结束整局", () => {
    const s = makePlaying();
    const ai = s.players.find((p) => p.isAI)!;
    const aiDorm = dorm(s, ai.dormId!);
    const bed = dormLayout(aiDorm.id).bed[0];
    const g = placeGhost(s, aiDorm.id, bed.x, bed.y, {
      attack: 10,
      hp: 50,
      maxHp: 100,
      killCd: 99,
      retargetCd: 99,
    });
    const atkBefore = g.attack;
    aiDorm.bedHp = 1;
    tick(s);
    expect(aiDorm.status).toBe("failed");
    expect(ai.alive).toBe(false);
    expect(g.attack).toBeGreaterThan(atkBefore);
    expect(s.status).toBe("playing");
    expect(s.players.filter((p) => !p.isAI).every((p) => p.alive)).toBe(true);
  });

  it("下一关开始时阵亡角色恢复状态，可重新参战", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const d1 = dorm(s, "dorm-1");
    failDorm(s, d1, "bed");
    expect(s.players.find((p) => p.id === "a")!.alive).toBe(false);
    expect(s.status).toBe("playing");
    // 剩余猛鬼被击退 → 进入下一关，所有角色恢复
    s.ghosts.forEach((g) => {
      g.hp = 0;
    });
    tick(s);
    expect(s.wave).toBe(2);
    expect(s.players.every((p) => p.alive)).toBe(true);
    expect(d1.status).toBe("active");
    expect(s.players.find((p) => p.id === "a")!.spectatingDormId).toBeNull();
  });
});

describe("地面奖励品质与类型", () => {
  function sampleLoot(wave: number, seeds = 80): GroundLoot[] {
    const s = makePlaying();
    const all: GroundLoot[] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      s.wave = wave;
      setSeed(s, seed);
      spawnWave(s);
      all.push(...s.groundLoot);
    }
    return all;
  }

  it("四档品质：普通/稀有/史诗/传说都会出现，高关卡高品质占比提高", () => {
    const low = sampleLoot(1);
    const high = sampleLoot(12);
    const qualities = new Set(high.map((l) => l.quality));
    for (const q of ["common", "rare", "epic", "legendary"] as const) {
      expect(qualities.has(q)).toBe(true);
    }
    const ratio = (list: GroundLoot[]) =>
      list.filter((l) => l.quality === "epic" || l.quality === "legendary").length / list.length;
    expect(ratio(high)).toBeGreaterThan(ratio(low));
  });

  it("奖励类型包含金币、科技、维修、免费炮塔与道具", () => {
    const kinds = new Set(sampleLoot(12, 120).map((l) => l.kind));
    for (const k of ["coins", "tech", "repair", "tower", "item"] as const) {
      expect(kinds.has(k)).toBe(true);
    }
  });

  it("领取免费炮塔奖励会在本宿舍空位建造对应等级炮塔", () => {
    const s = makePlaying();
    const d = dorm(s);
    const cell = { x: 12, y: 8 };
    s.groundLoot = [
      { id: "loot-tower-1", kind: "tower", quality: "epic", amount: 2, x: cell.x, y: cell.y, claimedBy: null },
    ];
    const coinsBefore = d.coins;
    standAt(s.players.find((p) => p.id === "a")!, s.groundLoot[0]);
    applyAction(s, "a", { type: "pickup-loot", lootId: "loot-tower-1" });
    expect(d.buildings).toHaveLength(1);
    expect(d.buildings[0]).toMatchObject({ kind: "turret", level: 2, maxHp: 200, hp: 200 });
    expect(d.coins).toBe(coinsBefore);
  });

  it("建筑位已满时炮塔奖励折算为金币", () => {
    const s = makePlaying();
    const d = dorm(s);
    d.coins = 10000;
    for (const sl of dormLayout("dorm-1").slots.slice(0, 6)) {
      applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y });
    }
    const cell = { x: 12, y: 8 };
    s.groundLoot = [
      { id: "loot-tower-2", kind: "tower", quality: "common", amount: 1, x: cell.x, y: cell.y, claimedBy: null },
    ];
    const coinsBefore = d.coins;
    standAt(s.players.find((p) => p.id === "a")!, s.groundLoot[0]);
    applyAction(s, "a", { type: "pickup-loot", lootId: "loot-tower-2" });
    expect(d.buildings).toHaveLength(6);
    expect(d.coins).toBe(coinsBefore + 60);
  });

  it("领取道具奖励会进入同宿舍共享背包，队友可以使用", () => {
    const s = makePlaying();
    const d = dorm(s);
    const cell = { x: 12, y: 8 };
    s.groundLoot = [
      {
        id: "loot-item-1",
        kind: "item",
        quality: "epic",
        amount: 1,
        x: cell.x,
        y: cell.y,
        claimedBy: null,
        itemBaseId: "pulse",
      },
    ];
    standAt(s.players.find((p) => p.id === "a")!, s.groundLoot[0]);
    applyAction(s, "a", { type: "pickup-loot", lootId: "loot-item-1" });
    expect(d.inventory).toHaveLength(1);
    expect(d.inventory[0].baseId).toBe("pulse");
    // 同宿舍另一名真人可以使用这件道具
    const g = singleGhost(s);
    g.targetDormId = "dorm-1";
    g.hp = 100;
    applyAction(s, "b", { type: "use-item", itemId: d.inventory[0].id });
    expect(s.ghosts).toHaveLength(0);
  });
});

describe("AI 伙伴行为", () => {
  /** 找一间只有 AI 入住的宿舍（没有真人同住） */
  function aiOnlyDorm(s: MatchState): { ai: PlayerState; d: DormState } {
    const ai = s.players.find(
      (p) => p.isAI && !s.players.some((x) => !x.isAI && x.dormId === p.dormId),
    )!;
    return { ai, d: dorm(s, ai.dormId!) };
  }

  it("AI 会在自己的宿舍定期建造基础炮塔，并扣除本宿舍共享金币", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const { d: aiDorm } = aiOnlyDorm(s);
    s.groundLoot = [];
    aiDorm.buildings = [];
    aiDorm.coins = 300;
    for (let i = 0; i < 18; i++) tick(s);
    const turrets = aiDorm.buildings.filter((b) => b.kind === "turret");
    expect(turrets).toHaveLength(1);
    expect(aiDorm.coins).toBe(300 + 18 * 3 - buildingInfo.turret.cost);
    expect(dormLayout(aiDorm.id).slots).toContainEqual({ x: turrets[0].x, y: turrets[0].y });
  });

  it("AI 金币不足时不会建造（不绕过服务端资源校验）", () => {
    const s = makePlaying();
    const ai = s.players.find((p) => p.isAI)!;
    const aiDorm = dorm(s, ai.dormId!);
    s.groundLoot = [];
    aiDorm.buildings = [];
    aiDorm.coins = 0;
    for (let i = 0; i < 18; i++) tick(s);
    // 18 秒经济收入 54 金币，仍不足炮塔造价 80
    expect(aiDorm.coins).toBe(54);
    expect(aiDorm.buildings).toHaveLength(0);
  });

  it("AI 不会无限刷资源：收入只来自正常经济与拾取额度", () => {
    const s = makePlaying();
    const ai = s.players.find((p) => p.isAI)!;
    const aiDorm = dorm(s, ai.dormId!);
    s.groundLoot = [];
    aiDorm.buildings = [];
    aiDorm.coins = 0;
    for (let i = 0; i < 10; i++) tick(s);
    expect(aiDorm.coins).toBe(10 * 3);
  });

  it("阵亡的 AI 不再建造或拾取，同宿舍真人仍可继续守夜", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const ai = s.players.find((p) => p.isAI && p.dormId === "dorm-1")!;
    const d1 = dorm(s, "dorm-1");
    const bed = dormLayout("dorm-1").bed[0];
    placeGhost(s, "dorm-1", bed.x, bed.y, { attack: 5, killCd: 1, retargetCd: 99 });
    tick(s);
    expect(ai.alive).toBe(false);
    expect(s.players.find((p) => p.id === "a")!.alive).toBe(true);
    expect(d1.status).toBe("active");
    // 移走猛鬼干扰，重置宿舍后继续推进 18 秒：阵亡 AI 不会建造
    s.ghosts = [];
    s.groundLoot = [];
    d1.buildings = [];
    d1.coins = 300;
    for (let i = 0; i < 18; i++) tick(s);
    expect(d1.buildings).toHaveLength(0);
    expect(d1.coins).toBe(300 + 18 * 3);
    expect(s.players.find((p) => p.id === "a")!.alive).toBe(true);
  });

  it("AI 与真人同宿舍时参与走廊奖励竞争，真人仍可拾取其他奖励", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const ai = s.players.find((p) => p.isAI && p.dormId === "dorm-1")!;
    for (let i = 0; i < 4; i++) tick(s);
    const aiClaimed = s.groundLoot.filter((l) => l.claimedBy === ai.id);
    expect(aiClaimed).toHaveLength(1);
    expect(ai.pickupsThisWave).toBe(1);
    const humanLoot = s.groundLoot.find((l) => !l.claimedBy);
    expect(humanLoot).toBeTruthy();
    standAt(s.players.find((p) => p.id === "a")!, humanLoot!);
    applyAction(s, "a", { type: "pickup-loot", lootId: humanLoot!.id });
    expect(humanLoot!.claimedBy).toBe("a");
  });
});
