import Phaser from "phaser";
import {
  CELL,
  CORRIDOR_H1_MAX_Y,
  CORRIDOR_H1_MIN_Y,
  CORRIDOR_H2_MAX_Y,
  CORRIDOR_H2_MIN_Y,
  CORRIDOR_MAX_X,
  CORRIDOR_MIN_X,
  CORRIDOR_PLAYER_SPAWNS,
  DEFAULT_MAP,
  DOOR_SIDE_VECTOR,
  GHOST_SPAWNS,
  GRID_COLS,
  GRID_ROWS,
  MAP_HEIGHT,
  MAP_WIDTH,
  PICKUP_RANGE,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  buildingStats,
  ghostKillBounty,
  lootQualityColor,
  mapView,
  pathColor,
  type DormLayout,
  type MapView,
} from "./catalog";
import { DuoStage } from "./duoStage";
import type { Building, BuildingKind, DormState, GhostPath, GroundLoot, PublicMatchState, PlayerState } from "./types";

/** 地图选中目标（React 注入）：preview 为建造按钮悬停时的射程预览 */
export interface SceneSelection {
  kind: "slot" | "door" | "bed" | "supply";
  x?: number;
  y?: number;
  preview?: BuildingKind | null;
}

const GHOST_FRAME: Record<GhostPath, number> = { brute: 0, shade: 1, corrosive: 2, frost: 3 };

/** 摄像机视口逻辑尺寸（世界单位）：只显示玩家周围这一块，镜头随玩家移动 */
const VIEW_W = VIEW_WIDTH; // 36 × 32 = 1152
const VIEW_H = VIEW_HEIGHT; // 22 × 32 = 704

const LOOT_GLYPH: Record<GroundLoot["kind"], string> = {
  coins: "币",
  lightning: "电",
  tech: "科",
  repair: "修",
  tower: "塔",
  item: "具",
};

interface GhostVisual {
  hp: Phaser.GameObjects.Graphics;
  ratio: number;
  container: Phaser.GameObjects.Container;
  /** 位图精灵（ghost-atlas 加载成功时） */
  sprite?: Phaser.GameObjects.Image;
  /** 矢量回退形态（位图加载失败时使用，保证不出现丢失贴图方块） */
  vector?: Phaser.GameObjects.Container;
  /** 精灵/矢量本体的基础缩放（小鬼更小、分身略小、普通猛鬼为 1；呼吸缩放以此为基础） */
  artScale: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startTime: number;
  duration: number;
  moving: boolean;
  phase: number;
  flashUntil: number;
}

interface FloatText {
  obj: Phaser.GameObjects.Text;
  start: number;
  duration: number;
  fromY: number;
  rise: number;
}

interface PulseItem {
  obj: Phaser.GameObjects.Container;
  phase: number;
  speed: number;
}

interface OrbitItem {
  obj: Phaser.GameObjects.Container;
  /** 旋转一周所需毫秒 */
  speed: number;
  phase: number;
}

interface FxEffect {
  obj: Phaser.GameObjects.Container;
  ring: Phaser.GameObjects.Arc;
  core: Phaser.GameObjects.Arc;
  sparks: Phaser.GameObjects.Arc[];
  angles: number[];
  start: number;
  duration: number;
  fromR: number;
  toR: number;
  sparkDist: number;
}

interface PlayerVisual {
  container: Phaser.GameObjects.Container;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startTime: number;
  duration: number;
  moving: boolean;
  phase: number;
  inBed: boolean;
}

export class GameScene extends Phaser.Scene {
  private snapshot?: PublicMatchState;
  private duoStage?: DuoStage;
  private initialized = false;
  private viewDormId?: string;
  /** 静态地图层：背景、走廊、围墙、房间地板与标签，只绘制一次 */
  private bgLayer?: Phaser.GameObjects.Container;
  private layer?: Phaser.GameObjects.Container;
  private ghostVisuals = new Map<string, GhostVisual>();
  private ghostPrevHp = new Map<string, number>();
  private flashGhosts = new Set<string>();
  private playerVisuals = new Map<string, PlayerVisual>();
  private pulseItems: PulseItem[] = [];
  private orbitItems: OrbitItem[] = [];
  /** 特效层独立于每帧重建的地图层，避免特效被快照重绘清除 */
  private fxLayer?: Phaser.GameObjects.Container;
  private fx: FxEffect[] = [];
  /** 飘字反馈（击退赏金 / 召唤 / 成长），纯视觉爽点 */
  private floatTexts: FloatText[] = [];
  /** 上一份快照的建筑 / 地面奖励 / 猛鬼，用于生成被毁、被拾取、被击退的矢量反馈特效 */
  private prevBuildings = new Map<string, { x: number; y: number }>();
  private prevLoot = new Map<string, { x: number; y: number; claimed: boolean; color: number }>();
  private prevGhosts = new Map<
    string,
    { x: number; y: number; hp: number; color: number; growth: number; summonKind: string | null; level: number }
  >();
  /** React 注入：点击地图格回调（全局格坐标） */
  public cellClick?: (x: number, y: number) => void;
  /** React 注入：当前玩家 id（高亮自己，镜头跟随） */
  public selfId?: string;
  /** 当前选中目标（建筑位 / 房门 / 双人床，用于高亮与射程圈） */
  public selection?: SceneSelection | null;
  /** 当前地图（六间固定宿舍 + 本关扩建房间）：变化时重画静态层 */
  private map: MapView = DEFAULT_MAP;
  private parts = new Map<string, { group: Phaser.GameObjects.Container; stamp: string }>();
  /** 镜头当前焦点（世界像素坐标，平滑跟随玩家） */
  private camFocus?: { x: number; y: number };

  constructor(private renderScale = 1) {
    super("board");
  }

  preload(): void {
    if (this.snapshot?.duo || this.textures.exists("ghost-atlas")) return;
    this.load.spritesheet("ghost-atlas", "/assets/ghosts/ghost-atlas.webp", {
      frameWidth: 64,
      frameHeight: 64,
    });
  }

  create(): void {
    this.initialized = true;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.releaseStage, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.releaseStage, this);
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (this.snapshot?.duo?.night?.widths) return; // P7 在 pointerup 区分轻点和拖动
      const cell = this.cellFromPointer(pointer);
      if (cell) this.cellClick?.(cell.x, cell.y);
    });
    if (this.snapshot?.duo) this.syncDuo(this.snapshot);
    else if (this.snapshot) this.createLegacyLayers();
  }

  centerRoom(gate = false) { this.duoStage?.home(gate); }

  private releaseStage() {
    this.initialized = false;
    this.duoStage?.destroy();
    this.duoStage = undefined;
    if (this.textures.exists("classic-floor")) this.textures.remove("classic-floor");
  }

  private syncDuo(s: PublicMatchState) {
    if (!this.initialized || !s.dorms.length) return;
    this.duoStage ??= new DuoStage(this, (x, y) => this.cellClick?.(x, y));
    this.duoStage.setState(s, this.selection, this.selfId);
  }

  private createLegacyLayers() {
    this.bgLayer = this.add.container(0, 0);
    this.layer = this.add.container(0, 0);
    this.fxLayer = this.add.container(0, 0);
    // 画布后备分辨率为 视口×渲染倍率；相机 zoom=渲染倍率，世界坐标是整张 64×48 大地图
    this.scale.setGameSize(VIEW_W * this.renderScale, VIEW_H * this.renderScale);
    const cam = this.cameras.main;
    cam.setBounds(0, 0, MAP_WIDTH, MAP_HEIGHT);
    cam.setZoom(this.renderScale);
    cam.centerOn(MAP_WIDTH / 2, MAP_HEIGHT / 2);
    this.paintStatic();
    this.paint();
  }

  /**
   * 把指针事件换算成地图格坐标（世界坐标，随镜头滚动）。
   * 用浏览器实时 DOM 矩形 + 相机当前可视世界区域（worldView）换算，避免页面布局变化导致画布位移后点击算偏。
   */
  private cellFromPointer(pointer: Phaser.Input.Pointer): { x: number; y: number } | null {
    const rect = this.game.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const native = pointer.event as MouseEvent | TouchEvent | undefined;
    let clientX: number | undefined;
    let clientY: number | undefined;
    if (native) {
      const touch =
        "changedTouches" in native && native.changedTouches && native.changedTouches.length > 0
          ? native.changedTouches[0]
          : undefined;
      const src = (touch ?? native) as { clientX?: number; clientY?: number };
      if (typeof src.clientX === "number" && typeof src.clientY === "number") {
        clientX = src.clientX;
        clientY = src.clientY;
      }
    }
    if (this.duoStage) {
      const x = clientX === undefined ? pointer.x / this.scale.width : (clientX - rect.left) / rect.width;
      const y = clientY === undefined ? pointer.y / this.scale.height : (clientY - rect.top) / rect.height;
      return this.duoStage.pointer(x, y);
    }
    let gx: number;
    let gy: number;
    const cam = this.cameras.main;
    if (clientX !== undefined && clientY !== undefined) {
      const fx = (clientX - rect.left) / rect.width;
      const fy = (clientY - rect.top) / rect.height;
      const wv = cam.worldView;
      const vx = wv.width > 0 ? wv.x : cam.midPoint.x - VIEW_W / 2;
      const vy = wv.height > 0 ? wv.y : cam.midPoint.y - VIEW_H / 2;
      const vw = wv.width > 0 ? wv.width : VIEW_W;
      const vh = wv.height > 0 ? wv.height : VIEW_H;
      gx = vx + fx * vw;
      gy = vy + fy * vh;
    } else {
      const world = cam.getWorldPoint(pointer.x, pointer.y);
      gx = world.x;
      gy = world.y;
    }
    const cx = Math.floor(gx / CELL);
    const cy = Math.floor(gy / CELL);
    if (cx < 0 || cx >= GRID_COLS || cy < 0 || cy >= GRID_ROWS) return null;
    return { x: cx, y: cy };
  }

  /** 按 DPR 栅格化文本，避免高分屏下文字被相机放大后发虚 */
  private label(
    x: number,
    y: number,
    text: string,
    style: Phaser.Types.GameObjects.Text.TextStyle,
  ): Phaser.GameObjects.Text {
    return this.add.text(x, y, text, { resolution: this.renderScale, ...style });
  }

  setState(s: PublicMatchState, viewDormId: string, selection?: SceneSelection | null): void {
    if (s.duo) {
      this.snapshot = s;
      this.selection = selection ?? null;
      this.syncDuo(s);
      return;
    }
    // 检测猛鬼掉血用于受击闪白
    for (const g of s.ghosts) {
      const prev = this.ghostPrevHp.get(g.id);
      if (prev !== undefined && g.hp > 0 && prev - g.hp > 0) this.flashGhosts.add(g.id);
    }
    this.ghostPrevHp = new Map(s.ghosts.map((g) => [g.id, g.hp]));
    this.emitStateFx(s);
    this.snapshot = s;
    this.viewDormId = viewDormId;
    this.selection = selection ?? null;
    const view = mapView(s.extraRooms);
    const mapChanged = view.key !== this.map.key;
    this.map = view;
    if (!this.initialized) return;
    if (!this.layer) return this.createLegacyLayers();
    if (mapChanged) this.paintStatic();
    this.paint();
  }

  /** 仅位置变化时：把每个玩家角色的插值起点设为当前渲染位置，终点设为最新权威坐标 */
  private syncPlayerTargets(s: PublicMatchState): void {
    const now = this.time.now;
    for (const p of s.players) {
      const v = this.playerVisuals.get(p.id);
      if (!v || typeof p.x !== "number" || typeof p.y !== "number") continue;
      const px = p.x * CELL;
      const py = p.y * CELL;
      if (Math.hypot(px - v.toX, py - v.toY) < 0.01) continue;
      const t = v.moving ? Math.min(1, Math.max(0, (now - v.startTime) / v.duration)) : 1;
      const curX = v.fromX + (v.toX - v.fromX) * t;
      const curY = v.fromY + (v.toY - v.fromY) * t;
      v.fromX = curX;
      v.fromY = curY;
      v.toX = px;
      v.toY = py;
      v.startTime = now;
      v.duration = 200;
      v.moving = Math.hypot(px - curX, py - curY) > 0.5;
    }
  }

  update(time: number): void {
    if (this.duoStage) return this.duoStage.update(time);
    if (!this.layer) return;
    // 服务端每秒广播权威坐标；客户端在相邻快照间按真实时间插值，快照仍是唯一权威来源。
    for (const visual of this.ghostVisuals.values()) {
      let x = visual.toX;
      let y = visual.toY;
      if (visual.moving) {
        const progress = Math.min(1, Math.max(0, (time - visual.startTime) / visual.duration));
        x = visual.fromX + (visual.toX - visual.fromX) * progress;
        y = visual.fromY + (visual.toY - visual.fromY) * progress;
        if (progress >= 1) visual.moving = false;
      }
      visual.container.x = x;
      visual.container.y = y + Math.sin(time / 170 + visual.phase) * 1.6;

      const moving = visual.moving;
      const pulse = Math.sin(time / 260 + visual.phase) * 0.045;
      const art = visual.sprite ?? visual.vector;
      if (art) {
        art.setScale(visual.artScale * (1 + pulse), visual.artScale * (1 - pulse));
        art.setAngle(Math.sin(time / (moving ? 78 : 420) + visual.phase) * (moving ? 4 : 1.5));
      }
      if (visual.sprite) {
        if (time < visual.flashUntil) {
          visual.sprite.setTint(Math.floor(time / 80) % 2 === 0 ? 0xff7777 : 0xffffff);
        } else {
          visual.sprite.clearTint();
        }
      }
    }
    // 高品质地面奖励的呼吸光效与环绕光点
    for (const item of this.pulseItems) {
      const k = 1 + Math.sin(time / item.speed + item.phase) * 0.14;
      item.obj.setScale(k);
    }
    for (const orbit of this.orbitItems) {
      orbit.obj.setAngle((time / orbit.speed) * 360 + orbit.phase * 40);
    }
    // 轻量矢量反馈特效：扩散光环 + 飞散火花（建筑被毁 / 奖励被拾取 / 猛鬼被击退或出现）
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const e = this.fx[i];
      const t = Math.min(1, Math.max(0, (time - e.start) / e.duration));
      const ease = 1 - Math.pow(1 - t, 3);
      e.ring.setRadius(e.fromR + (e.toR - e.fromR) * ease);
      e.ring.setAlpha((1 - t) * 0.95);
      e.core.setAlpha((1 - t) * 0.6);
      e.core.setScale(1 - t * 0.6);
      for (let k = 0; k < e.sparks.length; k++) {
        const a = e.angles[k];
        const d = e.sparkDist * ease;
        e.sparks[k].setPosition(Math.cos(a) * d, Math.sin(a) * d);
        e.sparks[k].setAlpha((1 - t) * 0.95);
      }
      if (t >= 1) {
        e.obj.destroy(true);
        this.fx.splice(i, 1);
      }
    }
    // 飘字反馈（击退赏金 / 召唤 / 成长）：上浮并淡出
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const ft = this.floatTexts[i];
      const t = Math.min(1, Math.max(0, (time - ft.start) / ft.duration));
      const ease = 1 - Math.pow(1 - t, 2);
      ft.obj.y = ft.fromY - ft.rise * ease;
      ft.obj.setAlpha(t < 0.65 ? 1 : Math.max(0, (1 - t) / 0.35));
      if (t >= 1) {
        ft.obj.destroy();
        this.floatTexts.splice(i, 1);
      }
    }
    // 玩家角色：在相邻快照之间插值，移动时轻微弹跳，上床后静止
    for (const visual of this.playerVisuals.values()) {
      let x = visual.toX;
      let y = visual.toY;
      if (visual.moving) {
        const progress = Math.min(1, Math.max(0, (time - visual.startTime) / visual.duration));
        x = visual.fromX + (visual.toX - visual.fromX) * progress;
        y = visual.fromY + (visual.toY - visual.fromY) * progress;
        if (progress >= 1) visual.moving = false;
      }
      visual.container.x = x;
      const bob = visual.moving && !visual.inBed ? Math.abs(Math.sin(time / 85 + visual.phase)) * 1.6 : 0;
      visual.container.y = y - bob;
    }
    this.updateCamera();
  }

  /** 镜头跟随：存活时跟随自己角色；阵亡观战时跟随所观战宿舍的中心；边界处自动停在地图边缘 */
  private updateCamera(): void {
    const cam = this.cameras.main;
    let tx = MAP_WIDTH / 2;
    let ty = MAP_HEIGHT / 2;
    const selfVisual = this.selfId ? this.playerVisuals.get(this.selfId) : undefined;
    if (selfVisual) {
      tx = selfVisual.container.x;
      ty = selfVisual.container.y;
    } else if (this.viewDormId) {
      const layout = this.map.find(this.viewDormId);
      if (layout) {
        tx = (layout.ox + layout.w / 2) * CELL;
        ty = (layout.oy + layout.h / 2) * CELL;
      }
    }
    const viewW = cam.width / cam.zoom;
    const viewH = cam.height / cam.zoom;
    const halfW = viewW / 2;
    const halfH = viewH / 2;
    tx = Math.max(halfW, Math.min(MAP_WIDTH - halfW, tx));
    ty = Math.max(halfH, Math.min(MAP_HEIGHT - halfH, ty));
    if (!this.camFocus) {
      this.camFocus = { x: tx, y: ty };
    } else {
      const k = 0.16;
      this.camFocus.x += (tx - this.camFocus.x) * k;
      this.camFocus.y += (ty - this.camFocus.y) * k;
      if (Math.hypot(tx - this.camFocus.x, ty - this.camFocus.y) < 0.4) {
        this.camFocus.x = tx;
        this.camFocus.y = ty;
      }
    }
    cam.centerOn(this.camFocus.x, this.camFocus.y);
  }

  private cellCenter(x: number, y: number): { px: number; py: number } {
    return { px: (x + 0.5) * CELL, py: (y + 0.5) * CELL };
  }

  /** 静态地图：深色底板、走廊地砖、鬼/玩家出生区、六间宿舍的围墙与地板（只画一次） */
  private paintStatic(): void {
    if (!this.bgLayer) return;
    this.bgLayer.removeAll(true);
    const g = this.add.graphics();
    this.bgLayer.add(g);

    g.fillStyle(0x08111d);
    g.fillRect(0, 0, MAP_WIDTH, MAP_HEIGHT);
    // 实心围墙：除走廊、宿舍内部与房门外，地图其余格子全部画成围墙块（宿舍围墙 + 填充围墙连成一体），
    // 不再有深色暗砖“阴影”空白区；玩家不想让去的区域一眼就是走不通的厚墙。
    const dormWallKeys = new Set<string>();
    for (const layout of this.map.rooms) for (const w of layout.walls) dormWallKeys.add(`${w.x},${w.y}`);
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        if (this.map.isCorridor(x, y) || this.map.dormAt(x, y)) continue;
        this.paintWallTile(g, x, y, dormWallKeys.has(`${x},${y}`));
      }
    }
    // 走廊地砖
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        if (!this.map.isCorridor(x, y)) continue;
        const px = x * CELL;
        const py = y * CELL;
        g.fillStyle((x + y) % 2 === 0 ? 0x1b2c44 : 0x18273d);
        g.fillRect(px, py, CELL, CELL);
        g.lineStyle(1, 0x2e4663, 0.42);
        g.strokeRect(px + 2, py + 2, CELL - 4, CELL - 4);
      }
    }
    // 走廊中轴引导线
    const vMid = ((CORRIDOR_MIN_X + CORRIDOR_MAX_X + 1) / 2) * CELL;
    g.lineStyle(1, 0x2c4360, 0.85);
    g.lineBetween(vMid, CELL, vMid, MAP_HEIGHT - CELL);
    for (const y of [(CORRIDOR_H1_MIN_Y + CORRIDOR_H1_MAX_Y + 1) / 2, (CORRIDOR_H2_MIN_Y + CORRIDOR_H2_MAX_Y + 1) / 2]) {
      g.lineBetween(0, y * CELL, MAP_WIDTH, y * CELL);
    }
    // 顶部纵向走廊：猛鬼入口
    const spawnMinX = Math.min(...GHOST_SPAWNS.map((c) => c.x));
    const spawnMaxX = Math.max(...GHOST_SPAWNS.map((c) => c.x));
    const spawnMaxY = Math.max(...GHOST_SPAWNS.map((c) => c.y));
    g.fillStyle(0x4a2230, 0.88);
    g.fillRect(spawnMinX * CELL, 0, (spawnMaxX - spawnMinX + 1) * CELL, (spawnMaxY + 1) * CELL);
    g.fillStyle(0x7a3040, 0.92);
    for (let x = spawnMinX; x <= spawnMaxX; x++) {
      g.fillTriangle(x * CELL + 8, 6, x * CELL + CELL - 8, 6, x * CELL + CELL / 2, CELL - 7);
    }
    // 底部纵向走廊：玩家出生区
    const psMinX = Math.min(...CORRIDOR_PLAYER_SPAWNS.map((c) => c.x));
    const psMaxX = Math.max(...CORRIDOR_PLAYER_SPAWNS.map((c) => c.x));
    const psMinY = Math.min(...CORRIDOR_PLAYER_SPAWNS.map((c) => c.y));
    g.fillStyle(0x1f4a5c, 0.4);
    g.fillRect(psMinX * CELL, psMinY * CELL, (psMaxX - psMinX + 1) * CELL, (GRID_ROWS - psMinY) * CELL);
    g.lineStyle(2, 0x3f86a3, 0.5);
    g.strokeRect(psMinX * CELL + 3, psMinY * CELL + 3, (psMaxX - psMinX + 1) * CELL - 6, (GRID_ROWS - psMinY) * CELL - 6);

    // 全部房间（固定宿舍 + 本关扩建房间）：地板 + 名称标签
    for (const layout of this.map.rooms) this.paintDormStatic(g, layout);
    if (this.textures.exists("classic-floor")) this.textures.remove("classic-floor");
    g.generateTexture("classic-floor", MAP_WIDTH, MAP_HEIGHT);
    this.bgLayer.remove(g, true);
    this.bgLayer.addAt(this.add.image(0, 0, "classic-floor").setOrigin(0), 0);
  }

  /** 单格围墙块：厚石墙质感；宿舍围墙偏蓝更亮（围出房间轮廓），填充围墙为灰蓝石墙并有少量铆钉/裂纹点缀 */
  private paintWallTile(g: Phaser.GameObjects.Graphics, x: number, y: number, dormWall: boolean): void {
    const px = x * CELL;
    const py = y * CELL;
    const shade = (x + y) % 2 === 0;
    // 砖缝底色
    g.fillStyle(dormWall ? 0x1c2d42 : 0x1d2b3d, 1);
    g.fillRect(px, py, CELL, CELL);
    // 墙块主体：填充围墙用偏灰的浅石色，和深蓝走廊、蓝色房间地板明显区分（一眼是“走不通的墙”）
    g.fillStyle(dormWall ? 0x354e6b : shade ? 0x3b4d62 : 0x37495e, 1);
    g.fillRect(px + 2, py + 2, CELL - 4, CELL - 4);
    // 顶部高光 + 底部阴影：厚墙立体感
    g.fillStyle(dormWall ? 0x4f6d90 : 0x50647c, 0.92);
    g.fillRect(px + 3, py + 3, CELL - 6, 3);
    g.fillStyle(0x18253a, 0.85);
    g.fillRect(px + 4, py + CELL - 7, CELL - 8, 3);
    // 细描边
    g.lineStyle(1, dormWall ? 0x5a7899 : 0x53677f, 0.6);
    g.strokeRect(px + 2.5, py + 2.5, CELL - 5, CELL - 5);
    if (!dormWall) {
      // 少量铆钉/裂纹点缀，打破大面积重复感
      const h = ((x * 73856093) ^ (y * 19349663)) & 7;
      if (h === 0) {
        g.fillStyle(0x223247, 0.75);
        g.fillCircle(px + 9, py + 11, 1.7);
        g.fillCircle(px + CELL - 9, py + CELL - 11, 1.7);
      } else if (h === 3) {
        g.lineStyle(1, 0x223247, 0.6);
        g.lineBetween(px + 8, py + 9, px + 14, py + 15);
        g.lineBetween(px + 14, py + 15, px + 11, py + 22);
      }
    }
  }

  private paintDormStatic(g: Phaser.GameObjects.Graphics, layout: DormLayout): void {
    // 围墙格已由 paintStatic 统一绘制成厚墙块（与填充围墙连成一体），这里只画房间内部地板与房门格底
    // 房间内部地板（异形：按 cells 逐格绘制；床格颜色更深）
    // 床位不在静态层画：有人走进房间后才铺床（动态层绘制），空房间的床位就是普通地板
    const floor = layout.extra ? [0x233a47, 0x20364a] : [0x22344e, 0x1f3050];
    for (const c of layout.cells) {
      const px = c.x * CELL;
      const py = c.y * CELL;
      g.fillStyle((c.x + c.y) % 2 === 0 ? floor[0] : floor[1]);
      g.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
      // 淡淡的地板缝，提示任意地板格都可以建造（床铺格除外）
      g.lineStyle(1, layout.extra ? 0x2f5260 : 0x2c4260, 0.35);
      g.strokeRect(px + 2, py + 2, CELL - 4, CELL - 4);
    }
    // 房门格底（门本体在动态层按耐久绘制）
    const dpx = layout.door.x * CELL;
    const dpy = layout.door.y * CELL;
    g.fillStyle(0x182a3f, 1);
    g.fillRect(dpx, dpy, CELL, CELL);
    // 宿舍名 + 面积（格数）：放在第一块内部地板格左上角
    // 标签放在不压床的位置：找第一个「本格和右侧两格都不是床位」的地板格（小房间里床常在左上角）
    const isBed = (x: number, y: number) => layout.bed.some((b) => b.x === x && b.y === y);
    const anchor =
      layout.cells.find((c) => !isBed(c.x, c.y) && !isBed(c.x + 1, c.y) && !isBed(c.x + 2, c.y) && !isBed(c.x + 3, c.y)) ??
      layout.cells[0];
    const nameText = this.label(
      anchor.x * CELL + 4,
      anchor.y * CELL + 3,
      `${layout.name.replace(" 宿舍", "")}${layout.extra ? " · 扩建" : ""} · ${layout.cells.length}格`,
      {
        fontSize: "10px",
        color: layout.extra ? "#8fe3d0" : "#93aecb",
        fontStyle: "bold",
        backgroundColor: "rgba(8,17,29,0.72)",
        padding: { x: 3, y: 1 },
      },
    );
    this.bgLayer?.add(nameText);
  }

  /** Keep one container per visual ID. Only rebuild the changed local artwork,
   * never the layer for an income tick, selection, movement or damage. */
  private paint(): void {
    const root = this.layer;
    const s = this.snapshot;
    if (!root || !s) return;
    const used = new Set<string>();
    const part = (key: string, values: unknown[], draw: (group: Phaser.GameObjects.Container) => void) => {
      used.add(key);
      const stamp = JSON.stringify(values);
      let item = this.parts.get(key);
      if (!item) {
        item = { group: this.add.container(), stamp: "" };
        this.parts.set(key, item);
        root.add(item.group);
      }
      if (item.stamp !== stamp) {
        item.stamp = stamp;
        item.group.removeAll(true);
        draw(item.group);
      }
      // A new building or summon can appear below existing players.
      root.bringToTop(item.group);
    };
    const graphics = (group: Phaser.GameObjects.Container) => {
      const g = this.add.graphics();
      group.add(g);
      return g;
    };

    for (const layout of this.map.rooms) {
      const d = s.dorms.find(d => d.id === layout.id);
      const ready = !!d && (d.bedPlaced || s.players.some(p => p.dormId === d.id));
      const active = layout.id === this.viewDormId;
      part("room:" + layout.id, [this.map.key, active, ready, this.selection, d?.status, d?.frozen,
        d?.doorHp, d?.doorMaxHp, d?.doorLevel, d?.bedHp, d?.bedMaxHp, d?.bedLevel], group =>
        this.paintDormDynamic(group, graphics(group), layout, d, active, ready));
    }

    const me = s.players.find(p => p.id === this.selfId);
    for (const loot of s.groundLoot) {
      if (loot.claimedBy) continue;
      const near = !!me?.alive && !me.inBed && me.x !== undefined && me.y !== undefined &&
        Math.hypot(me.x - loot.x - 0.5, me.y - loot.y - 0.5) <= PICKUP_RANGE;
      part("loot:" + loot.id, [loot, near], group => this.paintLoot(group, loot, near));
    }

    const live = s.ghosts.filter(g => g.hp > 0);
    const beams: [Building, number, number][] = [];
    let selected: Building | undefined;
    for (const d of s.dorms) for (const b of d.buildings) {
      if (this.selection?.x === b.x && this.selection.y === b.y) selected = b;
      const c = this.cellCenter(b.x, b.y);
      let nearest = Infinity, aim;
      for (const ghost of live) {
        const dist = Math.hypot(ghost.x - b.x, ghost.y - b.y);
        if (dist < nearest) {
          nearest = dist;
          aim = this.cellCenter(ghost.x, ghost.y);
        }
      }
      const gun = b.kind === "turret" || b.kind === "laser";
      const target = gun ? aim : undefined;
      part("building:" + b.id, [b, target], group =>
        this.paintBuilding(group, graphics(group), b, c.px, c.py, target));
      if (gun && aim && d.status === "active" && s.status === "playing" &&
          nearest <= (buildingStats(b.kind, b.level).range ?? 0) &&
          (d.frozen <= 0 || (b.kind === "laser" && b.level >= 3))) beams.push([b, aim.px, aim.py]);
    }
    if (beams.length) part("beams", beams, group => {
      const g = graphics(group);
      for (const [b, x, y] of beams) {
        const c = this.cellCenter(b.x, b.y);
        const color = b.kind === "laser" ? 0xff6f91 : 0x9be7ff;
        const width = b.kind === "laser" ? 1.5 + b.level * 0.6 : 1 + b.level * 0.4;
        g.lineStyle(width + 2, color, 0.18).lineBetween(c.px, c.py, x, y);
        g.lineStyle(width, color, 0.75).lineBetween(c.px, c.py, x, y);
        g.fillStyle(0xffffff, 0.85).fillCircle(x, y, 1.5 + b.level * 0.5);
      }
    });
    if (this.selection) part("range", [this.selection, selected?.kind, selected?.level], group =>
      this.paintRangeOverlay(group, s));
    const goal = me?.moveTarget;
    if (s.status === "playing" && me?.alive && !me.inBed && goal) part("target", [goal], group => {
      const g = graphics(group);
      const c = this.cellCenter(goal.x, goal.y);
      g.lineStyle(2, 0x7fe7ff, 0.9).strokeCircle(c.px, c.py, 10);
      g.lineStyle(1, 0x7fe7ff, 0.55).strokeCircle(c.px, c.py, 15);
      g.fillStyle(0x7fe7ff, 0.9).fillCircle(c.px, c.py, 2.4);
    });

    if (s.status === "playing") {
      live.sort((a, b) => Number(!!b.summonKind) - Number(!!a.summonKind));
      for (const g of live) {
        const old = this.ghostVisuals.get(g.id);
        const pos = old && { x: old.container.x, y: old.container.y };
        part("ghost:" + g.id, [g.path, g.summonKind, g.mode, g.chargeLeft, g.growth, g.rage > 70, g.stun > 0],
          group => this.paintGhost(group, g, pos));
        const v = this.ghostVisuals.get(g.id)!;
        const target = this.cellCenter(g.x, g.y);
        if (target.px !== v.toX || target.py !== v.toY) {
          v.fromX = v.container.x;
          v.fromY = v.container.y;
          v.toX = target.px;
          v.toY = target.py;
          v.startTime = this.time.now;
          v.moving = true;
        }
        if (this.flashGhosts.delete(g.id)) v.flashUntil = this.time.now + 220;
        const ratio = Math.max(0, g.hp / g.maxHp);
        if (ratio !== v.ratio) {
          v.ratio = ratio;
          const w = g.summonKind === "imp" ? 20 : g.summonKind === "clone" ? 26 : 30;
          const y = g.summonKind === "imp" ? -15 : g.summonKind === "clone" ? -18 : -19;
          v.hp.clear().fillStyle(0x000000, 0.65).fillRoundedRect(-w / 2, y, w, 4, 2);
          v.hp.fillStyle(pathColor[g.path]).fillRoundedRect(-w / 2, y, w * ratio, 4, 2);
        }
      }
      for (const p of s.players) {
        if (!p.alive || p.x === undefined || p.y === undefined) continue;
        const old = this.playerVisuals.get(p.id);
        const pos = old && { x: old.container.x, y: old.container.y };
        part("player:" + p.id, [p.name, p.isAI, p.inBed, p.id === this.selfId], group =>
          this.paintPlayer(group, p, pos));
      }
    }
    for (const [key, item] of this.parts) if (!used.has(key)) {
      item.group.destroy();
      this.parts.delete(key);
    }
    for (const id of this.ghostVisuals.keys()) if (!used.has("ghost:" + id)) this.ghostVisuals.delete(id);
    for (const id of this.playerVisuals.keys()) if (!used.has("player:" + id)) this.playerVisuals.delete(id);
    this.pulseItems = this.pulseItems.filter(p => p.obj.scene);
    this.orbitItems = this.orbitItems.filter(p => p.obj.scene);
    this.syncPlayerTargets(s);
  }

  /**
   * 射程圈：点击已有的炮塔 / 激光炮 / 寒冰装置时显示当前作用范围（实线）与升级后的范围（虚环）；
   * 在空地板上悬停建造按钮时预览该建筑 Lv1 的范围。
   */
  private paintRangeOverlay(group: Phaser.GameObjects.Container, s: PublicMatchState): void {
    const sel = this.selection;
    if (!this.layer || !sel || sel.kind !== "slot" || sel.x === undefined || sel.y === undefined) return;
    let kind: BuildingKind | null = null;
    let level = 1;
    for (const d of s.dorms) {
      const b = d.buildings.find((x) => x.x === sel.x && x.y === sel.y);
      if (b) {
        kind = b.kind;
        level = b.level;
        break;
      }
    }
    if (!kind && sel.preview) kind = sel.preview;
    if (!kind) return;
    const cur = buildingStats(kind, level).range;
    if (cur === undefined) return;
    const color = kind === "laser" ? 0xff6f91 : kind === "frost" ? 0x6ce8ff : 0x62c9ff;
    const c = this.cellCenter(sel.x, sel.y);
    const ring = this.add.graphics();
    ring.fillStyle(color, 0.08);
    ring.fillCircle(c.px, c.py, cur * CELL);
    ring.lineStyle(2, color, 0.85);
    ring.strokeCircle(c.px, c.py, cur * CELL);
    // 升级后的范围：虚线环（满级不显示）
    const next = level < 5 ? buildingStats(kind, level + 1).range : undefined;
    if (next !== undefined && next > cur) {
      const r = next * CELL;
      const segs = Math.max(24, Math.round(r / 6));
      ring.lineStyle(1.5, color, 0.5);
      for (let i = 0; i < segs; i += 2) {
        const a0 = (Math.PI * 2 * i) / segs;
        const a1 = (Math.PI * 2 * (i + 1)) / segs;
        ring.beginPath();
        ring.arc(c.px, c.py, r, a0, a1);
        ring.strokePath();
      }
    }
    group.add(ring);
    const label = this.label(c.px, c.py - cur * CELL - 8, `${kind === "frost" ? "范围" : "射程"} ${cur.toFixed(1)} 格${next && next > cur ? ` → ${next.toFixed(1)}` : ""}`, {
      fontSize: "9px",
      color: "#e8f6ff",
      fontStyle: "bold",
      backgroundColor: "rgba(8,17,29,0.8)",
      padding: { x: 3, y: 1 },
    });
    label.setOrigin(0.5, 1);
    group.add(label);
  }

  private paintDormDynamic(
    group: Phaser.GameObjects.Container,
    g: Phaser.GameObjects.Graphics,
    layout: DormLayout,
    dorm: DormState | undefined,
    active: boolean,
    bedReady = true,
  ): void {
    const vec = DOOR_SIDE_VECTOR[layout.doorSide];
    if (dorm) {
      // 房门（按耐久变色；耐久归零即被撞破，画成残破门框）
      const door = layout.door;
      const doorBroken = dorm.doorHp <= 0;
      const doorRatio = Math.max(0, Math.min(1, dorm.doorHp / dorm.doorMaxHp));
      const dx = door.x * CELL;
      const dy = door.y * CELL;
      g.fillStyle(doorBroken ? 0x3a1f24 : doorRatio > 0.5 ? 0x4f8f5f : doorRatio > 0.25 ? 0xb08a3a : 0xa04545);
      g.fillRoundedRect(dx + 5, dy + 5, CELL - 10, CELL - 10, 3);
      g.fillStyle(0x0b1220);
      g.fillRect(dx + 9, dy + 9, CELL - 18, CELL - 18);
      if (doorBroken) {
        g.lineStyle(2, 0xa04545, 0.95);
        g.lineBetween(dx + 8, dy + 8, dx + CELL - 8, dy + CELL - 8);
        g.lineBetween(dx + CELL - 8, dy + 8, dx + 8, dy + CELL - 8);
      } else {
        // 门朝向标记：小三角指向门外走廊（猛鬼进攻方向）
        const cx = dx + CELL / 2;
        const cy = dy + CELL / 2;
        const tipX = cx + vec.x * 13;
        const tipY = cy + vec.y * 13;
        const baseX = cx + vec.x * 7;
        const baseY = cy + vec.y * 7;
        const px = -vec.y * 4;
        const py = vec.x * 4;
        g.fillStyle(0xffd36a, 0.95);
        g.fillTriangle(tipX, tipY, baseX + px, baseY + py, baseX - px, baseY - py);
      }
      // 门等级刻度（门下方小点，最多显示 5 个；Lv3+ 铁壁 Buff 用金色光环提示）
      for (let i = 0; i < Math.min(5, dorm.doorLevel); i++) {
        g.fillStyle(0xffd36a);
        g.fillCircle(dx + 7 + i * 5, dy + CELL - 4, 1.5);
      }
      if (dorm.doorLevel >= 3 && !doorBroken) {
        g.lineStyle(1.5, 0xffd36a, 0.9);
        g.strokeCircle(dx + CELL / 2, dy + CELL / 2, CELL / 2 - 2);
      }
      // 门血条（贴在门上方；门破后显示空条）
      g.fillStyle(0x000000, 0.6);
      g.fillRect(dx + 3, dy + 1, CELL - 6, 3);
      g.fillStyle(doorBroken ? 0x5a2a30 : doorRatio > 0.5 ? 0x66d68b : doorRatio > 0.25 ? 0xffd36a : 0xe66b75);
      g.fillRect(dx + 3, dy + 1, (CELL - 6) * doorRatio, 3);

      // 双人床（两格，按 layout.bed 实际位置绘制）：有人走进房间后才铺好；空房间只画淡淡的床位轮廓
      if (!bedReady) {
        for (const bed of layout.bed) {
          g.lineStyle(1, 0x5a7190, 0.35);
          g.strokeRect(bed.x * CELL + 4, bed.y * CELL + 4, CELL - 8, CELL - 8);
        }
      }
      const bedXs = layout.bed.map((b) => b.x);
      const bedYs = layout.bed.map((b) => b.y);
      const minBX = Math.min(...bedXs);
      const maxBX = Math.max(...bedXs);
      const minBY = Math.min(...bedYs);
      const maxBY = Math.max(...bedYs);
      const bedX = minBX * CELL + 2;
      const bedY = minBY * CELL + 3;
      const bedW = (maxBX - minBX + 1) * CELL - 4;
      const bedH = (maxBY - minBY + 1) * CELL - 6;
      if (bedReady) {
        g.fillStyle(0x0c1421, 0.6);
        g.fillRoundedRect(bedX - 1, bedY + 2, bedW + 2, bedH, 5);
        g.fillStyle(0x68433f);
        g.fillRoundedRect(bedX, bedY, bedW, bedH - 3, 4);
        g.fillStyle(0xd7b8a0);
        g.fillRoundedRect(bedX + 3, bedY + 3, bedW - 6, bedH - 10, 3);
        g.fillStyle(0x7c9ab8);
        g.fillRoundedRect(bedX + 5, bedY + 12, bedW - 10, 10, 2);
        g.fillStyle(0x9fb4cb);
        g.fillRoundedRect(bedX + 6, bedY + 5, 12, 6, 2);
        g.fillRoundedRect(bedX + bedW - 18, bedY + 5, 12, 6, 2);
        // 床等级刻度
        for (let i = 0; i < Math.min(5, dorm.bedLevel); i++) {
          g.fillStyle(0xffd36a);
          g.fillCircle(bedX + 6 + i * 7, bedY + bedH - 7, 2);
        }
        // 床血条
        const bedRatio = Math.max(0, Math.min(1, dorm.bedHp / dorm.bedMaxHp));
        g.fillStyle(0x000000, 0.55);
        g.fillRect(bedX, bedY + bedH + 1, bedW, 4);
        g.fillStyle(bedRatio > 0.5 ? 0x7ac74f : bedRatio > 0.25 ? 0xffd36a : 0xe66b75);
        g.fillRect(bedX, bedY + bedH + 1, bedW * bedRatio, 4);
      }

      // 选中高亮（建筑位 / 房门 / 双人床；其他宿舍的建筑选中时也按格高亮）
      const sel = this.selection;
      if (sel && sel.kind === "slot" && sel.x !== undefined && sel.y !== undefined) {
        g.lineStyle(2.5, 0xffd36a, 1);
        g.strokeRect(sel.x * CELL + 2, sel.y * CELL + 2, CELL - 4, CELL - 4);
      }
      if (sel && sel.kind === "door") {
        g.lineStyle(2.5, 0xffd36a, 1);
        g.strokeRect(door.x * CELL + 2, door.y * CELL + 2, CELL - 4, CELL - 4);
      }
      if (sel && sel.kind === "bed") {
        g.lineStyle(2.5, 0xffd36a, 1);
        for (const bed of layout.bed) {
          g.strokeRect(bed.x * CELL + 2, bed.y * CELL + 2, CELL - 4, CELL - 4);
        }
      }

      // 失守遮罩（按房间实际形状逐格覆盖）
      if (dorm.status === "failed") {
        g.fillStyle(0x3a0f16, 0.55);
        for (const c of layout.cells) g.fillRect(c.x * CELL, c.y * CELL, CELL, CELL);
        const failText = this.label((layout.ox + layout.w / 2) * CELL, (layout.oy + layout.h / 2) * CELL - 6, "失守", {
          fontSize: "16px",
          color: "#ff9298",
          fontStyle: "bold",
        });
        failText.setOrigin(0.5, 0.5);
        group.add(failText);
      } else if (dorm.frozen > 0) {
        g.fillStyle(0x5fd4e8, 0.12);
        for (const c of layout.cells) g.fillRect(c.x * CELL, c.y * CELL, CELL, CELL);
      }
    }

    // 当前视角高亮
    if (active) {
      g.lineStyle(2.5, 0xffd36a, 0.95);
      g.strokeRect(layout.ox * CELL - 4, layout.oy * CELL - 4, layout.w * CELL + 8, layout.h * CELL + 8);
    }
  }

  private paintLoot(group: Phaser.GameObjects.Container, loot: GroundLoot, inRange = false): void {
    if (!this.layer) return;
    const c = this.cellCenter(loot.x, loot.y);
    const color = lootQualityColor[loot.quality];
    const container = this.add.container(c.px, c.py);

    // 品质光环：高品质奖励有更明显的光圈与呼吸动画
    const glow = this.add.circle(0, 0, loot.quality === "legendary" ? 13 : loot.quality === "epic" ? 12 : 11, color, loot.quality === "legendary" ? 0.32 : 0.2);
    container.add(glow);
    const diamond = this.add.polygon(0, 0, [0, -9, 9, 0, 0, 9, -9, 0], color, 0.95);
    container.add(diamond);
    const inner = this.add.polygon(0, 0, [0, -5, 5, 0, 0, 5, -5, 0], 0x0f1b2b, 0.85);
    container.add(inner);
    if (loot.quality === "legendary") {
      const ring = this.add.circle(0, 0, 14, 0xffd36a, 0);
      ring.setStrokeStyle(2, 0xffd36a, 0.9);
      container.add(ring);
    } else if (loot.quality === "epic") {
      const ring = this.add.circle(0, 0, 13, 0xbd83ff, 0);
      ring.setStrokeStyle(1.5, 0xbd83ff, 0.85);
      container.add(ring);
    }
    // 已走到奖励旁：金色可拾取光环（点击奖励即可拾取）
    if (inRange) {
      const pickRing = this.add.circle(0, 0, 16, 0xffe08a, 0.12);
      pickRing.setStrokeStyle(2, 0xffe08a, 0.95);
      container.add(pickRing);
    }
    const glyph = this.label(0, 0, LOOT_GLYPH[loot.kind], {
      fontSize: "9px",
      color: "#0f1b2b",
      fontStyle: "bold",
    });
    glyph.setOrigin(0.5, 0.5);
    container.add(glyph);

    group.add(container);
    if (loot.quality === "epic" || loot.quality === "legendary") {
      this.pulseItems.push({
        obj: container,
        phase: (loot.x * 0.7 + loot.y * 1.3) % Math.PI,
        speed: loot.quality === "legendary" ? 260 : 360,
      });
      // 史诗/传说品质：额外环绕光点（纯矢量，无贴图依赖）
      const orbit = this.add.container(0, 0);
      const dots = loot.quality === "legendary" ? 3 : 2;
      for (let i = 0; i < dots; i++) {
        const a = (Math.PI * 2 * i) / dots;
        orbit.add(
          this.add.circle(
            Math.cos(a) * 15,
            Math.sin(a) * 15,
            loot.quality === "legendary" ? 1.8 : 1.4,
            loot.quality === "legendary" ? 0xffe9a8 : 0xd9b8ff,
            0.95,
          ),
        );
      }
      container.add(orbit);
      this.orbitItems.push({
        obj: orbit,
        speed: loot.quality === "legendary" ? 900 : 1300,
        phase: (loot.x + loot.y) * 0.4,
      });
    }
  }

  private paintBuilding(
    group: Phaser.GameObjects.Container,
    g: Phaser.GameObjects.Graphics,
    b: Building,
    px: number,
    py: number,
    target?: { px: number; py: number },
  ): void {
    // 每类建筑采用统一的六边形能量底座与高光边缘，避免旧版“几何符号”观感。
    const palette = {
      turret: { base: 0x173b58, edge: 0x62c9ff, light: 0xb8ecff, dark: 0x1c6489 },
      frost: { base: 0x16465a, edge: 0x6ce8ff, light: 0xd5fbff, dark: 0x247e9b },
      repair: { base: 0x174b3c, edge: 0x69e2a2, light: 0xd5ffe7, dark: 0x267b59 },
      generator: { base: 0x59451d, edge: 0xffd36a, light: 0xfff0b5, dark: 0x98712b },
      wall: { base: 0x382e5b, edge: 0xb9a4ff, light: 0xe9e0ff, dark: 0x65539a },
      console: { base: 0x4a2a5c, edge: 0xff8ee0, light: 0xffd9f6, dark: 0x84459e },
      mine: { base: 0x3d3a2a, edge: 0xffc45c, light: 0xfff0c4, dark: 0x7b6a35 },
      laser: { base: 0x5a1f33, edge: 0xff6f91, light: 0xffd0dc, dark: 0xa13a5c },
    }[b.kind];
    const damaged = b.hp / Math.max(1, b.maxHp) < 0.35;
    const glow = damaged ? 0xff777f : palette.edge;

    // 地面投影、六边形底盘、外圈装甲与能量刻度。
    g.fillStyle(0x020812, 0.58);
    g.fillEllipse(px + 1, py + 8, 31, 13);
    g.fillStyle(0x0a1725, 0.96);
    g.fillPoints([
      new Phaser.Math.Vector2(px - 13, py - 8), new Phaser.Math.Vector2(px - 7, py - 14),
      new Phaser.Math.Vector2(px + 7, py - 14), new Phaser.Math.Vector2(px + 13, py - 8),
      new Phaser.Math.Vector2(px + 13, py + 8), new Phaser.Math.Vector2(px + 7, py + 14),
      new Phaser.Math.Vector2(px - 7, py + 14), new Phaser.Math.Vector2(px - 13, py + 8),
    ], true);
    g.lineStyle(1.6, palette.edge, 0.9);
    g.strokePoints([
      new Phaser.Math.Vector2(px - 13, py - 8), new Phaser.Math.Vector2(px - 7, py - 14),
      new Phaser.Math.Vector2(px + 7, py - 14), new Phaser.Math.Vector2(px + 13, py - 8),
      new Phaser.Math.Vector2(px + 13, py + 8), new Phaser.Math.Vector2(px + 7, py + 14),
      new Phaser.Math.Vector2(px - 7, py + 14), new Phaser.Math.Vector2(px - 13, py + 8),
    ], true, true);
    g.fillStyle(palette.dark, 0.72);
    g.fillCircle(px, py, 10);
    g.lineStyle(1, palette.light, 0.45);
    g.strokeCircle(px, py, 10);

    switch (b.kind) {
      case "turret": {
        const angle = target ? Math.atan2(target.py - py, target.px - px) : -Math.PI / 2;
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        // 炮塔肩甲与旋转炮座。
        g.fillStyle(0x0b263d);
        g.fillRoundedRect(px - 8, py - 8, 16, 16, 4);
        g.fillStyle(0x286b91);
        g.fillRoundedRect(px - 6, py - 7, 12, 14, 3);
        g.fillStyle(0x8ce0ff);
        g.fillCircle(px, py, 5.5);
        g.fillStyle(0x153b55);
        g.fillCircle(px, py, 3);
        // 双层炮管，朝向当前最近的猛鬼。
        g.lineStyle(6, 0x10283a, 1);
        g.lineBetween(px + dx * 2, py + dy * 2, px + dx * 15, py + dy * 15);
        g.lineStyle(3.5, 0x9be7ff, 1);
        g.lineBetween(px + dx * 3, py + dy * 3, px + dx * 14, py + dy * 14);
        g.fillStyle(0xe4f9ff);
        g.fillCircle(px + dx * 14, py + dy * 14, 2.2);
        g.fillStyle(0x62c9ff);
        g.fillCircle(px - 7, py + 7, 1.5);
        g.fillCircle(px + 7, py + 7, 1.5);
        break;
      }
      case "frost": {
        // 冰晶塔：三枚尖晶围绕核心，外沿带冷色切面。
        g.fillStyle(0x0c3145);
        g.fillRoundedRect(px - 7, py - 8, 14, 16, 4);
        g.fillStyle(0x3ebbd5);
        g.fillTriangle(px, py - 14, px - 6, py + 3, px + 6, py + 3);
        g.fillStyle(0xbaf7ff);
        g.fillTriangle(px, py - 11, px - 2, py + 1, px + 2, py + 1);
        g.fillStyle(0x2385a4);
        g.fillTriangle(px - 11, py + 5, px - 4, py - 5, px - 3, py + 9);
        g.fillTriangle(px + 11, py + 5, px + 4, py - 5, px + 3, py + 9);
        g.fillStyle(0xe5fdff);
        g.fillCircle(px, py + 3, 2.5);
        break;
      }
      case "repair": {
        // 维修站：机柜、医疗十字和两侧机械臂。
        g.fillStyle(0x0d3028);
        g.fillRoundedRect(px - 9, py - 9, 18, 18, 4);
        g.fillStyle(0x2b8d64);
        g.fillRoundedRect(px - 7, py - 8, 14, 15, 3);
        g.fillStyle(0xc5ffe0);
        g.fillRoundedRect(px - 2, py - 5, 4, 12, 1);
        g.fillRoundedRect(px - 6, py - 1, 12, 4, 1);
        g.fillStyle(0x79f0b0);
        g.fillCircle(px - 5, py - 5, 1.2);
        g.fillCircle(px + 5, py - 5, 1.2);
        g.lineStyle(2, 0x9affc6, 0.9);
        g.lineBetween(px - 12, py - 3, px - 8, py - 3);
        g.lineBetween(px + 8, py - 3, px + 12, py - 3);
        break;
      }
      case "generator": {
        // 发电机：金属外壳、发光能源芯与闪电导流线。
        g.fillStyle(0x30250f);
        g.fillRoundedRect(px - 9, py - 9, 18, 18, 4);
        g.fillStyle(0x9a7027);
        g.fillRoundedRect(px - 7, py - 8, 14, 16, 3);
        g.fillStyle(0xffe28a, 0.3);
        g.fillCircle(px, py - 1, 7);
        g.fillStyle(0xffd36a);
        g.fillCircle(px, py - 1, 4.5);
        g.fillStyle(0xfff5c9);
        g.fillTriangle(px + 1, py - 7, px - 3, py, px + 1, py);
        g.fillTriangle(px + 1, py, px - 1, py + 6, px + 4, py - 1);
        g.lineStyle(1.5, 0xffe7a0, 0.9);
        g.lineBetween(px - 12, py + 5, px - 8, py + 5);
        g.lineBetween(px + 8, py + 5, px + 12, py + 5);
        break;
      }
      case "console": {
        // 游戏机：屏幕 + 手柄 + 闪电指示
        g.fillStyle(0x2a1736);
        g.fillRoundedRect(px - 10, py - 8, 20, 15, 3);
        g.fillStyle(0xff8ee0);
        g.fillRoundedRect(px - 8, py - 6, 16, 8, 2);
        g.fillStyle(0x3a1f4a);
        g.fillRect(px - 6, py - 4, 12, 1.5);
        g.fillStyle(0xfff0fb);
        g.fillTriangle(px + 1, py - 6, px - 2, py - 2, px + 1, py - 2);
        g.fillStyle(0x1c0f26);
        g.fillRoundedRect(px - 8, py + 7, 16, 4, 2);
        g.fillStyle(0xffd36a);
        g.fillCircle(px - 4, py + 9, 1.3);
        g.fillCircle(px + 4, py + 9, 1.3);
        break;
      }
      case "mine": {
        // 矿石机：矿车与金色矿石结晶
        g.fillStyle(0x2a271b);
        g.fillRoundedRect(px - 10, py - 4, 20, 12, 3);
        g.fillStyle(0x7b6a35);
        g.fillRoundedRect(px - 8, py - 3, 16, 9, 2);
        g.fillStyle(0xffc45c);
        g.fillTriangle(px - 5, py + 1, px - 2, py - 9, px + 1, py + 1);
        g.fillTriangle(px, py + 1, px + 4, py - 7, px + 7, py + 1);
        g.fillStyle(0xfff0c4);
        g.fillTriangle(px - 2, py - 2, px - 2, py - 8, px, py - 2);
        g.fillStyle(0x1b190f);
        g.fillCircle(px - 5, py + 8, 2);
        g.fillCircle(px + 5, py + 8, 2);
        break;
      }
      case "laser": {
        // 激光炮：高等级武器，红紫色聚能炮管
        const angle = target ? Math.atan2(target.py - py, target.px - px) : -Math.PI / 2;
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        g.fillStyle(0x3a1322);
        g.fillRoundedRect(px - 9, py - 9, 18, 18, 5);
        g.fillStyle(0xa13a5c);
        g.fillCircle(px, py, 7);
        g.fillStyle(0xffd0dc);
        g.fillCircle(px, py, 4);
        g.lineStyle(6, 0x3a1322, 1);
        g.lineBetween(px, py, px + dx * 15, py + dy * 15);
        g.lineStyle(3, 0xff6f91, 1);
        g.lineBetween(px + dx * 2, py + dy * 2, px + dx * 16, py + dy * 16);
        g.fillStyle(0xfff0f5);
        g.fillCircle(px + dx * 16, py + dy * 16, 2.4);
        break;
      }
      case "wall": {
        // 能量屏障：厚重分层装甲与中央发光核心。
        g.fillStyle(0x201a3b);
        g.fillRoundedRect(px - 10, py - 9, 20, 18, 3);
        g.fillStyle(0x66549a);
        g.fillRoundedRect(px - 8, py - 8, 16, 16, 2);
        g.fillStyle(0xbcaaff);
        g.fillRect(px - 7, py - 6, 14, 2);
        g.fillRect(px - 7, py + 4, 14, 2);
        g.fillStyle(0x2c2450);
        g.fillRect(px - 2, py - 7, 4, 14);
        g.fillStyle(0xe4d9ff);
        g.fillCircle(px, py, 3);
        g.lineStyle(1.5, 0xd9caff, 0.9);
        g.strokeCircle(px, py, 6);
        break;
      }
    }

    // 等级环形刻度：升级后在底座周围逐步点亮。
    const level = Math.max(1, Math.min(5, b.level));
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (Math.PI * 2 * i) / 5;
      g.fillStyle(i < level ? 0xffdf82 : 0x40536a, i < level ? 1 : 0.75);
      g.fillCircle(px + Math.cos(a) * 15.5, py + Math.sin(a) * 15.5, 1.7);
    }

    // 里程碑外观：Lv3 银蓝外环，Lv5 金色双环 + 等级角标，升级后的建筑一眼能认出来
    if (b.level >= 3) {
      g.lineStyle(b.level >= 5 ? 2 : 1.4, b.level >= 5 ? 0xffd36a : 0x9fd8ff, b.level >= 5 ? 0.95 : 0.8);
      g.strokeCircle(px, py, 17);
      if (b.level >= 5) {
        g.lineStyle(1, 0xfff0b5, 0.6);
        g.strokeCircle(px, py, 18.5);
      }
    }
    if (b.level >= 2 && this.layer) {
      const badge = this.label(px + 9, py + 7, `${b.level}`, {
        fontSize: "8px",
        color: b.level >= 5 ? "#1a1206" : "#eaf6ff",
        fontStyle: "bold",
        backgroundColor: b.level >= 5 ? "#ffd36a" : b.level >= 3 ? "#2b6f96" : "#33475f",
        padding: { x: 2, y: 0 },
      });
      badge.setOrigin(0.5, 0.5);
      group.add(badge);
    }

    // 受损血条更醒目，但保持贴近建筑，不遮挡相邻格。
    if (b.hp < b.maxHp) {
      const ratio = Math.max(0, Math.min(1, b.hp / Math.max(1, b.maxHp)));
      g.fillStyle(0x020812, 0.88);
      g.fillRoundedRect(px - 12, py - 19, 24, 4, 2);
      g.fillStyle(ratio > 0.5 ? 0x69e39a : ratio > 0.25 ? 0xffd36a : 0xff727c);
      g.fillRoundedRect(px - 11, py - 18, 22 * ratio, 2, 1);
    }
    if (damaged) {
      g.lineStyle(1, glow, 0.8);
      g.strokeCircle(px, py, 17);
    }
  }

  private paintPlayer(group: Phaser.GameObjects.Container, p: PlayerState, previousPosition?: { x: number; y: number }): void {
    if (!this.layer) return;
    const isSelf = p.id === this.selfId;
    const px = (p.x as number) * CELL;
    const py = (p.y as number) * CELL;
    const start = previousPosition ?? { x: px, y: py };
    const moving = Boolean(previousPosition) && Math.hypot(px - start.x, py - start.y) > 1;
    const inBed = Boolean(p.inBed);
    // 颜色区分：自己=亮青，AI 伙伴=暖橙，其他真人=薄荷绿
    const color = isSelf ? 0x7fe7ff : p.isAI ? 0xffb86b : 0x8be0a4;

    const body = this.add.container(start.x, start.y);
    // 脚下阴影
    const shadow = this.add.ellipse(0, 8, 16, 6, 0x000000, 0.32);
    body.add(shadow);
    // 自己：脚下高亮环，便于在混战中一眼找到
    if (isSelf) {
      const ring = this.add.circle(0, 0, 11.5, 0x7fe7ff, 0);
      ring.setStrokeStyle(1.5, 0x7fe7ff, 0.9);
      body.add(ring);
    }
    // 身体与眼睛
    const torso = this.add.circle(0, 0, 7.5, color, inBed ? 0.8 : 1);
    torso.setStrokeStyle(1.5, 0x0b1626, 0.9);
    body.add(torso);
    body.add(this.add.circle(-2.6, -1.5, 1.25, 0x0b1626, 0.9));
    body.add(this.add.circle(2.6, -1.5, 1.25, 0x0b1626, 0.9));
    // 上床状态：头顶 Zzz 标识
    if (inBed) {
      const zzz = this.label(0, -23, "Zzz", { fontSize: "8px", color: "#ffd36a", fontStyle: "bold" });
      zzz.setOrigin(0.5, 0.5);
      body.add(zzz);
    }
    // 名牌
    const nameText = this.label(0, 13, p.name, {
      fontSize: "8px",
      color: isSelf ? "#c9f6ff" : "#c9d7e8",
      fontStyle: isSelf ? "bold" : "normal",
      backgroundColor: "rgba(10,19,32,0.78)",
      padding: { x: 2, y: 1 },
    });
    nameText.setOrigin(0.5, 0);
    body.add(nameText);

    group.add(body);
    this.playerVisuals.set(p.id, {
      container: body,
      fromX: start.x,
      fromY: start.y,
      toX: px,
      toY: py,
      startTime: this.time.now,
      duration: 200,
      moving,
      phase: (px * 0.05 + py * 0.03) % Math.PI,
      inBed,
    });
  }

  /** 位图图集不可用时的矢量猛鬼回退形态（与图集同样的 28×28 视觉尺寸） */
  private buildGhostVector(color: number): Phaser.GameObjects.Container {
    const c = this.add.container(0, 0);
    c.add(this.add.ellipse(0, -1, 22, 22, color, 0.96));
    c.add(this.add.circle(-6, 10, 5, color, 0.96));
    c.add(this.add.circle(0, 12, 5.5, color, 0.96));
    c.add(this.add.circle(6, 10, 5, color, 0.96));
    c.add(this.add.circle(-4.2, -2.5, 2.6, 0x0b1626, 0.95));
    c.add(this.add.circle(4.2, -2.5, 2.6, 0x0b1626, 0.95));
    c.add(this.add.circle(-3.4, -3.3, 0.9, 0xffffff, 0.9));
    c.add(this.add.circle(5.0, -3.3, 0.9, 0xffffff, 0.9));
    return c;
  }

  /** 对比相邻快照，为建筑被毁 / 奖励被拾取 / 猛鬼被击退、出现、召唤、成长生成轻量矢量特效与飘字 */
  private emitStateFx(s: PublicMatchState): void {
    const nextBuildings = new Map<string, { x: number; y: number }>();
    const nextLoot = new Map<string, { x: number; y: number; claimed: boolean; color: number }>();
    for (const dorm of s.dorms) {
      for (const b of dorm.buildings) nextBuildings.set(b.id, { x: b.x, y: b.y });
    }
    for (const l of s.groundLoot ?? []) {
      nextLoot.set(l.id, { x: l.x, y: l.y, claimed: Boolean(l.claimedBy), color: lootQualityColor[l.quality] });
    }
    const hasPrev = this.prevBuildings.size + this.prevLoot.size + this.prevGhosts.size > 0;
    if (s.status === "playing" && hasPrev) {
      for (const [id, prev] of this.prevBuildings) {
        if (!nextBuildings.has(id)) {
          const c = this.cellCenter(prev.x, prev.y);
          this.spawnFx("destroy", c.px, c.py, 0xff9a5c);
        }
      }
      for (const [id, prev] of this.prevLoot) {
        const cur = nextLoot.get(id);
        if (!prev.claimed && (!cur || cur.claimed)) {
          const c = this.cellCenter(prev.x, prev.y);
          this.spawnFx("pickup", c.px, c.py, prev.color);
        }
      }
      const nextGhostIds = new Set(s.ghosts.map((g) => g.id));
      for (const [id, prev] of this.prevGhosts) {
        if (!nextGhostIds.has(id) && prev.hp > 0) {
          const c = this.cellCenter(prev.x, prev.y);
          this.spawnFx("defeat", c.px, c.py, prev.color);
          // 击退赏金飘字（与服务端同一个公式）
          const coins = ghostKillBounty(prev.level, prev.summonKind).coins;
          this.spawnFloatText(c.px, c.py - 18, `击退 +${coins}金`, prev.summonKind ? "#ffe2a8" : "#ffd36a");
        }
      }
      for (const g of s.ghosts) {
        const prev = this.prevGhosts.get(g.id);
        const c = this.cellCenter(g.x, g.y);
        if (!prev && g.hp > 0) {
          if (g.summonKind) {
            this.spawnFx("summon", c.px, c.py, 0xb58cff);
            this.spawnFloatText(c.px, c.py - 18, g.summonKind === "clone" ? "分身!" : "小鬼!", "#c9a8ff");
          } else {
            this.spawnFx("pickup", c.px, c.py, pathColor[g.path]);
          }
        } else if (prev && g.hp > 0 && prev.hp - g.hp >= 1 && g.hp < prev.hp) {
          // 受击伤害飘字：升级炮塔后数字明显变大
          const dmg = Math.round(prev.hp - g.hp);
          this.spawnFloatText(c.px + (Math.random() - 0.5) * 10, c.py - 14, `-${dmg}`, g.summonKind ? "#d6e2f0" : "#fff1c2", 10);
          if (g.growth > prev.growth) {
            this.spawnFloatText(c.px, c.py - 26, `成长 +${g.growth - prev.growth}`, "#ffb86b");
          }
        } else if (prev && g.growth > prev.growth) {
          this.spawnFx("pickup", c.px, c.py, 0xffb86b);
          this.spawnFloatText(c.px, c.py - 18, `成长 +${g.growth - prev.growth}`, "#ffb86b");
        }
      }
    }
    this.prevBuildings = nextBuildings;
    this.prevLoot = nextLoot;
    this.prevGhosts = new Map(
      s.ghosts.map((g) => [
        g.id,
        {
          x: g.x,
          y: g.y,
          hp: g.hp,
          color: pathColor[g.path],
          growth: g.growth ?? 0,
          summonKind: g.summonKind ?? null,
          level: g.level,
        },
      ]),
    );
  }

  /** 飘字反馈：在指定世界坐标生成一条上浮淡出的文字（击退赏金 / 召唤 / 成长），纯视觉爽点 */
  private spawnFloatText(px: number, py: number, text: string, color: string, size = 11): void {
    if (!this.fxLayer || this.floatTexts.length >= 28 || !this.visibleFx(px, py)) return;
    const obj = this.add
      .text(px, py, text, {
        fontSize: `${size}px`,
        color,
        fontStyle: "bold",
        stroke: "#08111d",
        strokeThickness: 3,
        resolution: this.renderScale,
      })
      .setOrigin(0.5, 0.5);
    this.fxLayer.add(obj);
    this.floatTexts.push({ obj, start: this.time.now, duration: 900, fromY: py, rise: 22 });
  }

  private visibleFx(x: number, y: number) {
    const view = this.cameras.main.worldView;
    return x >= view.left - 64 && x <= view.right + 64 && y >= view.top - 64 && y <= view.bottom + 64;
  }

  /** 生成一次性矢量特效：扩散光环 + 中心亮点 + 飞散火花，结束后自动销毁 */
  private spawnFx(kind: "destroy" | "pickup" | "defeat" | "summon", px: number, py: number, color: number): void {
    if (!this.fxLayer || this.fx.length >= 24 || !this.visibleFx(px, py)) return;
    const conf =
      kind === "destroy"
        ? { from: 8, to: 36, duration: 520, sparks: 8, sparkDist: 30, core: 5 }
        : kind === "defeat"
          ? { from: 6, to: 30, duration: 460, sparks: 8, sparkDist: 26, core: 4.5 }
          : kind === "summon"
            ? { from: 5, to: 26, duration: 520, sparks: 7, sparkDist: 22, core: 4 }
            : { from: 4, to: 18, duration: 380, sparks: 5, sparkDist: 16, core: 3 };
    const obj = this.add.container(px, py);
    const ring = this.add.circle(0, 0, conf.from, color, 0);
    ring.setStrokeStyle(kind === "pickup" ? 2 : 2.5, color, 0.95);
    obj.add(ring);
    const core = this.add.circle(0, 0, conf.core, color, 0.55);
    obj.add(core);
    const sparks: Phaser.GameObjects.Arc[] = [];
    const angles: number[] = [];
    for (let i = 0; i < conf.sparks; i++) {
      const a = (Math.PI * 2 * i) / conf.sparks + (kind === "destroy" ? 0.3 : 0.1);
      angles.push(a);
      const dot = this.add.circle(0, 0, kind === "pickup" ? 1.6 : 2.2, i % 2 === 0 ? color : 0xfff2c8, 0.95);
      obj.add(dot);
      sparks.push(dot);
    }
    this.fxLayer.add(obj);
    this.fx.push({
      obj,
      ring,
      core,
      sparks,
      angles,
      start: this.time.now,
      duration: conf.duration,
      fromR: conf.from,
      toR: conf.to,
      sparkDist: conf.sparkDist,
    });
  }

  private paintGhost(
    group: Phaser.GameObjects.Container,
    ghost: PublicMatchState["ghosts"][number],
    previousPosition?: { x: number; y: number },
  ): void {
    if (!this.layer) return;
    const color = pathColor[ghost.path];
    const summonKind = ghost.summonKind ?? null;
    // 召唤物更小：小鬼最小、分身略小；普通猛鬼保持原尺寸
    const artScale = summonKind === "imp" ? 0.62 : summonKind === "clone" ? 0.84 : 1;
    const target = this.cellCenter(ghost.x, ghost.y);
    const start = previousPosition ?? { x: target.px, y: target.py };
    const distance = Math.hypot(target.px - start.x, target.py - start.y);
    const moving = Boolean(previousPosition) && distance > 1.5;

    const body = this.add.container(start.x, start.y);
    // 地面阴影（矢量椭圆，增加纵深；随本体一起浮动）
    body.add(this.add.ellipse(0, 11 * artScale, 24 * artScale, 8 * artScale, 0x000000, 0.3));
    // 目标宿舍指示环
    const ring = this.add.circle(0, 0, 13 * artScale, color, 0.16);
    body.add(ring);
    if (ghost.rage > 70 && !summonKind) {
      const aura = this.add.circle(0, 0, 16, color, 0.24);
      body.add(aura);
      body.sendToBack(aura);
    }
    if (ghost.stun > 0) {
      const ice = this.add.circle(0, 0, 15 * artScale, 0x8cecff, 0.35);
      body.add(ice);
      body.sendToBack(ice);
    }
    if (summonKind) {
      // 召唤物标签：小鬼 / 分身
      const tag = this.label(0, -27, summonKind === "imp" ? "小鬼" : "分身", {
        fontSize: "8px",
        color: summonKind === "imp" ? "#ffd9a0" : "#d9c2ff",
        fontStyle: "bold",
        backgroundColor: "rgba(10,19,32,0.82)",
        padding: { x: 2, y: 1 },
      });
      tag.setOrigin(0.5, 0.5);
      body.add(tag);
    } else if (ghost.chargeLeft && ghost.chargeLeft > 0) {
      body.add(this.label(0, -33, `蓄力 ${ghost.chargeLeft}s`, {
        fontSize: "11px", color: "#fff0a8", fontStyle: "bold", backgroundColor: "#76242f",
        padding: { x: 3, y: 1 },
      }).setOrigin(0.5));
    } else if (ghost.mode === "retreat" || ghost.mode === "heal") {
      const tag = this.label(0, -27, ghost.mode === "heal" ? "回血中" : "残血撤退", {
        fontSize: "8px",
        color: ghost.mode === "heal" ? "#8dffb0" : "#ffb86b",
        fontStyle: "bold",
        backgroundColor: "rgba(10,19,32,0.82)",
        padding: { x: 2, y: 1 },
      });
      tag.setOrigin(0.5, 0.5);
      body.add(tag);
      if (ghost.mode === "heal") {
        const aura = this.add.circle(0, 0, 16, 0x7dffb0, 0.22);
        body.add(aura);
        body.sendToBack(aura);
      }
    }
    // 成长层数标记：每层成长在血条左侧点一颗小金星（低关鬼也会缓慢成长）
    if (!summonKind && ghost.growth > 0) {
      const pip = this.add.graphics();
      for (let i = 0; i < Math.min(6, ghost.growth); i++) {
        pip.fillStyle(0xffd36a, 0.95);
        pip.fillCircle(-15 + i * 5, -24, 1.8);
      }
      body.add(pip);
    }
    // 优先使用 WebP 精灵图集；若图片加载失败（纹理不存在）则回退为矢量猛鬼，保证地图不缺元素
    let sprite: Phaser.GameObjects.Image | undefined;
    let vector: Phaser.GameObjects.Container | undefined;
    if (this.textures.exists("ghost-atlas")) {
      sprite = this.add.image(0, 0, "ghost-atlas", GHOST_FRAME[ghost.path]).setDisplaySize(28 * artScale, 28 * artScale);
      body.add(sprite);
    } else {
      vector = this.buildGhostVector(color);
      vector.setScale(artScale);
      body.add(vector);
    }

    const hp = this.add.graphics();
    body.add(hp);

    group.add(body);
    this.ghostVisuals.set(ghost.id, {
      hp, ratio: -1,
      container: body,
      sprite,
      vector,
      artScale,
      fromX: start.x,
      fromY: start.y,
      toX: target.px,
      toY: target.py,
      startTime: this.time.now,
      duration: 900,
      moving,
      phase: (ghost.x * 1.7 + ghost.y * 0.9) % Math.PI,
      flashUntil: 0,
    });
  }
}
