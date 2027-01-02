import type { Fixture } from "./types";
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

// 40 像素底座、场景与操作面板共用同一张像素图。
export function paintFixture(c: Pen, key: Fixture, rank: number) {
  const accent = key === "needle" ? "#ff95af" : key === "coil" ? "#67e2ff" : key === "lens" ? "#bdff87"
    : rank === 3 ? "#ff8849" : rank === 2 ? "#92ffda" : "#ffc36c";
  panel(c, 0, 1, 40, 39, ink, 6);
  panel(c, 2, 2, 36, 35, accent, 5);
  panel(c, 4, 4, 32, 31, "#392953", 4);
  if (key === "needle") {
    // 斜穿粉色线轴的银针。
    panel(c, 8, 13, 13, 14, "#cd456d");
    for (const y of [11,26]) box(c, 7,y,15,3,gold);
    for (const y of [16,20,23]) box(c, 9,y,10,1,accent);
    for (let i=0; i<16; i++) box(c, 11+i, 29-i, 3, 2, cream);
    panel(c,25,8,7,8,cream);
    box(c,28,10,2,3,ink);
    box(c,21,11,8,2,accent);
  } else if (key === "coil") {
    panel(c,15,6,10,5,cream);
    panel(c,10,10,20,21,"#3d80af",3);
    box(c,12,13,16,14,"#214264");
    box(c,12,20,16,7,"#388bbe");
    box(c,12,28,16,2,accent);
    box(c,13,13,2,5,cream);
    for (let j=0;j<6;j++) {
      box(c,20-Math.floor(j/2),12+j,5,1,gold);
      box(c,20-Math.floor(j/2),19+j,4,1,cream);
    }
    box(c,17,17,9,3,gold);
  } else if (key === "lens") {
    for (let i=0;i<10;i++) box(c,21+i,20+i,4,3,"#f8a75a");
    panel(c,7,7,21,20,gold,5);
    panel(c,9,9,17,16,"#289c85",5);
    panel(c,11,10,13,11,accent,4);
    star(c,16,15,4,cream);
    star(c,30,9,2,accent);
  } else if (rank === 1) {
    panel(c,16,6,8,8,"#ff829c");
    panel(c,11,11,18,16,"#e54a61",5);
    box(c,13,14,4,9,"#ffa595");
    panel(c,8,23,24,5,gold);
    box(c,18,28,5,4,cream);
    star(c,25,17,3,cream);
  } else if (rank === 2) {
    for (const [x,y] of [[8,12],[16,8],[24,12]]) {
      panel(c,x,y,8,12,accent,3);
      star(c,x+4,y+3,4,cream);
    }
    panel(c,10,20,20,8,gold);
    panel(c,15,18,10,10,"#cf5582",3);
    box(c,18,20,4,4,cream);
  } else {
    panel(c,10,10,20,18,"#cc3a53",5);
    for (const y of [7,26]) panel(c,12,y,16,4,gold,1);
    box(c,18,29,4,4,accent);
    star(c,20,18,8,accent);
    star(c,20,18,5,cream);
  }
  for (let i=0; i<rank; i++) box(c,22-4*rank+8*i-4,33,5,3,accent);
}
