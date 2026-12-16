import { describe, expect, it } from "vitest";
import {
  advancePlayer,
  applyAction,
  createMatch,
  finishDormPick,
  normalizeMatchState,
  placePlayerAtCell,
  playerCanStandAt,
  setSeed,
  syncMovement,
  tick,
} from "../worker/game";
import {
  BED_REACH,
  DORM_PICK_SECONDS,
  PICKUP_RANGE,
  PLAYER_SPEED,
  corridorLootCells,
  dormLayout,
  isCorridorCell,
  isDormInterior,
} from "../src/game/catalog";
import type { DormState, GroundLoot, MatchState, PlayerState } from "../src/game/types";

/** 把角色安置到其宿舍的床上（模拟准备阶段已走到床边并上床） */
function putInBed(p: PlayerState, dormId?: string): void {
  if (dormId) p.dormId = dormId;
  const layout = dormLayout(p.dormId!);
  p.inBed = true;
  p.x = layout.bed[0].x + 0.5;
  p.y = layout.bed[0].y + 0.5;
  p.moveDx = 0;
  p.moveDy = 0;
  p.moveAt = Date.now();
}

/**
 * 开局并跳过 30 秒准备阶段：两名真人分别入住指定宿舍（默认未上床，可在宿舍内自由走动），
 * AI 默认直接安置到床上（aiInBed=false 时留在走廊继续由系统控制走向目标宿舍）。
 */
function makePlaying(
  seed = 1,
  dormA = "dorm-1",
  dormB = "dorm-1",
  opts: { bed?: boolean; aiInBed?: boolean } = {},
): MatchState {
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
    const cell = dormLayout(dormId).slots[0];
    placePlayerAtCell(p, cell.x, cell.y);
  }
  if (opts.bed) for (const p of s.players.filter((x) => !x.isAI)) putInBed(p);
  finishDormPick(s);
  if (opts.aiInBed !== false) {
    for (const ai of s.players.filter((x) => x.isAI)) putInBed(ai, ai.aiTargetDormId ?? "dorm-6");
  }
  return s;
}

/** 刚开局、仍处于 30 秒准备阶段的权威状态：所有角色都在走廊（房间外） */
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

function dormOf(s: MatchState, id: string): DormState {
  return s.dorms.find((d) => d.id === id)!;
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

/** 让玩家走到床边并上床（dorm-1 的床边可站立格为 bedApproach (4,2)，床在 (2,2)(3,2)） */
function goToBed(s: MatchState, id: string): PlayerState {
  const p = player(s, id);
  const approach = dormLayout(p.dormId!).bedApproach;
  stand(s, id, approach.x, approach.y);
  applyAction(s, id, { type: "bed" });
  return p;
}

describe("玩家移动系统（服务端权威）", () => {
  it("开局时所有角色（含 AI）都出生在走廊房间外，未入住、未上床、方向为零；不刷怪，但走廊奖励开局即刷新", () => {
    const s = makePickPhase();
    expect(s.players).toHaveLength(6);
    expect(s.pickLeft).toBe(DORM_PICK_SECONDS);
    expect(s.pickLeft).toBe(30);
    expect(s.ghosts).toHaveLength(0);
    expect(s.groundLoot.length).toBeGreaterThan(0);
    const lootPool = new Set(corridorLootCells().map((c) => `${c.x},${c.y}`));
    for (const l of s.groundLoot) {
      expect(isCorridorCell(l.x, l.y)).toBe(true);
      expect(lootPool.has(`${l.x},${l.y}`)).toBe(true);
      expect(l.claimedBy).toBeFalsy();
    }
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

  it("准备阶段：走进任意宿舍内部即入住、回走廊保留、可换房；超时锁定后归属不再变化", () => {
    const s = makePickPhase(5);
    const a = player(s, "a");
    const b = player(s, "b");
    // 走进 dorm-1 内部格 (5,3) → 立即入住
    stand(s, "a", 5, 3);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBe("dorm-1");
    expect(s.log.some((l) => l.includes("走进了"))).toBe(true);
    // 走回走廊 → 保留已选宿舍（可回走廊捡奖励，再回宿舍上床）
    stand(s, "a", 30, 20);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBe("dorm-1");
    // 准备期内可以走进另一间宿舍（dorm-2 内部：上方横条 x=36..62，y=1..4）
    stand(s, "a", 50, 3);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBe("dorm-2");
    // B 一直留在走廊未入住
    expect(b.dormId).toBeNull();
    // 准备倒计时 30 秒逐秒递减，归零时自动分配未入住真人并刷出猛鬼；奖励不会重新刷新
    const base = Date.now();
    for (let i = 0; i < DORM_PICK_SECONDS; i++) {
      tick(s, base + (i + 1) * 1000);
      if (i < DORM_PICK_SECONDS - 1) expect(s.pickLeft).toBe(DORM_PICK_SECONDS - i - 1);
    }
    expect(s.pickLeft).toBe(0);
    expect(a.dormId).toBe("dorm-2");
    expect(b.dormId).toBe("dorm-2");
    expect(s.ghosts.length).toBeGreaterThanOrEqual(1);
    // 奖励开局就存在，未被拾取的仍在原地（没有在 30 秒后再补刷一批）
    expect(s.groundLoot.some((l) => !l.claimedBy)).toBe(true);
    // 准备结束后归属锁定：再走进其他宿舍不会改变
    stand(s, "a", 5, 3);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBe("dorm-2");
  });

  it("准备阶段 AI 伙伴从走廊出发走进目标宿舍并走到床边才算上床入住，每间宿舍不超过 2 人", () => {
    const s = makePickPhase(11);
    const base = Date.now();
    for (let i = 0; i < 24; i++) tick(s, base + (i + 1) * 1000);
    expect(s.pickLeft).toBeGreaterThan(0);
    const ais = s.players.filter((p) => p.isAI);
    expect(ais).toHaveLength(4);
    for (const ai of ais) {
      expect(ai.dormId).toBeTruthy();
      expect(ai.inBed).toBe(true);
      const layout = dormLayout(ai.dormId!);
      expect(isDormInterior(layout, Math.floor(ai.x!), Math.floor(ai.y!))).toBe(true);
    }
    expect(new Set(ais.map((a) => a.dormId)).size).toBe(4);
    for (const d of s.dorms) {
      expect(s.players.filter((p) => p.dormId === d.id).length).toBeLessThanOrEqual(2);
    }
  });

  it("多个随机种子下 AI 都能走到床边入住（含房门与门内隔 3 格的右列宿舍，不会在房门与门内之间折返）", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const s = makePickPhase(seed);
      const base = Date.now();
      for (let i = 0; i < 24; i++) tick(s, base + (i + 1) * 1000);
      const ais = s.players.filter((p) => p.isAI);
      const stuck = ais.filter((a) => !(a.inBed && a.dormId));
      expect(
        stuck.map((a) => `${a.id}:${a.aiTargetDormId}@${a.x?.toFixed(2)},${a.y?.toFixed(2)}`).join(" "),
        `seed=${seed} 未上床的 AI`,
      ).toBe("");
      // 全部 AI 都在自己宿舍的床上
      for (const a of ais) {
        const l = dormLayout(a.dormId!);
        expect(l.bed.some((b) => Math.abs(a.x! - (b.x + 0.5)) < 1e-6 && Math.abs(a.y! - (b.y + 0.5)) < 1e-6)).toBe(true);
      }
    }
  });

  it("准备阶段走进已被 AI 占满的宿舍：AI 被请出并回到走廊改去其他宿舍，真人优先", () => {
    const s = makePickPhase(11);
    const base = Date.now();
    // 推进若干秒，等 AI 全部上床入住
    for (let i = 0; i < 24; i++) tick(s, base + (i + 1) * 1000);
    const occupied = s.players.filter((p) => p.isAI && p.dormId);
    expect(occupied.length).toBeGreaterThanOrEqual(2);
    // 找一间住了 2 名 AI 的宿舍
    const fullDorm = s.dorms.find((d) => s.players.filter((p) => p.dormId === d.id).length >= 2);
    if (fullDorm) {
      const before = s.players.filter((p) => p.dormId === fullDorm.id).map((p) => p.id);
      const fl = dormLayout(fullDorm.id);
      stand(s, "a", fl.cells[0].x, fl.cells[0].y);
      applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
      expect(player(s, "a").dormId).toBe(fullDorm.id);
      // 被挤走的 AI 回到走廊且被重新分配了其他目标宿舍
      const evicted = before.map((id) => player(s, id)).find((p) => p.dormId === null)!;
      expect(evicted).toBeTruthy();
      expect(isCorridorCell(Math.floor(evicted.x!), Math.floor(evicted.y!))).toBe(true);
      expect(evicted.aiTargetDormId).toBeTruthy();
      expect(evicted.aiTargetDormId).not.toBe(fullDorm.id);
    }
  });

  it("准备超时后未入住真人自动分配（优先同住空宿舍，不挤走已上床的 AI），位置仍留在走廊", () => {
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
    // 4 名 AI 仍全部在各自宿舍的床上
    const ais = s.players.filter((p) => p.isAI);
    expect(ais.every((p) => p.inBed && p.dormId)).toBe(true);
    // 锁定后只能进自己宿舍：其他宿舍内部不可站立，自己宿舍可站立
    const own = dormLayout(a.dormId!);
    const other = dormLayout(a.dormId === "dorm-1" ? "dorm-2" : "dorm-1");
    expect(playerCanStandAt(a, own.cells[0].x, own.cells[0].y)).toBe(true);
    expect(playerCanStandAt(a, other.cells[0].x, other.cells[0].y)).toBe(false);
  });

  it("未入住走廊时不能建造/升级/拾取，但可以自由移动", () => {
    const s = makePickPhase(2);
    const sl = dormLayout("dorm-1").slots[0];
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: sl.x, y: sl.y })).toThrow("尚未进入宿舍");
    expect(() => applyAction(s, "a", { type: "upgrade-bed" })).toThrow("尚未进入宿舍");
    // 走廊上的公共奖励：未入住时不能拾取
    s.groundLoot.push({ id: "loot-test", kind: "coins", quality: "common", amount: 30, x: 13, y: 10, claimedBy: null });
    stand(s, "a", 13, 10);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: "loot-test" })).toThrow("尚未进入宿舍");
    // 但可以正常移动
    const a = player(s, "a");
    stand(s, "a", 13, 12);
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
    expect(a.dormId).toBe("dorm-1");
    expect(a.inBed).toBe(false);
    const x0 = a.x!;
    const y0 = a.y!;
    applyAction(s, "a", { type: "move", dx: 1, dy: 0 });
    expect(a.moveDx).toBe(1);
    // 0.5 秒后应前进 4 × 0.5 = 2 格
    moveAfter(s, "a", 500, 1, 0);
    expect(a.x! - x0).toBeCloseTo(PLAYER_SPEED * 0.5, 1);
    expect(a.y!).toBeCloseTo(y0, 5);
    // 0.1 秒后只前进 0.4 格
    const x1 = a.x!;
    moveAfter(s, "a", 100, 1, 0);
    expect(a.x! - x1).toBeCloseTo(0.4, 1);
  });

  it("斜向移动会归一化，总速度不超上限", () => {
    const s = makePlaying();
    const a = stand(s, "a", 6, 4); // dorm-1 内部空地，中心 (6.5, 4.5)，右下方有空地
    applyAction(s, "a", { type: "move", dx: 1, dy: 1 });
    expect(Math.hypot(a.moveDx!, a.moveDy!)).toBeCloseTo(1, 5);
    moveAfter(s, "a", 500, 0, 0);
    const dist = Math.hypot(a.x! - 6.5, a.y! - 4.5);
    expect(dist).toBeCloseTo(PLAYER_SPEED * 0.5, 1);
    expect(a.x! - 6.5).toBeGreaterThan(1.2);
    expect(a.y! - 4.5).toBeGreaterThan(1.2);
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

    // 2) 床铺格 (2,2)(3,2) 不可进入：从 (2,3) 向上走会被床挡住
    const b = stand(s, "b", 2, 3);
    applyAction(s, "b", { type: "move", dx: 0, dy: -1 });
    moveAfter(s, "b", 1500, 0, 0);
    expect(b.y!).toBeGreaterThanOrEqual(3.0);
    expect(b.y!).toBeLessThan(3.5);

    // 3) 其他宿舍的门与内部不可进入：dorm-2 的门 (48,9)、内部上方横条 (36..62, 1..4) 与中间凸出 (44..53, 5..8)
    const a2 = stand(s, "a", 48, 10);
    expect(playerCanStandAt(a2, 48, 9)).toBe(false);
    expect(playerCanStandAt(a2, 50, 3)).toBe(false);
    applyAction(s, "a", { type: "move", dx: 0, dy: -1 });
    moveAfter(s, "a", 1500, 0, 0);
    expect(a2.y!).toBeGreaterThanOrEqual(10.0);
    expect(a2.y!).toBeLessThan(10.5);
  });

  it("可以从自己宿舍走到房门和走廊，建筑不阻挡玩家", () => {
    const s = makePlaying();
    const a = stand(s, "a", 24, 6);
    // dorm-1 门朝右：内部 (24..26, 6)、(27,6) 是门内第一格、(28,6) 是房门、(29,6) 是走廊
    expect(playerCanStandAt(a, 26, 6)).toBe(true);
    expect(playerCanStandAt(a, 27, 6)).toBe(true);
    expect(playerCanStandAt(a, 28, 6)).toBe(true);
    expect(playerCanStandAt(a, 29, 6)).toBe(true);
    applyAction(s, "a", { type: "move", dx: 1, dy: 0 });
    moveAfter(s, "a", 1000, 0, 0);
    expect(Math.floor(a.x!)).toBeGreaterThanOrEqual(27);

    // B 走到床边并上床，在 (7,4) 建炮塔后 A 仍可穿过该格（不会把玩家卡死）
    const b = goToBed(s, "b");
    expect(b.inBed).toBe(true);
    applyAction(s, "b", { type: "build", kind: "turret", x: 7, y: 4 });
    expect(dormOf(s, "dorm-1").buildings).toHaveLength(1);
    const a2 = stand(s, "a", 7, 3);
    applyAction(s, "a", { type: "move", dx: 0, dy: 1 });
    moveAfter(s, "a", 250, 0, 0);
    expect(Math.floor(a2.y!)).toBe(4);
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
    // 2 秒最多走 8 格：从 (1.5,1.5) 到 9.5 左右，不会瞬移穿过整间房
    expect(b.x!).toBeLessThan(10);
    expect(playerCanStandAt(b, Math.floor(b.x!), Math.floor(b.y!))).toBe(true);
  });

  it("上床交互：远离床被拒绝，走到床边后上床并吸附床中心；上床后不能移动", () => {
    const s = makePlaying();
    const a = stand(s, "a", 7, 1);
    expect(() => applyAction(s, "a", { type: "bed" })).toThrow("请先走到床边再上床");

    // dorm-1 床在 (2,2)(3,2)，床边可站立格 (4,2) 中心 (4.5,2.5)，距离最近床格 (3,2) 中心 1.0 ≤ BED_REACH
    stand(s, "a", 4, 2);
    expect(BED_REACH).toBeGreaterThanOrEqual(1);
    applyAction(s, "a", { type: "bed" });
    expect(a.inBed).toBe(true);
    expect(a.x).toBe(3.5);
    expect(a.y).toBe(2.5);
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
    expect(a.x).toBe(3.5);
    expect(a.y).toBe(2.5);
    expect(advancePlayer(s, a, 1)).toBe(false);
  });

  it("已进入宿舍但未上床：只能移动，建造/升级/拆除都会被拒绝", () => {
    const s = makePlaying();
    const a = player(s, "a");
    expect(a.dormId).toBe("dorm-1");
    expect(a.inBed).toBe(false);
    const sl = dormLayout("dorm-1").slots[0];
    const needBed = "请先走到床边点击上床，上床后才能建造/升级/拆除";
    expect(() => applyAction(s, "a", { type: "build", kind: "turret", x: sl.x, y: sl.y })).toThrow(needBed);
    expect(() => applyAction(s, "a", { type: "upgrade-bed" })).toThrow(needBed);
    expect(() => applyAction(s, "a", { type: "upgrade-door" })).toThrow(needBed);
    expect(() => applyAction(s, "a", { type: "sell", x: sl.x, y: sl.y })).toThrow(needBed);
    // 上床后同一操作即可执行
    goToBed(s, "a");
    applyAction(s, "a", { type: "build", kind: "turret", x: sl.x, y: sl.y });
    expect(dormOf(s, "dorm-1").buildings).toHaveLength(1);
    applyAction(s, "a", { type: "upgrade-building", x: sl.x, y: sl.y });
    expect(dormOf(s, "dorm-1").buildings[0].level).toBe(2);
    applyAction(s, "a", { type: "sell", x: sl.x, y: sl.y });
    expect(dormOf(s, "dorm-1").buildings).toHaveLength(0);
  });

  it("上床后仍可通过 UI 在房间任意空地板格建造、升级床铺、开盒与使用道具", () => {
    const s = makePlaying();
    const a = goToBed(s, "a");
    expect(a.inBed).toBe(true);
    // 房间内除床以外的任意位置都能建造（包括内部首末格、门内第一格、床边、中部格）
    const layout = dormLayout("dorm-1");
    const corners = [
      layout.slots[0],
      layout.slots[layout.slots.length - 1],
      layout.inside,
      layout.bedApproach,
      layout.slots[Math.floor(layout.slots.length / 2)],
    ];
    expect(new Set(corners.map((c) => `${c.x},${c.y}`)).size).toBe(5);
    for (const c of corners) {
      expect(layout.slots.some((sl) => sl.x === c.x && sl.y === c.y)).toBe(true);
    }
    const kinds = ["turret", "frost", "repair", "generator", "wall"] as const;
    const d = dormOf(s, "dorm-1");
    d.coins = 5000;
    kinds.forEach((kind, i) => {
      applyAction(s, "a", { type: "build", kind, x: corners[i].x, y: corners[i].y });
    });
    expect(d.buildings).toHaveLength(5);
    // 床格上不能建造
    expect(() => applyAction(s, "a", { type: "build", kind: "turret", x: layout.bed[0].x, y: layout.bed[0].y })).toThrow();
    // 房间外（走廊）不能建造
    expect(() => applyAction(s, "a", { type: "build", kind: "turret", x: 13, y: 10 })).toThrow("只能建在自己房间的空地板上");

    const levelBefore = d.bedLevel;
    const coinsBefore = d.coins;
    applyAction(s, "a", { type: "upgrade-bed" });
    expect(d.bedLevel).toBe(levelBefore + 1);
    expect(d.coins).toBe(coinsBefore - 150);
    applyAction(s, "a", { type: "open-box", box: "normal" });
    expect(s.boxesOpened).toBe(1);
    // 但不能再拾取走廊奖励（本关内无法移动去靠近，上床状态优先拒绝）
    const loot = s.groundLoot[0];
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: loot.id })).toThrow("已上床，本关内无法移动拾取");
  });

  it("过关后回到大厅重生：解除上床锁定、回到走廊出生点、可自由移动；再次准备后开启下一关", () => {
    const s = makePlaying();
    const a = goToBed(s, "a");
    expect(a.inBed).toBe(true);

    // 本关内多次 tick 仍然锁定
    for (let i = 0; i < 3; i++) tick(s);
    expect(a.inBed).toBe(true);

    // 击退全部猛鬼 → 回到大厅重生（不自动进入下一关）
    for (const g of s.ghosts) g.hp = 0;
    tick(s);
    expect(s.status).toBe("lobby");
    expect(s.wave).toBe(2);
    expect(a.inBed).toBe(false);
    expect(a.dormId).toBeNull();
    expect(a.ready).toBe(false);
    expect(isCorridorCell(Math.floor(a.x!), Math.floor(a.y!))).toBe(true);
    // 大厅内操作被拒绝
    expect(() => applyAction(s, "a", { type: "build", kind: "turret", x: 1, y: 1 })).toThrow("当前不在游戏中");
    // 双方重新准备并由房主开始第 2 关：重新进入 30 秒准备阶段，奖励再次刷新
    applyAction(s, "a", { type: "ready" });
    applyAction(s, "b", { type: "ready" });
    applyAction(s, "a", { type: "start" });
    expect(s.status).toBe("playing");
    expect(s.pickLeft).toBe(DORM_PICK_SECONDS);
    expect(s.groundLoot.length).toBeGreaterThan(0);
    expect(s.ghosts).toHaveLength(0);
    // 可以自由移动（在走廊出生区里向右走）
    const x0 = a.x!;
    expect(isCorridorCell(Math.floor(x0), Math.floor(a.y!))).toBe(true);
    applyAction(s, "a", { type: "move", dx: 1, dy: 0 });
    expect(a.moveDx).toBe(1);
    moveAfter(s, "a", 500, 0, 0);
    expect(a.x!).toBeGreaterThan(x0 + 1.5);
  });

  it("真实位置拾取走廊奖励：距离太远被拒绝，走到相邻/对角相邻才可拾取；靠近不会自动拾取，必须点击奖励", () => {
    const s = makePlaying(7);
    const a = stand(s, "a", 1, 1);
    // 选一件位于走廊中部、四周（含正右 2 格与右下对角）都在走廊内的奖励
    const openCorridor = (l: { x: number; y: number }) =>
      [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [2, 0],
        [1, 1],
      ].every(([dx, dy]) => isCorridorCell(l.x + dx, l.y + dy));
    const loot = s.groundLoot.find(openCorridor)!;
    expect(loot).toBeTruthy();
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

    // 走到奖励旁（进入拾取范围）不会自动拾取，必须点击奖励（pickup-loot）才拾取
    const s2 = makePlaying(9);
    const a2 = player(s2, "a");
    const loot2 = s2.groundLoot.find(openCorridor)!;
    expect(loot2).toBeTruthy();
    placePlayerAtCell(a2, loot2.x + 1, loot2.y); // 相邻 1 格，在拾取范围内
    syncMovement(s2, Date.now());
    syncMovement(s2, Date.now() + 250);
    expect(loot2.claimedBy).toBeFalsy();
    expect(a2.pickupsThisWave).toBe(0);
    applyAction(s2, "a", { type: "pickup-loot", lootId: loot2.id });
    expect(loot2.claimedBy).toBe("a");
    expect(a2.pickupsThisWave).toBe(1);
  });

  it("点击移动（move-to）：服务端 BFS 寻路绕过围墙走到目标格，方向输入会取消点击目标，越界/上床后被拒绝", () => {
    const s = makePlaying(3);
    const a = player(s, "a"); // 入住 dorm-1，位于 (1,1)，未上床
    expect(Math.floor(a.x!)).toBe(1);
    expect(Math.floor(a.y!)).toBe(1);
    // 点击走廊 (30,6)：从 dorm-1 内部穿过门内 (27,6) → 房门 (28,6) → 门外走廊 (29,6) → (30,6)
    applyAction(s, "a", { type: "move-to", x: 30, y: 6 });
    expect(a.moveTarget).toEqual({ x: 30, y: 6 });
    expect(a.moveDx).toBe(0);
    expect(a.moveDy).toBe(0);
    let steps = 0;
    while (a.moveTarget && steps++ < 40) advancePlayer(s, a, 1);
    expect(a.moveTarget).toBeNull();
    expect(Math.floor(a.x!)).toBe(30);
    expect(Math.floor(a.y!)).toBe(6);
    expect(isCorridorCell(30, 6)).toBe(true);

    // 点击床铺格：只会走到床边可站立格，不会站到床上
    applyAction(s, "a", { type: "move-to", x: 2, y: 2 });
    expect(a.moveTarget).toBeTruthy();
    expect(playerCanStandAt(a, a.moveTarget!.x, a.moveTarget!.y)).toBe(true);
    steps = 0;
    while (a.moveTarget && steps++ < 40) advancePlayer(s, a, 1);
    expect(playerCanStandAt(a, Math.floor(a.x!), Math.floor(a.y!))).toBe(true);

    // 点击围墙格 (10,0)：自动走到最近的可站立格（不会卡进围墙）
    expect(isDormInterior(dormLayout("dorm-1"), 10, 0)).toBe(false);
    expect(isCorridorCell(10, 0)).toBe(false);
    applyAction(s, "a", { type: "move-to", x: 10, y: 0 });
    expect(a.moveTarget).toBeTruthy();
    expect(playerCanStandAt(a, a.moveTarget!.x, a.moveTarget!.y)).toBe(true);
    steps = 0;
    while (a.moveTarget && steps++ < 40) advancePlayer(s, a, 1);
    expect(playerCanStandAt(a, Math.floor(a.x!), Math.floor(a.y!))).toBe(true);

    // 方向输入（WASD/方向键）会取消点击移动目标
    applyAction(s, "a", { type: "move-to", x: 30, y: 20 });
    expect(a.moveTarget).toBeTruthy();
    applyAction(s, "a", { type: "move", dx: 0, dy: -1 });
    expect(a.moveTarget).toBeNull();
    expect(a.moveDy).toBe(-1);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });

    // 越界坐标被拒绝
    expect(() => applyAction(s, "a", { type: "move-to", x: -1, y: 0 })).toThrow("目标位置超出地图");
    expect(() => applyAction(s, "a", { type: "move-to", x: 64, y: 10 })).toThrow("目标位置超出地图");

    // 上床后不能点击移动
    goToBed(s, "a");
    expect(() => applyAction(s, "a", { type: "move-to", x: 30, y: 6 })).toThrow("已上床，本关内不能再移动");
  });

  it("AI 伙伴由系统控制：走到顺路奖励旁主动拾取（计入目标宿舍），不能执行玩家操作", () => {
    const s = makePlaying(7, "dorm-1", "dorm-2", { aiInBed: false });
    for (const ai of s.players.filter((p) => p.isAI)) {
      expect(typeof ai.x).toBe("number");
      expect(typeof ai.y).toBe("number");
      expect(ai.inBed).toBe(false);
      expect(() => applyAction(s, ai.id, { type: "move", dx: 1, dy: 0 })).toThrow("AI 不能执行玩家操作");
    }
    // 走廊公共奖励会被 AI 走到旁边后主动拾取，奖励计入 AI 的目标宿舍
    const base = Date.now();
    for (let i = 0; i < 24; i++) tick(s, base + (i + 1) * 1000);
    const claimedByAI = s.groundLoot.filter((l) => l.claimedBy && l.claimedBy.startsWith("ai-"));
    expect(claimedByAI.length).toBeGreaterThan(0);
    // AI 最终都走到目标宿舍并上床
    for (const ai of s.players.filter((p) => p.isAI)) {
      expect(ai.inBed).toBe(true);
      expect(ai.dormId).toBeTruthy();
    }
  });

  it("旧存档缺少坐标/上床字段时自动补齐合法状态；已上床状态在恢复后保持锁定", () => {
    const s = makePlaying(3);
    const a = goToBed(s, "a");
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
    expect(ra2.x).toBe(3.5);
    expect(ra2.y).toBe(2.5);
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
    expect(isCorridorCell(loot.x, loot.y)).toBe(true);
    expect(corridorLootCells().some((c) => c.x === loot.x && c.y === loot.y)).toBe(true);
    expect((restored.dorms[0] as unknown as Record<string, unknown>).groundLoot).toBeUndefined();
  });
});
