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
  /** 双人床占用的两格（相邻的内部地板格）。床只有在有人走进房间后才会铺好（见 DormState.bedPlaced），这里是床的位置 */
  bed: Cell[];
  /** 从房门进入后的第一格（门内，属于房间内部） */
  inside: Cell;
  /** 床边可站立格（走到这里即可上床） */
  bedApproach: Cell;
  /** 可建造地板格：除双人床以外的全部内部格（任意建筑可建在任意空位） */
  slots: Cell[];
  /** 每关随机生成的扩建房间（固定六间宿舍为 false/缺省） */
  extra?: boolean;
  /** 扩建房间所属扩建区 id */
  zone?: string;
}

/**
 * 房间规格（可序列化）：固定宿舍写死在 DORM_SPECS；扩建房间每关随机生成后存进 MatchState.extraRooms，
 * 服务端与客户端用同一份规格各自构建出相同的 DormLayout。
 */
export interface RoomSpec {
  id: string;
  name: string;
  /** 组成房间内部的矩形（含端点）：[x0, y0, x1, y1]，并集即异形房间 */
  rects: [number, number, number, number][];
  doorSide: DoorSide;
  door: Cell;
  /** 固定宿舍手工指定床位；扩建房间缺省时自动放在离房门最远的位置 */
  bed?: [Cell, Cell];
  bedApproach?: Cell;
  /** 扩建区 id（仅扩建房间） */
  zone?: string;
}

/**
 * 六间固定宿舍规格（大小、形状、门朝向各不相同）：
 * - 每间由围墙完整围起、只开一扇门；门紧贴走廊，门内第一格紧贴房门；门朝向覆盖 上/下/左/右
 * - 内部不是矩形：L 形 / T 形等异形多边形，围起来的每一格（双人床两格除外）都能建造任意建筑
 * - 围墙格、房门格与走廊不可建造；猛鬼只能从唯一的门进攻（站在 entry 撞门，门破后才可闯入）
 */
const DORM_SPECS: RoomSpec[] = [
  {
    // 101：左上大房，L 形（右上是缺口），门朝右开向纵向主走廊
    id: "dorm-1",
    name: "101 宿舍",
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
    id: "dorm-2",
    name: "102 宿舍",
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
    id: "dorm-3",
    name: "201 宿舍",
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
    id: "dorm-4",
    name: "202 宿舍",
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
    id: "dorm-5",
    name: "301 宿舍",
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
    id: "dorm-6",
    name: "302 宿舍",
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
const NEIGHBORS4: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function inGrid(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < GRID_COLS && y < GRID_ROWS;
}

function rectCells(rects: [number, number, number, number][]): Set<string> {
  const set = new Set<string>();
  for (const [x0, y0, x1, y1] of rects) {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) set.add(keyOf(x, y));
    }
  }
  return set;
}

function parseKey(k: string): Cell {
  const [x, y] = k.split(",").map(Number);
  return { x, y };
}

/** 房间内从 start 出发的 4 邻域 BFS 距离（只走 cellSet 内、不走 blocked 的格子） */
function roomDistances(cellSet: Set<string>, start: Cell, blocked?: Set<string>): Map<string, number> {
  const dist = new Map<string, number>();
  const sk = keyOf(start.x, start.y);
  if (!cellSet.has(sk) || blocked?.has(sk)) return dist;
  dist.set(sk, 0);
  const queue: Cell[] = [start];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    const cd = dist.get(keyOf(cur.x, cur.y))!;
    for (const [dx, dy] of NEIGHBORS4) {
      const nk = keyOf(cur.x + dx, cur.y + dy);
      if (!cellSet.has(nk) || dist.has(nk) || blocked?.has(nk)) continue;
      dist.set(nk, cd + 1);
      queue.push({ x: cur.x + dx, y: cur.y + dy });
    }
  }
  return dist;
}

/**
 * 扩建房间自动摆床：双人床（两格相邻）放在离门内第一格最远的位置；
 * 床边可站立格取离门最近的相邻地板，并保证摆床后从门口仍能走到床边。
 */
function autoBed(cellSet: Set<string>, inside: Cell): { bed: [Cell, Cell]; bedApproach: Cell } | null {
  const dist = roomDistances(cellSet, inside);
  const pairs: { a: Cell; b: Cell; score: number }[] = [];
  for (const k of cellSet) {
    const a = parseKey(k);
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ] as const) {
      const b = { x: a.x + dx, y: a.y + dy };
      const bk = keyOf(b.x, b.y);
      if (!cellSet.has(bk)) continue;
      const da = dist.get(k);
      const db = dist.get(bk);
      if (da === undefined || db === undefined) continue;
      // 横放优先（+0.5），越远越好
      pairs.push({ a, b, score: Math.min(da, db) + (dx === 1 ? 0.5 : 0) });
    }
  }
  pairs.sort((p, q) => q.score - p.score || p.a.y - q.a.y || p.a.x - q.a.x);
  for (const pair of pairs.slice(0, 24)) {
    const bedKeys = new Set([keyOf(pair.a.x, pair.a.y), keyOf(pair.b.x, pair.b.y)]);
    if (bedKeys.has(keyOf(inside.x, inside.y))) continue;
    const reach = roomDistances(cellSet, inside, bedKeys);
    let approach: Cell | null = null;
    let best = Infinity;
    for (const bed of [pair.a, pair.b]) {
      for (const [dx, dy] of NEIGHBORS4) {
        const nk = keyOf(bed.x + dx, bed.y + dy);
        const d = reach.get(nk);
        if (d === undefined || bedKeys.has(nk)) continue;
        if (d < best) {
          best = d;
          approach = parseKey(nk);
        }
      }
    }
    if (approach) return { bed: [pair.a, pair.b], bedApproach: approach };
  }
  return null;
}

/** 由房间规格构建布局（围墙、门内格、床位、可建造格等）；规格不合法时抛错 */
export function buildRoomLayout(spec: RoomSpec, index: number): DormLayout {
  const cellSet = rectCells(spec.rects);
  const cells: Cell[] = [...cellSet].map(parseKey).sort((a, b) => a.y - b.y || a.x - b.x);
  if (cells.length === 0) throw new Error(`房间 ${spec.id} 没有地板`);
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
  const door = { ...spec.door };
  const entry: Cell = { x: door.x + vec.x, y: door.y + vec.y };
  const inside: Cell = { x: door.x - vec.x, y: door.y - vec.y };
  if (!cellSet.has(keyOf(inside.x, inside.y))) throw new Error(`房间 ${spec.id} 的门内第一格不在房间里`);
  if (cellSet.has(keyOf(door.x, door.y))) throw new Error(`房间 ${spec.id} 的房门不能在地板上`);
  let bed: Cell[];
  let bedApproach: Cell;
  if (spec.bed && spec.bedApproach) {
    bed = [{ ...spec.bed[0] }, { ...spec.bed[1] }];
    bedApproach = { ...spec.bedApproach };
  } else {
    const auto = autoBed(cellSet, inside);
    if (!auto) throw new Error(`房间 ${spec.id} 放不下双人床`);
    bed = auto.bed;
    bedApproach = auto.bedApproach;
  }
  // 围墙格：所有紧邻内部地板、但不在内部地板里的格（去房门、去地图外）
  const wallSet = new Set<string>();
  for (const c of cells) {
    for (const [dx, dy] of NEIGHBORS4) {
      const nx = c.x + dx;
      const ny = c.y + dy;
      if (!inGrid(nx, ny)) continue;
      const k = keyOf(nx, ny);
      if (cellSet.has(k)) continue;
      if (nx === door.x && ny === door.y) continue;
      wallSet.add(k);
    }
  }
  const walls: Cell[] = [...wallSet].map(parseKey);
  const slots = cells.filter((c) => !bed.some((b) => b.x === c.x && b.y === c.y));
  return {
    id: spec.id,
    name: spec.name,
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
    extra: Boolean(spec.zone),
    zone: spec.zone,
  };
}

/** 六间固定宿舍（每关都存在；默认地图只有它们） */
export const DORM_LAYOUTS: DormLayout[] = DORM_SPECS.map((spec, i) => buildRoomLayout(spec, i));
export const DORM_IDS: string[] = DORM_LAYOUTS.map((d) => d.id);

const LAYOUT_CELLS = new WeakMap<DormLayout, Set<string>>();
function layoutCellSet(layout: DormLayout): Set<string> {
  let set = LAYOUT_CELLS.get(layout);
  if (!set) {
    set = new Set(layout.cells.map((c) => keyOf(c.x, c.y)));
    LAYOUT_CELLS.set(layout, set);
  }
  return set;
}

export function isCorridorCell(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= GRID_COLS || y >= GRID_ROWS) return false;
  if (x >= CORRIDOR_MIN_X && x <= CORRIDOR_MAX_X) return true;
  if (y >= CORRIDOR_H1_MIN_Y && y <= CORRIDOR_H1_MAX_Y) return true;
  if (y >= CORRIDOR_H2_MIN_Y && y <= CORRIDOR_H2_MAX_Y) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* 地图视图：固定六宿舍 + 本关随机生成的扩建房间                         */
/* ------------------------------------------------------------------ */
/**
 * 一张具体地图（不可变，可在多个房间/对局之间共享缓存）：
 * 三分类互斥且覆盖全图——走廊 / 房间（内部 + 房门）/ 实心围墙。
 */
export class MapView {
  readonly key: string;
  readonly rooms: DormLayout[];
  readonly extraRooms: RoomSpec[];
  private readonly interior = new Map<string, DormLayout>();
  private readonly doors = new Map<string, DormLayout>();
  private readonly beds = new Map<string, DormLayout>();
  private readonly byId = new Map<string, DormLayout>();
  private lootCells?: Cell[];

  constructor(extraRooms: RoomSpec[], baseRooms = DORM_LAYOUTS, readonly isCorridor = isCorridorCell) {
    this.extraRooms = extraRooms;
    const baseKey = baseRooms === DORM_LAYOUTS ? "" : baseRooms.map(r => r.id).join("|");
    this.key = baseKey + extraRooms.map((r) => JSON.stringify(r)).join("|");
    const extras = extraRooms.map((spec, i) => buildRoomLayout(spec, baseRooms.length + i));
    this.rooms = [...baseRooms, ...extras];
    for (const layout of this.rooms) {
      this.byId.set(layout.id, layout);
      for (const c of layout.cells) this.interior.set(keyOf(c.x, c.y), layout);
      this.doors.set(keyOf(layout.door.x, layout.door.y), layout);
      for (const b of layout.bed) this.beds.set(keyOf(b.x, b.y), layout);
    }
  }

  find(id: string): DormLayout | undefined {
    return this.byId.get(id);
  }

  layout(id: string): DormLayout {
    const layout = this.byId.get(id);
    if (!layout) throw new Error(`未知宿舍：${id}`);
    return layout;
  }

  /** 格子所属房间（内部或房门格）；走廊/墙外返回 undefined */
  dormAt(x: number, y: number): DormLayout | undefined {
    const k = keyOf(x, y);
    return this.interior.get(k) ?? this.doors.get(k);
  }

  /** 格子是否属于房间内部（不含房门） */
  interiorAt(x: number, y: number): DormLayout | undefined {
    return this.interior.get(keyOf(x, y));
  }

  isDoor(x: number, y: number): boolean {
    return this.doors.has(keyOf(x, y));
  }

  /** 床位格（无论床是否已经铺好） */
  isBedSpot(x: number, y: number): boolean {
    return this.beds.has(keyOf(x, y));
  }

  isBuildSlot(x: number, y: number): boolean {
    const layout = this.interior.get(keyOf(x, y));
    return layout?.slots.some(c => c.x === x && c.y === y) ?? false;
  }

  /** 可通行：走廊 / 房门 / 任意房间内部；围墙与外部不可通行 */
  isWalkable(x: number, y: number): boolean {
    return this.isCorridor(x, y) || this.dormAt(x, y) !== undefined;
  }

  /** 实心围墙：除走廊、房间内部与房门外的全部格子（宿舍围墙 + 填充围墙 + 未开放的扩建区） */
  isSolidWall(x: number, y: number): boolean {
    if (!inGrid(x, y)) return false;
    return !this.isWalkable(x, y);
  }

  solidWallCells(): Cell[] {
    const cells: Cell[] = [];
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        if (this.isSolidWall(x, y)) cells.push({ x, y });
      }
    }
    return cells;
  }

  /** 走廊公共奖励可刷新的格子（避开猛鬼入口/玩家出生区与各房门外入口格） */
  corridorLootCells(): Cell[] {
    if (!this.lootCells) {
      const cells: Cell[] = [];
      const entries = new Set(this.rooms.map((d) => keyOf(d.entry.x, d.entry.y)));
      for (let y = CORRIDOR_LOOT_MIN_Y; y <= CORRIDOR_LOOT_MAX_Y; y++) {
        for (let x = CORRIDOR_LOOT_MIN_X; x <= CORRIDOR_LOOT_MAX_X; x++) {
          if (!isCorridorCell(x, y)) continue;
          if (entries.has(keyOf(x, y))) continue;
          cells.push({ x, y });
        }
      }
      this.lootCells = cells;
    }
    return this.lootCells.map((c) => ({ ...c }));
  }
}

const MAP_CACHE = new Map<string, MapView>();
/** 按数组引用的快速缓存：寻路等热路径每格都会取地图，避免每次都序列化规格算 key */
const MAP_REF_CACHE = new WeakMap<RoomSpec[], MapView>();

/** 取得（并缓存）包含指定扩建房间的地图；不合法的扩建规格会被丢弃 */
export function mapView(extraRooms?: RoomSpec[] | null): MapView {
  const list = Array.isArray(extraRooms) ? extraRooms : [];
  if (list.length === 0 && DEFAULT_MAP_REF) return DEFAULT_MAP_REF;
  const byRef = MAP_REF_CACHE.get(list);
  if (byRef) return byRef;
  const key = list.map((r) => JSON.stringify(r)).join("|");
  const hit = MAP_CACHE.get(key);
  if (hit) {
    MAP_REF_CACHE.set(list, hit);
    return hit;
  }
  let view: MapView;
  try {
    view = new MapView(list);
  } catch {
    view = new MapView(sanitizeExtraRooms(list));
  }
  if (MAP_CACHE.size > 64) MAP_CACHE.clear();
  MAP_CACHE.set(key, view);
  MAP_REF_CACHE.set(list, view);
  return view;
}

let DEFAULT_MAP_REF: MapView | undefined;
/** 默认地图：只有六间固定宿舍（大厅、旧存档、测试默认使用） */
export const DEFAULT_MAP: MapView = mapView([]);
DEFAULT_MAP_REF = DEFAULT_MAP;

/* ------------------------------------------------------------------ */
/* 扩建区：原来的大块实心墙区域，每关随机挑几块生成新房间               */
/* ------------------------------------------------------------------ */
export interface ExpansionZone {
  id: string;
  /** 新房间的编号与名称 */
  roomId: string;
  name: string;
  /** 允许作为房间内部地板的区域（矩形并集）：与走廊、固定宿舍之间至少隔一格围墙 */
  rects: [number, number, number, number][];
}

export const EXPANSION_ZONES: ExpansionZone[] = [
  { id: "zone-a", roomId: "dorm-7", name: "103 宿舍", rects: [[15, 1, 27, 2]] },
  { id: "zone-b", roomId: "dorm-8", name: "104 宿舍", rects: [[36, 6, 42, 8]] },
  { id: "zone-c", roomId: "dorm-9", name: "105 宿舍", rects: [[55, 6, 62, 8]] },
  {
    id: "zone-d",
    roomId: "dorm-10",
    name: "203 宿舍",
    rects: [
      [1, 15, 27, 18],
      [10, 19, 27, 22],
    ],
  },
  { id: "zone-e", roomId: "dorm-11", name: "204 宿舍", rects: [[1, 29, 27, 32]] },
  {
    id: "zone-f",
    roomId: "dorm-12",
    name: "205 宿舍",
    rects: [
      [48, 20, 62, 28],
      [36, 29, 62, 32],
    ],
  },
  { id: "zone-g", roomId: "dorm-13", name: "303 宿舍", rects: [[50, 39, 62, 46]] },
];

/** 每关开放的扩建房间数量范围 */
export const EXTRA_ROOMS_MIN = 2;
export const EXTRA_ROOMS_MAX = 4;
/** 随机生成房间的最小面积（格） */
const EXTRA_ROOM_MIN_AREA = 14;

const SPAWN_KEYS = new Set([...GHOST_SPAWNS, ...CORRIDOR_PLAYER_SPAWNS].map((c) => keyOf(c.x, c.y)));
const CLASSIC_DOOR_KEYS = new Set(
  DORM_LAYOUTS.flatMap((d) => [keyOf(d.door.x, d.door.y), keyOf(d.entry.x, d.entry.y)]),
);

function zoneCells(zone: ExpansionZone): Set<string> {
  return rectCells(zone.rects);
}

/** 房门候选：房间外紧贴地板的一格、再往外一格是走廊（门开向走廊）；避开出生区与固定宿舍的门/入口 */
function doorCandidates(cellSet: Set<string>): { door: Cell; side: DoorSide }[] {
  const out: { door: Cell; side: DoorSide }[] = [];
  const seen = new Set<string>();
  for (const k of cellSet) {
    const c = parseKey(k);
    for (const side of Object.keys(DOOR_SIDE_VECTOR) as DoorSide[]) {
      const v = DOOR_SIDE_VECTOR[side];
      const door = { x: c.x + v.x, y: c.y + v.y };
      const entry = { x: door.x + v.x, y: door.y + v.y };
      const dk = keyOf(door.x, door.y);
      if (cellSet.has(dk) || seen.has(`${dk}:${side}`)) continue;
      if (!inGrid(door.x, door.y) || isCorridorCell(door.x, door.y)) continue;
      if (!isCorridorCell(entry.x, entry.y)) continue;
      if (SPAWN_KEYS.has(keyOf(entry.x, entry.y)) || CLASSIC_DOOR_KEYS.has(dk) || CLASSIC_DOOR_KEYS.has(keyOf(entry.x, entry.y))) continue;
      seen.add(`${dk}:${side}`);
      out.push({ door, side });
    }
  }
  return out.sort((a, b) => a.door.y - b.door.y || a.door.x - b.door.x);
}

function connected(cellSet: Set<string>): boolean {
  const first = cellSet.values().next().value as string | undefined;
  if (!first) return false;
  return roomDistances(cellSet, parseKey(first)).size === cellSet.size;
}

/** 可复现的局部随机数（mulberry32），不占用对局主随机源 */
export function makeRng(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, lo: number, hi: number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

/** 在扩建区内随机切一个子矩形 */
function randomSubRect(
  rng: () => number,
  rect: [number, number, number, number],
  minW: number,
  minH: number,
): [number, number, number, number] {
  const [x0, y0, x1, y1] = rect;
  const W = x1 - x0 + 1;
  const H = y1 - y0 + 1;
  const w = randInt(rng, Math.min(minW, W), W);
  const h = randInt(rng, Math.min(minH, H), H);
  const sx = randInt(rng, x0, x1 - w + 1);
  const sy = randInt(rng, y0, y1 - h + 1);
  return [sx, sy, sx + w - 1, sy + h - 1];
}

/** 在一个扩建区里随机生成一间异形房间（1~2 个矩形拼成 L/T 形），保证连通、有门、放得下床 */
export function generateRoomInZone(zone: ExpansionZone, rng: () => number): RoomSpec {
  const allowed = zoneCells(zone);
  const base: Omit<RoomSpec, "rects" | "door" | "doorSide"> = { id: zone.roomId, name: zone.name, zone: zone.id };
  for (let attempt = 0; attempt < 40; attempt++) {
    const r1 = randomSubRect(rng, zone.rects[randInt(rng, 0, zone.rects.length - 1)], 4, 2);
    const rects: [number, number, number, number][] = [r1];
    if (rng() < 0.6) {
      const r2 = randomSubRect(rng, zone.rects[randInt(rng, 0, zone.rects.length - 1)], 2, 2);
      const union = rectCells([r1, r2]);
      if (connected(union)) rects.push(r2);
    }
    const cellSet = rectCells(rects);
    if (cellSet.size < Math.min(EXTRA_ROOM_MIN_AREA, allowed.size)) continue;
    if ([...cellSet].some((k) => !allowed.has(k))) continue;
    const doors = doorCandidates(cellSet);
    if (doors.length === 0) continue;
    const pick = doors[randInt(rng, 0, doors.length - 1)];
    const spec: RoomSpec = { ...base, rects, door: pick.door, doorSide: pick.side };
    try {
      buildRoomLayout(spec, 0);
      return spec;
    } catch {
      /* 放不下床等：重试 */
    }
  }
  // 兜底：整块扩建区作为房间，取第一个合法房门
  const doors = doorCandidates(allowed);
  const pick = doors[0];
  return { ...base, rects: zone.rects.map((r) => [...r] as [number, number, number, number]), door: pick.door, doorSide: pick.side };
}

/**
 * 生成本关的扩建房间：随机挑 EXTRA_ROOMS_MIN~EXTRA_ROOMS_MAX 块扩建区（关卡越高越可能多开），
 * 每块区域内的房间形状、大小与房门位置也随机。纯函数：同样的 seed + wave 结果相同。
 */
export function generateExtraRooms(seed: number, wave: number): RoomSpec[] {
  const rng = makeRng((seed ^ Math.imul(Math.max(1, wave), 0x9e3779b1)) | 0);
  const zones = [...EXPANSION_ZONES];
  for (let i = zones.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [zones[i], zones[j]] = [zones[j], zones[i]];
  }
  const bonus = wave >= 4 ? 1 : 0;
  const count = Math.min(zones.length, EXTRA_ROOMS_MAX, EXTRA_ROOMS_MIN + Math.floor(rng() * 2) + bonus);
  return zones
    .slice(0, count)
    .map((zone) => generateRoomInZone(zone, rng))
    .sort((a, b) => Number(a.id.slice(5)) - Number(b.id.slice(5)));
}

/** 校验扩建房间规格（旧存档/客户端恢复用）：必须落在对应扩建区内、门开向走廊、放得下床 */
export function isValidExtraRoom(spec: RoomSpec): boolean {
  if (!spec || typeof spec !== "object" || !Array.isArray(spec.rects) || spec.rects.length === 0) return false;
  const zone = EXPANSION_ZONES.find((z) => z.id === spec.zone);
  if (!zone || spec.id !== zone.roomId) return false;
  if (!spec.door || !(spec.doorSide in DOOR_SIDE_VECTOR)) return false;
  const allowed = zoneCells(zone);
  const cellSet = rectCells(spec.rects);
  if (cellSet.size === 0 || [...cellSet].some((k) => !allowed.has(k)) || !connected(cellSet)) return false;
  if (!doorCandidates(cellSet).some((d) => d.side === spec.doorSide && d.door.x === spec.door.x && d.door.y === spec.door.y)) {
    return false;
  }
  try {
    buildRoomLayout(spec, 0);
    return true;
  } catch {
    return false;
  }
}

/** 过滤掉不合法 / 重复扩建区的扩建房间规格 */
export function sanitizeExtraRooms(raw: unknown): RoomSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: RoomSpec[] = [];
  const zones = new Set<string>();
  for (const r of raw as RoomSpec[]) {
    if (!isValidExtraRoom(r) || zones.has(r.zone as string)) continue;
    zones.add(r.zone as string);
    out.push({
      id: r.id,
      name: r.name,
      zone: r.zone,
      rects: r.rects.map((x) => [x[0], x[1], x[2], x[3]] as [number, number, number, number]),
      door: { x: r.door.x, y: r.door.y },
      doorSide: r.doorSide,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 兼容旧接口：默认地图（六间固定宿舍）上的查询                          */
/* ------------------------------------------------------------------ */
export function corridorLootCells(): Cell[] {
  return DEFAULT_MAP.corridorLootCells();
}

export function dormLayout(id: string): DormLayout {
  const layout = DORM_LAYOUTS.find((d) => d.id === id);
  if (layout) return layout;
  for (const view of MAP_CACHE.values()) {
    const hit = view.find(id);
    if (hit) return hit;
  }
  throw new Error(`未知宿舍：${id}`);
}

/** 宿舍是否被围墙围起来的区域（房间内部地板，支持任意异形房间） */
export function isDormInterior(layout: DormLayout, x: number, y: number): boolean {
  return layoutCellSet(layout).has(keyOf(x, y));
}

/** 围墙围起来的全部格子（含双人床两格）；可建造格 slots = 围起来的格子 − 双人床两格 */
export function dormEnclosedCells(layout: DormLayout): Cell[] {
  return layout.cells;
}

/** 围墙上的格子（紧贴内部地板的一圈墙，不含房门）：围墙本身不可建造、不可站立 */
export function dormWallCells(layout: DormLayout): Cell[] {
  return layout.walls;
}

/** 格子所属宿舍（内部或房门格）；走廊/墙外返回 undefined（默认地图） */
export function dormAtCell(x: number, y: number): DormLayout | undefined {
  return DEFAULT_MAP.dormAt(x, y);
}

export function isDoorCell(x: number, y: number): boolean {
  return DEFAULT_MAP.isDoor(x, y);
}

export function isBedCell(x: number, y: number): boolean {
  return DEFAULT_MAP.isBedSpot(x, y);
}

export function isBuildSlot(x: number, y: number): boolean {
  return DEFAULT_MAP.isBuildSlot(x, y);
}

/** 宿舍内可建造的地板格：除双人床以外的全部内部格（任意建筑可建在任意空位） */
export function dormFreeCells(dormId: string): Cell[] {
  return dormLayout(dormId).slots;
}

/** 全局格子是否可通行（走廊 / 房门 / 任意宿舍内部）；围墙、缺口与外部不可通行（默认地图） */
export function isWalkableCell(x: number, y: number): boolean {
  return DEFAULT_MAP.isWalkable(x, y);
}

/**
 * 实心围墙格：除走廊、宿舍内部与房门外，地图上其余所有格子都是围墙
 * （宿舍围墙 + 空白区域填充围墙），不再保留任何“阴影/空白”地块（默认地图）。
 */
export function isSolidWallCell(x: number, y: number): boolean {
  return DEFAULT_MAP.isSolidWall(x, y);
}

/** 全部实心围墙格（宿舍围墙 + 空白区域填充围墙；默认地图） */
export function solidWallCells(): Cell[] {
  return DEFAULT_MAP.solidWallCells();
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
  turret: { name: "自动炮塔", cost: 80, desc: "每秒对射程内所有猛鬼开火；升级大幅提高伤害与射程，Lv3 克制召唤物，Lv5 追击残血" },
  frost: { name: "寒冰装置", cost: 110, desc: "范围内猛鬼减速；升级加深减速、扩大范围，Lv3 周期冻结，Lv5 让猛鬼受到的伤害增加" },
  repair: { name: "维修站", cost: 100, desc: "每秒修复本宿舍房门；Lv3 起顺带修复受损建筑，Lv5 房门危急时修复翻倍" },
  generator: { name: "金币发生器", cost: 120, desc: "每秒为本宿舍额外产出金币，等级越高收益越高" },
  wall: { name: "强化屏障", cost: 90, desc: "阻挡猛鬼路线；升级大幅提高耐久，Lv3 起反伤拆墙的猛鬼" },
  console: { name: "游戏机", cost: 150, desc: "每秒产出闪电；闪电达到 20 可购买矿石机" },
  mine: { name: "矿石机", cost: 0, lightningCost: 20, desc: "消耗 20 闪电购买；每秒产出金币，可用金币升级" },
  laser: { name: "激光炮", cost: 200, techCost: 2, desc: "高等级武器：射程远、伤害高（建造需 2 科技）；Lv3 抗冻，Lv5 对猛鬼本体增伤" },
};

/* ------------------------------------------------------------------ */
/* 建筑数值（单一来源）：服务端结算、客户端面板与射程圈都读这里          */
/* ------------------------------------------------------------------ */
/** 建筑里程碑等级：Lv3、Lv5 各解锁一个特效，让升级有质变而不只是加数值 */
export const BUILDING_PERK_LEVELS = [3, 5] as const;

export interface BuildingStats {
  /** 每秒伤害（炮塔 / 激光炮） */
  damage?: number;
  /** 作用半径（格）：炮塔 / 激光炮射程、寒冰减速范围 */
  range?: number;
  /** 减速比例（0~1，寒冰装置） */
  slow?: number;
  /** 每秒修复房门（维修站） */
  repair?: number;
  /** 每秒修复受损建筑（维修站 Lv3+） */
  repairBuildings?: number;
  /** 每秒金币（金币发生器 / 矿石机） */
  coins?: number;
  /** 每秒闪电（游戏机） */
  lightning?: number;
  /** 耐久上限 */
  maxHp: number;
  /** 拆墙反伤（屏障 Lv3+，每次被猛鬼攻击） */
  thorns?: number;
  /** 已解锁的里程碑特效说明 */
  perks: string[];
}

const LV = (level: number) => Math.max(1, Math.min(MAX_BUILDING_LEVEL, Math.round(level)));
const pick = (arr: number[], level: number) => arr[LV(level) - 1];

/** 里程碑特效文案（按建筑与等级） */
export const BUILDING_PERKS: Partial<Record<BuildingKind, Record<number, string>>> = {
  turret: { 3: "克制召唤：对小鬼 / 分身伤害 ×2", 5: "追击：对生命低于 30% 的猛鬼伤害 +50%" },
  laser: { 3: "抗冻：被寒潮冻结时仍以 50% 威力开火", 5: "破甲：对猛鬼本体（非召唤物）伤害 +30%" },
  frost: { 3: "冻结脉冲：每 6 秒让范围内猛鬼僵直 1 秒", 5: "冰甲碎裂：范围内猛鬼受到的伤害 +15%" },
  repair: { 3: "全屋维护：每秒同时修复受损建筑", 5: "急救：房门低于 30% 耐久时修复量 ×2" },
  wall: { 3: "荆棘：猛鬼每次拆墙都会受到反伤" },
};

export function buildingStats(kind: BuildingKind, level: number): BuildingStats {
  const lv = LV(level);
  const perks = Object.entries(BUILDING_PERKS[kind] ?? {})
    .filter(([need]) => lv >= Number(need))
    .map(([, text]) => text);
  const hp = kind === "wall" ? pick([160, 400, 720, 1120, 1600], lv) : pick([60, 130, 210, 300, 400], lv);
  switch (kind) {
    case "turret":
      return { damage: pick([12, 26, 44, 68, 100], lv), range: 3.5 + 0.5 * (lv - 1), maxHp: hp, perks };
    case "laser":
      return { damage: pick([30, 66, 110, 165, 230], lv), range: 4.2 + 0.4 * (lv - 1), maxHp: hp, perks };
    case "frost":
      return { slow: pick([0.45, 0.55, 0.63, 0.7, 0.76], lv), range: 2.5 + 0.5 * (lv - 1), maxHp: hp, perks };
    case "repair":
      return { repair: pick([6, 12, 20, 30, 42], lv), repairBuildings: lv >= 3 ? 4 * lv : 0, maxHp: hp, perks };
    case "generator":
      return { coins: pick([3, 7, 12, 18, 25], lv), maxHp: hp, perks };
    case "mine":
      return { coins: pick([4, 9, 15, 22, 30], lv), maxHp: hp, perks };
    case "console":
      return { lightning: pick([1, 2, 4, 6, 9], lv), maxHp: hp, perks };
    case "wall":
      return { maxHp: hp, thorns: lv >= 3 ? 20 * lv : 0, perks };
    default:
      return { maxHp: hp, perks };
  }
}

/** 某等级相对上一级的属性变化文案（面板「当前 → 下一级」用） */
export function buildingStatLines(kind: BuildingKind, level: number): { label: string; value: string }[] {
  const st = buildingStats(kind, level);
  const lines: { label: string; value: string }[] = [];
  if (st.damage !== undefined) lines.push({ label: "每秒伤害", value: `${st.damage}` });
  if (st.range !== undefined) lines.push({ label: kind === "frost" ? "范围" : "射程", value: `${st.range.toFixed(1)} 格` });
  if (st.slow !== undefined) lines.push({ label: "减速", value: `${Math.round(st.slow * 100)}%` });
  if (st.repair !== undefined) lines.push({ label: "修门/秒", value: `${st.repair}` });
  if (st.repairBuildings) lines.push({ label: "修建筑/秒", value: `${st.repairBuildings}` });
  if (st.coins !== undefined) lines.push({ label: "金币/秒", value: `${st.coins}` });
  if (st.lightning !== undefined) lines.push({ label: "闪电/秒", value: `${st.lightning}` });
  if (st.thorns) lines.push({ label: "反伤", value: `${st.thorns}` });
  lines.push({ label: "耐久", value: `${st.maxHp}` });
  return lines;
}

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

/** 建筑 Lv1 耐久：屏障更坚固；防御塔等功能建筑耐久不高（猛鬼闯入后会优先拆掉挡路的建筑）。 */
export function buildingBaseHp(kind: BuildingKind): number {
  return buildingStats(kind, 1).maxHp;
}

/** 建筑在指定等级的耐久上限（升级时按曲线提高，不再只是线性加 Lv1 耐久） */
export function buildingMaxHp(kind: BuildingKind, level: number): number {
  return buildingStats(kind, level).maxHp;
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
