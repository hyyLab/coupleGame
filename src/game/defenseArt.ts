import type { BuildingKind } from "./types";

type Pen = CanvasRenderingContext2D;
export const ink = "#251a37";
export const gold = "#ffd469";
export const cream = "#fff4cd";

export function box(c: Pen, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), w, h);
}

/** 倒角矩形；所有坐标都落在像素栅格上。 */
export function panel(c: Pen, x: number, y: number, w: number, h: number, color: string, cut = 2) {
  box(c, x + cut, y, w - 2 * cut, h, color);
  box(c, x, y + cut, w, h - 2 * cut, color);
}

export function star(c: Pen, x: number, y: number, radius: number, color: string) {
  box(c, x, y - radius, 1, radius * 2 + 1, color);
  box(c, x - radius, y, radius * 2 + 1, 1, color);
  if (radius > 2) box(c, x - 1, y - 1, 3, 3, color);
}

export function coin(c: Pen, x: number, y: number) {
  panel(c, x - 6, y - 6, 12, 13, "#712e30", 3);
  panel(c, x - 5, y - 5, 10, 10, gold);
  panel(c, x - 3, y - 3, 6, 7, "#e38525", 1);
  box(c, x - 1, y - 2, 2, 5, "#ffec70");
  box(c, x - 3, y - 4, 4, 2, cream);
}

function rivet(c: Pen, x: number, y: number) {
  box(c, x - 1, y - 1, 3, 4, "#48253c");
  box(c, x - 1, y - 1, 3, 2, gold);
  box(c, x - 1, y - 1, 1, 1, cream);
}

function gem(c: Pen, x: number, y: number, r: number, light: string, dark: string) {
  for (let i = -r - 1; i <= r + 1; i++) {
    const half = r - Math.abs(i);
    box(c, x - half - 2, y + i, half * 2 + 5, 1, ink);
    if (half < 0) continue;
    box(c, x - half, y + i, half + 1, 1, light);
    box(c, x + 1, y + i, half, 1, dark);
  }
  star(c, x - 1, y - 1, Math.ceil(r / 2), "#ffffff");
}

// 56×42。木板 → 包铁 → 铆钉闸 → 附魔 → 结晶重门，后续加翼和城垛。
export function paintDoor(c: Pen, lv: number, damage: number) {
  const steel = lv >= 3;
  const core = lv >= 5 ? "#56498e" : steel ? "#48678a" : "#a35535";
  const trim = lv >= 5 ? gold : steel ? "#b1dafa" : "#efa553";
  const edge = steel ? "#364066" : "#642c2a";
  const frame = lv >= 5 ? "#b77441" : steel ? "#7692c0" : "#b16839";
  panel(c, 0, 2, 56, 40, ink, 4);
  for (const x of [2, 46]) {
    box(c, x, 8, 8, 31, frame);
    box(c, x + 1, 9, 2, 29, trim);
    box(c, x + 6, 9, 2, 29, edge);
    for (const y of [12, 31]) {
      box(c, x - 1, y, 10, 5, edge);
      box(c, x, y, 8, 1, trim);
      rivet(c, x + 4, y + 1);
    }
  }
  panel(c, 2, 3, 52, 7, frame);
  box(c, 5, 3, 46, 2, trim);
  if (lv >= 6) for (let i = 0; i < 5; i++) {
    box(c, 4 + i * 10, 0, 8, 7, ink);
    box(c, 5 + i * 10, 1, 6, 4, trim);
  }
  if (damage === 4) {
    box(c, 11, 11, 34, 29, "#20142c");
    for (const i of [0, 1, 2, 3, 4]) {
      box(c, 12 + i * 7, 11, 5, 2 + (i * 3 % 7), frame);
      box(c, 10 + i * 7, 34 + i % 3 * 2, 8, 3, frame);
    }
    return;
  }
  for (let i = 0; i < 4; i++) {
    const x = 12 + 8 * i;
    box(c, x, 11, 7, 28, core);
    box(c, x, 11, 1, 27, frame);
    box(c, x + 2, 11, 1, 26, steel ? "#787fa7" : "#dc8550");
    if (!steel) box(c, x + 4, 12 + i * 4, 1, 7, "#78342d");
  }
  for (const y of [15, 32]) {
    box(c, 10, y - 1, 36, 6, ink);
    box(c, 11, y, 34, 4, lv === 1 ? "#ca8340" : steel ? frame : "#64688b");
    box(c, 11, y, 34, 1, lv === 2 ? "#d6d2e9" : trim);
    for (const x of [14, 41]) rivet(c, x, y + 1);
  }
  if (lv <= 2) {
    if (lv === 1) {
      for (let i = 0; i < 8; i++) box(c, 16 + i * 2, 29 - i, 6, 3, "#e4974c");
    } else {
      for (const x of [18, 36]) box(c, x, 12, 2, 26, "#bbb5c0");
    }
    panel(c, 35, 23, 6, 6, ink, 1);
    rivet(c, 38, 25);
  } else {
    if (lv >= 4) for (const x of [14, 38]) box(c, x, 20, 4, 10, "#76f6ff");
    if (lv >= 7) for (const x of [5, 50]) gem(c, x, 22, 4, "#ffe78e", "#eb9947");
    gem(c, 27, 24, lv >= 5 ? 9 : 6, lv >= 4 ? "#6afeff" : trim, lv >= 4 ? "#277bdf" : frame);
  }
  for (let k = 0; k < damage; k++) {
    const start = [17, 37, 24][k];
    for (let i = 0; i < 9; i++) {
      const x = start + [0, 2, 4, 1, -2, 0, 2, 5, 4][i];
      const y = (k === 2 ? 21 : 10) + i * 2;
      box(c, x, y, 4, 3, ink);
      box(c, x, y, 1, 2, "#ffbd75");
    }
  }
}

const colors = {
  turret: ["#315a96", "#59beee", "#b6faff"],
  frost: ["#4672c9", "#51e9ff", "#edffff"],
  laser: ["#9e315e", "#ff6084", "#ffc9d0"],
  console: ["#36407e", "#5d88ef", "#8bffff"],
  mine: ["#633569", "#c462cb", "#ffd4ff"],
  generator: ["#ad572a", "#ffb833", "#ffec92"],
  repair: ["#216368", "#36d8a0", "#caffc6"],
};

/** 建筑底座、外壳共用一张 44×44 静帧，分离炮管以便独立瞄准与后坐。 */
export function paintTower(c: Pen, kind: BuildingKind, lv: number) {
  const [shadow, mid, light] = colors[kind as keyof typeof colors] ?? colors.turret;
  const r = 11 + lv;
  const x = 22 - r;
  panel(c, x - 3, 24, 2 * r + 6, 17, "#572a3090", 4);
  panel(c, x - 2, 18, 2 * r + 4, 21, ink, 4);
  panel(c, x, 20, 2 * r, 16, "#43415d", 3);
  box(c, x + 2, 31, r * 2 - 4, 2, shadow);
  panel(c, x, 15, 2 * r, 14, shadow, 3);
  box(c, x + 2, 15, r * 2 - 4, 3, mid);
  if (lv > 1) {
    for (const side of [-1, 1]) {
      const sx = 22 + r * side;
      const y = 21 - 2 * lv;
      panel(c, sx - 4, y, 8, 32 - y, ink);
      panel(c, sx - 2, y + 2, 4, 27 - y, lv >= 4 ? gold : mid, 1);
      box(c, sx - 2, y + 3, 4, 2, cream);
      if (lv >= 4) rivet(c, sx, 26);
    }
  }
  if (kind === "frost") {
    if (lv > 1) for (const sx of [12, 32]) gem(c, sx, 25 - lv, lv + 1, light, shadow);
    gem(c, 22, 17, lv + 6, mid, shadow);
    if (lv === 5) for (const sx of [10, 34]) star(c, sx, 7, 3, cream);
  } else if (kind === "repair") {
    panel(c, 14, 7 - Math.min(lv, 3), 16, 11, ink);
    box(c, 17, 10 - Math.min(lv, 3), 10, 4, light);
    panel(c, 10, 10, 24, 21, ink, 3);
    panel(c, 12, 12, 20, 16, mid);
    box(c, 12, 20, 20, 4, shadow);
    box(c, 20, 14, 4, 12, cream);
    box(c, 16, 18, 12, 4, cream);
    if (lv >= 3) for (const sx of [9, 35]) star(c, sx, 9, lv - 1, light);
  } else if (kind === "console") {
    panel(c, 9, 5, 26, 26, ink, 3);
    panel(c, 11, 7, 22, 22, mid);
    box(c, 13, 9, 18, 11, shadow);
    for (let j = 0; j < 3; j++) box(c, 22 - j * 2, 10 + j * 3, 4, 3, light);
    box(c, 14, 23, 8, 2, ink);
    box(c, 17, 21, 2, 6, ink);
    box(c, 26, 22, 4, 4, "#ff869d");
  } else if (kind === "mine") {
    gem(c, 15, 17, 5, light, mid);
    gem(c, 28, 15, 7, "#93fffa", "#3196c4");
    gem(c, 21, 10, lv + 3, light, mid);
    panel(c, 9, 20, 26, 12, ink);
    box(c, 11, 22, 22, 6, shadow);
    box(c, 11, 22, 22, 2, gold);
    rivet(c, 15, 26);
    rivet(c, 29, 26);
  } else if (kind === "generator") {
    for (const sx of lv >= 3 ? [12, 28] : [28]) {
      box(c, sx - 1, 10 - lv, 8, 14, ink);
      box(c, sx + 1, 12 - lv, 4, 10, mid);
      box(c, sx, 11 - lv, 6, 2, light);
    }
    panel(c, 10, 13, 24, 18, ink);
    panel(c, 12, 15, 20, 14, shadow);
    box(c, 11, 17, 22, 4, mid);
    coin(c, 22, 20 - lv);
    if (lv >= 4) star(c, 21, 5, lv - 1, light);
  } else {
    const w = 8 + lv;
    panel(c, 22 - w, 20 - w, w * 2, w * 2, ink, 4);
    panel(c, 24 - w, 22 - w, w * 2 - 4, w * 2 - 4, mid, 3);
    box(c, 24 - w, 20, w * 2 - 4, w - 4, shadow);
    for (const sx of [24 - w, 17 + w]) box(c, sx, 17, 3, 6, light);
  }
  for (let i = 0; i < lv; i++) {
    const sx = 20 - (lv - 1) * 3 + 6 * i;
    box(c, sx, 33, 4, 4, ink);
    box(c, sx, 33, 4, 3, lv === 5 ? gold : light);
  }
}

// 48×48，炮口朝向正上方，中心是转轴。
export function paintBarrel(c: Pen, laser: boolean, lv: number) {
  const [dark, mid, light] = laser ? colors.laser : colors.turret;
  const count = lv >= 5 ? 3 : lv >= 3 ? 2 : 1;
  for (let i = 0; i < count; i++) {
    const x = 24 + 8 * i - (count - 1) * 4;
    const y = 7 - lv - (i === 1 && count === 3 ? 2 : 0);
    box(c, x - 4, y, 8, 24 - y, ink);
    box(c, x - 2, y + 2, 4, 20 - y, dark);
    box(c, x - 2, y + 2, 2, 18 - y, light);
    box(c, x - 4, y + 2, 8, 4, mid);
    box(c, x - 3, y + 1, 6, 2, lv >= 4 ? gold : light);
    if (laser) gem(c, x, y + 4, 3, "#ffebc9", mid);
  }
  panel(c, 16, 17, 16, 15, ink, 3);
  panel(c, 18, 19, 12, 10, mid);
  panel(c, 20, 21, 8, 6, dark, 1);
  box(c, 21, 22, 6, 3, light);
}
