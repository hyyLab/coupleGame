import Phaser from "phaser";
import { BED_CELLS, BUILD_SLOTS, CELL, DOOR_CELLS, GRID_COLS, GRID_ROWS, pathColor } from "./catalog";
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
    // 猛鬼平滑移动 + 呼吸/受击闪烁
    const g = this.ghostBody;
    if (!g) return;
    const near = Math.hypot(this.ghostTarget.x - g.x, this.ghostTarget.y - g.y) < 2;
    if (near) {
      g.x = this.ghostTarget.x;
      g.y = this.ghostTarget.y + Math.sin(time / 160) * 2.5;
    } else {
      g.x += (this.ghostTarget.x - g.x) * Math.min(1, delta / 220);
      g.y += (this.ghostTarget.y - g.y) * Math.min(1, delta / 220);
    }
    const body = g.list[0] as Phaser.GameObjects.Arc | undefined;
    if (body) body.setScale(1 + Math.sin(time / 260) * 0.06, 1 - Math.sin(time / 260) * 0.06);
    if (this.ghostFlash > 0) {
      this.flashTimer += delta;
      const pupilL = g.list[3] as Phaser.GameObjects.Arc | undefined;
      const pupilR = g.list[4] as Phaser.GameObjects.Arc | undefined;
      const blink = Math.floor(this.flashTimer / 90) % 2 === 0;
      pupilL?.setFillStyle(blink ? 0xff4d4d : 0x101827);
      pupilR?.setFillStyle(blink ? 0xff4d4d : 0x101827);
      this.ghostFlash = Math.max(0, this.ghostFlash - delta / 700);
    }
  }

  private cellCenter(x: number, y: number): { px: number; py: number } {
    return { px: OX + (x + 0.5) * CELL, py: OY + (y + 0.5) * CELL };
  }

  private paint(): void {
    if (!this.layer) return;
    this.tweens.killAll();
    this.layer.removeAll(true);
    this.ghostBody = undefined;
    const g = this.add.graphics();
    const s = this.snapshot;

    // 地板与外墙
    g.fillStyle(0x18253a);
    g.fillRect(0, 0, WIDTH, HEIGHT);
    g.fillStyle(0x1f3050);
    for (let x = 1; x < GRID_COLS - 1; x++) {
      for (let y = 1; y < GRID_ROWS - 1; y++) {
        g.fillRect(OX + x * CELL + 2, OY + y * CELL + 2, CELL - 4, CELL - 4);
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

    // 床
    for (const b of BED_CELLS) {
      g.fillStyle(0x8c5a55);
      g.fillRoundedRect(OX + b.x * CELL + 3, OY + b.y * CELL + 3, CELL - 6, CELL - 6, 6);
      g.fillStyle(0xd7b8a0);
      g.fillRoundedRect(OX + b.x * CELL + 6, OY + b.y * CELL + 6, CELL - 12, CELL - 12, 4);
    }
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
        this.paintBuilding(g, b, c.px, c.py);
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
      this.paintGhost(s);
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

  private paintBuilding(g: Phaser.GameObjects.Graphics, b: { kind: string; hp: number; maxHp: number; level: number }, px: number, py: number): void {
    switch (b.kind) {
      case "turret": {
        g.fillStyle(0x2c4a6e);
        g.fillCircle(px, py, 16);
        g.fillStyle(0x64c5ff);
        g.fillCircle(px, py, 10);
        g.fillStyle(0x9fdcff);
        g.fillRect(px - 3, py - 18, 6, 10);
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
  }

  private paintGhost(s: GameState): void {
    if (!this.layer) return;
    const ghost = s.ghost;
    const color = pathColor[ghost.path];
    const c = this.cellCenter(ghost.x, ghost.y);
    this.ghostTarget = { x: c.px, y: c.py };

    const body = this.add.container(c.px, c.py);
    const circle = this.add.circle(0, 0, 17, color);
    const eyeL = this.add.circle(-6, -4, 3.2, 0xffffff);
    const eyeR = this.add.circle(6, -4, 3.2, 0xffffff);
    const pupilL = this.add.circle(-6, -4, 1.5, 0x101827);
    const pupilR = this.add.circle(6, -4, 1.5, 0x101827);
    const skirt = this.add.graphics();
    skirt.fillStyle(color);
    skirt.fillTriangle(-14, 10, -7, 18, 0, 10);
    skirt.fillTriangle(-7, 10, 0, 18, 7, 10);
    skirt.fillTriangle(0, 10, 7, 18, 14, 10);
    body.add([circle, eyeL, eyeR, pupilL, pupilR, skirt]);
    if (ghost.rage > 70) {
      const aura = this.add.circle(0, 0, 24, color, 0.25);
      body.add(aura);
      body.sendToBack(aura);
      this.tweens.add({ targets: aura, scale: { from: 1, to: 1.25 }, alpha: { from: 0.25, to: 0.05 }, yoyo: true, repeat: -1, duration: 420 });
    }
    if (ghost.stun > 0) {
      const ice = this.add.circle(0, -2, 22, 0x8cecff, 0.35);
      body.add(ice);
      body.sendToBack(ice);
    }
    this.ghostBody = body;
    this.layer.add(body);

    const hp = this.add.graphics();
    const ratio = Math.max(0, ghost.hp / ghost.maxHp);
    hp.fillStyle(0x000000, 0.55);
    hp.fillRect(c.px - 24, c.py - 30, 48, 6);
    hp.fillStyle(0xe05a5a);
    hp.fillRect(c.px - 24, c.py - 30, 48 * ratio, 6);
    this.layer.add(hp);
    const label = this.add.text(c.px - 22, c.py - 46, `${Math.ceil(ghost.hp)}/${ghost.maxHp}`, {
      fontSize: "10px",
      color: "#e8eef8",
    });
    this.layer.add(label);
  }
}
