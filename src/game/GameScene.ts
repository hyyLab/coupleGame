import Phaser from "phaser";
import { BUILD_SLOTS, CELL, DOOR_CELLS, GRID_COLS, GRID_ROWS, pathColor } from "./catalog";
import type { GameState } from "./types";

const WIDTH = GRID_COLS * CELL; // 624
const HEIGHT = GRID_ROWS * CELL; // 364
const OX = 0;
const OY = 0;

export class GameScene extends Phaser.Scene {
  private snapshot?: GameState;
  private layer?: Phaser.GameObjects.Container;
  private ghostBody?: Phaser.GameObjects.Container;
  private ghostTarget = { x: 0, y: 0 };
  private ghostMotion?: {
    from: { x: number; y: number };
    to: { x: number; y: number };
    startTime: number;
    duration: number;
  };
  private ghostFlash = 0;
  private flashTimer = 0;
  /** React 注入：点击建筑位回调 */
  public slotPick?: (x: number, y: number) => void;
  /** 当前选中建筑位（React 同步进来用于高亮） */
  public selectedSlot?: { x: number; y: number };

  constructor() {
    super("board");
  }

  create(): void {
    this.layer = this.add.container(0, 0);
    this.scale.setGameSize(WIDTH, HEIGHT);
    this.createGhostTextures();
    this.paint();
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      const cx = Math.floor((pointer.x - OX) / CELL);
      const cy = Math.floor((pointer.y - OY) / CELL);
      if (BUILD_SLOTS.some((s) => s.x === cx && s.y === cy)) this.slotPick?.(cx, cy);
    });
  }

  setState(s: GameState): void {
    if (this.snapshot && s.ghost.hp > 0 && this.snapshot.ghost.hp - s.ghost.hp > 0) {
      this.ghostFlash = 1;
      this.flashTimer = 0;
    }
    this.snapshot = s;
    if (this.sys.isActive()) this.paint();
  }

  update(time: number, delta: number): void {
    // 服务端每秒广播权威坐标；客户端在两次快照之间逐帧插值，避免一格一跳。
    const ghost = this.ghostBody;
    if (!ghost) return;
    const motion = this.ghostMotion;
    if (motion) {
      // 在相邻服务端快照之间按真实时间线性移动；快照仍是唯一权威坐标。
      const progress = Math.min(1, Math.max(0, (time - motion.startTime) / motion.duration));
      ghost.x = motion.from.x + (motion.to.x - motion.from.x) * progress;
      ghost.y = motion.from.y + (motion.to.y - motion.from.y) * progress;
      if (progress >= 1) this.ghostMotion = undefined;
    }
    if (!this.ghostMotion) {
      ghost.x = this.ghostTarget.x;
      ghost.y = this.ghostTarget.y + Math.sin(time / 160) * 2.5;
    }
    const moving = this.ghostMotion !== undefined;
    // list[0] 通常是猛鬼贴图（Image，支持 tint）；怒气 >70% 时光环 Arc 会被 sendToBack
    // 到 list[0]，而 Shape 没有 setTint/clearTint，直接调用会在游戏循环里抛错，
    // 导致 rAF 中断、画布永久停摆（无 WebGL 回退的设备必现）。
    const sprite = ghost.list[0] as Phaser.GameObjects.Image | undefined;
    if (sprite) {
      const pulse = Math.sin(time / 260) * 0.045;
      sprite.setScale(1 + pulse, 1 - pulse);
      sprite.setAngle(Math.sin(time / (moving ? 78 : 420)) * (moving ? 4 : 1.5));
      if (this.ghostFlash > 0) {
        this.flashTimer += delta;
        if (typeof sprite.setTint === "function") {
          sprite.setTint(Math.floor(this.flashTimer / 80) % 2 === 0 ? 0xff7777 : 0xffffff);
        }
      } else if (typeof sprite.clearTint === "function") {
        sprite.clearTint();
      }
    }
    this.ghostFlash = Math.max(0, this.ghostFlash - delta / 700);
  }

  /** 通过 Phaser Texture 生成像素风猛鬼贴图，不依赖外链图片或额外素材。 */
  private createGhostTextures(): void {
    const variants = [
      ["brute", 0xe05a5a],
      ["shade", 0xa86ee0],
      ["corrosive", 0x7ac74f],
      ["frost", 0x5fd4e8],
    ] as const;
    for (const [route, color] of variants) {
      const key = `ghost-${route}`;
      if (this.textures.exists(key)) continue;
      const art = this.make.graphics({ x: 0, y: 0 });
      // 暗色描边 + 像素化身体轮廓
      art.fillStyle(0x101827);
      art.fillRect(5, 2, 22, 25);
      art.fillRect(2, 8, 28, 17);
      art.fillRect(5, 24, 6, 6);
      art.fillRect(13, 24, 6, 7);
      art.fillRect(22, 24, 5, 6);
      art.fillStyle(color);
      art.fillRect(7, 3, 18, 21);
      art.fillRect(4, 9, 24, 13);
      art.fillRect(7, 23, 4, 5);
      art.fillRect(14, 23, 4, 6);
      art.fillRect(22, 23, 3, 5);
      // 眼睛与高光
      art.fillStyle(0xffffff);
      art.fillRect(9, 9, 5, 6);
      art.fillRect(19, 9, 5, 6);
      art.fillStyle(0x101827);
      art.fillRect(11, 11, 2, 3);
      art.fillRect(20, 11, 2, 3);
      art.fillStyle(0xffffff, 0.65);
      art.fillRect(8, 5, 5, 2);
      art.generateTexture(key, 32, 32);
      art.destroy();
    }
  }

  private cellCenter(x: number, y: number): { px: number; py: number } {
    return { px: OX + (x + 0.5) * CELL, py: OY + (y + 0.5) * CELL };
  }

  private paint(): void {
    if (!this.layer) return;
    // 保留上一帧猛鬼的屏幕坐标。之前每次状态广播都会销毁并重建鬼，
    // 导致插值起点丢失，视觉上像瞬移；现在新快照从旧位置平滑追到新位置。
    const previousGhostPosition = this.ghostBody
      ? { x: this.ghostBody.x, y: this.ghostBody.y }
      : undefined;
    this.tweens.killAll();
    this.layer.removeAll(true);
    this.ghostBody = undefined;
    this.ghostMotion = undefined;
    const g = this.add.graphics();
    const s = this.snapshot;

    // 地板与外墙
    g.fillStyle(0x18253a);
    g.fillRect(0, 0, WIDTH, HEIGHT);
    g.fillStyle(0x1f3050);
    for (let x = 1; x < GRID_COLS - 1; x++) {
      for (let y = 1; y < GRID_ROWS - 1; y++) {
        g.fillStyle((x + y) % 2 === 0 ? 0x22344e : 0x1f3050);
        g.fillRect(OX + x * CELL + 2, OY + y * CELL + 2, CELL - 4, CELL - 4);
        g.fillStyle(0x2a405b, 0.42);
        g.fillRect(OX + x * CELL + 5, OY + y * CELL + 5, CELL - 10, 2);
      }
    }
    g.lineStyle(1, 0x273c5e, 1);
    for (let x = 1; x < GRID_COLS; x++) g.lineBetween(OX + x * CELL, OY + CELL, OX + x * CELL, OY + HEIGHT - CELL);
    for (let y = 1; y < GRID_ROWS; y++) g.lineBetween(OX + CELL, OY + y * CELL, OX + WIDTH - CELL, OY + y * CELL);
    g.fillStyle(0x0e1626);
    g.fillRect(0, 0, WIDTH, CELL);
    g.fillRect(0, HEIGHT - CELL, WIDTH, CELL);
    g.fillRect(0, CELL, CELL, HEIGHT - 2 * CELL);
    g.fillRect(WIDTH - CELL, CELL, CELL, HEIGHT - 2 * CELL);
    // 墙面窗户与壁灯，让地图更像一间宿舍而不是纯网格。
    for (const wx of [CELL + 7, WIDTH - 2 * CELL + 7]) {
      g.fillStyle(0x354d68);
      g.fillRoundedRect(wx, 13, 38, 25, 4);
      g.fillStyle(0x6bb7d0);
      g.fillRect(wx + 4, 17, 30, 17);
      g.lineStyle(2, 0x24364e, 1);
      g.lineBetween(wx + 19, 17, wx + 19, 34);
      g.lineBetween(wx + 4, 25, wx + 34, 25);
    }
    for (const lx of [CELL * 3 + 8, CELL * 8 + 8]) {
      g.fillStyle(0xffd36a, 0.16);
      g.fillCircle(lx + 10, 25, 16);
      g.fillStyle(0xffd36a);
      g.fillCircle(lx + 10, 25, 4);
    }
    g.lineStyle(2, 0x334c68, 0.9);
    g.strokeRect(CELL + 2, CELL + 2, WIDTH - CELL * 2 - 4, HEIGHT - CELL * 2 - 4);
    this.layer.add(g);

    // 房门
    const doorRatio = s ? s.doorHp / s.doorMaxHp : 1;
    for (const d of DOOR_CELLS) {
      g.fillStyle(doorRatio > 0.5 ? 0x4f8f5f : 0xa04545);
      g.fillRect(OX + d.x * CELL + 6, OY + d.y * CELL + 10, CELL - 12, CELL - 18);
      g.fillStyle(0x0b1220);
      g.fillRect(OX + d.x * CELL + 10, OY + d.y * CELL + 14, CELL - 20, CELL - 26);
    }
    g.fillStyle(0x000000, 0.55);
    g.fillRect(OX + 5 * CELL + 2, OY + 2, 2 * CELL - 4, 6);
    g.fillStyle(doorRatio > 0.5 ? 0x66d68b : 0xe66b75);
    g.fillRect(OX + 5 * CELL + 2, OY + 2, (2 * CELL - 4) * doorRatio, 6);

    // 双人床：统一床架、双枕头、被褥与床头板。
    const bedX = OX + 5 * CELL + 3;
    const bedY = OY + 3 * CELL + 3;
    const bedW = CELL * 2 - 6;
    g.fillStyle(0x0c1421, 0.6);
    g.fillRoundedRect(bedX - 2, bedY + 3, bedW + 4, CELL - 2, 8);
    g.fillStyle(0x68433f);
    g.fillRoundedRect(bedX, bedY, bedW, CELL - 6, 7);
    g.fillStyle(0xd7b8a0);
    g.fillRoundedRect(bedX + 5, bedY + 5, bedW - 10, CELL - 16, 5);
    g.fillStyle(0x7c9ab8);
    g.fillRoundedRect(bedX + 8, bedY + 20, bedW - 16, 19, 4);
    g.fillStyle(0x9fb4cb);
    g.fillRoundedRect(bedX + 10, bedY + 8, 22, 12, 4);
    g.fillRoundedRect(bedX + bedW - 32, bedY + 8, 22, 12, 4);
    g.fillStyle(0x526d8b);
    g.fillRect(bedX + bedW / 2 - 1, bedY + 21, 2, 17);
    const bedPips = s?.bedLevel ?? 1;
    for (let i = 0; i < bedPips; i++) {
      g.fillStyle(0xffd36a);
      g.fillCircle(OX + 5.5 * CELL - 14 + i * 10, OY + 3.5 * CELL + 18, 3);
    }
    if (s) {
      const bedRatio = Math.max(0, s.bedHp / s.bedMaxHp);
      g.fillStyle(0x000000, 0.55);
      g.fillRect(OX + 5 * CELL + 2, OY + 4 * CELL - 8, 2 * CELL - 4, 5);
      g.fillStyle(0x7ac74f);
      g.fillRect(OX + 5 * CELL + 2, OY + 4 * CELL - 8, (2 * CELL - 4) * bedRatio, 5);
    }

    // 建筑位标记
    for (const sl of BUILD_SLOTS) {
      const c = this.cellCenter(sl.x, sl.y);
      const occupied = s?.buildings.some((b) => b.x === sl.x && b.y === sl.y);
      if (!occupied) {
        g.lineStyle(1, 0x3a506b, 0.8);
        g.strokeCircle(c.px, c.py, 10);
      }
      if (this.selectedSlot && this.selectedSlot.x === sl.x && this.selectedSlot.y === sl.y) {
        g.lineStyle(2, 0xffd36a, 1);
        g.strokeRect(OX + sl.x * CELL + 3, OY + sl.y * CELL + 3, CELL - 6, CELL - 6);
      }
    }

    // 建筑
    if (s) {
      for (const b of s.buildings) {
        const c = this.cellCenter(b.x, b.y);
        this.paintBuilding(
          g,
          b,
          c.px,
          c.py,
          s.ghost.hp > 0 ? this.cellCenter(s.ghost.x, s.ghost.y) : undefined,
        );
        if (b.kind === "wall" && b.hp < b.maxHp) {
          const r = Math.max(0, b.hp / b.maxHp);
          g.fillStyle(0x000000, 0.5);
          g.fillRect(c.px - 16, c.py - 20, 32, 4);
          g.fillStyle(0xe66b75);
          g.fillRect(c.px - 16, c.py - 20, 32 * r, 4);
        }
      }
    }

    // 炮塔射击光线（受击瞬间）
    if (s && s.ghost.hp > 0 && this.ghostFlash > 0.55) {
      const shooter = s.buildings
        .filter((b) => b.kind === "turret")
        .sort(
          (a, b) =>
            Math.hypot(a.x - s.ghost.x, a.y - s.ghost.y) - Math.hypot(b.x - s.ghost.x, b.y - s.ghost.y),
        )[0];
      if (shooter) {
        const c = this.cellCenter(shooter.x, shooter.y);
        const beam = this.add.line(
          0,
          0,
          c.px,
          c.py,
          OX + (s.ghost.x + 0.5) * CELL,
          OY + (s.ghost.y + 0.5) * CELL,
          0x64c5ff,
          0.8,
        );
        beam.setLineWidth(2, 2);
        this.tweens.add({ targets: beam, alpha: 0, duration: 320, onComplete: () => beam.destroy() });
        this.layer.add(beam);
      }
    }

    // 猛鬼
    if (s && s.status === "playing" && s.ghost.hp > 0) {
      this.paintGhost(s, previousGhostPosition);
    }

    // 波次文字
    if (s) {
      const label =
        s.status === "playing"
          ? s.ghost.hp > 0
            ? `第 ${s.wave} 波`
            : `下一波 ${s.interLeft}s`
          : s.status === "lobby"
            ? "等待开局"
            : s.status === "won"
              ? "守夜成功"
              : "守夜失败";
      const txt = this.add.text(OX + 10, OY + HEIGHT - CELL + 12, label, {
        fontSize: "13px",
        color: "#9fb1c6",
      });
      this.layer.add(txt);
    }
  }

  private paintBuilding(
    g: Phaser.GameObjects.Graphics,
    b: { kind: string; hp: number; maxHp: number; level: number },
    px: number,
    py: number,
    target?: { px: number; py: number },
  ): void {
    switch (b.kind) {
      case "turret": {
        g.fillStyle(0x2c4a6e);
        g.fillCircle(px, py, 16);
        g.fillStyle(0x64c5ff);
        g.fillCircle(px, py, 10);
        const angle = target ? Math.atan2(target.py - py, target.px - px) : -Math.PI / 2;
        g.lineStyle(5, 0x9fdcff, 1);
        g.lineBetween(
          px + Math.cos(angle) * 2,
          py + Math.sin(angle) * 2,
          px + Math.cos(angle) * 21,
          py + Math.sin(angle) * 21,
        );
        break;
      }
      case "frost": {
        g.fillStyle(0x23404f);
        g.fillCircle(px, py, 15);
        g.lineStyle(3, 0x8cecff, 1);
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i;
          g.lineBetween(px, py, px + Math.cos(a) * 12, py + Math.sin(a) * 12);
        }
        g.fillStyle(0xd9f7ff);
        g.fillCircle(px, py, 4);
        break;
      }
      case "repair": {
        g.fillStyle(0x1d4635);
        g.fillRoundedRect(px - 15, py - 15, 30, 30, 6);
        g.fillStyle(0x70d69a);
        g.fillRect(px - 4, py - 10, 8, 20);
        g.fillRect(px - 10, py - 4, 20, 8);
        break;
      }
      case "generator": {
        g.fillStyle(0x4a3f1d);
        g.fillRoundedRect(px - 15, py - 15, 30, 30, 6);
        g.fillStyle(0xffd36a);
        g.fillCircle(px, py - 4, 7);
        g.fillStyle(0xb98a2f);
        g.fillCircle(px, py + 8, 5);
        break;
      }
      case "wall": {
        g.fillStyle(0x3d3654);
        g.fillRoundedRect(px - 17, py - 17, 34, 34, 4);
        g.fillStyle(0xb7a0ff);
        for (let r = 0; r < 3; r++) {
          g.fillRect(px - 15, py - 13 + r * 10, 30, 7);
        }
        g.fillStyle(0x3d3654);
        g.fillRect(px - 2, py - 13, 4, 7);
        g.fillRect(px + 6, py - 3, 4, 7);
        g.fillRect(px - 10, py - 3, 4, 7);
        g.fillRect(px - 2, py + 7, 4, 7);
        break;
      }
      default:
        break;
    }
    // 金色等级刻度：升级后在建筑底部显示成长等级。
    for (let i = 0; i < Math.min(5, b.level); i++) {
      g.fillStyle(i < 3 ? 0xffd36a : 0xffefad);
      g.fillRect(px - 11 + i * 5, py + 19, 3, 3);
    }
  }

  private paintGhost(
    s: GameState,
    previousPosition?: { x: number; y: number },
  ): void {
    if (!this.layer) return;
    const ghost = s.ghost;
    const color = pathColor[ghost.path];
    const target = this.cellCenter(ghost.x, ghost.y);
    this.ghostTarget = { x: target.px, y: target.py };
    const start = previousPosition ?? { x: target.px, y: target.py };
    if (previousPosition && Math.hypot(target.px - start.x, target.py - start.y) > 1.5) {
      this.ghostMotion = {
        from: { x: start.x, y: start.y },
        to: { x: target.px, y: target.py },
        startTime: this.time.now,
        duration: 960,
      };
    }

    // 四种进化路线使用不同颜色的像素风贴图。
    const body = this.add.container(start.x, start.y);
    const sprite = this.add.image(0, 0, `ghost-${ghost.path}`).setDisplaySize(42, 42);
    body.add(sprite);
    if (ghost.rage > 70) {
      const aura = this.add.circle(0, 0, 25, color, 0.22);
      body.add(aura);
      body.sendToBack(aura);
      this.tweens.add({
        targets: aura,
        scale: { from: 1, to: 1.28 },
        alpha: { from: 0.25, to: 0.05 },
        yoyo: true,
        repeat: -1,
        duration: 420,
      });
    }
    if (ghost.stun > 0) {
      const ice = this.add.circle(0, -2, 24, 0x8cecff, 0.32);
      body.add(ice);
      body.sendToBack(ice);
    }
    this.ghostBody = body;
    this.layer.add(body);

    const hp = this.add.graphics();
    const ratio = Math.max(0, ghost.hp / ghost.maxHp);
    hp.fillStyle(0x000000, 0.65);
    hp.fillRoundedRect(-25, -31, 50, 7, 3);
    hp.fillStyle(color);
    hp.fillRoundedRect(-25, -31, 50 * ratio, 7, 3);
    body.add(hp);
    const label = this.add.text(-22, -48, `${Math.ceil(ghost.hp)} HP`, {
      fontSize: "10px",
      color: "#e8eef8",
      fontStyle: "bold",
    });
    body.add(label);
  }
}
