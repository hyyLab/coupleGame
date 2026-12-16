import type { BoxKind, BuildingKind, GhostPath, LootQuality, Rarity } from "./types";

/* ------------------------------------------------------------------ */
/* 固定六宿舍地图布局（服务端权威，客户端仅用于渲染）                    */
/* ------------------------------------------------------------------ */
export interface Cell {
  x: number;
  y: number;
}

/** 全局网格：64 列 × 48 行的大地图；中间纵向走廊 + 上/下两条横向走廊，六个区块各放一间异形围墙宿舍 */
export const GRID_COLS = 64;
export const GRID_ROWS = 48;
export const CELL = 32;
/** 地图逻辑尺寸（像素）：世界坐标范围，镜头只显示其中视口大小的一块并跟随玩家 */
export const MAP_WIDTH = GRID_COLS * CELL;
export const MAP_HEIGHT = GRID_ROWS * CELL;

/** 摄像机视口（格）：随玩家移动，只显示玩家周围区域 */
export const VIEW_COLS = 36;
export const VIEW_ROWS = 22;
export const VIEW_WIDTH = VIEW_COLS * CELL;
export const VIEW_HEIGHT = VIEW_ROWS * CELL;

export const DORM_COUNT = 6;
export const DORM_CAPACITY = 2;

/** 纵向主走廊（猛鬼入口在顶部，玩家出生在底部） */
export const CORRIDOR_MIN_X = 29;
export const CORRIDOR_MAX_X = 34;
/** 上方横向走廊（连接纵向主走廊，供朝下/朝上的房门使用） */
export const CORRIDOR_H1_MIN_Y = 10;
export const CORRIDOR_H1_MAX_Y = 13;
/** 下方横向走廊 */
export const CORRIDOR_H2_MIN_Y = 34;
export const CORRIDOR_H2_MAX_Y = 37;

/** 猛鬼出生点：纵向主走廊最上方 */
export const GHOST_SPAWNS: Cell[] = [
  { x: 30, y: 0 },
  { x: 31, y: 0 },
  { x: 32, y: 0 },
  { x: 33, y: 0 },
  { x: 30, y: 1 },
  { x: 31, y: 1 },
  { x: 32, y: 1 },
  { x: 33, y: 1 },
];

/** 每关开局的准备时长（秒）：所有角色在走廊出生，走进宿舍、走到床边点击上床，限时结束猛鬼来袭 */
export const DORM_PICK_SECONDS = 30;

/** 玩家（真人与 AI）出生点：纵向主走廊最下方，远离上方猛鬼入口 */
export const CORRIDOR_PLAYER_SPAWNS: Cell[] = [
  { x: 30, y: 46 },
  { x: 31, y: 46 },
  { x: 32, y: 46 },
  { x: 33, y: 46 },
  { x: 30, y: 45 },
  { x: 31, y: 45 },
  { x: 32, y: 45 },
  { x: 33, y: 45 },
];

/** 走廊公共奖励可生成的纵向范围（避开顶部猛鬼入口 y<=3 与底部玩家出生区 y>=43） */
export const CORRIDOR_LOOT_MIN_Y = 4;
export const CORRIDOR_LOOT_MAX_Y = 42;
/** 奖励只刷新在地图中部走廊区（x=19..44），避免散落到地图边缘没人捡 */
export const CORRIDOR_LOOT_MIN_X = 19;
export const CORRIDOR_LOOT_MAX_X = 44;

export function corridorLootCells(): Cell[] {
  const cells: Cell[] = [];
  const entries = new Set(DORM_LAYOUTS.map((d) => `${d.entry.x},${d.entry.y}`));
  for (let y = CORRIDOR_LOOT_MIN_Y; y <= CORRIDOR_LOOT_MAX_Y; y++) {
    for (let x = CORRIDOR_LOOT_MIN_X; x <= CORRIDOR_LOOT_MAX_X; x++) {
      if (!isCorridorCell(x, y)) continue;
      if (entries.has(`${x},${y}`)) continue;
      cells.push({ x, y });
    }
  }
  return cells;
}

/** 房门朝向：门位于房间的哪一侧（north=门在房间上方，entry 在门上方走廊；其余同理） */
export type DoorSide = "north" | "south" | "east" | "west";

export const DOOR_SIDE_VECTOR: Record<DoorSide, Cell> = {
  north: { x: 0, y: -1 },
  south: { x: 0, y: 1 },
  east: { x: 1, y: 0 },
  west: { x: -1, y: 0 },
};

export interface DormLayout {
  id: string;
  name: string;
  index: number;
  /** 内部地板的外接矩形（仅用于镜头定位/标签/失守遮罩；房间实际形状见 cells） */
  ox: number;
  oy: number;
  w: number;
  h: number;
  /** 房间内部地板格（任意形状的连通多边形，由围墙完整围起） */
  cells: Cell[];
  /** 围墙格：紧贴内部地板外沿的一圈墙（不含房门与地图外；不可建造、不可站立） */
  walls: Cell[];
  /** 房门所在格（位于围墙上，只开这一扇门） */
  door: Cell;
  /** 房门朝向（门在房间的哪一侧） */
  doorSide: DoorSide;
  /** 房门外侧紧邻的走廊格：猛鬼进攻时站在这里撞门 */
  entry: Cell;
  /** 双人床占用的两格（相邻的内部地板格） */
  bed: Cell[];
  /** 从房门进入后的第一格（门内，属于房间内部） */
  inside: Cell;
  /** 床边可站立格（走到这里即可上床） */
  bedApproach: Cell;
  /** 可建造地板格：除双人床以外的全部内部格（任意建筑可建在任意空位） */
  slots: Cell[];
}

const DORM_NAMES = ["101 宿舍", "102 宿舍", "201 宿舍", "202 宿舍", "301 宿舍", "302 宿舍"];

interface DormSpec {
  /** 组成房间内部的矩形（含端点）：[x0, y0, x1, y1]，并集即异形房间 */
  rects: [number, number, number, number][];
  doorSide: DoorSide;
  door: Cell;
  bed: [Cell, Cell];
  bedApproach: Cell;
}

/**
 * 六间宿舍规格（大小、形状、门朝向各不相同）：
 * - 每间由围墙完整围起、只开一扇门；门紧贴走廊，门内第一格紧贴房门；门朝向覆盖 上/下/左/右
 * - 内部不是矩形：L 形 / T 形等异形多边形，围起来的每一格（双人床两格除外）都能建造任意建筑
 * - 围墙格、房门格与走廊不可建造；猛鬼只能从唯一的门进攻（站在 entry 撞门，门破后才可闯入）
 */
const DORM_SPECS: DormSpec[] = [
  {
    // 101：左上大房，L 形（右上是缺口），门朝右开向纵向主走廊
    rects: [
      [1, 1, 13, 8],
      [14, 4, 27, 8],
    ],
    doorSide: "east",
    door: { x: 28, y: 6 },
    bed: [
      { x: 2, y: 2 },
      { x: 3, y: 2 },
    ],
    bedApproach: { x: 4, y: 2 },
  },
  {
    // 102：右上，T 形（上方横条 + 中间向下延伸），门朝下开向上方横向走廊
    rects: [
      [36, 1, 62, 4],
      [44, 5, 53, 8],
    ],
    doorSide: "south",
    door: { x: 48, y: 9 },
    bed: [
      { x: 60, y: 2 },
      { x: 61, y: 2 },
    ],
    bedApproach: { x: 59, y: 2 },
  },
  {
    // 201：左中，L 形（左上小方块 + 下方长条），门朝右开向纵向主走廊
    rects: [
      [1, 20, 8, 27],
      [9, 24, 27, 27],
    ],
    doorSide: "east",
    door: { x: 28, y: 25 },
    bed: [
      { x: 2, y: 21 },
      { x: 3, y: 21 },
    ],
    bedApproach: { x: 4, y: 21 },
  },
  {
    // 202：右中，L 形（上方长条 + 左下大块，右下是缺口），门朝上开向上方横向走廊
    rects: [
      [36, 15, 62, 18],
      [36, 19, 46, 27],
    ],
    doorSide: "north",
    door: { x: 49, y: 14 },
    bed: [
      { x: 44, y: 20 },
      { x: 45, y: 20 },
    ],
    bedApproach: { x: 46, y: 20 },
  },
  {
    // 301：左下，T 形（上方横条 + 中间向下延伸），门朝上开向下方横向走廊
    rects: [
      [1, 39, 27, 41],
      [8, 42, 22, 46],
    ],
    doorSide: "north",
    door: { x: 15, y: 38 },
    bed: [
      { x: 9, y: 45 },
      { x: 10, y: 45 },
    ],
    bedApproach: { x: 11, y: 45 },
  },
  {
    // 302：右下小房，L 形（左下横条 + 右上凸起），门朝左开向纵向主走廊
    rects: [
      [36, 42, 48, 46],
      [40, 39, 48, 41],
    ],
    doorSide: "west",
    door: { x: 35, y: 44 },
    bed: [
      { x: 37, y: 45 },
      { x: 38, y: 45 },
    ],
    bedApproach: { x: 39, y: 45 },
  },
];

const keyOf = (x: number, y: number) => `${x},${y}`;

function buildDormLayouts(): DormLayout[] {
  const layouts: DormLayout[] = [];
  DORM_SPECS.forEach((spec, index) => {
    const cellSet = new Set<string>();
    for (const [x0, y0, x1, y1] of spec.rects) {
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) cellSet.add(keyOf(x, y));
      }
    }
    const cells: Cell[] = [...cellSet].map((k) => {
      const [x, y] = k.split(",").map(Number);
      return { x, y };
    });
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of cells) {
      minX = Math.min(minX, c.x);
      maxX = Math.max(maxX, c.x);
      minY = Math.min(minY, c.y);
      maxY = Math.max(maxY, c.y);
    }
    const vec = DOOR_SIDE_VECTOR[spec.doorSide];
    const entry: Cell = { x: spec.door.x + vec.x, y: spec.door.y + vec.y };
    const inside: Cell = { x: spec.door.x - vec.x, y: spec.door.y - vec.y };
    const door = { ...spec.door };
    const bed = [{ ...spec.bed[0] }, { ...spec.bed[1] }];
    const bedApproach = { ...spec.bedApproach };
    // 围墙格：所有紧邻内部地板、但不在内部地板里的格（去房门、去地图外）
    const wallSet = new Set<string>();
    for (const c of cells) {
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = c.x + dx;
        const ny = c.y + dy;
        if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) continue;
        const k = keyOf(nx, ny);
        if (cellSet.has(k)) continue;
        if (nx === door.x && ny === door.y) continue;
        wallSet.add(k);
      }
    }
    const walls: Cell[] = [...wallSet].map((k) => {
      const [x, y] = k.split(",").map(Number);
      return { x, y };
    });
    const slots = cells.filter((c) => !bed.some((b) => b.x === c.x && b.y === c.y));
    layouts.push({
      id: `dorm-${index + 1}`,
      name: DORM_NAMES[index],
      index,
      ox: minX,
      oy: minY,
      w: maxX - minX + 1,
      h: maxY - minY + 1,
      cells,
      walls,
      door,
      doorSide: spec.doorSide,
      entry,
      bed,
      inside,
      bedApproach,
      slots,
    });
  });
  return layouts;
}

export const DORM_LAYOUTS: DormLayout[] = buildDormLayouts();
export const DORM_IDS: string[] = DORM_LAYOUTS.map((d) => d.id);

const INTERIOR_LOOKUP = new Map<string, DormLayout>();
const DOOR_LOOKUP = new Map<string, DormLayout>();
for (const layout of DORM_LAYOUTS) {
  for (const c of layout.cells) INTERIOR_LOOKUP.set(keyOf(c.x, c.y), layout);
  DOOR_LOOKUP.set(keyOf(layout.door.x, layout.door.y), layout);
}

export function dormLayout(id: string): DormLayout {
  const layout = DORM_LAYOUTS.find((d) => d.id === id);
  if (!layout) throw new Error(`未知宿舍：${id}`);
  return layout;
}

/** 宿舍是否被围墙围起来的区域（房间内部地板，支持任意异形房间） */
export function isDormInterior(layout: DormLayout, x: number, y: number): boolean {
  return INTERIOR_LOOKUP.get(keyOf(x, y)) === layout;
}

/** 围墙围起来的全部格子（含双人床两格）；可建造格 slots = 围起来的格子 − 双人床两格 */
export function dormEnclosedCells(layout: DormLayout): Cell[] {
  return layout.cells;
}

/** 围墙上的格子（紧贴内部地板的一圈墙，不含房门）：围墙本身不可建造、不可站立 */
export function dormWallCells(layout: DormLayout): Cell[] {
  return layout.walls;
}

export function isCorridorCell(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= GRID_COLS || y >= GRID_ROWS) return false;
  if (x >= CORRIDOR_MIN_X && x <= CORRIDOR_MAX_X) return true;
  if (y >= CORRIDOR_H1_MIN_Y && y <= CORRIDOR_H1_MAX_Y) return true;
  if (y >= CORRIDOR_H2_MIN_Y && y <= CORRIDOR_H2_MAX_Y) return true;
  return false;
}

/** 格子所属宿舍（内部或房门格）；走廊/墙外返回 undefined */
export function dormAtCell(x: number, y: number): DormLayout | undefined {
  const k = keyOf(x, y);
  return INTERIOR_LOOKUP.get(k) ?? DOOR_LOOKUP.get(k);
}

export function isDoorCell(x: number, y: number): boolean {
  return DORM_LAYOUTS.some((d) => d.door.x === x && d.door.y === y);
}

export function isBedCell(x: number, y: number): boolean {
  return DORM_LAYOUTS.some((d) => d.bed.some((b) => b.x === x && b.y === y));
}

export function isBuildSlot(x: number, y: number): boolean {
  return DORM_LAYOUTS.some((d) => d.slots.some((sl) => sl.x === x && sl.y === y));
}

/** 宿舍内可建造的地板格：除双人床以外的全部内部格（任意建筑可建在任意空位） */
export function dormFreeCells(dormId: string): Cell[] {
  return dormLayout(dormId).slots;
}

/** 全局格子是否可通行（走廊 / 房门 / 任意宿舍内部）；围墙、缺口与外部不可通行 */
export function isWalkableCell(x: number, y: number): boolean {
  if (isCorridorCell(x, y)) return true;
  return dormAtCell(x, y) !== undefined;
}

/**
 * 实心围墙格：除走廊、宿舍内部与房门外，地图上其余所有格子都是围墙
 * （宿舍围墙 + 空白区域填充围墙），不再保留任何“阴影/空白”地块。
 */
export function isSolidWallCell(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= GRID_COLS || y >= GRID_ROWS) return false;
  return !isCorridorCell(x, y) && !dormAtCell(x, y);
}

/** 全部实心围墙格（宿舍围墙 + 空白区域填充围墙） */
export function solidWallCells(): Cell[] {
  const cells: Cell[] = [];
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let x = 0; x < GRID_COLS; x++) {
      if (isSolidWallCell(x, y)) cells.push({ x, y });
    }
  }
  return cells;
}

/* ------------------------------------------------------------------ */
/* 建筑与经济常量                                                       */
/* ------------------------------------------------------------------ */
export const MAX_BUILDINGS = 6;
export const MAX_BUILDING_LEVEL = 5;
export const TURRET_RANGE = 3.5;
export const FROST_RANGE = 2.5;

/** 每关开局基础资源（每间宿舍独立） */
export const DORM_BASE_COINS = 300;
export const DORM_BASE_DOOR_HP = 1000;
/** 床铺基础耐久：床不是主要防线（主要靠房门与防御塔），耐久很低；升级床铺只提升金币产出 */
export const DORM_BASE_BED_HP = 120;
export const DOOR_UPGRADE_HP = 200;

/** 双人床每秒产出的金币：Lv1 = 4/秒，每升一级 +2/秒 */
export function bedIncomePerSecond(level: number): number {
  return 2 + 2 * Math.max(1, level);
}

/** 床铺升级费用：当前等级 × 150 */
export function bedUpgradeCost(level: number): number {
  return 150 * level;
}

/** 房门升级费用：当前等级 × 150（与床铺一致） */
export function doorUpgradeCost(level: number): number {
  return 150 * level;
}

/* 猛鬼残血撤退 / 回血（参考躺平发育：残血逃回出生点回血，回血有冷却时间） */
/** 残血撤退阈值：生命 ≤ 上限的 25% 时逃回出生点 */
export const GHOST_RETREAT_RATIO = 0.25;
/** 回血冷却（秒）：一次回血结束后，冷却期内即使残血也不会再撤退 */
export const GHOST_HEAL_COOLDOWN = 20;
/** 在出生点每秒恢复的生命（占生命上限的比例） */
export const GHOST_HEAL_RATE = 0.12;
/** 撤退时移速倍率（残血逃跑更快） */
export const GHOST_RETREAT_SPEED_MULT = 1.5;
/** 猛鬼在房门外的撞门判定距离（到门外走廊入口格中心，格） */
export const DOOR_ATTACK_RANGE = 0.6;

/* ------------------------------------------------------------------ */
/* 猛鬼成长 / 回血 / 召唤（低级关卡同样会成长，只是更慢、数值更小）      */
/* ------------------------------------------------------------------ */
/** 战斗成长基础间隔（秒）：Lv1 每 18 秒成长 1 次；关卡越高间隔越短（最快 8 秒） */
export const GHOST_GROW_BASE_INTERVAL = 18;
export function ghostGrowInterval(level: number): number {
  return Math.max(8, GHOST_GROW_BASE_INTERVAL - Math.floor((Math.max(1, level) - 1) * 0.8));
}

export interface GhostGrowthGain {
  /** 每次成长增加的攻击力（Lv1 +1，Lv4 +2，Lv7 +3 …） */
  attack: number;
  /** 每次成长增加的生命上限比例（Lv1 1.9%，随关卡小幅提高，最高 6%） */
  hpRatio: number;
  /** 每次成长回复的生命比例（Lv1 2.3%，随关卡小幅提高，最高 6%） */
  healRatio: number;
}

export function ghostGrowthGain(level: number): GhostGrowthGain {
  const lv = Math.max(1, level);
  return {
    attack: 1 + Math.floor((lv - 1) / 3),
    hpRatio: 0.015 + Math.min(0.045, lv * 0.004),
    healRatio: 0.02 + Math.min(0.04, lv * 0.003),
  };
}

/** 召唤冷却基础值（秒）：Lv1 每 26 秒召唤 1 次；关卡越高越快（最快 10 秒） */
export const GHOST_SUMMON_BASE_INTERVAL = 26;
export function ghostSummonInterval(level: number): number {
  return Math.max(10, GHOST_SUMMON_BASE_INTERVAL - Math.floor((Math.max(1, level) - 1) * 1.2));
}

/** 单只猛鬼同时最多保留的召唤物数量（Lv1 2 个，随关卡缓慢提高） */
export function ghostSummonCap(level: number): number {
  return 2 + Math.floor((Math.max(1, level) - 1) / 2);
}

/** 一次召唤的小鬼数量（Lv1~4：1 只，Lv5~8：2 只，Lv9+：3 只） */
export function ghostImpCount(level: number): number {
  return 1 + Math.floor((Math.max(1, level) - 1) / 4);
}

/** Lv3 起猛鬼可召唤分身（低级关卡只能召唤小鬼） */
export function ghostCanClone(level: number): boolean {
  return Math.max(1, level) >= 3;
}

/** 全场合计召唤物上限（防止画面被塞满） */
export const GHOST_SUMMON_GLOBAL_CAP = 20;

/** 击退赏金（爽点）：普通猛鬼掉落金币 + 闪电，小鬼/分身只掉落少量金币 */
export function ghostKillBounty(level: number, summonKind?: string | null): { coins: number; lightning: number } {
  const lv = Math.max(1, level);
  if (summonKind === "imp" || summonKind === "clone") return { coins: 8 + 4 * lv, lightning: 0 };
  return { coins: 30 + 15 * lv, lightning: 1 };
}

/** 每关每人地面奖励拾取额度：每 3 关增加 1 件 */
export function pickupLimit(wave: number): number {
  return 1 + Math.floor((wave - 1) / 3);
}

/** 玩家移动速度（格/秒，服务端按真实时间积分，客户端仅发方向） */
export const PLAYER_SPEED = 4;
/** 拾取地面奖励的最大距离（格，欧氏距离：同格/正交相邻/对角相邻均可） */
export const PICKUP_RANGE = 1.5;
/** 上床交互距离（到床格中心的最大距离，格） */
export const BED_REACH = 1.5;

export interface BuildingInfo {
  name: string;
  /** 金币造价（矿石机为 0，改用闪电购买） */
  cost: number;
  desc: string;
  /** 建造时额外消耗的闪电（矿石机） */
  lightningCost?: number;
  /** 建造时额外消耗的科技点（激光炮等高等级武器） */
  techCost?: number;
}

export const buildingInfo: Record<BuildingKind, BuildingInfo> = {
  turret: { name: "自动炮塔", cost: 80, desc: "每秒对 3.5 格内猛鬼造成 12×等级 伤害（耐久不高，注意保护）" },
  frost: { name: "寒冰装置", cost: 110, desc: "2.5 格内减速 45%；升级可持续增强，最高 80%" },
  repair: { name: "维修站", cost: 100, desc: "每秒修复本宿舍房门 2×等级 点" },
  generator: { name: "金币发生器", cost: 120, desc: "每秒为本宿舍额外产出 2×等级 金币" },
  wall: { name: "强化屏障", cost: 90, desc: "阻挡猛鬼路线，耐久 160×等级" },
  console: { name: "游戏机", cost: 150, desc: "每秒产出 1×等级 闪电；闪电达到 20 可购买矿石机" },
  mine: { name: "矿石机", cost: 0, lightningCost: 20, desc: "消耗 20 闪电购买；每秒产出 4×等级 金币，可用金币升级" },
  laser: { name: "激光炮", cost: 200, techCost: 2, desc: "高等级武器：4.2 格内每秒造成 30×等级 伤害（建造需 2 科技）" },
};

/** 游戏机每级每秒产出的闪电 */
export const CONSOLE_LIGHTNING_PER_LEVEL = 1;
/** 矿石机每级每秒产出的金币 */
export const MINE_COINS_PER_LEVEL = 4;
/** 矿石机建造所需的闪电 */
export const MINE_LIGHTNING_COST = buildingInfo.mine.lightningCost ?? 20;
/** 激光炮射程与每级伤害 */
export const LASER_RANGE = 4.2;
export const LASER_DAMAGE_PER_LEVEL = 30;

/** 建筑升级费用（金币）：当前等级 × 初始造价；矿石机没有金币造价，按 120 计。 */
export function buildingUpgradeCost(kind: BuildingKind, currentLevel: number): number {
  const base = buildingInfo[kind].cost > 0 ? buildingInfo[kind].cost : 120;
  return base * currentLevel;
}

/** 建筑升级额外消耗的科技点：高等级武器（激光炮）每升一级消耗 1 科技。 */
export function buildingTechCost(kind: BuildingKind, _currentLevel: number): number {
  return kind === "laser" ? 1 : 0;
}

/** 建筑每级耐久：屏障更坚固；防御塔等功能建筑耐久不高（猛鬼闯入后会优先拆掉挡路的建筑）。 */
export function buildingBaseHp(kind: BuildingKind): number {
  return kind === "wall" ? 160 : 60;
}

/* 房门升级 Buff：门升到 Lv3 起获得【铁壁】（受到伤害降低），Lv5 起强化为【铁壁·强化】 */
export const DOOR_BUFF_LEVEL = 3;
export const DOOR_BUFF_LEVEL_2 = 5;
export function doorDefenseMult(level: number): number {
  if (level >= DOOR_BUFF_LEVEL_2) return 0.7;
  if (level >= DOOR_BUFF_LEVEL) return 0.85;
  return 1;
}
export function doorBuffText(level: number): string {
  if (level >= DOOR_BUFF_LEVEL_2) return "铁壁·强化：房门受到伤害 -30%";
  if (level >= DOOR_BUFF_LEVEL) return "铁壁：房门受到伤害 -15%";
  return `Lv${DOOR_BUFF_LEVEL} 解锁铁壁（房门受到伤害 -15%），Lv${DOOR_BUFF_LEVEL_2} 强化为 -30%`;
}

/* ------------------------------------------------------------------ */
/* 盲盒与掉落物                                                         */
/* ------------------------------------------------------------------ */
export const boxInfo: Record<
  BoxKind,
  { name: string; desc: string; coins: number; tech: number; energy: number; shards: number; weights: number[] }
> = {
  normal: {
    name: "普通盲盒",
    desc: "基础物资与装饰，金币直购",
    coins: 100, tech: 0, energy: 0, shards: 0,
    weights: [6500, 2500, 800, 180, 20],
  },
  advanced: {
    name: "高级盲盒",
    desc: "更稳定的稀有产出，消耗科技点",
    coins: 0, tech: 2, energy: 0, shards: 0,
    weights: [3000, 3500, 2500, 800, 200],
  },
  dream: {
    name: "梦境盲盒",
    desc: "偏向史诗与传说，消耗科技点",
    coins: 0, tech: 5, energy: 0, shards: 0,
    weights: [1000, 2500, 3500, 2400, 600],
  },
  team: {
    name: "双人共享盲盒",
    desc: "一次开出两件，同宿舍玩家共同获得",
    coins: 0, tech: 0, energy: 3, shards: 0,
    weights: [0, 1000, 3000, 4000, 2000],
  },
  abyss: {
    name: "猛鬼深渊盲盒",
    desc: "深渊碎片兑换，高产出但可能强化猛鬼",
    coins: 0, tech: 0, energy: 0, shards: 5,
    weights: [0, 0, 2000, 5000, 3000],
  },
};

export const rarityColor: Record<Rarity, string> = {
  common: "#aab3c2",
  uncommon: "#62d68b",
  rare: "#62b8ff",
  epic: "#bd83ff",
  legendary: "#ffd36a",
};

export const pathColor: Record<GhostPath, number> = {
  brute: 0xe05a5a,
  shade: 0xa86ee0,
  corrosive: 0x7ac74f,
  frost: 0x5fd4e8,
};

/* 地面奖励品质配色（四档：普通 / 稀有 / 史诗 / 传说） */
export const lootQualityColor: Record<LootQuality, number> = {
  common: 0xaab3c2,
  rare: 0x62b8ff,
  epic: 0xbd83ff,
  legendary: 0xffd36a,
};

export const lootQualityCss: Record<LootQuality, string> = {
  common: "#aab3c2",
  rare: "#62b8ff",
  epic: "#bd83ff",
  legendary: "#ffd36a",
};

/** 地面奖励品质权重（随关卡提升，高级奖励更常见） */
export function lootQualityWeights(wave: number): Record<LootQuality, number> {
  const legendary = Math.min(0.12, 0.02 + wave * 0.006);
  const epic = Math.min(0.25, 0.08 + wave * 0.01);
  const rare = Math.min(0.4, 0.25 + wave * 0.01);
  return {
    legendary,
    epic,
    rare,
    common: Math.max(0.1, 1 - legendary - epic - rare),
  };
}

export interface LootDef {
  id: string;
  name: string;
  rarity: Rarity;
  description: string;
  kind: "resource" | "item" | "ghost" | "decor";
  value: number;
  boxes: BoxKind[];
}

/** 全部掉落物：resource/ghost 开盒即结算，item 进入背包，decor 直接入图鉴 */
export const LOOT_POOL: LootDef[] = [
  { id: "repair-kit", name: "紧急维修包", rarity: "common", description: "修复房门120点", kind: "item", value: 120, boxes: ["normal", "advanced", "dream", "team", "abyss"] },
  { id: "coin-cache", name: "金币袋", rarity: "common", description: "获得90金币", kind: "resource", value: 90, boxes: ["normal", "advanced"] },
  { id: "night-lamp", name: "情侣夜灯", rarity: "common", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "star-sticker", name: "星星贴纸", rarity: "common", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced"] },
  { id: "tech-chip", name: "科技芯片", rarity: "uncommon", description: "获得2科技点", kind: "resource", value: 2, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "soft-carpet", name: "柔软地毯", rarity: "uncommon", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "duo-poster", name: "组合海报", rarity: "uncommon", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream"] },
  { id: "frost-bomb", name: "冰冻炸弹", rarity: "rare", description: "冻结本宿舍的猛鬼5秒", kind: "item", value: 5, boxes: ["normal", "advanced", "dream", "team", "abyss"] },
  { id: "neon-sign", name: "霓虹灯牌", rarity: "rare", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "figure-toy", name: "限定手办", rarity: "rare", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["advanced", "dream", "team"] },
  { id: "cursed-tooth", name: "腐蚀之牙", rarity: "rare", description: "猛鬼攻击+12、生命+96（危险！）", kind: "ghost", value: 12, boxes: ["abyss"] },
  { id: "pulse", name: "电磁脉冲", rarity: "epic", description: "对本宿舍的猛鬼造成240点伤害", kind: "item", value: 240, boxes: ["normal", "advanced", "dream", "team", "abyss"] },
  { id: "star-ceiling", name: "星空天花板", rarity: "epic", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["dream", "team", "abyss"] },
  { id: "ghost-buddy", name: "幽灵伙伴", rarity: "epic", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["dream", "team", "abyss"] },
  { id: "dream-core", name: "梦境核心", rarity: "legendary", description: "获得500金币和5科技点", kind: "resource", value: 500, boxes: ["normal", "advanced", "dream", "team"] },
  { id: "abyss-heart", name: "深渊之心", rarity: "legendary", description: "猛鬼攻击+25、生命+200（危险！）", kind: "ghost", value: 25, boxes: ["abyss"] },
  { id: "moon-bed", name: "月光床榻", rarity: "legendary", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["dream", "team", "abyss"] },
  { id: "eternal-light", name: "不灭心灯", rarity: "legendary", description: "宿舍装饰 · 永久收入图鉴", kind: "decor", value: 0, boxes: ["dream", "team", "abyss"] },
];

/** 重复物品的自动转化金币（按稀有度） */
export const dupeCoins: Record<Rarity, number> = {
  common: 20,
  uncommon: 40,
  rare: 80,
  epic: 160,
  legendary: 320,
};
