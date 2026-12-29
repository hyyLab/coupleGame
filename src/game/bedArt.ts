/** 两人共用一张 112 × 76 床。床位按协议固定，左右状态独立，场景只需缓存出现过的组合。 */
export type SleepPose = "rest" | "breathe" | "turn" | "snore" | "scared" | "down" | "empty";

const ink = "#2e1b38";
const cream = "#fff4ce";
const gold = "#ffcb64";
const white = "#fffdf0";

const beds = [
  { inset: 9, edge: "#703a34", frame: "#a95936", trim: "#e78f4a", quilt: "#d55742", shade: "#9e3c3b", fold: "#ff9762" },
  { inset: 6, edge: "#8a3d42", frame: "#c5704e", trim: "#ffb36a", quilt: "#fa8175", shade: "#cb4c61", fold: "#ffd5aa" },
  { inset: 4, edge: "#893244", frame: "#da504f", trim: gold, quilt: "#df3756", shade: "#8f2755", fold: "#fe9674" },
  { inset: 2, edge: "#6a458a", frame: "#c78dd8", trim: "#fff3c5", quilt: "#975ac3", shade: "#533277", fold: "#f0b1ec" },
  { inset: 0, edge: "#252348", frame: "#535c99", trim: "#82fffa", quilt: "#4553a4", shade: "#26245b", fold: "#888df2" },
];

const coral = { seam: "#a53555", main: "#ff7274", light: "#ffb09a", hair: "#71353a", gloss: "#bd6354" };
const mint = { seam: "#216072", main: "#46cdb6", light: "#a4f9d8", hair: "#323050", gloss: "#616187" };
const fallen = { seam: "#574865", main: "#90839f", light: "#c6b8cf", hair: "#453854", gloss: "#736582" };

export function paintBed(ctx: CanvasRenderingContext2D, level: number, left: SleepPose, right: SleepPose): void {
  const bed = beds[level - 1];
  const x = bed.inset;
  const w = 112 - 2 * x;

  function rect(x: number, y: number, width: number, height: number, color: string) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, height);
  }

  // 斜切边用像素阶梯，小零件只切一角。
  function bevel(x: number, y: number, w: number, h: number, color: string, cut = 2) {
    rect(x, y + cut, w, h - cut * 2, color);
    for (let i = 0; i < cut; i++) {
      rect(x + cut - i, y + i, w - (cut - i) * 2, 1, color);
      rect(x + cut - i, y + h - 1 - i, w - (cut - i) * 2, 1, color);
    }
  }

  function star(x: number, y: number, color: string) {
    rect(x - 2, y, 5, 1, color);
    rect(x, y - 2, 1, 5, color);
    rect(x, y, 1, 1, white);
  }

  function heart(x: number, y: number, color: string) {
    rect(x - 3, y - 2, 3, 1, color);
    rect(x + 1, y - 2, 3, 1, color);
    rect(x - 4, y - 1, 9, 2, color);
    for (let i = 1; i <= 4; i++) rect(x - 4 + i, y + i, 9 - i * 2, 1, color);
    rect(x - 2, y - 1, 2, 1, white);
  }

  function frame() {
    bevel(x + 1, 65, w - 2, 11, "#34163866", 4);
    for (const leg of [x + 3, 101 - x]) {
      rect(leg, 68, 8, 7, ink);
      rect(leg + 2, 69, 4, 4, bed.frame);
    }
    const top = level === 1 ? 8 : 5;
    bevel(x, top, w, 67 - top, ink, 4);
    bevel(x + 2, top + 2, w - 4, 62 - top, bed.edge, 3);
    rect(x + 4, top + 2, w - 8, 6, bed.frame);
    rect(x + 4, top + 2, w - 8, 2, bed.trim);
    if (level === 1) {
      for (const n of [29, 52, 70, 87]) rect(n, 10, 2, 5, bed.edge);
    } else if (level === 2) {
      bevel(42, 2, 28, 11, ink);
      bevel(44, 4, 24, 9, bed.frame);
      heart(55, 7, cream);
    } else if (level === 3) {
      // 王冠靠背
      for (const n of [39, 50, 61]) {
        bevel(n, n === 50 ? 0 : 3, 12, 11, ink, 3);
        bevel(n + 2, n === 50 ? 2 : 5, 8, 7, gold, 2);
      }
      rect(40, 9, 32, 5, gold);
      heart(55, 7, bed.quilt);
    } else if (level === 4) {
      for (const n of [38, 60]) {
        bevel(n, 3, 14, 12, bed.edge, 4);
        bevel(n + 1, 5, 12, 10, cream, 3);
      }
      bevel(48, 0, 16, 15, ink, 4);
      bevel(50, 2, 12, 11, gold, 4);
      bevel(54, 2, 9, 8, bed.edge, 3);
      star(59, 5, white);
    } else {
      bevel(19, 0, 74, 13, ink, 5);
      bevel(21, 2, 70, 12, bed.frame, 4);
      rect(26, 2, 60, 2, bed.trim);
      bevel(42, 1, 28, 12, bed.edge, 4);
      star(55, 6, gold);
      for (const n of [47, 62]) rect(n, 6, 3, 2, bed.trim);
    }

    // 圆床柱 / 星舱能量轨
    for (const n of [x, 104 - x]) {
      const h = level === 5 ? 60 : 12;
      bevel(n, 4, 8, h, ink);
      bevel(n + 1, 6, 6, h - 4, bed.trim, 1);
      rect(n + 2, 7, 2, 3, white);
      if (level === 5) {
        rect(n + 2, 13, 4, 40, bed.edge);
        for (let y = 17; y < 50; y += 7) rect(n + 3, y, 2, 5, bed.trim);
      }
    }
    bevel(x + 5, 14, w - 10, 50, "#bf7973", 4);
    for (const cx of [35, 77]) {
      bevel(cx - 20, 15, 40, 28, "#da9d8c", 4);
      bevel(cx - 19, 15, 38, 25, cream, 4);
      bevel(cx - 17, 16, 34, 20, white, 4);
      for (const i of [-17, 12]) rect(cx + i, 28, 5, 2, "#ffdba9");
    }
  }

  function sleeper(center: number, pose: SleepPose, first: boolean) {
    if (pose === "empty") return;
    const down = pose === "down";
    const scared = pose === "scared";
    const turning = pose === "turn";
    const colors = down ? fallen : first ? coral : mint;
    const facing = first ? 1 : -1;
    const bob = down ? 5 : scared ? -3 : pose === "breathe" ? -1 : 0;
    ctx.save();
    ctx.translate(center + (turning ? facing * 3 : 0), 26 + bob);
    ctx.scale(facing, 1);

    // 睡衣肩膀和翻领
    bevel(-15, 7, 30, 19, ink, 5);
    bevel(-13, 9, 26, 16, colors.main, 4);
    rect(-2, 11, 4, 8, colors.light);
    rect(-1, 14, 2, 2, colors.seam);
    for (const side of [-1, 1]) {
      const ear = side * 10;
      if (first) {
        // 猫耳
        for (let i = 0; i < 5; i++) {
          rect(ear - 1 - i, -17 + i * 2, 3 + i * 2, 2, ink);
          if (i) rect(ear - i, -17 + i * 2, 1 + i * 2, 2, colors.main);
          if (i >= 2) rect(ear - i + 2, -17 + i * 2, 2 * i - 3, 2, colors.light);
        }
      } else {
        bevel(ear - 5, -16, 11, 11, ink, 3);
        bevel(ear - 3, -14, 7, 7, colors.light);
        bevel(ear - 2, -12, 5, 5, colors.seam, 1);
      }
    }

    // 兜帽与刘海。翻身时脸偏向同伴，露出另一侧的帽檐。
    bevel(-16, -13, 33, 26, ink, 6);
    bevel(-14, -11, 29, 22, colors.seam, 5);
    bevel(-14, -11, 29, 19, colors.main, 5);
    rect(-9, -10, 11, 2, colors.light);
    rect(-11, -8, 3, 2, colors.light);
    rect(5, -9, 2, 2, cream);
    if (turning) ctx.translate(4, 0);
    const r = turning ? 9 : 12;
    bevel(-r, -7, 2 * r + 1, 18, colors.hair, 4);
    bevel(1 - r, -3, 2 * r - 1, 13, down ? "#bb97ac" : "#ffb17d", 4);
    bevel(1 - r, -3, 2 * r - 1, 11, down ? "#e1c0c2" : "#ffdfb1", 3);
    rect(-r + 1, -4, 6, 5, colors.hair);
    rect(-r + 7, -4, first ? 5 : 3, first ? 3 : 5, colors.hair);
    rect(r - 4, -4, 4, 4, colors.hair);
    rect(-r + 4, -5, 5, 1, colors.gloss);
    rect(-r + 10, -5, 2, 1, colors.gloss);
    for (const eye of turning ? [1] : [-5, 5]) {
      if (down) {
        for (let i = -2; i <= 2; i++) rect(eye + i, 2 + i, 1, 2, ink);
        for (let i = -2; i <= 2; i++) rect(eye + i, 2 - i, 1, 2, ink);
      } else if (scared) {
        bevel(eye - 3, 0, 7, 6, white, 1);
        rect(eye - 1, 0, 3, 5, ink);
        rect(eye, 1, 1, 1, white);
      } else {
        rect(eye - 2, 3, 5, 2, ink);
        rect(eye - 2, 2, 1, 1, ink);
      }
      if (!down) rect(eye + (eye < 0 ? -4 : 1), 5, 4, 2, "#ff8975");
    }
    const mouth = turning ? 6 : 0;
    if (scared || pose === "snore") {
      bevel(-2, scared ? 6 : 5, 5, 5, ink, 1);
      rect(-1, 8, 3, 1, "#f47378");
    } else {
      rect(mouth - 1, 7, 3, 1, ink);
    }
    if (pose === "snore") {
      // 鼻泡向床外侧鼓起
      rect(-5, 5, 3, 2, "#bbe8fb");
      bevel(-15, 0, 11, 10, "#aeeaff", 3);
      bevel(-14, 1, 9, 8, "#e6faff", 3);
      rect(-11, 2, 3, 2, white);
    }
    ctx.restore();
  }

  function duvet() {
    const side = x + 6;
    const width = 112 - 2 * side;
    bevel(side, 43, width, 22, bed.shade, 3);
    bevel(side + 2, 44, width - 4, 17, bed.quilt, 3);
    if (level === 1) {
      for (let i = 25; i < 96; i += 17) rect(i, 48, 2, 13, bed.fold);
      rect(17, 54, 78, 2, bed.fold);
      rect(66, 51, 13, 9, bed.shade);
      rect(67, 51, 11, 7, "#ffb374");
      for (let i = 68; i < 79; i += 3) rect(i, 50, 1, 3, bed.shade);
    } else if (level === 2) {
      for (const i of [24, 40, 56, 72, 88]) heart(i, 54, cream);
    } else if (level === 3) {
      for (let i = 18; i <= 94; i += 19) {
        bevel(i - 6, 49, 13, 11, bed.shade, 5);
        bevel(i - 4, 50, 9, 8, bed.quilt, 3);
        star(i, 54, gold);
      }
      rect(13, 60, 86, 2, gold);
    } else {
      for (const i of [19, 45, 65, 94]) star(i, i % 2 ? 54 : 52, bed.trim);
      for (const i of [13, 25, 39, 53, 76, 89, 99]) rect(i, 55 + (i % 5), 2, 1, white);
      if (level === 4) {
        bevel(50, 49, 12, 12, gold, 4);
        bevel(54, 49, 9, 9, bed.quilt, 3);
        for (const i of [28, 76]) {
          bevel(i - 3, 54, 13, 4, cream, 1);
          bevel(i, 51, 7, 5, cream, 2);
        }
      } else {
        for (let i = 0; i < 8; i++) rect(29 + i * 6, 57 - i, 6, 1, bed.fold);
        for (const i of [29, 54, 76]) star(i, 57 - Math.floor((i - 29) / 6), gold);
      }
    }
    // 被沿浮动，手臂压在被沿上。倒地或空席停用呼吸起伏。
    for (const [cx, pose] of [[35, left], [77, right]] as const) {
      const raised = pose === "breathe" ? 2 : pose === "snore" ? 1 : 0;
      const y = 42 - raised;
      const start = cx === 35 ? side : 55;
      bevel(start, y, 57 - side, 8, bed.shade, 2);
      bevel(start, y, 57 - side, 6, bed.fold, 2);
      rect(start + 3, y, 51 - side, 1, cream);
      if (pose === "empty" || pose === "down") continue;
      const suit = cx === 35 ? coral : mint;
      for (const hand of pose === "turn" ? [cx === 35 ? 1 : -1] : [-1, 1]) {
        const px = cx + hand * 10;
        const py = pose === "scared" ? 36 : y;
        bevel(px - 5, py - 3, 11, 8, ink);
        bevel(px - 4, py - 2, 9, 6, suit.main);
        rect(px - 2, py + 2, 5, 2, suit.light);
        bevel(px - 3, py - 3, 7, 5, "#ffb17d", 1);
        rect(px - 2, py - 3, 5, 3, "#ffdfb1");
      }
    }

    bevel(x, 63, w, 9, ink);
    bevel(x + 2, 64, w - 4, 6, bed.edge, 1);
    rect(x + 3, 64, w - 6, 3, bed.frame);
    rect(x + 4, 64, w - 8, 1, bed.trim);
    for (const end of [x + 4, 103 - x]) rect(end, 66, 4, 2, bed.trim);
    if (level === 1) {
      rect(33, 65, 10, 1, bed.edge);
      rect(67, 64, 2, 5, bed.edge);
    } else if (level < 5) {
      heart(55, 65, level === 4 ? cream : gold);
    } else {
      bevel(38, 63, 36, 7, ink);
      for (let i = 42; i < 70; i += 6) rect(i, 65, 4, 3, bed.trim);
    }
  }

  ctx.save();
  ctx.clearRect(0, 0, 112, 76);
  frame();
  sleeper(35, left, true);
  sleeper(77, right, false);
  duvet();
  ctx.restore();
}
