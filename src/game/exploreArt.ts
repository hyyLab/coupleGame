import { box, panel, gold, cream, ink, star } from "./defenseArt";
import { cell, COLS, FINDS, HOME, LOCKERS, MAP, walkable } from "./explore";
import { paintGhost } from "./ghostArt";
import { walker, type Frame } from "./hallArt";
import { paintChest } from "./nightArt";
import { label } from "./sceneFeedback";
import type { DuoSeat, ExploreState } from "./types";

type Pen = CanvasRenderingContext2D;
const px = (i: number) => 120 + i % COLS * 40;
const py = (i: number) => 60 + Math.floor(i / COLS) * 40;
const mint = "#8cffe1";
const coral = "#ff9d93";
const seats = [0, 1] as const;
const themes = [
  ["#36555e", "#427079", "#a2f3da"],
  ["#633d60", "#764766", "#ffc3d6"],
  ["#65413b", "#815044", "#ffcc85"],
  ["#344a6b", "#415b7c", "#94dfff"],
];

export function exploreHit(x: number, y: number) {
  const col = Math.floor((x - 100) / 40), row = Math.floor((y - 40) / 40);
  return col >= 0 && col < COLS && walkable(cell(col, row)) ? { x: col, y: row } : null;
}

// 教室的粉笔板、条纹店篷、宿舍的窗灯和医务室十字。只在换景时绘制。
function sign(c: Pen, i: number) {
  const x = i % 2 ? 460 : 180, y = i < 2 ? 24 : 336;
  const [dark, mid, light] = themes[i];
  panel(c, x - 80, y - 13, 160, 26, ink, 5);
  panel(c, x - 78, y - 11, 156, 22, dark, 4);
  for (const side of [-1,1]) {
    const cx = x + side * 60;
    if (i === 0) {
      box(c, cx - 12, y - 8, 24, 16, "#dc9958");
      box(c, cx - 10, y - 6, 20, 12, "#183941");
      box(c, cx - 7, y - 3, 10, 2, cream);
      box(c, cx - 4, y + 1, 11, 2, mint);
    } else if (i === 1) {
      for (let j = -2; j <= 2; j++) panel(c, cx + 5 * j - 2, y - 7, 5, 12 + (j % 2 ? 0 : 3), j % 2 ? cream : "#f46c94", 1);
    } else if (i === 2) {
      box(c, cx - 10, y - 8, 20, 16, mid);
      for (const dx of [-7,1]) box(c, cx + dx, y - 6, 6, 11, gold);
    } else {
      box(c, cx - 8, y - 3, 16, 6, cream);
      box(c, cx - 3, y - 8, 6, 16, cream);
    }
  }
  label(c, x, y, FINDS[i].name, light, 15);
}

export function paintExplore(c: Pen) {
  box(c, 0, 0, 640, 360, "#15132b");
  for (let y = 0; y < MAP.length; y++) for (let x = 0; x < COLS; x++) {
    const i = cell(x,y), cx = px(i), cy = py(i);
    if (!walkable(i)) {
      for (let row = -2; row < 2; row++) {
        panel(c, cx - 19, cy + row * 10, 38, 9, row % 2 ? "#282446" : "#312b50");
        box(c, cx + (row % 2 ? 7 : -8), cy + row * 10, 2, 9, ink);
      }
      panel(c, cx - 19, cy + 13, 38, 5, "#514474");
      if (x === 4 || x === 6) {
        panel(c, cx - 6, cy - 14, 12, 22, ink);
        panel(c, cx - 4, cy - 12, 8, 15, gold);
        box(c, cx - 2, cy - 10, 4, 9, cream);
        const light = c.createRadialGradient(cx, cy - 6, 2, cx, cy - 6, 32);
        light.addColorStop(0, "#ffb95c54");
        light.addColorStop(1, "#ffb95c00");
        c.fillStyle = light;
        c.fillRect(cx - 32, cy - 38, 64, 64);
      }
      continue;
    }
    const room = x < 4 || x > 6 ? (y <= 1 ? 0 : y >= 5 ? 2 : -1) : -1;
    const colors = room < 0 ? ["#443457", "#503e68", "#9476b0"] : themes[room + Number(x > 6)];
    panel(c, cx - 19, cy - 19, 39, 39, colors[(x + y) % 2], 2);
    box(c, cx - 16, cy - 18, 32, 1, colors[2] + "66");
    box(c, cx - 14, cy + 16, 28, 2, "#1b163239");
    star(c, cx, cy, 2, colors[2] + "55");
    if (y === 3) for (const dy of [-16,15]) box(c, cx - 18, cy + dy, 36, 2, "#c58e85");
  }
  FINDS.forEach((_,i) => sign(c,i));
  for (const i of LOCKERS) {
    const x = px(i), y = py(i);
    panel(c, x - 16, y - 19, 32, 38, ink, 3);
    for (const dx of [-13,1]) {
      box(c, x + dx, y - 16, 12, 31, "#4e9b95");
      box(c, x + dx, y - 16, 11, 2, mint);
      for (const dy of [-11,-8]) box(c, x + dx + 2, y + dy, 8, 2, ink);
    }
    label(c, x, y + 6, "柜", cream, 14);
  }
  panel(c, 296, 281, 48, 40, ink, 4);
  panel(c, 300, 285, 40, 35, "#ed9d58", 3);
  box(c, 305, 288, 30, 31, "#ffdf87");
  label(c, 320, 336, "回宿舍", gold, 15);
  label(c, 320, 24, "走 廊", cream, 14);
}

class Motion {
  x: number;
  y: number;
  private fromX: number;
  private fromY: number;
  private at = -Infinity;
  constructor(private to: number) {
    this.x = this.fromX = px(to);
    this.y = this.fromY = py(to);
  }
  aim(to: number, now: number) {
    if (to === this.to) return;
    this.fromX = this.x;
    this.fromY = this.y;
    this.to = to;
    this.at = now;
  }
  interpolate(now: number, reduced: boolean) {
    const t = reduced ? 1 : Math.min(1, Math.max(0, (now - this.at) / 180));
    this.x = Math.round(this.fromX + (px(this.to) - this.fromX) * t);
    this.y = Math.round(this.fromY + (py(this.to) - this.fromY) * t);
  }
}

export class ExploreActors {
  private players: (Motion | undefined)[] = [];
  private ghost?: Motion;
  sync(e: ExploreState, now: number) {
    this.ghost ??= new Motion(e.patrol);
    this.ghost.aim(e.patrol, now);
    for (const i of seats) {
      const r = e.out[i];
      if (!r) this.players[i] = undefined;
      else (this.players[i] ??= new Motion(r.cell)).aim(r.cell, now);
    }
  }

  draw(c: Pen, e: ExploreState, self: DuoSeat, elapsed: number, now: number, reduced: boolean, frame: Frame) {
    const bob = reduced ? 0 : Math.round(Math.sin(now / 240) * 2);
    for (let i = 0; i < FINDS.length; i++) {
      if (e.taken & (1 << i)) continue;
      const x = px(FINDS[i].at), y = py(FINDS[i].at);
      c.drawImage(frame("chest", 36, 30, paintChest), x - 18, y - 16 + bob);
      star(c, x + 14, y - 14 + bob, 4, cream);
    }
    const target = e.out[self]?.target;
    if (target !== undefined) {
      c.strokeStyle = gold;
      c.lineWidth = 3;
      c.strokeRect(px(target) - 18, py(target) - 18, 36, 36);
    }
    const ghost = this.ghost!;
    ghost.interpolate(now, reduced);
    const stun = e.stunnedUntil > elapsed, chase = e.chase !== undefined;
    const pose = stun ? "retreat" : chase ? "charge" : bob > 0 ? "float" : "idle";
    const color = stun ? "#826abe" : chase ? "#ff5369" : "#db85ff";
    panel(c, ghost.x - 20, ghost.y - 20, 40, 40, color + "66", 8);
    c.drawImage(frame("patrol" + pose, 48, 48, p => paintGhost(p, "shade", 2, null, pose)),
      ghost.x - 20, ghost.y - 21 + bob, 40, 40);
    label(c, ghost.x, ghost.y - 20, stun ? "晕 " + (e.stunnedUntil - elapsed) : chase ? "追！" : "巡逻", color, 13);
    const sprite = (seat: DuoSeat, step: number) => frame("runner" + seat + step, 46, 46, p => walker(p, seat, step));
    for (const i of seats) {
      const r = e.out[i], other = e.out[i ? 0 : 1];
      if (!r || other?.carry) continue;
      const a = this.players[i]!;
      a.interpolate(now, reduced);
      const x = a.x + (other?.cell === r.cell && !r.carry ? (i ? 8 : -8) : 0), y = a.y;
      const color = i ? mint : coral;
      if (r.hidden) {
        label(c, x, y - 10, "躲", color, 14);
        continue;
      }
      const down = !!r.downUntil;
      const step = !reduced && r.target !== undefined ? (now % 240 < 120 ? 2 : -2) : 0;
      if (r.carry) c.drawImage(sprite(i ? 0 : 1, 0), x - 5, y - 29, 28, 28);
      if (r.carry?.burst) for (const dy of [-9,0,9]) box(c, x - 28, y + dy, 11, 2, gold);
      panel(c, x - 15, y + 8, 30, 6, "#1b122e99");
      c.drawImage(sprite(i, step), x - 16, y - (down ? 6 : 19), 32, down ? 20 : 32);
      if (!down && r.bag.length) panel(c, x - 15, y, 9, 10, gold);
      label(c, x, y + 17, (i === self ? "我" : "搭档") + (down ? " ✚" : r.carry ? "·背" : ""), down ? "#ff7379" : color, 12);
    }
    if (e.out[self]?.cell !== HOME) label(c, 320, 302, "家", cream, 15);
  }
}
