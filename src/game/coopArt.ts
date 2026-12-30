import { box, coin, cream, gold, ink, panel, star } from "./defenseArt";
import { walker, type Frame } from "./hallArt";
import type { Cooperation } from "./coop";

type Pen = CanvasRenderingContext2D;

function heart(c: Pen, x: number, y: number) {
  box(c, x - 6, y - 5, 5, 2, "#ff8da7");
  box(c, x + 1, y - 5, 5, 2, "#ff8da7");
  for (let i = 0; i < 5; i++) box(c, x - 8 + i * 2, y - 3 + 2 * i, 16 - 4 * i, 2, "#ff6588");
  box(c, x - 5, y - 3, 3, 2, cream);
}

// 动作只随服务端确认播放。用同一对角色帧和时间曲线，不随刷新率分配粒子。
export function paintGesture(c: Pen, gesture: NonNullable<Cooperation["gesture"]>, age: number, reduced: boolean, frame: Frame) {
  if (age < 0 || age > 1450 || gesture.kind === "hand" || gesture.kind === "aid") return;
  const u = reduced ? .52 : age / 1450;
  const t = Math.min(1, u * 2.1), rise = Math.sin(u * Math.PI);
  const dir = gesture.from ? -1 : 1;
  const to = 320 + dir * 21;
  const x = 320 + dir * (42 * t - 21);
  const y = 290 - Math.sin(t * Math.PI) * 35;
  if (gesture.kind === "hug") {
    for (const i of [0,1]) {
      const sprite = frame("runner" + i + "0", 46, 46, p => walker(p, i, 0));
      const dx = (i ? 1 : -1) * (22 - rise * 12);
      c.drawImage(sprite, Math.round(302 + dx), Math.round(281 - 10 * rise), 36, 36);
      panel(c, 315 + dx * .6, 302 - 8 * rise, 10, 6, "#ffc28e");
    }
    heart(c, 320, 270 - 10 * rise);
  } else if (gesture.kind === "pat") {
    const dy = Math.sin(u * Math.PI * 6) * 4;
    panel(c, to - 11, 270 + dy, 22, 11, ink, 3);
    panel(c, to - 9, 271 + dy, 18, 8, "#ffd29b");
    box(c, to - dir * 11, 268 + dy, 6, 10, "#cf83b2");
    heart(c, to + 14, 266 - rise * 12);
  } else if (gesture.kind === "quilt") {
    const top = 315 - t * 18;
    panel(c, to - 20, top, 40, 328 - top, "#9e5ca2");
    box(c, to - 18, top, 36, 5, cream);
    star(c, to, top + 10, 3, gold);
  } else if (gesture.kind === "equipment") {
    panel(c, x - 12, y - 9, 24, 18, ink, 3);
    box(c, x - 10, y - 7, 20, 14, "#ee768d");
    box(c, x - 2, y - 9, 4, 18, cream);
    box(c, x - 10, y - 2, 20, 4, cream);
    star(c, x, y - 12, 5, gold);
  } else if (gesture.kind === "gift") {
    coin(c, x, y);
    star(c, x - dir * 10, y + 4, 3, gold);
  } else {
    panel(c, x - 14, y - 9, 28, 18, ink, 4);
    panel(c, x - 12, y - 7, 24, 14, "#d4d8ff", 4);
    box(c, x - 9, y - 5, 18, 6, cream);
    for (const sign of [-1, 1]) star(c, x + sign * 16, y - t * 16, 4, cream);
  }
}

export function paintWater(c: Pen, time: number) {
  for (const dir of [-1, 1]) {
    const x = 320 + dir * 93;
    panel(c, x - 28, 274, 56, 14, "#52bbee99", 6);
    panel(c, x - 17, 280, 48, 11, "#52bbee99", 5);
    box(c, x - 12 + Math.sin(time / 350) * 5, 278, 16, 2, "#97edf9");
    box(c, x, 244 + (time / 23 % 34), 3, 6, "#78ddf6");
  }
}
