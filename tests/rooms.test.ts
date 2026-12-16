import { describe, expect, it } from "vitest";
import {
  applyAction,
  createMatch,
  finishDormPick,
  hasBed,
  mapOf,
  normalizeMatchState,
  placePlayerAtCell,
  playerCanStandAt,
  setSeed,
  syncMovement,
  tick,
} from "../worker/game";
import {
  DORM_LAYOUTS,
  EXPANSION_ZONES,
  EXTRA_ROOMS_MAX,
  EXTRA_ROOMS_MIN,
  GRID_COLS,
  GRID_ROWS,
  buildingStats,
  generateExtraRooms,
  isCorridorCell,
  isValidExtraRoom,
  mapView,
  type Cell,
} from "../src/game/catalog";
import type { MatchState, PlayerState } from "../src/game/types";

function startPick(seed = 1, roomId = "ROOMX"): MatchState {
  const s = createMatch(roomId);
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

/** 4 邻域可达性：从 from 出发只走 walkable 格能否到达 to */
function reachable(walkable: (x: number, y: number) => boolean, from: Cell, to: Cell): boolean {
  const seen = new Set([`${from.x},${from.y}`]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    if (c.x === to.x && c.y === to.y) return true;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const n = { x: c.x + dx, y: c.y + dy };
      const k = `${n.x},${n.y}`;
      if (seen.has(k) || !walkable(n.x, n.y)) continue;
      seen.add(k);
      queue.push(n);
    }
  }
  return false;
}

describe("扩建房间：每关随机生成", () => {
  it("同样的种子与关卡结果相同；每关开放 2~4 间，各自落在不同扩建区且规格合法", () => {
    expect(generateExtraRooms(42, 3)).toEqual(generateExtraRooms(42, 3));
    const shapes = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      for (const wave of [1, 2, 5, 9]) {
        const rooms = generateExtraRooms(seed * 7919, wave);
        expect(rooms.length).toBeGreaterThanOrEqual(EXTRA_ROOMS_MIN);
        expect(rooms.length).toBeLessThanOrEqual(EXTRA_ROOMS_MAX);
        expect(new Set(rooms.map((r) => r.zone)).size).toBe(rooms.length);
        for (const r of rooms) {
          expect(isValidExtraRoom(r)).toBe(true);
          shapes.add(JSON.stringify([r.zone, r.rects, r.door]));
        }
      }
    }
    // 形状、大小与房门位置真的在变（不是固定几种布局）
    expect(shapes.size).toBeGreaterThan(100);
  });

  it("任意扩建组合下，地图三分类仍互斥且覆盖全图，房门开向走廊，扩建房间与其他房间之间有墙", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const view = mapView(generateExtraRooms(seed * 131, 1 + (seed % 6)));
      let corridor = 0;
      let rooms = 0;
      let walls = 0;
      for (let y = 0; y < GRID_ROWS; y++) {
        for (let x = 0; x < GRID_COLS; x++) {
          const isCorr = isCorridorCell(x, y);
          const room = Boolean(view.dormAt(x, y));
          const solid = view.isSolidWall(x, y);
          expect([isCorr, room, solid].filter(Boolean).length).toBe(1);
          if (isCorr) corridor++;
          if (room) rooms++;
          if (solid) walls++;
        }
      }
      expect(corridor + rooms + walls).toBe(GRID_COLS * GRID_ROWS);
      for (const layout of view.rooms.filter((r) => r.extra)) {
        expect(isCorridorCell(layout.entry.x, layout.entry.y)).toBe(true);
        // 房间内部任何一格都不与走廊或其他房间内部直接相邻（中间至少一格墙/门）
        for (const c of layout.cells) {
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const other = view.interiorAt(c.x + dx, c.y + dy);
            expect(isCorridorCell(c.x + dx, c.y + dy)).toBe(false);
            if (other) expect(other.id).toBe(layout.id);
          }
        }
      }
    }
  });

  it("每间扩建房间都能从走廊出生点走到床边（床放在离门最远处，床边格可达）", () => {
    for (let seed = 1; seed <= 15; seed++) {
      const view = mapView(generateExtraRooms(seed * 977, 4));
      for (const layout of view.rooms.filter((r) => r.extra)) {
        const bedKeys = new Set(layout.bed.map((b) => `${b.x},${b.y}`));
        const walk = (x: number, y: number) => view.isWalkable(x, y) && !bedKeys.has(`${x},${y}`);
        expect(reachable(walk, { x: 31, y: 46 }, layout.bedApproach)).toBe(true);
        expect(layout.slots).toHaveLength(layout.cells.length - 2);
      }
    }
  });

  it("开局把扩建房间写进状态：六间固定宿舍 + 扩建宿舍一起出现在 dorms，扩建区全部在原来的实心墙里", () => {
    const s = startPick(3);
    expect(s.extraRooms!.length).toBeGreaterThanOrEqual(EXTRA_ROOMS_MIN);
    expect(s.dorms.map((d) => d.id)).toEqual(mapOf(s).rooms.map((r) => r.id));
    expect(s.dorms.slice(0, 6).map((d) => d.id)).toEqual(DORM_LAYOUTS.map((l) => l.id));
    const classic = mapView([]);
    for (const zone of EXPANSION_ZONES) {
      for (const [x0, y0, x1, y1] of zone.rects) {
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) expect(classic.isSolidWall(x, y)).toBe(true);
      }
    }
    // 回到大厅后地图恢复为六间固定宿舍，下一关重新随机
    const restored = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    expect(restored.extraRooms).toEqual(s.extraRooms);
    expect(restored.dorms.map((d) => d.id)).toEqual(s.dorms.map((d) => d.id));
  });

  it("旧存档 / 篡改的扩建规格会被丢弃，房间回退到固定宿舍", () => {
    const s = startPick(5);
    const raw = JSON.parse(JSON.stringify(s));
    raw.extraRooms = [{ id: "dorm-7", name: "黑客房", zone: "zone-a", rects: [[29, 0, 34, 47]], door: { x: 28, y: 1 }, doorSide: "east" }];
    const restored = normalizeMatchState(raw)!;
    expect(restored.extraRooms).toEqual([]);
    expect(restored.dorms).toHaveLength(6);
  });
});

describe("有人走进房间才铺床；空房间不会被猛鬼当作目标", () => {
  it("开局所有房间都还没铺床；空房间的床位是普通地板，可以站上去", () => {
    const s = startPick(7);
    expect(s.dorms.every((d) => !d.bedPlaced)).toBe(true);
    const a = player(s, "a");
    const layout = mapOf(s).layout("dorm-2");
    expect(playerCanStandAt(a, layout.bed[0].x, layout.bed[0].y, true, s)).toBe(true);
  });

  it("真人在准备阶段走进房间：立刻铺床并播报；铺床后床位不可站立，站在床位上的人被挪到床边", () => {
    const s = startPick(7);
    const a = player(s, "a");
    const b = player(s, "b");
    const layout = mapOf(s).layout("dorm-2");
    // B 先溜达到床位上（还没铺床时可以站）
    placePlayerAtCell(b, layout.bed[0].x, layout.bed[0].y);
    b.dormId = null;
    const cell = layout.slots[layout.slots.length - 1];
    placePlayerAtCell(a, cell.x, cell.y);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    const d = s.dorms.find((x) => x.id === "dorm-2")!;
    expect(a.dormId).toBe("dorm-2");
    expect(d.bedPlaced).toBe(true);
    expect(s.log.some((l) => l.includes("床铺已经铺好"))).toBe(true);
    expect(playerCanStandAt(a, layout.bed[0].x, layout.bed[0].y, false, s)).toBe(false);
    syncMovement(s, Date.now());
    expect(layout.bed.some((c) => c.x === Math.floor(b.x!) && c.y === Math.floor(b.y!))).toBe(false);
  });

  it("真人可以入住扩建房间：走进去铺床、上床、在里面建造", () => {
    const s = startPick(11);
    const extra = mapOf(s).rooms.find((r) => r.extra)!;
    const a = player(s, "a");
    placePlayerAtCell(a, extra.bedApproach.x, extra.bedApproach.y);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    expect(a.dormId).toBe(extra.id);
    applyAction(s, "a", { type: "bed" });
    expect(a.inBed).toBe(true);
    const slot = extra.slots.find((c) => Math.hypot(c.x - extra.entry.x, c.y - extra.entry.y) < 6) ?? extra.slots[0];
    applyAction(s, "a", { type: "build", kind: "turret", x: slot.x, y: slot.y });
    expect(s.dorms.find((d) => d.id === extra.id)!.buildings).toHaveLength(1);
  });

  it("准备结束：有人住的房间有床，空房间收回床铺；猛鬼只会锁定有人存活的宿舍", () => {
    for (let seed = 1; seed <= 8; seed++) {
      const s = startPick(seed);
      const base = Date.now();
      for (let i = 0; i < 31; i++) tick(s, base + (i + 1) * 1000);
      expect(s.pickLeft).toBe(0);
      expect(s.ghosts.length).toBeGreaterThan(0);
      const occupied = new Set(
        s.players.map((p) => p.dormId ?? (p.isAI ? p.aiTargetDormId : null)).filter((x): x is string => Boolean(x)),
      );
      for (const d of s.dorms) {
        expect(Boolean(d.bedPlaced)).toBe(occupied.has(d.id));
      }
      for (const g of s.ghosts) {
        expect(s.players.some((p) => p.alive && p.dormId === g.targetDormId)).toBe(true);
      }
    }
  });

  it("宿舍全员阵亡后，锁定它的猛鬼只会改去其他有人的宿舍", () => {
    const s = startPick(4);
    finishDormPick(s);
    for (const ai of s.players.filter((p) => p.isAI && !p.dormId)) {
      ai.dormId = ai.aiTargetDormId ?? null;
      ai.inBed = true;
    }
    const victimDorm = s.ghosts[0].targetDormId;
    for (const p of s.players.filter((x) => x.dormId === victimDorm)) p.alive = false;
    // 一秒后猛鬼重新选目标
    tick(s);
    for (const g of s.ghosts) {
      expect(g.targetDormId).not.toBe(victimDorm);
      const target = s.dorms.find((d) => d.id === g.targetDormId)!;
      expect(hasBed(s, target)).toBe(true);
      expect(s.players.some((p) => p.alive && p.dormId === target.id)).toBe(true);
    }
  });
});

describe("击退奖励跨关累计（修复：每关开局被清零）", () => {
  it("过关的团队能量 / 深渊碎片在下一关仍然存在，累计够了可以开双人共享盲盒，所有宿舍一起扣", () => {
    const s = startPick(9);
    for (let wave = 0; wave < 3; wave++) {
      finishDormPick(s);
      for (const g of s.ghosts) g.hp = 0;
      tick(s);
      expect(s.status).toBe("lobby");
      for (const p of s.players.filter((x) => !x.isAI)) p.ready = true;
      applyAction(s, "a", { type: "start" });
    }
    expect(s.bank).toEqual({ teamEnergy: 3, abyssShards: 3 });
    expect(s.dorms.every((d) => d.teamEnergy === 3 && d.abyssShards === 3)).toBe(true);
    const a = player(s, "a");
    const layout = mapOf(s).layout("dorm-1");
    placePlayerAtCell(a, layout.bedApproach.x, layout.bedApproach.y);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    applyAction(s, "a", { type: "bed" });
    applyAction(s, "a", { type: "open-box", box: "team" });
    expect(s.bank!.teamEnergy).toBe(0);
    expect(s.dorms.every((d) => d.teamEnergy === 0)).toBe(true);
  });
});

describe("建筑升级有质变", () => {
  it("炮塔每级伤害与射程都明显提升（Lv5 伤害是 Lv1 的 8 倍以上），里程碑等级解锁特效", () => {
    const lv1 = buildingStats("turret", 1);
    const lv5 = buildingStats("turret", 5);
    expect(lv5.damage! / lv1.damage!).toBeGreaterThan(8);
    expect(lv5.range!).toBeGreaterThan(lv1.range! + 1.5);
    for (let lv = 2; lv <= 5; lv++) {
      const prev = buildingStats("turret", lv - 1);
      const cur = buildingStats("turret", lv);
      // 每次升级伤害增幅都比上一次更大（递增曲线，不是线性 +12）
      if (lv >= 3) {
        const prevGain = prev.damage! - buildingStats("turret", lv - 2).damage!;
        expect(cur.damage! - prev.damage!).toBeGreaterThan(prevGain);
      }
      expect(cur.range!).toBeGreaterThan(prev.range!);
    }
    expect(buildingStats("turret", 2).perks).toHaveLength(0);
    expect(buildingStats("turret", 3).perks).toHaveLength(1);
    expect(buildingStats("turret", 5).perks).toHaveLength(2);
    expect(buildingStats("frost", 5).slow!).toBeGreaterThan(buildingStats("frost", 1).slow!);
  });

  it("服务端按等级结算：升到 Lv3 播报解锁特效，Lv3 炮塔对召唤物伤害翻倍", () => {
    const s = startPick(2);
    const a = player(s, "a");
    const layout = mapOf(s).layout("dorm-1");
    placePlayerAtCell(a, layout.bedApproach.x, layout.bedApproach.y);
    applyAction(s, "a", { type: "move", dx: 0, dy: 0 });
    applyAction(s, "a", { type: "bed" });
    finishDormPick(s);
    const d = s.dorms.find((x) => x.id === "dorm-1")!;
    d.coins = 100000;
    d.tech = 100;
    const spot = layout.slots.find((c) => c.x === 26 && c.y === 6)!;
    applyAction(s, "a", { type: "build", kind: "turret", x: spot.x, y: spot.y });
    const turret = d.buildings[0];
    applyAction(s, "a", { type: "upgrade-building", x: turret.x, y: turret.y });
    applyAction(s, "a", { type: "upgrade-building", x: turret.x, y: turret.y });
    expect(turret.level).toBe(3);
    expect(s.log[0]).toContain("解锁【");
    // 只留一只召唤物站在门外入口
    const main = s.ghosts[0];
    s.ghosts = [
      { ...main, id: "imp-test", summonKind: "imp", summonerId: null, hp: 1000, maxHp: 1000, x: layout.entry.x, y: layout.entry.y, mode: "attack", stun: 99 },
    ];
    d.frozen = 0;
    tick(s);
    expect(1000 - s.ghosts[0].hp).toBe(buildingStats("turret", 3).damage! * 2);
  });
});
