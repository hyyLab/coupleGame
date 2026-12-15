import { describe, expect, it } from "vitest";
import {
  advancePlayer,
  applyAction,
  createMatch,
  finishDormPick,
  normalizeMatchState,
  placePlayerAtCell,
  playerCanStandAt,
  respawnPlayer,
  setSeed,
  spawnWave,
  syncMovement,
  tick,
} from "../worker/game";
import {
  BED_REACH,
  DORM_PICK_SECONDS,
  PICKUP_RANGE,
  PLAYER_SPEED,
  dormFreeCells,
  dormLayout,
  isCorridorCell,
  isDormInterior,
} from "../src/game/catalog";
import type { GroundLoot, MatchState, PlayerState } from "../src/game/types";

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
    const p = player(s, id);
    p.dormId = dormId;
    respawnPlayer(s, p);
  }
  finishDormPick(s);
  return s;
}

/** 刚开局、仍处于 30 秒选房阶段的权威状态：所有角色都在走廊（房间外） */
function makePickPhase(seed = 1): MatchState {
  const s = createMatch("ROOM1");
  s.players = [
    { id: "a", name: "A", ready: true, alive: true, dormId: null },
    { id: "b", name: "B", ready: true, alive: true, dormId: null },
  ];
  setSeed(s, seed);
  applyAction(s, "a", { type: "start" });
  return s;
}

function player(s: MatchState, id: string): PlayerState {
  return s.players.find((p) => p.id === id)!;
}

function lootOf(s: MatchState, index = 0): GroundLoot {
  return s.groundLoot[index];
}

/** 模拟经过了 ms 毫秒后，玩家再次发送移动意图（服务端按真实时间结算上一段位移） */
function moveAfter(s: MatchState, id: string, ms: number, dx: number, dy: number): void {
  player(s, id).moveAt = Date.now() - ms;
  applyAction(s, id, { type: "move", dx, dy });
}

/** 把玩家放到指定格中心并清空方向 */
function stand(s: MatchState, id: string, cx: number, cy: number): PlayerState {
  const p = player(s, id);
  placePlayerAtCell(p, cx, cy);
  return p;
}

describe("玩家移动系统（服务端权威）", () => {
  it("开局时所有角色（含 AI）都出生在走廊房间外，未入住、未上床、方向为零，且不刷怪/奖励", () => {
    const s = makePickPhase();
    expect(s.players).toHaveLength(6);
    expect(s.pickLeft).toBe(DORM_PICK_SECONDS);
    expect(s.pickLeft).toBe(30);
    expect(s.ghosts).toHaveLength(0);
    expect(s.groundLoot).toHaveLength(0);
    for (const p of s.players) {
      expect(p.dormId).toBeNull();
      expect(typeof p.x).toBe("number");
      expect(typeof p.y).toBe("number");
      expect(p.inBed).toBe(false);
      expect(p.moveDx).toBe(0);
      expect(p.moveDy).toBe(0);
      const cx = Math.floor(p.x!);
      const cy = Math.floor(p.y!);
      // 在走廊（房间外）且可站立
      expect(isCorridorCell(cx, cy)).toBe(true);
      expect(playerCanStandAt(p, cx, cy)).toBe(true);
      // 所有角色出生点互不重叠
      for (const o of s.players) {
        if (o.id !== p.id) expect(Math.hypot(p.x! - o.x!, p.y! - o.y!)).toBeGreaterThan(0.5);
      }
    }
  });

  it("选房阶段：走进任意宿舍内部即入住、可换房；超时锁定并刷新走廊奖励与猛鬼", () => {
    const s = makePickPhase(5);
    const a = player(s, "a");
    const b = player(s, "b");
    // 走进 dorm-1 内部格 → 立即入住
    stand(s, "a", 7, 3);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBe("dorm-1");
    expect(s.log.some((l) => l.includes("走进了"))).toBe(true);
    // 走回走廊 → 取消入住，可重新选择
    stand(s, "a", 12, 8);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBeNull();
    // 选房期内可以走进另一间宿舍（dorm-2 内部 x=16..22，y=1..5）
    stand(s, "a", 16, 3);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBe("dorm-2");
    // B 一直留在走廊未入住
    expect(b.dormId).toBeNull();
    // 选房倒计时 30 秒逐秒递减，归零时自动分配并刷新奖励与猛鬼
    const base = Date.now();
    for (let i = 0; i < DORM_PICK_SECONDS; i++) {
      tick(s, base + (i + 1) * 1000);
      if (i < DORM_PICK_SECONDS - 1) expect(s.pickLeft).toBe(DORM_PICK_SECONDS - i - 1);
    }
    expect(s.pickLeft).toBe(0);
    expect(a.dormId).toBe("dorm-2");
    expect(b.dormId).toBe("dorm-2");
    expect(s.groundLoot.length).toBeGreaterThan(0);
    expect(s.ghosts.length).toBeGreaterThanOrEqual(1);
    // 选房结束后归属锁定：再走进其他宿舍不会改变
    stand(s, "a", 7, 3);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBe("dorm-2");
  });

  it("选房阶段 AI 伙伴也从走廊出发走进目标宿舍，每间宿舍不超过 2 人", () => {
    const s = makePickPhase(11);
    const base = Date.now();
    for (let i = 0; i < 15; i++) tick(s, base + (i + 1) * 1000);
    expect(s.pickLeft).toBeGreaterThan(0);
    const ais = s.players.filter((p) => p.isAI);
    expect(ais).toHaveLength(4);
    for (const ai of ais) {
      expect(ai.dormId).toBeTruthy();
      const layout = dormLayout(ai.dormId!);
      expect(isDormInterior(layout, Math.floor(ai.x!), Math.floor(ai.y!))).toBe(true);
    }
    for (const d of s.dorms) {
      expect(s.players.filter((p) => p.dormId === d.id).length).toBeLessThanOrEqual(2);
    }
  });

  it("选房超时后未入住真人自动分配，但位置仍留在走廊（需自己走进宿舍）", () => {
    const s = makePickPhase(3);
    const base = Date.now();
    for (let i = 0; i < DORM_PICK_SECONDS; i++) tick(s, base + (i + 1) * 1000);
    expect(s.pickLeft).toBe(0);
    const a = player(s, "a");
    const b = player(s, "b");
    expect(a.dormId).toBeTruthy();
    expect(b.dormId).toBe(a.dormId);
    // 位置仍在走廊出生区（未瞬移进宿舍）
    expect(isCorridorCell(Math.floor(a.x!), Math.floor(a.y!))).toBe(true);
    expect(isCorridorCell(Math.floor(b.x!), Math.floor(b.y!))).toBe(true);
    // 锁定后只能进自己宿舍：其他宿舍内部不可站立，自己宿舍可站立
    const own = dormLayout(a.dormId!);
    const other = dormLayout(a.dormId === "dorm-1" ? "dorm-2" : "dorm-1");
    expect(playerCanStandAt(a, own.ox, own.oy)).toBe(true);
    expect(playerCanStandAt(a, other.ox, other.oy)).toBe(false);
  });

  it("未入住走廊时不能建造/升级/拾取，但可以自由移动", () => {
    const s = makePickPhase(2);
    const sl = dormLayout("dorm-1").slots[0];
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y })).toThrow("尚未进入宿舍");
    expect(() => applyAction(s, "a", { type: "upgrade-bed" })).toThrow("尚未进入宿舍");
    // 走廊上的公共奖励：未入住时不能拾取
    s.groundLoot.push({ id: "loot-test", kind: "coins", quality: "common", amount: 30, x: 12, y: 10, claimedBy: null });
    stand(s, "a", 12, 10);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: "loot-test" })).toThrow("尚未进入宿舍");
    // 但可以正常移动
    const a = player(s, "a");
    const y0 = a.y!;
    applyAction(s, "a", { type: "move", dx: 0, dy: -1 });
    expect(a.moveDy).toBe(-1);
    moveAfter(s, "a", 500, 0, -1);
    expect(y0 - a.y!).toBeCloseTo(PLAYER_SPEED * 0.5, 1);
  });

  it("高频位置同步 syncMovement 只结算移动，不推进关卡逻辑/倒计时", () => {
    const s = makePickPhase(4);
    const a = player(s, "a");
    const now = Date.now();
    const y0 = a.y!;
    applyAction(s, "a", { type: "move", dx: 0, dy: -1 });
    a.moveAt = now - 250;
    syncMovement(s, now);
    // 0.25 秒 × 4 格/秒 = 1 格
    expect(y0 - a.y!).toBeCloseTo(PLAYER_SPEED * 0.25, 1);
    expect(s.elapsed).toBe(0);
    expect(s.pickLeft).toBe(DORM_PICK_SECONDS);
    expect(s.ghosts).toHaveLength(0);
    // 再同步 250ms 继续前进
    const y1 = a.y!;
    a.moveAt = now - 250;
    syncMovement(s, now);
    expect(y1 - a.y!).toBeCloseTo(PLAYER_SPEED * 0.25, 1);
    expect(s.elapsed).toBe(0);
  });

  it("未上床可以自由移动：按真实时间结算，速度不超过 PLAYER_SPEED", () => {
    const s = makePlaying();
    const a = player(s, "a");
    const x0 = a.x!;
    applyAction(s, "a", { type: "move", dx: 1, dy: 0 });
    expect(a.moveDx).toBe(1);
    // 0.5 秒后应前进 4 × 0.5 = 2 格
    moveAfter(s, "a", 500, 1, 0);
    expect(a.x! - x0).toBeCloseTo(PLAYER_SPEED * 0.5, 1);
    expect(a.y!).toBeCloseTo(1.5, 5);
    // 0.1 秒后只前进 0.4 格
    const x1 = a.x!;
    moveAfter(s, "a", 100, 1, 0);
    expect(a.x! - x1).toBeCloseTo(0.4, 1);
  });

  it("斜向移动会归一化，总速度不超上限", () => {
    const s = makePlaying();
    const a = stand(s, "a", 1, 1); // 中心 (1.5, 1.5)，右下方有空地
    applyAction(s, "a", { type: "move", dx: 1, dy: 1 });
    expect(Math.hypot(a.moveDx!, a.moveDy!)).toBeCloseTo(1, 5);
    moveAfter(s, "a", 500, 0, 0);
    const dist = Math.hypot(a.x! - 1.5, a.y! - 1.5);
    expect(dist).toBeCloseTo(PLAYER_SPEED * 0.5, 1);
    expect(a.x! - 1.5).toBeGreaterThan(1.2);
    expect(a.y! - 1.5).toBeGreaterThan(1.2);
  });

  it("移动边界与碰撞：不能穿出宿舍/地图、不能走进床铺、不能进入其他宿舍", () => {
    const s = makePlaying();
    // 1) 向左、向上撞墙：停在宿舍内边缘
    const a = stand(s, "a", 1, 1);
    applyAction(s, "a", { type: "move", dx: -1, dy: 0 });
    moveAfter(s, "a", 2000, -1, 0);
    expect(a.x!).toBeGreaterThanOrEqual(1.0);
    expect(a.x!).toBeLessThan(1.1);
    applyAction(s, "a", { type: "move", dx: 0, dy: -1 });
    moveAfter(s, "a", 2000, 0, 0);
    expect(a.y!).toBeGreaterThanOrEqual(1.0);
    expect(a.y!).toBeLessThan(1.1);

    // 2) 床铺格 (2,3) 不可进入：从 (2,2) 向下走会被床挡住
    const b = stand(s, "b", 2, 2);
    applyAction(s, "b", { type: "move", dx: 0, dy: 1 });
    moveAfter(s, "b", 1500, 0, 0);
    expect(b.y!).toBeLessThan(3.0);
    expect(b.y!).toBeGreaterThanOrEqual(2.0);

    // 3) 其他宿舍的门不可进入：走廊 (14,3) 向右是 dorm-2 的门 (15,3)
    const a2 = stand(s, "a", 14, 3);
    expect(playerCanStandAt(a2, 15, 3)).toBe(false);
    applyAction(s, "a", { type: "move", dx: 1, dy: 0 });
    moveAfter(s, "a", 1500, 0, 0);
    expect(a2.x!).toBeLessThan(15.0);
    expect(a2.x!).toBeGreaterThanOrEqual(14.0);
  });

  it("可以从自己宿舍走到房门和走廊，建筑不阻挡玩家", () => {
    const s = makePlaying();
    const a = stand(s, "a", 7, 3);
    // (7,3) 是宿舍内空地，右侧 (8,3) 是自己房门，(9,3) 是走廊
    expect(playerCanStandAt(a, 8, 3)).toBe(true);
    expect(playerCanStandAt(a, 9, 3)).toBe(true);
    applyAction(s, "a", { type: "move", dx: 1, dy: 0 });
    moveAfter(s, "a", 600, 0, 0);
    expect(Math.floor(a.x!)).toBeGreaterThanOrEqual(9);

    // 在 (7,2) 建炮塔后玩家仍可穿过该格（不会把玩家卡死）
    applyAction(s, "b", { type: "build", kind: "turret", x: 7, y: 2 });
    const b = stand(s, "b", 7, 1);
    applyAction(s, "b", { type: "move", dx: 0, dy: 1 });
    moveAfter(s, "b", 250, 0, 0);
    expect(Math.floor(b.y!)).toBe(2);
  });

  it("防作弊：超范围输入被限幅、伪造坐标被忽略、时间跳跃被上限截断", () => {
    const s = makePlaying();
    const a = stand(s, "a", 1, 1);

    // 1) dx=999 / dy=-999 被归一化为单位方向，0.5 秒只走 2 格
    moveAfter(s, "a", 500, 999, -999);
    expect(Math.hypot(a.moveDx!, a.moveDy!)).toBeLessThanOrEqual(1.0001);
    const moved = Math.hypot(a.x! - 1.5, a.y! - 1.5);
    expect(moved).toBeLessThanOrEqual(PLAYER_SPEED * 0.5 + 0.05);

    // 2) 伪造坐标字段不会被采纳（先停稳，再带伪造 x/y 发送移动意图）
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    const before = { x: a.x!, y: a.y! };
    applyAction(s, "a", { type: "move", dx: 0, dy: 0, x: 20, y: 3 } as unknown as Parameters<typeof applyAction>[2]);
    expect(a.x).toBe(before.x);
    expect(a.y).toBe(before.y);

    // 3) NaN / 非法输入视为停止
    applyAction(s, "a", { type: "move", dx: Number.NaN, dy: 2 });
    expect(a.moveDx).toBe(0);
    expect(a.moveDy).toBe(0);
    const posAfterNaN = { x: a.x!, y: a.y! };
    moveAfter(s, "a", 500, Number.NaN, Number.NaN);
    expect(a.x).toBe(posAfterNaN.x);
    expect(a.y).toBe(posAfterNaN.y);

    // 4) 把 moveAt 改到 60 秒前想瞬移：单次最多结算 2 秒（8 格），且仍受碰撞/边界约束
    const b = stand(s, "b", 1, 1);
    applyAction(s, "b", { type: "move", dx: 1, dy: 0 });
    b.moveAt = Date.now() - 60_000;
    applyAction(s, "b", { type: "move", dx: 0, dy: 0 });
    expect(b.x! - 1.5).toBeLessThanOrEqual(PLAYER_SPEED * 2 + 0.05);
    expect(b.x!).toBeLessThan(8.05);
    expect(playerCanStandAt(b, Math.floor(b.x!), Math.floor(b.y!))).toBe(true);
  });

  it("上床交互：远离床被拒绝，走到床边后上床并吸附床中心；上床后不能移动", () => {
    const s = makePlaying();
    const a = stand(s, "a", 6, 1);
    expect(() => applyAction(s, "a", { type: "bed" })).toThrow("请先走到床边再上床");

    // 走到 (1,2) 中心 (1.5,2.5)，距离床格 (1,3) 中心 1.0 ≤ BED_REACH
    stand(s, "a", 1, 2);
    expect(BED_REACH).toBeGreaterThanOrEqual(1);
    applyAction(s, "a", { type: "bed" });
    expect(a.inBed).toBe(true);
    expect(a.x).toBe(1.5);
    expect(a.y).toBe(3.5);
    expect(a.moveDx).toBe(0);
    expect(a.moveDy).toBe(0);
    expect(s.log[0]).toContain("上床");
    expect(() => applyAction(s, "a", { type: "bed" })).toThrow("你已经在床上了");

    // 上床后发送移动指令被拒绝，坐标不变
    expect(() => applyAction(s, "a", { type: "move", dx: 1, dy: 0 })).toThrow("已上床，本关内不能再移动");
    // 即使服务端方向被异常写成非零，tick 也不会移动已上床玩家
    a.moveDx = 1;
    a.moveAt = Date.now() - 1000;
    tick(s, Date.now());
    expect(a.x).toBe(1.5);
    expect(a.y).toBe(3.5);
    expect(advancePlayer(s, a, 1)).toBe(false);
  });

  it("上床后仍可通过 UI 建造、升级床铺、开盒与使用道具", () => {
    const s = makePlaying();
    const a = stand(s, "a", 1, 2);
    applyAction(s, "a", { type: "bed" });
    expect(a.inBed).toBe(true);
    const slot = dormLayout("dorm-1").slots[0];
    applyAction(s, "a", { type: "build", kind: "turret", x: slot.x, y: slot.y });
    expect(s.dorms[0].buildings).toHaveLength(1);
    const levelBefore = s.dorms[0].bedLevel;
    applyAction(s, "a", { type: "upgrade-bed" });
    expect(s.dorms[0].bedLevel).toBe(levelBefore + 1);
    s.dorms[0].coins = 500;
    applyAction(s, "a", { type: "open-box", box: "normal" });
    expect(s.boxesOpened).toBe(1);
    // 但不能再拾取走廊奖励（本关内无法移动去靠近，上床状态优先拒绝）
    const loot = lootOf(s, 0);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: loot.id })).toThrow("已上床，本关内无法移动拾取");
  });

  it("上床后本关锁定：直到过关重置才解除并回到宿舍出生点", () => {
    const s = makePlaying();
    const a = stand(s, "a", 1, 2);
    applyAction(s, "a", { type: "bed" });
    expect(a.inBed).toBe(true);

    // 本关内多次 tick 仍然锁定
    for (let i = 0; i < 3; i++) tick(s);
    expect(a.inBed).toBe(true);

    // 击退全部猛鬼 → 过关重置：解除锁定、回到宿舍出生点、恢复可移动
    for (const g of s.ghosts) g.hp = 0;
    tick(s);
    expect(s.wave).toBe(2);
    expect(a.inBed).toBe(false);
    const spawn = dormFreeCells("dorm-1")[0];
    expect(a.x).toBe(spawn.x + 0.5);
    expect(a.y).toBe(spawn.y + 0.5);
    applyAction(s, "a", { type: "move", dx: 1, dy: 0 });
    expect(a.moveDx).toBe(1);
    moveAfter(s, "a", 500, 0, 0);
    expect(a.x!).toBeGreaterThanOrEqual(spawn.x + 0.5 + 1.9);
  });

  it("真实位置拾取走廊奖励：距离太远被拒绝，走到同格/相邻/对角相邻才可拾取", () => {
    const s = makePlaying(7);
    const a = stand(s, "a", 1, 1);
    // 选一件位于走廊中部、四周都在走廊内的奖励，避免测试走位落到其他宿舍
    const loot = s.groundLoot.find((l) => l.x >= 10 && l.x <= 12 && l.y >= 3 && l.y <= 13)!;
    expect(loot).toBeTruthy();
    expect(loot.x).toBeGreaterThanOrEqual(9);
    expect(loot.x).toBeLessThanOrEqual(14);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: loot.id })).toThrow("距离太远");
    expect(loot.claimedBy).toBeFalsy();
    // 距离 2 格（正交第二格）仍太远
    placePlayerAtCell(a, loot.x + 2, loot.y);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: loot.id })).toThrow("距离太远");
    // 对角相邻（欧氏距离 √2 ≈ 1.414 ≤ 1.5）→ 成功，奖励计入 A 所在宿舍
    placePlayerAtCell(a, loot.x + 1, loot.y + 1);
    const before = { coins: s.dorms[0].coins, tech: s.dorms[0].tech, door: s.dorms[0].doorHp };
    applyAction(s, "a", { type: "pickup-loot", lootId: loot.id });
    expect(loot.claimedBy).toBe("a");
    expect(a.pickupsThisWave).toBe(1);
    expect(PICKUP_RANGE).toBeGreaterThanOrEqual(Math.SQRT2);
    if (loot.kind === "coins") expect(s.dorms[0].coins).toBe(before.coins + loot.amount);
    else if (loot.kind === "tech") expect(s.dorms[0].tech).toBe(before.tech + loot.amount);
    else if (loot.kind === "repair") expect(s.dorms[0].doorHp).toBeGreaterThanOrEqual(before.door);
  });

  it("AI 伙伴由系统控制，也有合法坐标且不受移动距离限制", () => {
    const s = makePlaying(7, "dorm-1", "dorm-2");
    for (const ai of s.players.filter((p) => p.isAI)) {
      expect(typeof ai.x).toBe("number");
      expect(typeof ai.y).toBe("number");
      expect(ai.inBed).toBe(false);
      expect(() => applyAction(s, ai.id, { type: "move", dx: 1, dy: 0 })).toThrow("AI 不能执行玩家操作");
    }
    // 走廊公共奖励会被 AI 正常拾取（系统行为，不受距离限制），奖励计入 AI 所在宿舍
    for (let i = 0; i < 4; i++) tick(s);
    const claimedByAI = s.groundLoot.some((l) => l.claimedBy && l.claimedBy.startsWith("ai-"));
    expect(claimedByAI).toBe(true);
  });

  it("旧存档缺少坐标/上床字段时自动补齐合法状态；已上床状态在恢复后保持锁定", () => {
    const s = makePlaying(3);
    const a = stand(s, "a", 1, 2);
    applyAction(s, "a", { type: "bed" });
    const b = player(s, "b");
    placePlayerAtCell(b, 4, 1);

    const raw = JSON.parse(JSON.stringify(s));
    // 模拟旧版本存档：删除 a 的坐标与上床字段
    const rawA = raw.players.find((p: PlayerState) => p.id === "a");
    delete rawA.x;
    delete rawA.y;
    delete rawA.inBed;
    delete rawA.moveDx;
    delete rawA.moveDy;
    delete rawA.moveAt;

    const restored = normalizeMatchState(raw)!;
    const ra = restored.players.find((p) => p.id === "a")!;
    const rb = restored.players.find((p) => p.id === "b")!;
    // a 被补齐到宿舍内合法格、未上床
    expect(typeof ra.x).toBe("number");
    expect(typeof ra.y).toBe("number");
    expect(ra.inBed).toBe(false);
    expect(playerCanStandAt(ra, Math.floor(ra.x!), Math.floor(ra.y!))).toBe(true);
    // b 的坐标原样保留
    expect(rb.x).toBe(4.5);
    expect(rb.y).toBe(1.5);

    // 正常存档里的上床锁定与坐标原样保留
    const restored2 = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    const ra2 = restored2.players.find((p) => p.id === "a")!;
    expect(ra2.inBed).toBe(true);
    expect(ra2.x).toBe(1.5);
    expect(ra2.y).toBe(3.5);
    expect(() => applyAction(restored2, "a", { type: "move", dx: 1, dy: 0 })).toThrow("已上床，本关内不能再移动");
  });

  it("旧版宿舍内奖励迁移到走廊公共区域（顶层 groundLoot），不再挂在宿舍上", () => {
    const s = makePlaying(5);
    const raw = JSON.parse(JSON.stringify(s)) as Record<string, unknown> & {
      dorms: (Record<string, unknown> & { groundLoot?: unknown[] })[];
    };
    delete raw.groundLoot;
    raw.dorms[0].groundLoot = [{ id: "legacy-1", kind: "coins", quality: "rare", amount: 60, x: 3, y: 3, claimedBy: null }];
    const restored = normalizeMatchState(raw)!;
    expect(restored.groundLoot).toHaveLength(1);
    const loot = restored.groundLoot[0];
    expect(loot.id).toBe("legacy-1");
    expect(loot.kind).toBe("coins");
    expect(loot.quality).toBe("rare");
    expect(loot.x).toBeGreaterThanOrEqual(9);
    expect(loot.x).toBeLessThanOrEqual(14);
    expect(loot.y).toBeGreaterThanOrEqual(2);
    expect(loot.y).toBeLessThanOrEqual(15);
    expect((restored.dorms[0] as unknown as Record<string, unknown>).groundLoot).toBeUndefined();
  });
});
