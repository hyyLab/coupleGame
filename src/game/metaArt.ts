import { paintBed, type SleepPose } from "./bedArt";
import { box, cream, gold, ink, panel, star } from "./defenseArt";
import type { Decor } from "../meta/catalog";

type Pen = CanvasRenderingContext2D;
const timber = "#783f49", wood = "#b4614e", trim = "#f3a264";
const pink = "#ff8592", mint = "#86efca";

// 只给宿舍照片里的兜帽和袖口换色，战斗纹理和床铺等级不受影响。
const pajamas = {
  coral: ["#a53555", "#ff7274", "#ffb09a", "#216072", "#46cdb6", "#a4f9d8"],
  lemon: ["#b95b2a", "#ffba3b", "#fff6a8", "#447133", "#9acc39", "#edff87"],
  berry: ["#75386d", "#e37dda", "#fffaff", "#51408c", "#9590ff", "#f3ddff"],
};

function portrait(d: Decor, alternate: boolean) {
  const bed = document.createElement("canvas");
  bed.width = 112;
  bed.height = 76;
  const c = bed.getContext("2d")!;
  const pose: SleepPose = alternate ? "breathe" : d.pose === "sleep" ? "rest" : d.pose;
  paintBed(c, { peach: 2, moon: 4, orbit: 5 }[d.bed], pose, pose);
  if (d.pajamas !== "coral") {
    const colors = new Map(pajamas.coral.map((color, i) =>
      [parseInt(color.slice(1), 16), parseInt(pajamas[d.pajamas][i].slice(1), 16)]));
    const img = c.getImageData(0, 0, bed.width, bed.height);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const to = colors.get(data[i] << 16 | data[i + 1] << 8 | data[i + 2]);
      if (to === undefined) continue;
      data[i] = to >> 16;
      data[i + 1] = (to >> 8) & 255;
      data[i + 2] = to & 255;
    }
    c.putImageData(img, 0, 0);
  }
  return bed;
}

function windowView(c: Pen, dawn: boolean) {
  panel(c, 81, 5, 94, 60, ink, 5);
  panel(c, 83, 7, 90, 56, wood, 4);
  box(c, 87, 10, 82, 49, dawn ? "#dc89ae" : "#302459");
  const sky = dawn ? ["#f39097", "#ffa08b", "#ffb080", "#ffc97a", gold, cream]
    : ["#433779", "#554898", "#6c61b7", "#9281ca", "#ed91a8", pink];
  for (let y = 0; y < 6; y++) box(c, 87, 30 + y * 5, 82, 5, sky[y]);
  for (let i = 0; i < 22; i++) star(c, 91 + i * 53 % 76, 13 + i * 11 % 27, i % 3 ? 0 : 1, cream);
  panel(c, 135, 14, 15, 15, "#ffe288", 4);
  if (!dawn) panel(c, 140, 12, 13, 13, "#302459", 4);
  for (let i = 0; i < 10; i++) {
    const top = 37 + i * 11 % 14;
    const x = 88 + 8 * i;
    box(c, x, top, 9, 59 - top, i % 2 ? ink : "#403263");
    for (let y = top + 3; y < 57; y += 5) box(c, x + 2, y, 2, 2, y % 2 ? gold : "#9481ee");
  }
  box(c, 126, 10, 4, 49, timber);
  box(c, 87, 31, 82, 3, timber);
  box(c, 87, 31, 82, 1, trim);
  for (const x of [79, 162]) {
    panel(c, x - 2, 7, 19, 55, ink);
    for (let y = 0; y < 52; y++) {
      const w = Math.min(16, 8 + Math.floor(Math.abs(33 - y) / 3));
      const left = x + (x > 128 ? 15 - w : 0);
      box(c, left, 8 + y, w, 1, "#a34364");
      box(c, left + 2, 8 + y, w - 4, 1, "#e76a7d");
      box(c, left + 3, 8 + y, 2, 1, "#ffab94");
    }
    box(c, x > 128 ? x + 5 : x - 2, 40, 12, 4, gold);
  }
  panel(c, 76, 59, 104, 6, ink);
  box(c, 78, 60, 100, 2, trim);
}

function flowers(c: Pen, x: number, y: number) {
  for (const i of [-1, 0, 1]) {
    const top = y - (i ? 11 : 16);
    box(c, x + i * 4, top, 2, y - top, "#2f7565");
    panel(c, x + i * 6 - 4, top, 9, 8, "#529263");
    box(c, x + i * 6 - 2, top, 5, 2, "#bcdf73");
    star(c, x + i * 6, top - 1, 2, i ? pink : gold);
  }
  panel(c, x - 7, y - 1, 16, 12, ink);
  box(c, x - 5, y + 1, 12, 8, "#ea7751");
  box(c, x - 7, y, 16, 3, "#ffc473");
}

function cabinet(c: Pen, style: Decor["furniture"]) {
  const top = style === "radio" ? 64 : 45;
  panel(c, 11, top, 44, 106 - top, ink, 3);
  box(c, 13, top + 2, 40, 98 - top, wood);
  box(c, 15, top + 4, 36, 94 - top, "#4a2940");
  for (let y = 96; y >= top + 12; y -= 16) {
    if (style === "books") {
      for (let i = 0; i < 7; i++) {
        const h = 7 + (i * y + i) % 6;
        box(c, 16 + 5 * i, y - h, 4, h, ["#d25961", "#5eb3a4", "#e99e56"][(i + y) % 3]);
        box(c, 16 + 5 * i, y - h + 2, 4, 1, gold);
      }
    } else if (style === "garden") {
      for (const x of [23, 41]) {
        box(c, x - 4, y - 6, 9, 6, trim);
        panel(c, x - 5, y - 12, 11, 7, "#5fb579");
        star(c, x, y - 11, 2, x === 23 ? "#d3f180" : pink);
      }
    } else {
      box(c, 17, y - 11, 32, 10, timber);
      box(c, 30, y - 9, 6, 2, gold);
    }
    box(c, 14, y, 38, 2, trim);
  }
  panel(c, 9, top - 2, 48, 6, ink);
  box(c, 11, top, 44, 2, trim);
  if (style === "radio") {
    panel(c, 16, 51, 33, 11, ink);
    box(c, 18, 53, 29, 6, "#ae6051");
    box(c, 22, 49, 19, 3, "#281d39");
    box(c, 24, 55, 9, 2, gold);
    box(c, 40, 40, 3, 12, gold);
    for (let i = 0; i <= 11; i++) box(c, 31 + i, 30 + i, 2, 24 - i * 2, i % 3 ? "#ef903d" : gold);
    panel(c, 23, 29, 12, 25, gold, 4);
    panel(c, 25, 32, 8, 19, "#ae523b", 3);
    star(c, 18, 37, 2, cream);
  } else flowers(c, 33, 32);
}

function lamp(c: Pen) {
  panel(c, 189, 78, 36, 31, ink, 4);
  box(c, 192, 81, 30, 22, timber);
  for (const y of [82, 92]) {
    box(c, 193, y, 28, 9, wood);
    box(c, 205, y + 3, 4, 2, gold);
  }
  box(c, 187, 78, 40, 3, trim);
  const glow = c.createRadialGradient(207, 56, 3, 207, 56, 49);
  glow.addColorStop(0, "#ffda73bf");
  glow.addColorStop(1, "#ffa34100");
  c.fillStyle = glow;
  c.fillRect(158, 7, 98, 98);
  panel(c, 196, 72, 22, 6, ink);
  box(c, 199, 73, 16, 3, gold);
  box(c, 204, 54, 6, 19, wood);
  box(c, 205, 54, 2, 19, gold);
  for (let i = 0; i < 7; i++) {
    box(c, 197 - i, 42 + i * 3, 20 + 2 * i, 4, ink);
    box(c, 199 - i, 43 + i * 3, 16 + 2 * i, 3, i < 5 ? "#ffbb58" : "#ff923f");
    box(c, 201 - i, 43 + i * 3, 4, 3, cream);
  }
  box(c, 192, 61, 30, 2, cream);
}

function pet(c: Pen, kind: Decor["pet"], alternate: boolean) {
  if (kind === "none") return;
  const cat = kind === "tabby" || kind === "tuxedo";
  const coat = { tabby: "#ffaf49", tuxedo: "#514464", puppy: "#ffe5ad", shiba: "#df7542" }[kind];
  const ear = cat ? coat : "#a75c43";
  c.save();
  c.translate(205, 115);
  panel(c, -19, 11, 39, 7, "#45243a88", 3);
  panel(c, 8, alternate ? -3 : 1, 13, 11, ink, 3);
  panel(c, 10, alternate ? -1 : 3, 9, 7, coat);
  panel(c, -12, -4, 25, 20, ink, 4);
  panel(c, -10, -3, 21, 17, coat, 4);
  panel(c, -5, 1, 11, 12, cream);
  for (const s of [-1, 1]) {
    panel(c, s * 8 - 4, 11, 9, 5, ink, 1);
    box(c, s * 8 - 2, 12, 5, 3, cream);
    const x = s * 11;
    if (cat) {
      for (let i = 0; i < 9; i++) {
        box(c, x - 1 - i, -19 + i * 2, 3 + 2 * i, 2, ink);
        if (i > 0) box(c, x - i, -19 + i * 2, 1 + 2 * i, 2, i > 2 ? pink : coat);
      }
    } else {
      panel(c, x - 7, -13, 15, 17, ink, 4);
      panel(c, x - 5, -11, 11, 13, ear, 3);
    }
  }
  panel(c, -14, -14, 29, 21, ink, 5);
  panel(c, -12, -12, 25, 17, coat, 4);
  if (cat) for (const x of [-4, 0, 4]) box(c, x, -12, 2, x ? 3 : 5, timber);
  panel(c, -6, -2, 13, 7, cream);
  for (const x of [-7, 7]) {
    box(c, x - 2, -5, 5, alternate ? 2 : 4, ink);
    if (!alternate) box(c, x - 1, -5, 2, 1, cream);
    box(c, x - 2, 0, 4, 2, pink);
  }
  box(c, -2, -1, 5, 2, ink);
  box(c, 0, 1, 1, 2, ink);
  if (!cat) box(c, -1, 2, 3, 3, pink);
  box(c, -8, 6, 17, 3, cat ? mint : "#ed5269");
  box(c, -1, 7, 3, 4, gold);
  c.restore();
}

/** 独立的 256 × 144 相片。动画只需要交替展示两帧。 */
export function paintDorm(c: Pen, d: Decor, alternate = false, dawn = false) {
  const wall = { grape: ["#614071", "#744879"], tide: ["#23617a", "#378596"], rose: ["#974966", "#b7536c"] }[d.wall];
  box(c, 0, 0, 256, 144, wall[0]);
  for (let x = 0; x < 256; x += 12) {
    box(c, x, 0, d.wall === "tide" ? 6 : 2, 76, wall[1]);
    for (let y = 10; y < 74; y += 12) {
      if (d.wall === "rose") star(c, x + 5, y, 2, "#ffa494");
      if (d.wall === "grape") box(c, x, y, 12, 2, wall[1]);
    }
  }
  for (let x = 0; x < 256; x += 4) {
    const y = Math.round(6 + 12 * Math.abs(Math.sin(x * Math.PI / 84)));
    box(c, x, y, 5, 2, ink);
    if (x % 16 === 8) panel(c, x - 1, y + 1, 5, 5, x % 32 === 8 ? gold : cream, 1);
  }
  box(c, 0, 72, 256, 72, timber);
  box(c, 0, 73, 256, 2, trim);
  const floor = { oak: ["#b55845", "#c96d4e"], chess: ["#57487c", "#9280b2"], cream: ["#e09e75", "#efba85"] }[d.floor];
  const width = d.floor === "oak" ? 46 : 23;
  for (let row = 0; row < 6; row++) for (let i = -1; i < 12; i++) {
    const x = width * i + (d.floor === "chess" ? 0 : row % 2 * 12);
    box(c, x, 80 + row * 12, width - 1, 11, floor[(i + row + 1) % 2]);
    box(c, x, 80 + row * 12, width - 1, 1, "#ffdc9e55");
    if (d.floor === "oak") box(c, x + 10, 85 + row * 12, 15, 1, "#8e4542");
  }
  panel(c, 59, 92, 138, 45, timber, 7);
  panel(c, 61, 94, 134, 40, "#b73659", 7);
  for (let x = 69; x <= 189; x += 5) box(c, x, 131, 2, 5, trim);
  box(c, 66, 129, 124, 2, gold);
  windowView(c, dawn);
  cabinet(c, d.furniture);
  lamp(c);
  flowers(c, 238, 94);
  c.drawImage(portrait(d, alternate), 72, 51);
  if (d.pose === "turn") {
    const y = alternate ? 48 : 44;
    box(c, 122, y, 5, 3, pink);
    box(c, 129, y, 5, 3, pink);
    for (let i = 0; i < 6; i++) box(c, 122 + i, y + 3 + i, 12 - i * 2, 1, pink);
  }
  pet(c, d.pet, alternate);
}
