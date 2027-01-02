import { box, panel, gold, cream, ink, star } from "./defenseArt";
import { legacy, type ExploreMap } from "./explore";
import type { Cooperation } from "./coop";
import { paintGhost } from "./ghostArt";
import { walker, type Frame } from "./hallArt";
import { paintChest } from "./nightArt";
import { label } from "./sceneFeedback";
import type { DuoSeat, ExploreState } from "./types";

type Pen = CanvasRenderingContext2D;
const mint = "#8cffe1";
const coral = "#ff9d93";
const seats = [0, 1] as const;
const themes = [
  ["#36555e", "#427079", "#a2f3da"],
  ["#633d60", "#764766", "#ffc3d6"],
  ["#65413b", "#815044", "#ffcc85"],
  ["#344a6b", "#415b7c", "#94dfff"],
];

export function exploreHit(x: number, y: number, map = legacy) {
  const { COLS, cell, walkable, px } = map;
  const col = Math.floor((x - px(0) + 20) / 40), row = Math.floor((y - 40) / 40);
  return col >= 0 && col < COLS && walkable(cell(col, row)) ? { x: col, y: row } : null;
}

// 教室的粉笔板、条纹店篷、宿舍的窗灯和医务室十字。只在换景时绘制。
function sign(c: Pen, i: number, map: ExploreMap) {
  const { FINDS, px } = map;
  const x = Math.max(108, Math.min(532, px(FINDS[i].at))), y = i < 2 ? 24 : map.height - 24;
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

export function paintExplore(c: Pen, map: ExploreMap) {
  const { MAP, COLS, cell, px, py, walkable, FINDS, LOCKERS, lane, height } = map;
  box(c, 0, 0, 640, height, "#15132b");
  for (let y = 0; y < MAP.length; y++) for (let x = 0; x < COLS; x++) {
    const i = cell(x,y), cx = px(i), cy = py(i);
    if (!walkable(i)) {
      for (let row = -2; row < 2; row++) {
        panel(c, cx - 19, cy + row * 10, 38, 9, row % 2 ? "#282446" : "#312b50");
        box(c, cx + (row % 2 ? 7 : -8), cy + row * 10, 2, 9, ink);
      }
      panel(c, cx - 19, cy + 13, 38, 5, "#514474");
      if (Math.abs(x - (COLS - 1) / 2) === 1) {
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
    const room = x < 4 || x >= COLS - 4 ? (y <= 1 ? 0 : y >= MAP.length - 2 ? 2 : -1) : -1;
    const colors = room < 0 ? ["#443457", "#503e68", "#9476b0"] : themes[room + Number(x >= COLS - 4)];
    panel(c, cx - 19, cy - 19, 39, 39, colors[(x + y) % 2], 2);
    box(c, cx - 16, cy - 18, 32, 1, colors[2] + "66");
    box(c, cx - 14, cy + 16, 28, 2, "#1b163239");
    star(c, cx, cy, 2, colors[2] + "55");
    if (y === lane) for (const dy of [-16,15]) box(c, cx - 18, cy + dy, 36, 2, "#c58e85");
  }
  FINDS.forEach((_,i) => sign(c,i,map));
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
  const homeY = py(map.HOME);
  panel(c, 296, homeY - 19, 48, 40, ink, 4);
  panel(c, 300, homeY - 15, 40, 35, "#ed9d58", 3);
  box(c, 305, homeY - 12, 30, 31, "#ffdf87");
  label(c, 320, height - 24, "回宿舍", gold, 15);
  label(c, 320, 24, map.wide ? "北 廊" : "走 廊", cream, 14);
}

// 宿管的红檐帽、镜片和手电与巡逻鬼区分开。
function drawWarden(c: Pen) {
  panel(c, 6, 5, 26, 32, ink, 4);
  panel(c, 8, 7, 22, 16, "#ffc49d");
  panel(c, 4, 1, 30, 9, "#c53c56");
  box(c, 5, 9, 29, 3, "#772e54");
  star(c, 19, 6, 3, gold);
  for (const x of [10,21]) {
    box(c, x, 13, 8, 6, ink);
    box(c, x + 1, 14, 6, 3, "#aaeaf4");
    box(c, x, 33, 6, 6, ink);
  }
  box(c, 9, 24, 20, 10, "#5169ae");
  box(c, 17, 24, 4, 9, cream);
  box(c, 28, 21, 8, 10, "#59526d");
  star(c, 32, 22, 6, gold);
}

function markSnack(c: Pen, at: number, { px, py }: ExploreMap) {
  const x = px(at), y = py(at);
  panel(c, x - 10, y - 8, 20, 16, cream, 5);
  box(c, x - 10, y - 2, 20, 4, "#cf6c48");
  box(c, x - 9, y + 2, 18, 2, mint);
  star(c, x + 10, y - 9, 4, gold);
}

class Motion {
  x: number;
  y: number;
  private fromX: number;
  private fromY: number;
  private at = -Infinity;
  constructor(private to: number, private map: ExploreMap) {
    const { px, py } = map;
    this.x = this.fromX = px(to);
    this.y = this.fromY = py(to);
  }
  aim(to: number, now: number) {
    if (to === this.to) return;
    this.interpolate(now, false);
    this.fromX = this.x;
    this.fromY = this.y;
    this.to = to;
    this.at = now;
  }
  interpolate(now: number, reduced: boolean) {
    const { px, py } = this.map;
    const t = reduced ? 1 : Math.min(1, Math.max(0, (now - this.at) / 180));
    this.x = Math.round(this.fromX + (px(this.to) - this.fromX) * t);
    this.y = Math.round(this.fromY + (py(this.to) - this.fromY) * t);
  }
}

export class ExploreActors {
  constructor(readonly map: ExploreMap) {}
  position(seat: DuoSeat, now: number, reduced: boolean) {
    const player = this.players[seat]!;
    player.interpolate(now, reduced);
    return player;
  }
  private players: (Motion | undefined)[] = [];
  private ghost?: Motion;
  private inspector?: Motion;
  private mimic?: Motion;
  private thief?: Motion;
  sync(e: ExploreState, now: number, coop?: Cooperation) {
    const visit = coop?.inspection, fake = coop?.event?.fake;
    if (visit?.caught) (this.inspector ??= new Motion(visit.cell, this.map)).aim(visit.cell, now);
    else this.inspector = undefined;
    const thief = coop?.event?.thief;
    if (thief !== undefined) (this.thief ??= new Motion(thief, this.map)).aim(thief, now);
    else this.thief = undefined;
    if (fake !== undefined) (this.mimic ??= new Motion(fake, this.map)).aim(fake, now);
    else this.mimic = undefined;
    this.ghost ??= new Motion(e.patrol, this.map);
    this.ghost.aim(e.patrol, now);
    for (const i of seats) {
      const r = e.out[i];
      if (!r) this.players[i] = undefined;
      else (this.players[i] ??= new Motion(r.cell, this.map)).aim(r.cell, now);
    }
  }

  draw(c: Pen, e: ExploreState, self: DuoSeat, elapsed: number, now: number, reduced: boolean, frame: Frame, coop?: Cooperation, cacheSite?: number) {
    const { px, py, FINDS, HOME, PLATES, CHEST, HIDDEN, SITES, TRANSFER } = this.map;
    const bob = reduced ? 0 : Math.round(Math.sin(now / 240) * 2);
    for (let i = 0; i < FINDS.length; i++) {
      if (e.taken & (1 << i)) continue;
      const x = px(FINDS[i].at), y = py(FINDS[i].at);
      c.drawImage(frame("chest", 36, 30, paintChest), x - 18, y - 16 + bob);
      if (i === cacheSite) label(c, x+17, y-14+bob, "★", gold, 19);
      else star(c, x + 14, y - 14 + bob, 4, cream);
      if (this.map.wide) {
        panel(c, x - 17, y + 6, 34, 14, ink, 3);
        label(c, x, y + 13, "件+" + FINDS[i].parts, mint, 11);
      }
    }
    const ev = coop?.event;
    const medium = coop?.jobs[self] === "medium";
    if (coop) {
      const mark = (at: number, text: string, color = gold) => {
        const x = px(at), y = py(at);
        panel(c, x - 18, y - 15, 36, 30, color, 5);
        panel(c, x - 16, y - 13, 32, 26, ink, 4);
        label(c, x, y + bob, text, color, 13);
      };
      if (coop.chest !== "taken") {
        const open = coop.chest === "open";
        if (!open) PLATES.forEach((at,i) => mark(at, i ? "右" : "左", e.out.some(r => r?.cell === at) ? mint : gold));
        const x = px(CHEST), y = py(CHEST);
        c.drawImage(frame("chest", 36, 30, paintChest), x - 18, y - 15);
        label(c, x, y, open ? "开" : "锁", open ? mint : cream, 14);
        if (open) star(c, x + 13, y - 12 + bob, 5, gold);
      }
      if (medium && !coop.found) mark(HIDDEN, "秘", mint);
      if (ev) {
        const names = { outage: "电箱", meteor: "★", help: "求救", red: "金箱", vault: ev.danger && medium ? "陷阱" : "密室", relay: "大箱" };
        SITES[ev.kind]?.forEach((at, i) => {
          if (!(ev.taken & (1 << i))) mark(at, names[ev.kind as keyof typeof names], ev.kind === "red" ? coral : gold);
        });
        if (ev.kind === "relay" && !ev.step) mark(TRANSFER, "交接", mint);
      }
    }
    const target = e.out[self]?.target;
    if (target !== undefined) {
      c.strokeStyle = gold;
      c.lineWidth = 3;
      c.strokeRect(px(target) - 18, py(target) - 18, 36, 36);
    }
    if (this.thief) {
      const a = this.thief;
      a.interpolate(now, reduced);
      c.drawImage(frame("thief", 48, 48, p => paintGhost(p, "shade", 1, "imp", "float")), a.x - 16, a.y - 18 + bob, 32, 32);
      panel(c, a.x + 6, a.y - 1, 10, 12, gold);
      label(c, a.x, a.y - 22, "小偷", gold, 12);
    }
    if (ev?.kind === "red" && !ev.searched && elapsed >= ev.at + 7 && elapsed <= ev.at + 12) {
      c.drawImage(frame("seeker", 48, 48, p => paintGhost(p, "brute", 2, null, "charge")), 301, 8, 38, 38);
      label(c, 320, 52, "躲柜 " + (ev.at + 12 - elapsed), coral, 15);
    }
    const ghost = this.ghost!;
    ghost.interpolate(now, reduced);
    const freeze = ev?.kind === "freeze";
    const stun = freeze || e.stunnedUntil > elapsed, chase = e.chase !== undefined;
    const divert = ev?.diversion && ev.diversion.until > elapsed;
    const alias = ev?.kind === "outage" ? "胆小鬼" : ev?.kind === "help" ? "贪吃鬼" : "巡逻";
    if (divert && ev.kind === "help") markSnack(c, ev.diversion!.cell, this.map);
    const pose = stun || divert ? "retreat" : chase ? "charge" : bob > 0 ? "float" : "idle";
    const color = stun ? "#826abe" : chase ? "#ff5369" : "#db85ff";
    panel(c, ghost.x - 20, ghost.y - 20, 40, 40, color + "66", 8);
    c.drawImage(frame("patrol" + pose, 48, 48, p => paintGhost(p, "shade", 2, null, pose)),
      ghost.x - 20, ghost.y - 21 + bob, 40, 40);
    label(c, ghost.x, ghost.y - 20, freeze ? "冻结" : stun ? "晕 " + (e.stunnedUntil - elapsed) : divert ? (ev.kind === "help" ? "夜宵！" : "怕光！") : chase ? "追！" : alias, color, 13);
    const sprite = (seat: DuoSeat, step: number) => frame("runner" + seat + step, 46, 46, p => walker(p, seat, step));
    if (this.inspector) {
      const a = this.inspector;
      a.interpolate(now, reduced);
      const { x, y } = a;
      panel(c, x - 20, y - 20, 40, 40, "#ff554666", 6);
      c.drawImage(frame("warden", 38, 40, drawWarden), x - 19, y - 20 + bob);
      label(c, x, y - 24, "宿管！", coral, 13);
    }
    if (this.mimic) {
      const a = this.mimic;
      a.interpolate(now, reduced);
      if (medium) panel(c, a.x - 17, a.y - 19, 34, 38, "#ef406899");
      c.drawImage(sprite(self ? 0 : 1, bob), a.x - 16, a.y - 19, 32, 32);
      label(c, a.x, a.y + 17, medium ? "假鬼！" : "搭档", medium || self ? coral : mint, 12);
    }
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
      if (coop?.gesture?.kind === "aid" && elapsed - coop.gesture.at < 2 && i !== coop.gesture.from) {
        box(c, x - 3, y - 29 + bob, 6, 16, mint);
        box(c, x - 8, y - 24 + bob, 16, 6, mint);
      }
      if (coop?.hands) {
        box(c, x - (i ? 9 : 0), y, 10, 4, "#ffdbb0");
        star(c, x, y - 19 + bob, 3, coral);
      }
      if (ev?.holder === i) label(c, x, y - 22, "大箱", gold, 13);
      if (!down && (r.bag.length || r.treasure)) panel(c, x - 15, y, 9, 10, gold);
      label(c, x, y + 17, (i === self ? "我" : "搭档") + (down ? " ✚" : r.carry ? "·背" : ""), down ? "#ff7379" : color, 12);
    }
    if (e.out[self]?.cell !== HOME) label(c, 320, py(HOME) + 2, "家", cream, 15);
  }
}
