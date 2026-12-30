import { HALL_GATES, HALL_ITEMS, ROOMS, hallCell } from "./duo";
import { box, panel, gold, cream, ink, star, paintBarrel, paintTower } from "./defenseArt";
import { paintChest } from "./nightArt";
import { label } from "./sceneFeedback";
import type { HallItem, NightRoom, PublicMatchState } from "./types";

type Pen = CanvasRenderingContext2D;
const gates = Object.keys(HALL_GATES) as NightRoom[];
const px = (x: number) => 320 + (x - 32) * 32;
const py = (y: number) => 96 + (y - 8) * 35;
const colors = ["#ff958e", "#79efd4"];

export function hallHit(s: PublicMatchState, x: number, y: number) {
  if (s.duo!.night!.room) return null;
  for (const key of gates) {
    const gate = HALL_GATES[key];
    if (Math.abs(x - px(gate.x)) <= 52 && y >= 18 && y <= 114) return gate;
  }
  const item = s.groundLoot.find(l => !l.claimedBy && Math.abs(px(l.x) - x) <= 28 && Math.abs(py(l.y) - y) <= 30);
  if (item) return { x: item.x, y: item.y };
  const gx = Math.round((x - 320) / 32 + 32), gy = Math.round((y - 96) / 35 + 8);
  return hallCell(gx, gy) ? { x: gx, y: gy } : null;
}

// 拱窗间两扇门和星纹跑毯。仅开局预绘一次，行走时只绘人物、道具和目的地。
export function paintHall(c: Pen, blind = false) {
  box(c, 0, 0, 640, 360, "#1a152c");
  for (let y = 0; y < 360; y += 18) for (let x = -18; x < 640; x += 36) {
    panel(c, x + y % 36, y, 35, 17, y < 94 ? "#392e54" : "#302747");
    box(c, x + y % 36 + 2, y, 31, 1, "#54426f");
  }
  for (const x of [87, 553]) {
    panel(c, x - 44, 24, 88, 100, ink, 12);
    panel(c, x - 39, 29, 78, 89, "#65549a", 10);
    panel(c, x - 25, 39, 28, 28, "#fff2c9", 7);
    panel(c, x - 17, 35, 24, 24, "#65549a", 6);
    for (let i = 0; i < 10; i++) {
      const height = 12 + i * 31 % 28;
      box(c, x - 39 + i * 8, 118 - height, 8, height, "#352d63");
      box(c, x - 37 + i * 8, 123 - height, 3, 4, "#ffd982");
    }
    box(c, x, 29, 4, 89, ink);
    box(c, x - 39, 72, 78, 4, ink);
    for (let i = 0; i < 14; i++) star(c, x - 52 + i * 23 % 100, 156 + i * 53 % 159, 2, "#917ab7");
  }
  panel(c, 169, 91, 302, 269, "#201635", 8);
  panel(c, 173, 95, 294, 265, "#a66870", 6);
  box(c, 176, 98, 288, 262, "#563153");
  for (let i = 0; i < 9; i++) for (let j = 0; j < 8; j++) {
    const x = 178 + i * 32, y = 100 + j * 35;
    panel(c, x, y, 29, 32, (i + j) % 2 ? "#653955" : "#6e3e60", 3);
    star(c, x + 14, y + 16, 2, "#955169");
  }
  for (const x of [182, 456]) {
    box(c, x, 96, 2, 264, "#f5ac70");
    for (let y = 122; y < 360; y += 36) star(c, x, y, 3, gold);
  }
  for (const key of gates) {
    const x = px(HALL_GATES[key].x), warm = !blind && key === "nook";
    panel(c, x - 54, 13, 108, 90, ink, 8);
    panel(c, x - 50, 17, 100, 82, warm ? "#a15342" : "#625298", 6);
    panel(c, x - 45, 21, 90, 74, warm ? "#713447" : "#403161", 5);
    panel(c, x - 30, 41, 60, 56, ink, 5);
    const light = c.createLinearGradient(0, 46, 0, 97);
    light.addColorStop(0, warm ? "#c7674c" : "#8873d4");
    light.addColorStop(1, warm ? "#ffe39d" : "#abf6ff");
    c.fillStyle = light;
    c.fillRect(x - 26, 46, 52, 50);
    for (const dx of [-39, 35]) {
      box(c, x + dx, 50, 5, 20, gold);
      box(c, x + dx, 54, 5, 9, cream);
    }
    for (let j = 0; j < 3; j++) box(c, x - 31 - j * 4, 95 + j * 5, 62 + j * 8, 4, warm ? "#eea55a" : "#9aadf9");
    if (blind) {
      label(c, x, 31, key === "nook" ? "神秘门 Ⅰ" : "神秘门 Ⅱ", cream, 13);
      panel(c, x - 14, 53, 28, 32, "#392b56", 5);
      label(c, x, 69, "?", gold, 24);
      continue;
    }
    label(c, x, 31, ROOMS[key].name, cream, 14);
    for (const dx of [-1, 1]) for (let i = 0; i < 8; i++) box(c, x + dx * i, 60 + i, 3, 4, cream);
  }
  for (const x of [164, 320, 476]) {
    panel(c, x - 7, 34, 14, 26, ink);
    panel(c, x - 5, 36, 10, 22, "#fd995a");
    box(c, x - 3, 39, 6, 14, cream);
    const glow = c.createRadialGradient(x, 48, 2, x, 48, 40);
    glow.addColorStop(0, "#fda75b88");
    glow.addColorStop(1, "#fda75b00");
    c.fillStyle = glow;
    c.fillRect(x - 40, 8, 80, 80);
  }
}

function gear(c: Pen, kind: HallItem) {
  if (kind !== "ice") {
    paintTower(c, kind, 1);
    if (kind === "turret") {
      c.translate(22, 22);
      c.rotate(0.55);
      c.translate(-24, -24);
      paintBarrel(c, false, 1);
    }
    return;
  }
  panel(c, 17, 23, 10, 19, ink);
  box(c, 19, 26, 6, 14, "#f6be77");
  panel(c, 9, 2, 26, 31, ink, 6);
  panel(c, 11, 4, 22, 27, "#fd75a3", 5);
  panel(c, 13, 5, 18, 12, "#ffe9cc", 4);
  box(c, 15, 16, 4, 8, "#ffe9cc");
  box(c, 22, 10, 5, 3, "#f45c78");
  box(c, 24, 20, 5, 4, "#ffcc94");
}

// 睡帽、交替的脚步、胸前装备和压住装备的两只手合成一张小帧。
export function walker(c: Pen, seat: number, step: number, item?: HTMLCanvasElement) {
  const color = colors[seat];
  for (const j of [-1, 1]) {
    const x = 19 + j * 7;
    panel(c, x, 33 + j * step, 9, 9, ink);
    box(c, x + 2, 36 + j * step, 5, 4, color);
    panel(c, 19 + j * 11, 2, 9, 15, ink);
    box(c, 21 + j * 11, 4, 5, 9, color);
  }
  panel(c, 9, 18, 28, 21, ink, 4);
  panel(c, 11, 20, 24, 16, color, 4);
  panel(c, 5, 6, 36, 22, ink, 5);
  panel(c, 7, 8, 32, 17, color, 4);
  panel(c, 10, 13, 26, 13, "#ffe0ac", 4);
  for (const x of [16, 27]) {
    box(c, x, 16, 3, 5, ink);
    box(c, x === 16 ? 12 : 30, 21, 4, 2, "#ff8a85");
  }
  if (item) c.drawImage(item, 9, 17, 28, 26);
  for (const j of [-1, 1]) {
    const x = 19 + j * (item ? 10 : 14);
    panel(c, x, 26, 8, 9, ink);
    box(c, x + 1, 28, 6, 5, "#ffdaab");
  }
}

export type Frame = (key: string, w: number, h: number, draw: (c: Pen) => void) => HTMLCanvasElement;
type Walker = { x: number; y: number; startX: number; startY: number; targetX: number; targetY: number; at: number };

function interpolate(a: Walker, now: number, reduced = false) {
  const t = reduced ? 1 : Math.min(1, Math.max(0, (now - a.at) / 190));
  a.x = a.startX + (a.targetX - a.startX) * t;
  a.y = a.startY + (a.targetY - a.startY) * t;
}

export class HallActors {
  private walkers = new Map<string, Walker>();

  sync(s: PublicMatchState, now: number) {
    for (const id of this.walkers.keys()) if (!s.players.some(p => p.id === id)) this.walkers.delete(id);
    for (const p of s.players) {
      const x = px(p.x! - .5), y = py(p.y! - .5);
      const a = this.walkers.get(p.id);
      if (!a) this.walkers.set(p.id, { x, y, startX: x, startY: y, targetX: x, targetY: y, at: now });
      else if (x !== a.targetX || y !== a.targetY) {
        interpolate(a, now);
        Object.assign(a, { startX: a.x, startY: a.y, targetX: x, targetY: y, at: now });
      }
    }
  }

  draw(c: Pen, s: PublicMatchState, now: number, reduced: boolean, self: string | undefined, frame: Frame) {
    const n = s.duo!.night!;
    const icon = (key: HallItem) => frame("loot-" + key, 44, 44, pen => gear(pen, key));
    for (const l of s.groundLoot) {
      if (l.claimedBy) continue;
      const x = px(l.x), y = py(l.y);
      const bob = reduced ? 0 : Math.round(2 * Math.sin(now / 360 + x));
      panel(c, x - 24, y - 21, 48, 43, "#281b3baf", 6);
      star(c, x + 19, y - 14 + bob, 2, gold);
      if (n.blind) {
        c.drawImage(frame("chest", 36, 30, paintChest), x - 18, y - 19 + bob);
        label(c, x, y + 16, "?", gold, 13);
        continue;
      }
      if (!l.equipment) continue;
      c.drawImage(icon(l.equipment), x - 20, y - 26 + bob, 40, 40);
      label(c, x, y + 20, HALL_ITEMS[l.equipment], cream, 11);
    }
    if (n.room) {
      const x = px(HALL_GATES[n.gate ?? n.room].x);
      panel(c, x - 28, 51, 56, 34, ink, 4);
      label(c, x, 68, ROOMS[n.room].name, gold, 13);
    }
    for (const p of s.players) {
      const a = this.walkers.get(p.id)!;
      const seat = p.duoSeat!, item = n.seats[seat].carrying;
      interpolate(a, now, reduced);
      const offset = n.room ? (seat ? 12 : -12) * Math.max(0, Math.min(1, (164 - a.y) / 60)) : 0;
      const x = Math.round(a.x + offset), y = Math.round(a.y);
      const step = p.moveTarget && !reduced ? (Math.floor(now / 120) % 2 ? 2 : -2) : 0;
      if (p.moveTarget) {
        const tx = px(p.moveTarget.x), ty = py(p.moveTarget.y);
        for (let j = 1; j <= 5; j++) box(c, x + (tx - x) * j / 5, y + (ty - y) * j / 5, 3, 3, colors[seat]);
      }
      const sprite = frame("walk" + seat + step + item, 46, 46, pen => walker(pen, seat, step, item && icon(item)));
      panel(c, x - 17, y, 34, 7, "#1b11259e", 3);
      c.drawImage(sprite, x - 23, y - 40 - Math.abs(step));
      if (n.seats[seat].advanced) {
        star(c, x + 19, y - 32, 5, gold);
        star(c, x + 19, y - 32, 2, cream);
      }
      label(c, x, y + 12, p.id === self ? "我" : "搭档", colors[seat], 11);
    }
  }
}
