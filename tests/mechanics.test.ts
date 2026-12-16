import { describe, expect, it } from "vitest";
import { applyAction, createMatch, failDorm, finishDormPick, setSeed, spawnCorridorLoot, tick } from "../worker/game";
import {
  CELL,
  CONSOLE_LIGHTNING_PER_LEVEL,
  DORM_BASE_BED_HP,
  DORM_BASE_DOOR_HP,
  DORM_LAYOUTS,
  GHOST_HEAL_COOLDOWN,
  GHOST_RETREAT_RATIO,
  GRID_COLS,
  GRID_ROWS,
  MAP_HEIGHT,
  MAP_WIDTH,
  MINE_COINS_PER_LEVEL,
  MINE_LIGHTNING_COST,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  bedIncomePerSecond,
  buildingBaseHp,
  buildingInfo,
  doorDefenseMult,
  dormAtCell,
  dormEnclosedCells,
  dormLayout,
  dormWallCells,
  isBedCell,
  isCorridorCell,
  isDormInterior,
  isSolidWallCell,
  isWalkableCell,
  solidWallCells,
  buildingStats,
} from "../src/game/catalog";
import type { DormState, GhostState, MatchState, PlayerState } from "../src/game/types";

function player(s: MatchState, id: string): PlayerState {
  return s.players.find((p) => p.id === id)!;
}

function dorm(s: MatchState, id = "dorm-1"): DormState {
  return s.dorms.find((d) => d.id === id)!;
}

/** 开局并跳过 30 秒准备：两名真人同住 dorm-1 并已上床；AI 也各自在目标宿舍床上 */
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
    const layout = dormLayout(dormId);
    p.dormId = dormId;
    p.inBed = true;
    p.x = layout.bed[0].x + 0.5;
    p.y = layout.bed[0].y + 0.5;
  }
  finishDormPick(s);
  for (const ai of s.players.filter((x) => x.isAI)) {
    const layout = dormLayout(ai.aiTargetDormId ?? "dorm-6");
    ai.dormId = layout.id;
    ai.aiTargetDormId = null;
    ai.inBed = true;
    ai.x = layout.bed[0].x + 0.5;
    ai.y = layout.bed[0].y + 0.5;
  }
  return s;
}

function singleGhost(s: MatchState): GhostState {
  s.ghosts.splice(1);
  return s.ghosts[0];
}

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
  g.mode = "attack";
  g.healCd = 99;
  Object.assign(g, patch);
  return g;
}

describe("房间大小与建造位置", () => {
  it("六间宿舍大小各不相同（大/中/小房）且都是围墙围起的异形房间，内部格子数与可建造格数随房间大小变化", () => {
    const areas = new Set<number>();
    const slotCounts = new Set<number>();
    const doorSides = new Set<string>();
    for (const d of ["dorm-1", "dorm-2", "dorm-3", "dorm-4", "dorm-5", "dorm-6"]) {
      const l = dormLayout(d);
      areas.add(l.cells.length);
      slotCounts.add(l.slots.length);
      doorSides.add(l.doorSide);
      // 可建造格 = 全部内部地板格（异形 cells） - 双人床两格
      expect(l.slots.length).toBe(l.cells.length - 2);
      expect(l.slots.length).toBe(l.cells.length - l.bed.length);
      // 异形房间：内部格子数少于外接矩形（不是规整矩形）
      expect(l.cells.length).toBeLessThan(l.w * l.h);
      expect(l.slots.some((c) => c.x === l.bed[0].x && c.y === l.bed[0].y)).toBe(false);
      expect(l.slots.some((c) => c.x === l.bed[1].x && c.y === l.bed[1].y)).toBe(false);
    }
    expect(areas.size).toBe(6);
    expect(Math.max(...slotCounts)).toBeGreaterThanOrEqual(Math.min(...slotCounts) * 2);
    // 面积实例：dorm-4 最大（207 格），dorm-6 最小（92 格）
    expect(dormLayout("dorm-4").cells.length).toBe(207);
    expect(dormLayout("dorm-6").cells.length).toBe(92);
    // 房门朝向覆盖四个方向（东/南/北/西）
    expect([...doorSides].sort()).toEqual(["east", "north", "south", "west"]);
  });

  it("地图没有空白阴影区：除走廊、宿舍内部与房门外，其余格子全部是实心围墙（填充围墙与宿舍围墙连成一体）", () => {
    const walls = solidWallCells();
    const wallKeys = new Set(walls.map((w) => `${w.x},${w.y}`));
    let corridor = 0;
    let rooms = 0;
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        const isCorr = isCorridorCell(x, y);
        const room = dormAtCell(x, y);
        const solid = isSolidWallCell(x, y);
        // 每一格恰好属于：走廊 / 宿舍内部或房门 / 实心围墙 三者之一（不存在未归类的空白格）
        expect([isCorr, Boolean(room), solid].filter(Boolean).length).toBe(1);
        expect(isWalkableCell(x, y)).toBe(isCorr || Boolean(room));
        if (isCorr) corridor++;
        if (room) rooms++;
        if (solid) expect(wallKeys.has(`${x},${y}`)).toBe(true);
      }
    }
    expect(corridor + rooms + walls.length).toBe(GRID_COLS * GRID_ROWS);
    // 原来的空白阴影区全部变成填充围墙（数量远多于六间宿舍自身围墙）
    const dormWallKeys = new Set(DORM_LAYOUTS.flatMap((l) => l.walls.map((w) => `${w.x},${w.y}`)));
    const fillWalls = walls.filter((w) => !dormWallKeys.has(`${w.x},${w.y}`));
    expect(fillWalls.length).toBeGreaterThan(500);
    // 填充围墙和宿舍围墙一样不可通行、不可建造、不是床
    for (const w of fillWalls.slice(0, 80)) {
      expect(isWalkableCell(w.x, w.y)).toBe(false);
      expect(isBedCell(w.x, w.y)).toBe(false);
      expect(isDormInterior(DORM_LAYOUTS[0], w.x, w.y)).toBe(false);
    }
  });

  it("房间内除双人床以外的任意地板格都可以建造任意建筑；床与房门永远不能建造", () => {
    const s = makePlaying();
    const d = dorm(s);
    d.coins = 10000;
    d.lightning = 100;
    d.tech = 10;
    const layout = dormLayout("dorm-1");
    // 选 6 个差异很大的位置：内部首格、末格、中间格、门内第一格、床边可站立格、靠墙拐角格
    const cells = [
      layout.slots[0],
      layout.slots[layout.slots.length - 1],
      layout.slots[Math.floor(layout.slots.length / 2)],
      layout.inside,
      layout.bedApproach,
      layout.slots[Math.floor(layout.slots.length / 3)],
    ];
    expect(new Set(cells.map((c) => `${c.x},${c.y}`)).size).toBe(6);
    const kinds = ["turret", "frost", "repair", "generator", "console", "mine"] as const;
    cells.forEach((c, i) => {
      applyAction(s, "a", { type: "build", kind: kinds[i], x: c.x, y: c.y });
    });
    expect(d.buildings).toHaveLength(6);
    expect(d.buildings.map((b) => b.kind)).toEqual([...kinds]);
    // 床铺两格与房门格都不能建造
    for (const b of layout.bed) {
      expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: b.x, y: b.y })).toThrow("只能建在自己房间的空地板上");
    }
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: layout.door.x, y: layout.door.y })).toThrow(
      "只能建在自己房间的空地板上",
    );
  });

  it("房间由围墙围起且围墙只开一扇门：围墙内每格（除双人床）都能建造；围墙格、房门格与走廊不可建造", () => {
    for (const l of DORM_LAYOUTS) {
      const enclosed = dormEnclosedCells(l);
      // 围起来的格子数 = 异形内部面积；可建造格 = 围起来的格子 − 双人床两格
      expect(enclosed.length).toBe(l.cells.length);
      expect(l.slots.length).toBe(enclosed.length - l.bed.length);
      expect(l.slots.every((c) => isDormInterior(l, c.x, c.y) && !isBedCell(c.x, c.y))).toBe(true);
      // 围起来的每一格（除床外）都在 slots 中
      for (const c of enclosed) {
        const buildable = l.slots.some((sl) => sl.x === c.x && sl.y === c.y);
        expect(buildable).toBe(!l.bed.some((b) => b.x === c.x && b.y === c.y));
      }
      // 围墙格与房门格不在房间内部、不可站立；围墙不是走廊
      const wallKeys = new Set(l.walls.map((w) => `${w.x},${w.y}`));
      expect(wallKeys.size).toBeGreaterThan(0);
      for (const w of dormWallCells(l)) {
        expect(isDormInterior(l, w.x, w.y)).toBe(false);
        expect(isWalkableCell(w.x, w.y)).toBe(false);
        expect(isCorridorCell(w.x, w.y)).toBe(false);
      }
      expect(isDormInterior(l, l.door.x, l.door.y)).toBe(false);
      expect(isCorridorCell(l.door.x, l.door.y)).toBe(false);
      // 唯一开口校验：紧贴内部地板、但不是内部的格子，只能是围墙格或唯一房门格
      const boundary = new Set<string>();
      for (const c of l.cells) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = c.x + dx;
          const ny = c.y + dy;
          if (isDormInterior(l, nx, ny)) continue;
          boundary.add(`${nx},${ny}`);
        }
      }
      const doorKey = `${l.door.x},${l.door.y}`;
      for (const k of boundary) {
        expect(k === doorKey || wallKeys.has(k), `${l.id} 围墙缺口 ${k}`).toBe(true);
      }
      expect(wallKeys.size + 1).toBe(boundary.size);
      expect(boundary.has(doorKey)).toBe(true);
      // 房门恰好连接一格走廊（门外紧邻走廊格 = 鬼撞门点）与一格房间内部
      expect(isCorridorCell(l.entry.x, l.entry.y)).toBe(true);
      expect(Math.abs(l.entry.x - l.door.x) + Math.abs(l.entry.y - l.door.y)).toBe(1);
      expect(Math.abs(l.inside.x - l.door.x) + Math.abs(l.inside.y - l.door.y)).toBe(1);
      expect(isDormInterior(l, l.inside.x, l.inside.y)).toBe(true);
    }
    // 实例：dorm-1 的围墙格 (0,1)、房门 (28,6) 与门外走廊 (29,6) 都不能建造
    const s = makePlaying();
    const d = dorm(s);
    d.coins = 10000;
    expect(isCorridorCell(29, 6)).toBe(true);
    for (const c of [
      { x: 0, y: 1 },
      { x: 28, y: 6 },
      { x: 29, y: 6 },
    ]) {
      expect(() => applyAction(s, "a", { type: "build", kind: "turret", x: c.x, y: c.y })).toThrow("只能建在自己房间的空地板上");
    }
    expect(d.buildings).toHaveLength(0);
  });

  it("六间宿舍的走廊入口 → 房门 → 门内第一格 → 床边全部连通可走（房门紧贴房间内部，没有围墙隔断）", () => {
    for (const l of DORM_LAYOUTS) {
      for (const c of [l.entry, l.door, l.inside, l.bedApproach]) {
        expect(isCorridorCell(c.x, c.y) || isWalkableCell(c.x, c.y)).toBe(true);
      }
      // 走廊入口与门内第一格都必须紧邻房门（曼哈顿距离 1），门内第一格属于房间内部
      expect(Math.abs(l.inside.x - l.door.x) + Math.abs(l.inside.y - l.door.y)).toBe(1);
      expect(Math.abs(l.entry.x - l.door.x) + Math.abs(l.entry.y - l.door.y)).toBe(1);
      expect(isDormInterior(l, l.inside.x, l.inside.y)).toBe(true);
      expect(isCorridorCell(l.entry.x, l.entry.y)).toBe(true);
      expect(isDormInterior(l, l.bedApproach.x, l.bedApproach.y)).toBe(true);
      // 门内第一格能沿可走格（走廊/房门/房间内部，不含床与围墙）走到床边可站立格
      const walkable = (x: number, y: number) =>
        (isCorridorCell(x, y) || isWalkableCell(x, y)) && !isBedCell(x, y) && !l.walls.some((w) => w.x === x && w.y === y);
      const seen = new Set<string>([`${l.inside.x},${l.inside.y}`]);
      const queue = [l.inside];
      for (let qi = 0; qi < queue.length; qi++) {
        const cur = queue[qi];
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = cur.x + dx;
          const ny = cur.y + dy;
          const k = `${nx},${ny}`;
          if (seen.has(k) || !walkable(nx, ny)) continue;
          seen.add(k);
          queue.push({ x: nx, y: ny });
        }
      }
      expect(seen.has(`${l.bedApproach.x},${l.bedApproach.y}`), `${l.id} 门内到床边不连通`).toBe(true);
    }
  });

  it("镜头跟随视口：每个宿舍从自己的床上看，都能完整看到本宿舍全部可建造格、房门与门外撞门点", () => {
    const halfW = VIEW_WIDTH / 2;
    const halfH = VIEW_HEIGHT / 2;
    for (const l of DORM_LAYOUTS) {
      // 玩家在 bedApproach 点击上床后吸附到最近的床格
      const bed = l.bed.reduce((best, b) => {
        const d = Math.abs(b.x - l.bedApproach.x) + Math.abs(b.y - l.bedApproach.y);
        const bd = Math.abs(best.x - l.bedApproach.x) + Math.abs(best.y - l.bedApproach.y);
        return d < bd ? b : best;
      }, l.bed[0]);
      const px = (bed.x + 0.5) * CELL;
      const py = (bed.y + 0.5) * CELL;
      const cx = Math.max(halfW, Math.min(MAP_WIDTH - halfW, px));
      const cy = Math.max(halfH, Math.min(MAP_HEIGHT - halfH, py));
      const left = cx - halfW;
      const top = cy - halfH;
      const visible = (x: number, y: number) => {
        const wx = (x + 0.5) * CELL;
        const wy = (y + 0.5) * CELL;
        return wx >= left && wx <= left + VIEW_WIDTH && wy >= top && wy <= top + VIEW_HEIGHT;
      };
      for (const c of l.slots) {
        expect(visible(c.x, c.y), `${l.id} 床上看不到建筑格 (${c.x},${c.y})`).toBe(true);
      }
      expect(visible(l.door.x, l.door.y), `${l.id} 床上看不到房门`).toBe(true);
      expect(visible(l.entry.x, l.entry.y), `${l.id} 床上看不到门外撞门点`).toBe(true);
    }
  });
});

describe("躺平发育式经济：床→金币、游戏机→闪电、矿石机→金币、科技→激光炮", () => {
  it("床升级只提升金币产出、不增加床铺耐久；床耐久很低（120）", () => {
    const s = makePlaying();
    const d = dorm(s);
    d.coins = 1000;
    expect(d.bedMaxHp).toBe(DORM_BASE_BED_HP);
    expect(d.bedMaxHp).toBe(120);
    expect(bedIncomePerSecond(1)).toBe(4);
    const hpBefore = d.bedMaxHp;
    applyAction(s, "a", { type: "upgrade-bed" });
    expect(d.bedLevel).toBe(2);
    expect(d.bedMaxHp).toBe(hpBefore);
    expect(bedIncomePerSecond(2)).toBe(6);
    applyAction(s, "a", { type: "upgrade-bed" });
    expect(d.bedLevel).toBe(3);
    expect(d.bedMaxHp).toBe(hpBefore);
    expect(bedIncomePerSecond(3)).toBe(8);
    // 每秒金币收入 = 床产出（Lv3 8/秒）
    const coins = d.coins;
    tick(s);
    expect(d.coins).toBe(coins + 8);
  });

  it("准备阶段（30 秒倒计时内）已上床的宿舍照常产出金币与闪电，但不刷怪", () => {
    const s = makePlaying();
    const d = dorm(s);
    const layout = dormLayout("dorm-1");
    d.coins = 1000;
    // 回到准备阶段：仍有 pickLeft，猛鬼已清空
    s.pickLeft = 25;
    s.ghosts = [];
    applyAction(s, "a", { type: "build", kind: "console", x: layout.slots[0].x, y: layout.slots[0].y });
    const coins0 = d.coins;
    const lightning0 = d.lightning;
    tick(s, Date.now() + 1000);
    expect(s.pickLeft).toBe(24);
    expect(d.coins).toBe(coins0 + bedIncomePerSecond(1));
    expect(d.lightning).toBe(lightning0 + CONSOLE_LIGHTNING_PER_LEVEL);
    expect(s.ghosts.length).toBe(0);
  });

  it("游戏机用金币购买并每秒产出闪电；闪电达到 20 可购买矿石机，矿石机每秒产出金币并可升级", () => {
    const s = makePlaying();
    const d = dorm(s);
    const layout = dormLayout("dorm-1");
    d.coins = 1000;
    // 闪电不足时不能买矿石机
    expect(() => applyAction(s, "a", { type: "build", kind: "mine", x: layout.slots[0].x, y: layout.slots[0].y })).toThrow(
      "闪电不足",
    );
    // 金币买游戏机
    applyAction(s, "a", { type: "build", kind: "console", x: layout.slots[0].x, y: layout.slots[0].y });
    expect(d.coins).toBe(1000 - buildingInfo.console.cost);
    const lightning0 = d.lightning;
    tick(s);
    expect(d.lightning).toBe(lightning0 + CONSOLE_LIGHTNING_PER_LEVEL);
    // 攒够 20 闪电后购买矿石机（不消耗金币）
    d.lightning = MINE_LIGHTNING_COST;
    const coinsBeforeMine = d.coins;
    applyAction(s, "a", { type: "build", kind: "mine", x: layout.slots[1].x, y: layout.slots[1].y });
    expect(d.lightning).toBe(0);
    expect(d.coins).toBe(coinsBeforeMine);
    const mine = d.buildings.find((b) => b.kind === "mine")!;
    expect(mine.level).toBe(1);
    // 矿石机产出金币：床 4 + 矿石机 4×1 + 游戏机不产金币
    const coins1 = d.coins;
    tick(s);
    expect(d.coins).toBe(coins1 + bedIncomePerSecond(1) + MINE_COINS_PER_LEVEL * 1);
    expect(d.lightning).toBe(CONSOLE_LIGHTNING_PER_LEVEL);
    // 矿石机可用金币升级，升级后产出提高
    const upCost = 120 * mine.level;
    const coins2 = d.coins;
    applyAction(s, "a", { type: "upgrade-building", x: mine.x, y: mine.y });
    expect(mine.level).toBe(2);
    expect(d.coins).toBe(coins2 - upCost);
    const coins3 = d.coins;
    tick(s);
    expect(d.coins).toBe(coins3 + bedIncomePerSecond(1) + buildingStats("mine", 2).coins!);
  });

  it("激光炮是高等级武器：建造与升级需要科技点，射程与伤害高于普通炮塔", () => {
    const s = makePlaying();
    const d = dorm(s);
    const layout = dormLayout("dorm-1");
    d.coins = 2000;
    d.tech = 0;
    expect(() => applyAction(s, "a", { type: "build", kind: "laser", x: layout.slots[0].x, y: layout.slots[0].y })).toThrow(
      "科技点不足",
    );
    d.tech = 3;
    applyAction(s, "a", { type: "build", kind: "laser", x: layout.slots[0].x, y: layout.slots[0].y });
    expect(d.tech).toBe(1);
    const laser = d.buildings.find((b) => b.kind === "laser")!;
    expect(laser.level).toBe(1);
    expect(laser.maxHp).toBe(buildingBaseHp("laser"));
    // 升级需要 1 科技点
    d.tech = 0;
    expect(() => applyAction(s, "a", { type: "upgrade-building", x: laser.x, y: laser.y })).toThrow("科技点不足");
    d.tech = 1;
    applyAction(s, "a", { type: "upgrade-building", x: laser.x, y: laser.y });
    expect(laser.level).toBe(2);
    expect(d.tech).toBe(0);
    // 激光炮在门内第一格：4.2 格射程覆盖门外入口，每秒 30×等级 伤害
    const s2 = makePlaying();
    const d2 = dorm(s2);
    d2.coins = 2000;
    d2.tech = 2;
    const l2 = dormLayout("dorm-1");
    applyAction(s2, "a", { type: "build", kind: "laser", x: l2.inside.x, y: l2.inside.y });
    const g = placeGhost(s2, "dorm-1", l2.entry.x, l2.entry.y, { hp: 1000, maxHp: 1000, attack: 1 });
    tick(s2);
    expect(g.hp).toBe(1000 - 30);
  });

  it("防御塔等功能建筑耐久不高（60×等级）；屏障更坚固（160×等级）", () => {
    expect(buildingBaseHp("turret")).toBe(60);
    expect(buildingBaseHp("frost")).toBe(60);
    expect(buildingBaseHp("console")).toBe(60);
    expect(buildingBaseHp("laser")).toBe(60);
    expect(buildingBaseHp("wall")).toBe(160);
  });

  it("门升级增加耐久并回满；Lv3 起获得铁壁 Buff（受到伤害 -15%），Lv5 起 -30%", () => {
    expect(doorDefenseMult(1)).toBe(1);
    expect(doorDefenseMult(2)).toBe(1);
    expect(doorDefenseMult(3)).toBe(0.85);
    expect(doorDefenseMult(5)).toBe(0.7);

    const s = makePlaying();
    const d = dorm(s);
    d.coins = 10000;
    applyAction(s, "a", { type: "upgrade-door" });
    expect(d.doorLevel).toBe(2);
    expect(d.doorHp).toBe(d.doorMaxHp);
    applyAction(s, "a", { type: "upgrade-door" });
    expect(d.doorLevel).toBe(3);
    expect(s.log[0]).toContain("铁壁");
    // Lv3 门：猛鬼 20 攻击实际只造成 20×0.85 = 17
    d.doorHp = d.doorMaxHp;
    placeGhost(s, "dorm-1", dormLayout("dorm-1").entry.x, dormLayout("dorm-1").entry.y, { attack: 20 });
    tick(s);
    expect(d.doorHp).toBe(d.doorMaxHp - 17);
    // 升到 Lv5：受到伤害 -30%
    applyAction(s, "a", { type: "upgrade-door" });
    applyAction(s, "a", { type: "upgrade-door" });
    expect(d.doorLevel).toBe(5);
    d.doorHp = d.doorMaxHp;
    tick(s);
    expect(d.doorHp).toBe(d.doorMaxHp - 14);
  });

  it("准备阶段的走廊奖励偏向启动经济：金币/闪电/维修为主，开局即刷新且不随波次补刷", () => {
    const s = createMatch("ROOML");
    s.players = [
      { id: "a", name: "A", ready: true, alive: true, dormId: null },
      { id: "b", name: "B", ready: true, alive: true, dormId: null },
    ];
    setSeed(s, 1);
    applyAction(s, "a", { type: "start" });
    const firstBatch = s.groundLoot.map((l) => l.id);
    expect(firstBatch.length).toBeGreaterThan(0);
    // 统计多个种子的第 1 关准备掉落：金币+闪电+维修占比高，且存在闪电掉落
    let starter = 0;
    let total = 0;
    let lightning = 0;
    for (let seed = 1; seed <= 40; seed++) {
      setSeed(s, seed);
      spawnCorridorLoot(s);
      for (const l of s.groundLoot) {
        total++;
        if (l.kind === "coins" || l.kind === "lightning" || l.kind === "repair") starter++;
        if (l.kind === "lightning") lightning++;
      }
    }
    expect(starter / total).toBeGreaterThan(0.6);
    expect(lightning).toBeGreaterThan(0);
    // 准备阶段结束（30 秒后）不会重新刷新一批奖励：原有奖励保留，未领取的仍在原地
    const s2 = createMatch("ROOML2");
    s2.players = [
      { id: "a", name: "A", ready: true, alive: true, dormId: null },
      { id: "b", name: "B", ready: true, alive: true, dormId: null },
    ];
    setSeed(s2, 4);
    applyAction(s2, "a", { type: "start" });
    const ids = s2.groundLoot.map((l) => l.id);
    const base = Date.now();
    for (let i = 0; i < 30; i++) tick(s2, base + (i + 1) * 1000);
    expect(s2.groundLoot.map((l) => l.id)).toEqual(ids);
  });
});

describe("猛鬼机制：门外撞门、残血撤退回血冷却、闯入拆建筑", () => {
  it("猛鬼站在门外走廊入口撞门，不站到门上；门破后才进入宿舍", () => {
    const s = makePlaying();
    const layout = dormLayout("dorm-1");
    const d = dorm(s);
    const g = placeGhost(s, "dorm-1", layout.entry.x, layout.entry.y, { attack: 20 });
    for (let i = 0; i < 5; i++) tick(s);
    expect(g.x).toBe(layout.entry.x);
    expect(g.y).toBe(layout.entry.y);
    expect(g.x).not.toBe(layout.door.x);
    expect(d.doorHp).toBe(DORM_BASE_DOOR_HP - 20 * 5);
    // 门破后进入宿舍内部
    d.doorHp = 1;
    tick(s);
    expect(d.doorHp).toBe(0);
    expect(g.x).toBeLessThanOrEqual(layout.door.x);
    let guard = 0;
    while (d.status === "active" && guard++ < 60) tick(s);
    expect(d.status).toBe("failed");
  });

  it("残血猛鬼逃回出生点回血，回满后再次出击并进入回血冷却；冷却期内残血不再撤退", () => {
    const s = makePlaying();
    const layout = dormLayout("dorm-1");
    const g = placeGhost(s, "dorm-1", layout.entry.x, layout.entry.y, {
      attack: 20,
      hp: 200,
      maxHp: 1000,
      healCd: 0,
    });
    g.homeX = 30;
    g.homeY = 0;
    expect(g.hp).toBeLessThanOrEqual(g.maxHp * GHOST_RETREAT_RATIO);
    const doorBefore = dorm(s).doorHp;
    // 残血且冷却结束 → 立刻撤退，不撞门
    tick(s);
    expect(g.mode).toBe("retreat");
    expect(dorm(s).doorHp).toBe(doorBefore);
    // 撤退途中持续向出生点移动
    const dist0 = Math.hypot(g.x - g.homeX, g.y - g.homeY);
    tick(s);
    if (g.mode === "retreat") expect(Math.hypot(g.x - g.homeX, g.y - g.homeY)).toBeLessThan(dist0);
    // 到达出生点后开始回血
    let guard = 0;
    while (g.mode === "retreat" && guard++ < 20) tick(s);
    expect(g.mode).toBe("heal");
    expect(g.x).toBe(30);
    expect(g.y).toBe(0);
    // 每秒恢复生命上限的 12%
    const hp0 = g.hp;
    tick(s);
    expect(g.hp).toBe(Math.min(g.maxHp, hp0 + Math.round(g.maxHp * 0.12)));
    // 回满后重新进攻并进入回血冷却
    guard = 0;
    while (g.mode === "heal" && guard++ < 30) tick(s);
    expect(g.hp).toBe(g.maxHp);
    expect(g.mode).toBe("attack");
    expect(g.healCd).toBe(GHOST_HEAL_COOLDOWN);
    // 冷却期内即使残血也不会撤退
    g.hp = 100;
    g.x = layout.entry.x;
    g.y = layout.entry.y;
    tick(s);
    expect(g.mode).toBe("attack");
    // 冷却结束后残血立刻撤退
    g.healCd = 0;
    tick(s);
    expect(g.mode).toBe("retreat");
  });

  it("猛鬼闯入宿舍后会拆掉靠近的建筑（防御塔耐久不高），摧毁后从房间移除", () => {
    const s = makePlaying();
    const layout = dormLayout("dorm-1");
    const d = dorm(s);
    d.coins = 1000;
    applyAction(s, "a", { type: "build", kind: "turret", x: layout.inside.x, y: layout.inside.y });
    const turret = d.buildings[0];
    expect(turret.maxHp).toBe(60);
    d.doorHp = 0;
    const g = placeGhost(s, "dorm-1", layout.entry.x, layout.entry.y, { attack: 20, hp: 5000, maxHp: 5000 });
    let guard = 0;
    while (d.buildings.length > 0 && guard++ < 20) tick(s);
    expect(d.buildings).toHaveLength(0);
    expect(s.log.some((l) => l.includes("被猛鬼摧毁"))).toBe(true);
    // 猛鬼继续走向床铺
    expect(g.x).toBeLessThan(layout.entry.x);
  });
});

describe("拆除他人失守宿舍", () => {
  it("其他宿舍还有存活角色时不能拆；全员阵亡/失守后可以拆，返还金币（与闪电）归自己宿舍", () => {
    const s = makePlaying(1, "dorm-1", "dorm-2");
    const d1 = dorm(s, "dorm-1");
    const d2 = dorm(s, "dorm-2");
    d2.coins = 1000;
    d2.lightning = 100;
    const l2 = dormLayout("dorm-2");
    applyAction(s, "b", { type: "build", kind: "wall", x: l2.slots[0].x, y: l2.slots[0].y });
    applyAction(s, "b", { type: "build", kind: "mine", x: l2.slots[1].x, y: l2.slots[1].y });
    const wall = d2.buildings.find((b) => b.kind === "wall")!;
    const mine = d2.buildings.find((b) => b.kind === "mine")!;
    // 宿舍仍有活人（B）→ 拒绝
    expect(() => applyAction(s, "a", { type: "sell", x: wall.x, y: wall.y, dormId: "dorm-2" })).toThrow(
      "只能拆除自己宿舍或已无人存活宿舍的建筑",
    );
    // B 阵亡、宿舍失守后可以拆
    failDorm(s, d2, "bed");
    expect(player(s, "b").alive).toBe(false);
    const coins1 = d1.coins;
    const lightning1 = d1.lightning;
    applyAction(s, "a", { type: "sell", x: wall.x, y: wall.y, dormId: "dorm-2" });
    expect(d2.buildings.some((b) => b.id === wall.id)).toBe(false);
    expect(d1.coins).toBe(coins1 + Math.floor(buildingInfo.wall.cost * 0.5));
    applyAction(s, "a", { type: "sell", x: mine.x, y: mine.y, dormId: "dorm-2" });
    expect(d2.buildings).toHaveLength(0);
    expect(d1.lightning).toBe(lightning1 + Math.floor(MINE_LIGHTNING_COST * 0.5));
    expect(d2.coins).toBe(1000 - buildingInfo.wall.cost);
    // 仍然不能拆自己房间以外的“有活人”宿舍（例如 dorm-3 有 AI 存活）
    const aiDorm = s.dorms.find((d) => d.id !== "dorm-1" && d.id !== "dorm-2" && s.players.some((p) => p.dormId === d.id && p.alive))!;
    aiDorm.coins = 1000;
    aiDorm.buildings.push({ id: "w-ai", kind: "wall", level: 1, x: dormLayout(aiDorm.id).slots[0].x, y: dormLayout(aiDorm.id).slots[0].y, hp: 160, maxHp: 160 });
    expect(() =>
      applyAction(s, "a", {
        type: "sell",
        x: aiDorm.buildings[0].x,
        y: aiDorm.buildings[0].y,
        dormId: aiDorm.id,
      }),
    ).toThrow("只能拆除自己宿舍或已无人存活宿舍的建筑");
  });
});
