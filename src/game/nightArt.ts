import { box, coin, cream, gold, ink, panel, star } from "./defenseArt";

type Pen = CanvasRenderingContext2D;

// 小栗戴着橘猫睡帽，备战、投掷和修门共用身体，替换手上道具。
export function paintHelper(c: Pen, pose: "rest" | "shot" | "patch") {
  panel(c, 4, 27, 30, 6, "#110d297d");
  for (const x of [6, 24]) {
    box(c, x, 2, 7, 12, ink);
    box(c, x + 2, 4, 3, 7, "#ed9456");
  }
  panel(c, 6, 18, 25, 14, ink, 3);
  panel(c, 8, 19, 21, 11, "#43a5ae", 3);
  panel(c, 3, 6, 31, 20, ink, 4);
  panel(c, 5, 8, 27, 16, "#e77846", 3);
  panel(c, 8, 12, 21, 11, "#ffe2ab");
  for (const x of [12, 22]) {
    box(c, x, 8, 3, 5, "#92414c");
    box(c, x, 16, 3, pose === "rest" ? 2 : 4, ink);
    box(c, x === 12 ? 9 : 24, 20, 4, 2, "#ff9485");
  }
  box(c, 17, 19, 3, 2, "#993f3b");
  if (pose === "patch") {
    panel(c, 23, 19, 13, 11, "#197058");
    box(c, 25, 23, 9, 3, cream);
    box(c, 28, 20, 3, 9, cream);
  } else if (pose === "shot") star(c, 30, 25, 6, gold);
  else box(c, 13, 26, 10, 2, cream);
}

export function paintPlum(c: Pen, rank: number) {
  panel(c, 9, 37, 25, 5, "#190f2a9c");
  box(c, 18, 14, 6, 25, "#472241");
  box(c, 19, 22, 2, 15, "#da804f");
  for (const side of [-1, 1]) for (let j = 0; j < 5; j++) {
    box(c, 19 + side * j * 3, 28 - j * 2, 5, 4, "#6d3242");
  }
  for (const [x, y] of [[10, 17], [19, 10], [31, 16], [22, 22], [6, 23], [29, 8]]) {
    panel(c, x - 6, y - 6, 13, 14, "#a83258", 4);
    panel(c, x - 5, y - 6, 11, 11, "#ff78a2", 3);
    box(c, x - 1, y - 5, 3, 9, "#ffccda");
    box(c, x - 4, y - 2, 9, 3, "#ffd9d7");
    box(c, x, y - 1, 2, 2, gold);
  }
  if (rank > 1) {
    // 花冠中心的萤光与星灯，形态与道具名称对应。
    panel(c, 12, 7, 18, 20, ink, 5);
    panel(c, 14, 9, 14, 16, rank === 3 ? "#f75161" : "#268e85", 4);
    star(c, 21, 16, 5, rank === 3 ? gold : "#8effd9");
    star(c, 21, 16, 2, cream);
    for (const x of [11, 29]) star(c, x, 7, 2, gold);
    if (rank === 3) {
      panel(c, 14, 5, 14, 4, gold);
      star(c, 21, 4, 3, cream);
      box(c, 20, 26, 3, 6, gold);
    }
  }
}

export function paintChest(c: Pen) {
  panel(c, 1, 9, 33, 19, ink, 3);
  panel(c, 3, 10, 29, 15, "#b34663");
  for (const x of [5, 25]) box(c, x, 10, 5, 15, gold);
  panel(c, 1, 2, 33, 12, ink, 4);
  panel(c, 3, 4, 29, 8, "#ff8360");
  box(c, 6, 5, 23, 2, cream);
  coin(c, 17, 15);
}
