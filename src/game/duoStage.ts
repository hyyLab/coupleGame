import Phaser from "phaser";
import { buildingStats } from "./catalog";
import { DUO_LAYOUT, DUO_ROUTES, NEIGHBORS, SUPPLY, supplyHit, BOXES } from "./duo";
import type { SceneSelection } from "./GameScene";
import type { Building, Fixture, GhostState, PublicMatchState } from "./types";
import { paintChest, paintFixture, paintHelper, paintPlum } from "./nightArt";
import { PaintClock, paintRate, refreshRate } from "./refresh";
import { DuoCamera } from "./duoCamera";
import { HallActors, hallHit, paintHall } from "./hallArt";
import { ExploreActors, exploreHit, paintExplore } from "./exploreArt";
import { exposed, mapFor } from "./explore";
import { paintGesture, paintWater } from "./coopArt";
import { paintRoom } from "./roomArt";
import { paintBed, type SleepPose } from "./bedArt";
import { paintGhost } from "./ghostArt";
import { box, coin, cream, gold, ink, paintBarrel, paintDoor, paintTower, panel, star } from "./defenseArt";
import { Feedback, label, laneY, padsFor, route } from "./sceneFeedback";
import { SceneSound } from "./sceneSound";

type Pen = CanvasRenderingContext2D;
const mint = "#77f9c9";
const red = "#ff6c77";
const backdrop = "duo-room";
const overlay = "duo-actors";

function bar(c: Pen, x: number, y: number, w: number, ratio: number, color?: string) {
  const n = Math.round(Math.min(1, Math.max(0, ratio)) * (w - 4));
  panel(c, x - w / 2, y, w, 7, ink, 1);
  box(c, x + 2 - w / 2, y + 2, w - 4, 3, "#572c4b");
  box(c, x + 2 - w / 2, y + 2, n, 3, color ?? (ratio > 0.5 ? mint : ratio > 0.25 ? gold : red));
  box(c, x + 2 - w / 2, y + 2, n, 1, "#ffffff75");
}

function focus(c: Pen, x: number, y: number, w: number, h: number, color: string) {
  for (const i of [-1, 1]) for (const j of [-1, 1]) {
    box(c, x + i * w, y + j * h, -i * 10, -j * 3, color);
    box(c, x + i * w, y + j * h, -i * 3, -j * 10, color);
  }
}

function padArt(c: Pen, number: number) {
  panel(c, 2, 3, 40, 40, "#69303493", 5);
  panel(c, 2, 1, 40, 39, "#733a36", 5);
  panel(c, 4, 3, 36, 35, "#ffc376", 4);
  panel(c, 5, 5, 34, 32, "#9b543d", 4);
  panel(c, 7, 7, 30, 28, "#834537", 3);
  focus(c, 22, 21, 17, 16, "#ffdc8e");
  box(c, 11, 19, 9, 3, gold);
  box(c, 14, 16, 3, 9, gold);
  label(c, 27, 21, String(number), cream, 16);
}

/** 仅双人房间。背景和动态层各一张 Phaser 纹理，帧缓存有上限，网络包不重建场景。 */
export class DuoStage {
  private sound: SceneSound;
  private feedback: Feedback;
  private frames = new Map<string, HTMLCanvasElement>();
  private state?: PublicMatchState;
  private occupants = new Map<string, { seat?: number; alive: boolean }>();
  private buildings: (Building | undefined)[] = [];
  private resolution = 1;
  private slowFrames = 0;
  private lastFrame = 0;
  private constrained = false;
  private selection?: SceneSelection | null;
  private selfId?: string;
  private canvas: Phaser.Textures.CanvasTexture;
  private image: Phaser.GameObjects.Image;
  private room: Phaser.GameObjects.Image;
  private observer: ResizeObserver;
  private mount: HTMLElement;
  private aspect: string;
  private legacyAspect: boolean;
  private lastTime = -Infinity;
  private hz = 60;
  private readonly limit: number;
  private highRefresh = false;
  private sampling = 0;
  private clock = new PaintClock();
  private nextBoxAt = 0;
  private finished = false;
  private fixtures: (Fixture | undefined)[] = [];
  private notice = "";
  private noticeUntil = 0;
  private gestureAt = -Infinity;
  private halfWidth = 320;
  private needsResize = true;

  private view = new DuoCamera();
  private hall?: HallActors;
  private outside?: ExploreActors;
  private gestures = new AbortController();

  constructor(private scene: Phaser.Scene, click: (x: number, y: number) => void) {
    this.limit = (scene.game as Phaser.Game & { frameLimit?: number }).frameLimit ?? 0;
    const intervals: number[] = [];
    let last = 0;
    const sample = (t: number) => {
      if (last && !document.hidden) intervals.push(t - last);
      last = t;
      if (intervals.length < 36) this.sampling = requestAnimationFrame(sample);
      else this.hz = Math.min(refreshRate(intervals), this.limit || Infinity);
    };
    this.sampling = requestAnimationFrame(sample);
    this.sound = new SceneSound(scene.sound);
    this.feedback = new Feedback(this.sound);
    this.mount = scene.game.canvas.closest<HTMLElement>(".canvas") ?? scene.game.canvas.parentElement!;
    this.aspect = this.mount.style.aspectRatio;
    this.legacyAspect = getComputedStyle(this.mount).aspectRatio.replaceAll(" ", "") === "36/22";
    this.observer = new ResizeObserver(() => { this.needsResize = true; });
    this.observer.observe(this.mount);
    const bg = scene.textures.createCanvas(backdrop, 640, 360)!;
    paintRoom(bg.context);
    bg.refresh();
    this.room = scene.add.image(320, 180, backdrop);
    this.canvas = scene.textures.createCanvas(overlay, 640, 360)!;
    this.image = scene.add.image(320, 180, overlay);
    scene.game.canvas.style.imageRendering = "pixelated";
    this.resize();
    const canvas = scene.game.canvas;
    const options = { signal: this.gestures.signal };
    canvas.addEventListener("pointerdown", e => {
      if (this.state?.duo?.night?.widths) this.view.down(e);
    }, options);
    canvas.addEventListener("pointermove", e => {
      if (e.buttons) this.view.drag(e, canvas.getBoundingClientRect());
    }, options);
    canvas.addEventListener("pointerup", e => {
      const at = this.view.up(e, canvas.getBoundingClientRect());
      const cell = at && this.pointer(at.x, at.y);
      if (cell) click(cell.x, cell.y);
    }, options);
    for (const event of ["pointercancel", "lostpointercapture"]) {
      canvas.addEventListener(event, () => this.view.cancel(), options);
    }
  }

  home(gate: boolean) {
    if (this.outside?.map.wide) {
      this.mount.toggleAttribute("data-overview", gate);
      this.needsResize = true;
    } else this.view.home(!!this.hall, gate);
  }

  private resize() {
    this.needsResize = false;
    const w = this.mount.clientWidth;
    if (!w) return;
    // P3 容器只有固定横屏比例。P4-B 指定比例或高度时直接跟随容器。
    if (this.legacyAspect) this.mount.style.aspectRatio = w < 560 ? "8 / 9" : this.aspect;
    const h = this.mount.clientHeight || w * 9 / 16;
    const scale = Math.min(w / 320, h / 360);
    const pan = !!this.state?.duo?.night?.widths;
    if (pan) {
      const map = this.outside?.map;
      this.view.resize(w, h, !!this.hall, !!map && (!map.wide || this.mount.hasAttribute("data-overview")), map?.height);
    }
    const width = pan ? this.view.width : 2 * Math.round(w / scale / 2);
    const height = pan ? this.view.height : 2 * Math.round(h / scale / 2);
    const { scene } = this;
    // FIT 会缓存宿主尺寸；横竖屏切换时先刷新，防止首帧继续沿用旧尺寸。
    scene.scale.getParentBounds();
    scene.scale.setGameSize(width, height);
    scene.cameras.main.removeBounds().setZoom(1).setBackgroundColor("#151025").centerOn(320, 180);
    this.halfWidth = Math.min(320, width / 2);
    if (!pan) {
      this.view.width = this.halfWidth * 2;
      this.view.height = 360;
      this.view.home(false);
    }
    const touch = matchMedia("(pointer: coarse)").matches;
    this.feedback.mobile = w < 620 || touch;
    this.highRefresh = !touch || (Math.min(screen.width, screen.height) >= 768 && navigator.hardwareConcurrency >= 8);
    this.feedback.low = this.feedback.mobile && (this.constrained || (navigator.hardwareConcurrency || 8) <= 4);
    this.resolution = this.feedback.low ? 0.75 : 1;
    this.canvas.setSize(Math.round(this.halfWidth * 2 * this.resolution), Math.round(this.view.height * this.resolution));
    // Phaser 只更新尺寸，不会替缩窄后的帧重算 displayOrigin。
    this.image.setSizeToFrame().setOrigin(0.5).setDisplaySize(this.halfWidth * 2, this.view.height);
    this.lastTime = -Infinity;
  }

  destroy() {
    cancelAnimationFrame(this.sampling);
    this.gestures.abort();
    this.observer.disconnect();
    this.mount.removeAttribute("data-overview");
    this.sound.destroy();
    if (this.legacyAspect) this.mount.style.aspectRatio = this.aspect;
    this.scene.game.canvas.style.imageRendering = "";
    this.frames.clear();
    this.room.destroy();
    this.image.destroy();
    this.scene.textures.remove(backdrop);
    this.scene.textures.remove(overlay);
  }

  private frame(key: string, w: number, h: number, paint: (c: Pen) => void) {
    let canvas = this.frames.get(key);
    if (!canvas) {
      if (this.frames.size >= 96) this.frames.delete(this.frames.keys().next().value!);
      canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      paint(canvas.getContext("2d")!);
      this.frames.set(key, canvas);
    }
    return canvas;
  }

  setState(s: PublicMatchState, selection?: SceneSelection | null, selfId?: string) {
    if (s !== this.state) {
      const n = s.duo?.night;
      const inHall = !!n?.widths && s.pickLeft > 0;
      const seat = s.players.find(p => p.id === selfId)?.duoSeat;
      const exploring = seat !== undefined && !!n?.explore?.out[seat];
      const map = exploring ? mapFor(n!.explore!) : undefined;
      const switched = inHall !== !!this.hall || map !== this.outside?.map;
      this.nextBoxAt = seat === undefined ? 0 : n?.seats[seat].nextBoxAt ?? 0;
      this.finished = seat !== undefined && !!n?.fixtures && n.seats[seat].boxes >= BOXES.length;
      if (n?.fixtures !== this.state?.duo?.night?.fixtures) {
        this.fixtures = [];
        if (n?.fixtures) for (const key of Object.keys(n.fixtures) as Fixture[]) this.fixtures[n.fixtures[key]!] = key;
      }
      if (switched || (!inHall && n?.room && (n.room !== this.state?.duo?.night?.room ||
        n.widths?.[n.room] !== this.state?.duo?.night?.widths?.[n.room]))) {
        const bg = this.scene.textures.get(backdrop) as Phaser.Textures.CanvasTexture;
        this.mount.removeAttribute("data-overview");
        const height = map?.height ?? 360;
        if (bg.height !== height) {
          bg.setSize(640, height);
          this.room.setSizeToFrame().setOrigin(0.5).setPosition(320, height / 2);
        }
        if (map) paintExplore(bg.context, map);
        else if (inHall) paintHall(bg.context, n?.blind);
        else paintRoom(bg.context, n?.room, n?.room && n.widths?.[n.room]);
        bg.refresh();
        this.hall = inHall ? new HallActors() : undefined;
        this.outside = map ? new ExploreActors(map) : undefined;
        this.view.cancel();
        this.needsResize = true;
      }
      this.hall?.sync(s, this.scene.time.now);
      if (n?.explore) this.outside?.sync(n.explore, this.scene.time.now, n.coop);
      const action = n?.coop?.gesture, last = this.state?.duo?.night?.coop?.gesture;
      if (action && (action.at !== last?.at || action.from !== last?.from) && s.elapsed - action.at < 2) {
        this.gestureAt = this.scene.time.now;
      }
      this.feedback.sync(this.state, s, this.scene.time.now);
      if (switched || s.dorms[0].buildings !== this.state?.dorms[0].buildings) {
        this.buildings = padsFor(s.duo).map(({ cell }) => s.dorms[0].buildings.find(b => b.x === cell.x && b.y === cell.y));
      }
      for (const id of this.occupants.keys()) if (!s.players.some(p => p.id === id)) this.occupants.delete(id);
      for (const p of s.players) {
        let actor = this.occupants.get(p.id);
        if (!actor) this.occupants.set(p.id, actor = { alive: p.alive });
        actor.seat = p.duoSeat === undefined ? undefined : s.duo?.night?.seats[p.duoSeat].side ?? p.duoSeat;
        if (p.duoSeat !== undefined && n?.explore?.out[p.duoSeat]) actor.seat = undefined;
        actor.alive = p.alive;
      }
    }
    this.state = s;
    this.selection = selection;
    this.selfId = selfId;
  }

  /** 与相机共用同一投影。触控热区铺满相邻格的中点，靠走道一侧扩展到过道边缘。 */
  pointer(fx: number, fy: number) {
    const vx = 320 + (fx - 0.5) * this.scene.scale.width;
    const vy = this.view.height / 2 + (fy - 0.5) * this.scene.scale.height;
    const x = vx - 320 + this.view.left + this.halfWidth;
    const y = vy + this.view.top;
    if (this.outside) return exploreHit(x,y,this.outside.map);
    if (this.hall) return hallHit(this.state!, x, y);
    if (vy >= 0 && vy <= 46) {
      const key = vx < 320 - this.halfWidth + 46 ? "sound"
        : vx > 320 + this.halfWidth - 46 ? "motion"
        : typeof navigator.vibrate === "function" && vx > 320 + this.halfWidth - 92 ? "vibration" : null;
      if (key) {
        if (key !== "sound" && this.sound.reducedBySystem) {
          this.notice = "系统已减少动态效果";
          this.noticeUntil = this.scene.time.now + 1250;
          return null;
        }
        this.sound.toggle(key);
        const name = { sound: "音效", motion: "动态效果", vibration: "震动" }[key];
        this.notice = name + (this.sound.active(key) ? "已开" : "已关");
        this.noticeUntil = this.scene.time.now + 1250;
        return null;
      }
    }
    if (this.state?.duo?.night?.blind && supplyHit(x, y)) return SUPPLY.cell;
    if (Math.abs(x - 320) <= 38 && y > 111 && y < 166) return DUO_LAYOUT.door;
    if (Math.abs(x - 320) <= 58 && y >= 264 && y <= 354) return DUO_LAYOUT.bed[Number(x >= 320)];
    const pads = padsFor(this.state?.duo);
    if (this.state?.duo?.night) {
      return pads.find(p => Math.abs(p.x - x) <= 21 && Math.abs(p.y - y) <= 22)?.cell ?? DUO_LAYOUT.inside;
    }
    if (Math.abs(x - 320) > 6 && Math.abs(x - 320) <= 126 && y >= 166 && y < 262) {
      return pads.find(p => (p.x < 320) === (x < 320) && (p.y < 214) === (y < 214) &&
        (Math.abs(p.x - 320) < 78) === (Math.abs(x - 320) < 78))?.cell ?? null;
    }
    return DUO_LAYOUT.inside;
  }

  update(now: number) {
    const s = this.state;
    if (!s) return;
    // Count actual engine frames, never intentional 30 Hz/12 Hz paint skips.
    // Latch the lower tier for this match to avoid allocation oscillation.
    if (this.feedback.mobile && !this.feedback.low && !document.hidden) {
      const gap = now - this.lastFrame;
      this.slowFrames = gap > 24 && gap < 250 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
      if (this.slowFrames >= 20) this.constrained = this.needsResize = true;
    }
    this.lastFrame = now;
    if (this.needsResize) this.resize();
    const reduced = this.sound.reduced;
    const gesture = s.duo?.night?.coop?.gesture;
    const idle = !s.ghosts.length && !this.hall && !this.outside && (!gesture || s.elapsed - gesture.at >= 2);
    const fps = paintRate(this.hz, !this.highRefresh, this.feedback.low, reduced, idle);
    if (fps !== this.limit && !this.clock.ready(now, fps)) return;
    this.lastTime = now;
    if (this.outside?.map.wide) {
      const seat = s.players.find(p => p.id === this.selfId)!.duoSeat!;
      const point = this.outside.position(seat, now, reduced);
      this.view.follow(point.x, point.y);
    }
    const { left, top, width, height } = this.view;
    const centerX = left + this.halfWidth;
    this.scene.cameras.main.centerOn(centerX, top + height / 2);
    this.image.setPosition(centerX, top + height / 2);
    const c = this.canvas.context;
    c.save();
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.imageSmoothingEnabled = false;
    c.scale(this.canvas.width / width, this.canvas.height / height);
    c.translate(-left, -top);
    if (this.outside || this.hall) {
      if (this.outside) {
        const seat = s.players.find(p => p.id === this.selfId)!.duoSeat!;
        this.outside.draw(c, s.duo!.night!.explore!, seat, s.elapsed, now, reduced, this.frame.bind(this), s.duo!.night!.coop, s.duo!.run?.cache?.site);
      } else this.hall!.draw(c, s, now, reduced, this.selfId, this.frame.bind(this));
      c.restore();
      this.canvas.refresh();
      return;
    }
    const time = reduced ? 0 : now;
    if (!reduced) {
      // 仅局部灯管偶尔变暗，不改变全屏亮度。
      if (time % 7200 < 140) box(c, 194, 16, 34, 4, "#51427bc0");
      if (time % 9500 < 120) box(c, 412, 16, 34, 4, "#51427bc0");
      for (let i = 0; i < 8; i++) {
        const side = i % 2 ? 1 : -1;
        const x = 320 + side * (194 + (i * 41) % 100);
        const y = 161 + (i * 53) % 86;
        if (Math.sin(time / 420 + i * 2) > 0.58) star(c, x, y, 2, "#c8dafa");
      }
    }
    const n = s.duo?.night;
    if (n && !s.pickLeft) {
      n.neighbors?.forEach((room, i) => {
        const x = i ? 513 : 127;
        if (Math.abs(x - centerX) > this.halfWidth + 48 || top > 115) return;
        const defending = room.hp > 0 && s.wave <= 3;
        panel(c, x - 46, 46, 92, 69, ink, 4);
        panel(c, x - 44, 48, 88, 65, defending ? "#654473" : "#413657", 3);
        label(c, x, 56, NEIGHBORS[i].name + " · AI", cream, 10);
        const pose = room.hp ? "rest" : "down";
        const bed = this.frame("guest" + pose, 112, 76, pen => paintBed(pen, 1, pose, pose));
        c.drawImage(bed, x - 26, 62, 52, 35);
        for (let j = 0; j < room.towers; j++) {
          c.drawImage(this.frame("mini", 44, 44, pen => {
            paintTower(pen, "turret", 1);
            paintBarrel(pen, false, 1);
          }), x + (j ? 21 : -44), 71, 23, 23);
        }
        if (defending) bar(c, x, 101, 70, room.hp / NEIGHBORS[i].hp);
        else label(c, x, 104, room.hp ? "休息" : "失守", cream, 10);
        if (room.lastHit === s.elapsed) focus(c, x, 80, 44, 32, red);
      });
      const help = n.helper?.at === s.elapsed ? n.helper : undefined;
      const pose = !help ? "rest" : help.target ? "shot" : "patch";
      const y = 90 + Math.round(Math.sin(time / 340) * 2);
      c.drawImage(this.frame("helper" + pose, 38, 34, p => paintHelper(p, pose)), 186, y - 17);
      label(c, 205, y + 22, help ? (help.target ? "补刀 −" : "修门 +") + help.amount : "小栗 AI", mint, 10);
      if (n.treeUntil > s.elapsed && s.status === "playing") {
        const tree = this.frame("plum" + n.mirror, 44, 44, p => paintPlum(p, n.mirror));
        box(c, 301, 40, 38, 74, "#ff90b337");
        for (const side of [-1, 1]) {
          const x = 320 + side * 68;
          c.drawImage(tree, x - 22, side > 0 ? 48 : 65);
          if (!reduced) for (let j = 0; j < 5; j++) {
            const phase = (time / 1300 + j / 5) % 1;
            const dx = x - side * phase * 54;
            box(c, dx, 54 + phase * 51 + Math.sin(j * 4 + time / 230) * 5, 3, 3, "#ffe1ef");
          }
        }
      }
    }
    const kind = n?.coop?.event?.kind;
    if (kind === "leak") paintWater(c, time);
    if (kind === "red" || kind === "outage" || kind === "freeze") {
      box(c, left, top, width, height, kind === "red" ? "#ec25432f" : kind === "outage" ? "#0c082965" : "#67deff2f");
    }
    this.drawDoor(c, s, time);
    if (n?.blind && s.status === "playing") {
      const { x, y, width, height } = SUPPLY;
      const rest = this.nextBoxAt - s.elapsed;
      c.drawImage(this.frame(this.finished ? "supply-done" : rest > 0 ? "supply-wait" : "supply", width, height, p => {
        panel(p, 2, 2, 60, 52, ink, 6);
        panel(p, 4, 4, 56, 48, "#834261", 5);
        panel(p, 6, 6, 52, 44, "#492d55", 4);
        if (this.finished) {
          label(p, width / 2, height / 2 + 14, "已完 4/4", mint, 11);
          p.globalAlpha = .45;
        } else if (rest <= 0) label(p, width / 2, height / 2 + 14, "开盲盒", gold, 11);
        p.translate(14, 5);
        paintChest(p);
      }), x - width / 2, y - height / 2);
      if (!this.finished && rest <= 0) star(c, x + 19, y - 14 + Math.round(2 * Math.sin(time / 300)), 3, gold);
      else if (!this.finished) label(c, x, y + 14, rest + "s", gold, 11);
    }
    this.drawPads(c, s, time);
    this.drawBed(c, s, time);
    if (gesture && s.status === "playing") paintGesture(c, gesture, now - this.gestureAt, reduced, this.frame.bind(this));
    for (const ghost of s.ghosts) if (ghost.hp > 0) this.drawEnemy(c, ghost, time, reduced);
    this.feedback.draw(c, now, this.halfWidth, centerX);
    c.translate(centerX - 320, top);
    this.drawControls(c, now);
    c.restore();
    this.canvas.refresh();
  }

  private drawDoor(c: Pen, s: PublicMatchState, time: number) {
    const d = s.dorms[0];
    const hp = d.doorHp / d.doorMaxHp;
    const guard = s.duo!.team.guardUntil > s.elapsed && hp > 0;
    const age = time - this.feedback.doorHit;
    const offset = age >= 0 && age < 300 ? Math.round(4 * (1 - age / 300) * Math.sin(age / 22)) : 0;
    const damage = hp <= 0 ? 4 : hp < 0.25 ? 3 : hp < 0.5 ? 2 : hp < 0.8 ? 1 : 0;
    const lv = Math.min(7, d.doorLevel);
    c.drawImage(this.frame("door" + lv + damage, 56, 42, p => paintDoor(p, lv, damage)), 292 + offset, 116);
    if (hp && exposed(s.duo!.night?.explore, s.elapsed)) {
      panel(c, 310, 120, 20, 35, ink);
      box(c, 315, 124, 10, 31, "#ac4767");
      label(c, 320, 137, "易损", red, 12);
    }
    if (guard) {
      panel(c, 290, 116, 60, 42, "#4ceaff44");
      focus(c, 320, 137, 31, 22, mint);
      label(c, 320, 131, "盾", mint, 11);
    } else if (d.corrosion && hp > 0) {
      for (let i = 0; i < 6; i++) box(c, 299 + i * 8, 122, 4, 5 + Math.round(4 * Math.sin(i + time / 320)), "#b4ff56");
    }
    if (this.selection?.kind === "door") focus(c, 320, 140, 35, 27, cream);
    if (hp > 0) {
      bar(c, 320, 158, 70, hp);
      label(c, 276, 143, "Lv." + d.doorLevel, cream, 10);
      label(c, 366, 143, Math.ceil(hp * 100) + "%", hp > 0.25 ? cream : red, 10);
    } else {
      const left = s.duo!.team.crisisUntil - s.elapsed;
      label(c, 320, 159, left > 0 ? "危机 " + left + "s" : "破门", red, 12);
    }
  }

  private drawBed(c: Pen, s: PublicMatchState, time: number) {
    const d = s.dorms[0];
    const team = s.duo!.team;
    const shield = team.bedShieldUntil > s.elapsed && d.bedHp > 0;
    const pose = (seat: 0 | 1): SleepPose => {
      let player;
      for (const actor of this.occupants.values()) if (actor.seat === seat) player = actor;
      if (!player) return "empty";
      if (!player.alive || !d.bedHp) return "down";
      if (!time || s.status === "ended") return "rest";
      if (time < this.feedback.scaredUntil) return "scared";
      const cycle = (time + seat * 3650) % 8100;
      if (cycle > 6850) return "turn";
      if (cycle > 5450) return "snore";
      return cycle % 2250 < 1050 ? "breathe" : "rest";
    };
    const left = pose(0), right = pose(1);
    if (shield) panel(c, 261, 264, 118, 80, "#43f3ff77", 8);
    const bed = this.frame("bed" + d.bedLevel + left + right, 112, 76, p => paintBed(p, d.bedLevel, left, right));
    c.drawImage(bed, 264, 266);
    for (const [i, action] of [left, right].entries()) {
      const x = i ? 367 : 273;
      if (action === "snore") label(c, x, 276 - Math.sin(time / 300) * 3, "Zz", cream);
      if (action === "scared") label(c, x, 275, "!", gold, 16);
      if (action === "down" && d.bedHp > 0) label(c, x, 275, "+", red, 16);
    }
    const me = this.occupants.get(this.selfId ?? "")?.seat;
    if (me !== undefined) for (let i = 0; i < 4; i++) box(c, 295 + me * 42 + i, 260 + i * 2, 9 - i * 2, 2, cream);
    if (shield || this.selection?.kind === "bed") focus(c, 320, 304, 60, 40, shield ? mint : cream);
    bar(c, 320, 342, 90, d.bedHp / d.bedMaxHp);
    label(c, 260, 345, "Lv." + d.bedLevel, cream, 10);
    if (shield) label(c, 381, 345, "盾", mint);
  }

  private drawPads(c: Pen, s: PublicMatchState, time: number) {
    const sel = this.selection;
    for (const [i, { x, y, cell }] of padsFor(s.duo).entries()) {
      // 未选中的屏外地板不提交绘制，选中塔仍需投影门外射程。
      const selected = sel?.kind === "slot" && sel.x === cell.x && sel.y === cell.y;
      if (!selected && (x < this.view.left - 36 || x > this.view.left + this.view.width + 36 ||
          y < this.view.top - 36 || y > this.view.top + this.view.height + 36)) continue;
      const b = this.buildings[i];
      const key = this.fixtures[i];
      if (key) {
        const n = s.duo!.night!;
        const rank = key === "mirror" ? n.mirror : n.explore!.p10!.levels[key];
        c.drawImage(this.frame("relic-" + key + rank, 40, 40, p => paintFixture(p, key, rank)), x-20, y-20);
        if (selected) focus(c, x, y, 21, 21, gold);
        continue;
      }
      if (b) this.drawTower(c, b, x, y, time, s.duo!.team.rapidUntil > s.elapsed);
      else if (s.duo?.night) {
        c.drawImage(this.frame("floor", 40, 42, p => {
          panel(p, 0, 0, 40, 42, "#652d3252", 3);
          focus(p, 20, 21, 18, 19, "#ffe29a63");
          box(p, 14, 20, 12, 3, "#fff4cba3");
          box(p, 19, 15, 3, 13, "#fff4cba3");
        }), x - 20, y - 21);
      }
      else c.drawImage(this.frame("pad" + i, 44, 44, p => padArt(p, i + 1)), x - 22, y - 22);
      if (!selected) continue;
      focus(c, x, y, 23, 23, "#fff997");
      const kind = b?.kind ?? sel.preview;
      if (!kind) continue;
      const lv = b?.level ?? 1;
      const chase = kind !== "frost" && s.duo?.night?.mods.includes("chase");
      const reach = buildingStats(kind, lv).range;
      if (chase && reach) {
        box(c, 311, laneY(5), 18, laneY(21) - laneY(5), "#ffdb6350");
        label(c, x, y + 16, "追踪", gold, 10);
        continue;
      }
      if (!reach) continue;
      // 投影后射程圆不再是圆，直接标出进攻路径中实际能打到的那段。
      const span = (r: number, next: boolean) => {
        const distance = Math.sqrt(r ** 2 - (cell.x - DUO_LAYOUT.entry.x) ** 2);
        if (!Number.isFinite(distance)) return;
        const top = laneY(Math.max(5, cell.y - distance));
        const bottom = laneY(Math.min(DUO_LAYOUT.bed[0].y, cell.y + distance));
        const color = next ? "#fff6af" : "#80ffef";
        box(c, 311, top, 18, Math.ceil(bottom - top), next ? "#ffdb6330" : "#58ffdd63");
        box(c, 307, top, 26, 2, color);
        box(c, 307, bottom, 26, 2, color);
      };
      const next = lv < 5 && b ? buildingStats(kind, lv + 1).range : undefined;
      if (next) span(next, true);
      span(reach, false);
      label(c, x, y + 16, reach.toFixed(1) + (next ? "→" + next.toFixed(1) : "格"), mint, 10);
    }
  }

  private drawTower(c: Pen, b: Building, x: number, y: number, time: number, rapid: boolean) {
    const gun = this.feedback.guns.get(b.id)!;
    const kind = b.kind;
    const lv = b.level;
    c.drawImage(this.frame(kind + lv, 44, 44, p => paintTower(p, kind, lv)), x - 22, y - 22);
    if (kind === "turret" || kind === "laser") {
      const age = time - gun.fired;
      const elapsed = gun.repeat && age > 180 ? age - 180 : age;
      const kick = elapsed >= 0 && elapsed < 145 ? 4 * (1 - elapsed / 145) : 0;
      c.save();
      c.translate(x, y);
      c.rotate(gun.angle);
      c.drawImage(this.frame("tube" + kind + lv, 48, 48, p => paintBarrel(p, kind === "laser", lv)), -24, -24 + Math.round(kick));
      c.restore();
      if (this.state?.duo?.night?.coop?.event?.kind === "outage") label(c, x, y, "停电", gold);
      else if (rapid) c.drawImage(this.frame("rapid-frame", 48, 48, p => focus(p, 24, 24, 19, 19, "#ffb142")), x - 24, y - 24);
    }
    if (b.frozen) {
      panel(c, x - 19, y - 18, 38, 35, "#8bf2ff99", 5);
      for (const sx of [-13, -6, 9]) box(c, x + sx, y + 10, 3, 9 - sx % 5, "#d5fbff");
      label(c, x, y, b.frozen + "s", cream);
    }
  }

  private drawEnemy(c: Pen, g: GhostState, time: number, reduced: boolean) {
    const a = this.feedback.actors.get(g.id)!;
    const color = route[g.path];
    const retreat = g.mode !== "attack";
    const attack = time >= a.strike && time - a.strike < 320;
    const kind = g.summonKind ?? null;
    const size = kind === "imp" ? 28 : kind === "clone" ? 36 : 48;
    const t = reduced ? 1 : Phaser.Math.Clamp((time - a.moved) / a.duration, 0, 1);
    a.y = a.fromY + (a.toY - a.fromY) * t;
    const pose = retreat ? "retreat" : g.chargeLeft ? "charge" : attack ? "strike"
      : !reduced && time % 760 > 380 ? "float" : "idle";
    const x = a.x;
    const lift = attack ? 10 * Math.sin((time - a.strike) / 102)
      : g.chargeLeft ? -4 * (4 - g.chargeLeft) : 2 * Math.sin(time / 260 + x);
    // 主鬼顶部保留血条和预警，尤其是诡影在走廊远端提前蓄力时。
    const y = Math.max(kind ? 24 : 51, Math.round(a.y + (reduced ? 0 : lift)));
    if (Math.abs(x - this.view.left - this.halfWidth) > this.halfWidth + 40 || y > 405) return;
    const rank = Math.min(7, g.evolution);
    const art = this.frame(g.path + kind + rank + pose, 48, 48, p => paintGhost(p, g.path, rank, kind, pose));
    panel(c, x - size / 2, y + size / 2 - 5, size, 7, "#1d102c85", 3);
    if (g.chargeLeft) {
      panel(c, x - 26, y - 25, 52, 51, color + "49", 9);
      if (!reduced) for (let i = 0; i < 9; i++) {
        const r = (time / 350 + i * 0.7);
        star(c, x + Math.cos(r) * 28, y + Math.sin(r) * 23, 2, color);
      }
    }
    if (g.mode === "retreat" && t < 1) {
      c.globalAlpha = 0.24;
      c.drawImage(art, x - 24, y - 15);
      c.globalAlpha = 1;
    }
    c.drawImage(art, x - size / 2, y - size / 2, size, size);
    if (time >= a.hit && time < a.hit + 130) focus(c, x, y, size / 2, size / 2, cream);
    bar(c, x, y - size / 2 - 7, size, g.hp / g.maxHp, color);
    if (g.treasure === "gold") {
      coin(c, x, y - 2);
      star(c, x + 12, y - 10, 3, gold);
      c.drawImage(this.frame("gold-tag", 46, 16, p => label(p, 23, 8, "黄金鬼", gold, 10)), x - 23, y - 37);
    } else if (g.treasure === "chest") {
      c.save();
      c.translate(x - 9, y - 5);
      c.scale(.6,.6);
      paintChest(c);
      c.restore();
      c.drawImage(this.frame("chest-tag", 46, 16, p => label(p, 23, 8, "宝箱鬼", "#86ffdc", 10)), x - 23, y - 37);
    }
    if (kind === "clone") c.drawImage(this.frame("clone-tag"+g.path, 36, 16, p => label(p, 18, 8, "分身", color, 10)), x - 18, y - 40);
    if (!kind) {
      const title = g.chargeLeft ? "蓄力 " + g.chargeLeft + "s" : g.mode === "heal" ? "回血" :
        retreat ? "撤退" : DUO_ROUTES[g.path] + " " + g.evolution;
      label(c, x, y - 40, title, g.chargeLeft ? gold : color);
    }
  }

  private drawControls(c: Pen, now: number) {
    const left = 343 - this.halfWidth;
    const right = 297 + this.halfWidth;
    const badge = (x: number, active: boolean, draw: () => void) => {
      panel(c, x - 15, 8, 30, 30, "#130f2be0", 4);
      panel(c, x - 13, 10, 26, 26, "#403460", 3);
      draw();
      if (!active) for (let i = -8; i <= 8; i++) box(c, x + i, 22 - i, 2, 3, red);
    };
    badge(left, this.sound.active("sound"), () => {
      box(c, left - 8, 20, 5, 7, cream);
      for (let j = 0; j < 4; j++) box(c, left - 4 + j, 19 - j, 2, 9 + j * 2, cream);
      box(c, left + 4, 20, 2, 7, gold);
      box(c, left + 8, 18, 2, 11, gold);
    });
    badge(right, this.sound.active("motion"), () => {
      star(c, right + 2, 22, 7, gold);
      for (let j = 0; j < 3; j++) box(c, right - 10, 17 + 5 * j, 5 - j, 2, cream);
    });
    if (typeof navigator.vibrate === "function") badge(right - 46, this.sound.active("vibration"), () => {
      box(c, right - 51, 15, 10, 16, cream);
      box(c, right - 49, 17, 6, 10, ink);
      for (const dx of [-9, 7]) box(c, right - 46 + dx, 19, 2, 8, gold);
    });
    if (now < this.noticeUntil) label(c, 320, 19, this.notice);
  }
}
