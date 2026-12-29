import type { NightRoom } from "./types";

/** 640 × 360 静态底图，仅创建场景或锁定房型时绘制。 */
export function paintRoom(ctx: CanvasRenderingContext2D, room?: NightRoom, width = 0): void {
  ctx.save();
  const ink = "#25172e";
  // 只给地板木纹和旧砖用固定种子，同一地点每次进入保持一致。
  let seed = 732;
  function rand(size: number) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * size);
  }
  function box(x: number, y: number, w: number, h: number, fill: string | CanvasGradient) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
  }
  function shade(x: number, y: number, w: number, h: number, top: string, bottom: string) {
    const gradient = ctx.createLinearGradient(0, y, 0, y + h);
    gradient.addColorStop(0, top);
    gradient.addColorStop(1, bottom);
    box(x, y, w, h, gradient);
  }
  function light(x: number, y: number, r: number, color: string) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, color);
    glow.addColorStop(1, color.slice(0, 7) + "00");
    box(x - r, y - r, 2 * r, 2 * r, glow);
  }
  function round(x: number, y: number, w: number, h: number, c: string, cut = 2) {
    box(x + cut, y, w - 2 * cut, h, c);
    box(x, y + cut, w, h - 2 * cut, c);
  }
  function star(x: number, y: number, c: string, r = 2) {
    box(x - r, y, 2 * r + 1, 1, c);
    box(x, y - r, 1, 2 * r + 1, c);
  }
  function flip(draw: () => void) {
    draw();
    ctx.save();
    ctx.translate(640, 0);
    ctx.scale(-1, 1);
    draw();
    ctx.restore();
  }

  // 午夜走廊。留出中央进攻路线，破砖和碎纸靠两侧。
  box(0, 0, 640, 360, "#211934");
  for (let y = -9; y < 360; y += 23) {
    for (let x = -16; x < 640; x += 42) {
      round(x, y, 41, 22, "#302951", 1);
      round(x + 1, y + 1, 39, 19, ["#403966", "#3b355f", "#39335c", "#433961"][rand(4)], 1);
      box(x + 2, y, rand(28) + 8, 1, "#5b507c");
      if (rand(4) === 0) {
        const dx = x + rand(19) + 8;
        for (let j = 0; j < 5; j++) box(dx + [2, 0, -2, 0, -3][j], y + j * 2, 3, 2, "#2b2445");
      }
    }
  }
  shade(0, 0, 640, 114, "#14152bd9", "#27245600");

  function bricks(x: number, y: number, w: number, h: number) {
    box(x, y, w, h, "#19162f");
    for (let j = 0; j < h; j += 13) {
      for (let i = j % 2 ? -16 : 0; i < w; i += 32) {
        const dx = Math.max(0, i);
        const size = Math.min(w, i + 31) - dx;
        round(x + dx, y + j, size, 12, ["#312849", "#383055", "#272342", "#302847"][rand(4)], 1);
        box(x + dx + 2, y + j, size - 4, 1, "#493966");
      }
    }
  }

  // 透过楼道小窗与两侧大拱窗眺望同一座夜城。
  function skyline(x: number, base: number, w: number, height: number) {
    for (let i = 0; i < w;) {
      const h = 5 + rand(height);
      const width = Math.min(w - i, 5 + rand(11));
      box(x + i, base - h, width, h, "#2b2756");
      if (width > 7) box(x + i + 3, base - h - 4, 2, 5, "#2b2756");
      for (let j = 3; j < h; j += 4) {
        if (!rand(3)) box(x + i + 2, base - j, 2, 2, "#ca9fe0");
      }
      i += width;
    }
  }
  flip(() => {
    bricks(0, -3, 244, 53);
    box(0, 46, 244, 11, "#18132b");
    box(0, 48, 244, 3, "#4f426f");
    shade(0, 57, 240, 13, "#0d0a22af", "#17133200");
    for (const x of [31, 157, 236]) {
      box(x, 0, 10, 56, "#151329");
      box(x + 2, 0, 3, 54, "#49386a");
      box(x - 1, 42, 12, 4, "#46365e");
    }
    box(59, 0, 91, 46, "#18132e");
    shade(64, 0, 82, 39, "#4650a6", "#b492e3");
    skyline(64, 39, 82, 16);
    for (const x of [83, 104, 125]) box(x, 0, 3, 40, "#211c44");
    box(64, 12, 82, 3, "#211c44");
    box(57, 41, 96, 3, "#716098");
    box(59, 44, 91, 2, "#403769");
    for (let i = 0; i < 48; i++) {
      for (const x of [64, 85, 106, 127]) {
        box(x + Math.floor(i * 0.7), 57 + i, 17, 1, i < 15 ? "#8693ff37" : "#9497ff1a");
      }
    }
    // 老式灯管与电线。
    for (let i = 0; i < 14; i++) box(161 + i * 4, Math.round(13 * Math.sin(i / 5)), 5, 2, "#161226");
    box(189, 12, 44, 12, "#17142c");
    box(191, 14, 40, 7, "#605b95");
    box(194, 16, 34, 4, "#999aff");
    box(196, 17, 30, 2, "#e0faff");
    light(211, 18, 42, "#858cff77");
    light(214, 63, 56, "#807aee41");
    box(243, 58, 2, 64, "#211936");
    box(246, 58, 1, 64, "#6b5a83");
    for (const y of [67, 90, 113]) {
      box(241, y - 2, 6, 6, "#342846");
      star(244, y, "#847399");
    }
  });

  // 边窗的弧顶逐行收边，保留像素阶梯。
  function arch(x: number, y: number, r: number, bottom: number, color: string) {
    box(x - r, y, r * 2, bottom - y, color);
    for (let j = 0; j < r; j += 2) {
      const dx = Math.round(Math.sqrt(r * r - j * j));
      box(x - dx, y - j - 2, dx * 2, 2, color);
    }
  }
  function towerWindow(x: number, moon: boolean) {
    bricks(x - 72, 128, 144, 154);
    arch(x, 202, 61, 272, "#100e23");
    arch(x, 202, 58, 265, "#5b4981");
    arch(x, 202, 54, 264, "#171531");
    arch(x, 202, 49, 260, "#323782");
    shade(x - 49, 201, 98, 57, "#323782", "#b380d5");
    for (let i = 0; i < 34; i++) {
      const dx = rand(90) - 45;
      const dy = 157 + rand(69);
      if (dx * dx + (dy - 201) ** 2 < 44 ** 2) box(x + dx, dy, 1, 1, "#b4adf8");
    }
    if (moon) {
      light(x - 18, 188, 42, "#7da1ffbf");
      for (let y = -15; y <= 15; y++) {
        const w = Math.round(Math.sqrt(15.5 ** 2 - y * y));
        box(x - w - 18, 188 + y, 2 * w, 1, "#c6d9ff");
      }
      round(x - 29, 181, 6, 6, "#a5bdff");
      round(x - 26, 190, 4, 4, "#a5bdff", 1);
    } else {
      for (const [dx, y] of [[-33, 195], [10, 171], [28, 209]]) star(x + dx, y, "#eabaff");
      // 山尖上的钟楼。
      box(x + 11, 210, 19, 42, "#211c4f");
      for (let i = 0; i < 10; i++) box(x + 10 + i, 208 - i * 3, 21 - i * 2, 3, "#211c4f");
      round(x + 16, 211, 9, 9, "#ffc7a1");
      box(x + 20, 213, 1, 3, ink);
      box(x + 20, 215, 3, 1, ink);
    }
    for (let i = 0; i < 8; i++) {
      const start = x - 48 + rand(60);
      round(start, 198 + rand(32), 12 + rand(25), 4, "#beb2ff40", 1);
    }
    skyline(x - 49, 258, 98, 26);
    for (const dx of [-35, 0, 35]) box(x + dx - 2, dx ? 167 : 151, 4, dx ? 94 : 110, "#17142f");
    box(x - 49, 201, 98, 5, "#17142f");
    box(x - 49, 205, 98, 1, "#7161aa");
    box(x - 61, 258, 122, 14, "#18132c");
    box(x - 61, 258, 122, 3, "#7663a4");
    box(x - 56, 263, 112, 3, "#43345d");
    box(x - 72, 276, 144, 8, "#161328");
    light(x, 263, 68, "#807bea32");
  }
  towerWindow(72, true);
  towerWindow(568, false);
  flip(() => {
    box(0, 119, 164, 10, "#151125");
    box(0, 120, 164, 2, "#5e507d");
    box(0, 124, 164, 2, "#35294a");
    shade(0, 129, 154, 30, "#100f25cf", "#100f2500");
    for (const x of [0, 135]) {
      box(x, 115, 20, 172, "#130f24");
      box(x + 4, 126, 12, 148, "#302747");
      box(x + 6, 128, 3, 142, "#45365f");
      for (const y of [116, 135, 264, 276]) {
        box(x - 3, y, 26, 13, "#1a162b");
        box(x - 2, y, 24, 8, "#423559");
        box(x - 2, y, 24, 2, "#645282");
      }
    }
    shade(0, 287, 157, 73, "#18152a36", "#120e22ea");
    for (const [x, y] of [[36, 305], [49, 310], [106, 315], [111, 312], [13, 81], [157, 96]]) {
      box(x, y, 6, 3, "#1e1935");
      box(x + 1, y - 2, 4, 3, "#615477");
    }
    // 窗台和天花板垂下的藤蔓。
    for (const [x, y, h] of [[50, 129, 24], [104, 129, 46], [113, 129, 27], [26, 262, 31], [36, 261, 15]]) {
      for (let i = 0; i < h; i += 5) {
        const dx = x + Math.round(Math.sin(i / 6) * 3);
        box(dx, y + i, 3, 6, "#18152c");
        box(dx + (i % 2 ? 2 : -4), y + i, 5, 4, "#302b53");
        box(dx + (i % 2 ? 5 : -4), y + i, 2, 2, "#4d5484");
      }
    }
  });
  // 看月亮的猫，和在窗外偷看的小幽灵。
  round(76, 237, 17, 21, "#131126", 4);
  round(72, 226, 20, 17, "#131126", 3);
  for (const x of [73, 86]) {
    for (let j = 0; j < 5; j++) box(x + Math.floor(j / 2), 226 - j, 6 - j, 2, "#131126");
  }
  box(74, 229, 2, 7, "#7470ac");
  box(78, 242, 12, 2, "#8f4a66");
  round(88, 252, 15, 5, "#131126", 1);
  box(100, 247, 4, 7, "#131126");
  for (const [x, y] of [[544, 235], [557, 244]]) {
    round(x - 8, y - 6, 16, 14, "#ac9ee2", 4);
    box(x - 8, y + 2, 16, 7, "#ac9ee2");
    for (const i of [-8, -2, 4]) box(x + i, y + 8, 4, 3, "#ac9ee2");
    for (const i of [-5, 2]) box(x + i, y - 1, 3, 4, "#392f60");
  }
  box(0, 122, 640, 238, "#130e2836");

  // 宿舍内侧：蜂蜜色榫接木地板，灯下留出两排建筑位。
  round(152, 117, 336, 243, "#120d2099", 6);
  round(160, 121, 320, 235, ink, 4);
  box(164, 126, 312, 224, "#733936");
  for (let j = 0; j < 15; j++) {
    const y = 154 + 13 * j;
    for (let x = 169; x < 471;) {
      const w = Math.min(471 - x, 44 + rand(39));
      const color = ["#d57c4f", "#dd8754", "#d87f4b", "#ce764a", "#da8551"][rand(5)];
      box(x, y, w, 13, "#a2503e");
      box(x, y, w - 1, 12, color);
      box(x, y, w - 1, 1, "#f3ac6f");
      if (w > 19) {
        for (let i = 0; i < 3; i++) {
          const len = 4 + rand(14);
          box(x + rand(w - len), y + 2 + rand(9), len, 1, i ? "#a2412e36" : "#ffd68466");
        }
        box(x + 2, y + 6, 1, 1, "#944334");
      }
      x += w;
    }
  }
  shade(168, 152, 304, 50, "#521931cc", "#7a252000");
  shade(168, 305, 304, 42, "#56203400", "#562034aa");
  light(320, 215, 126, "#ffce6f45");
  // 圆角织物地毯与流苏。
  for (let x = 250; x < 390; x += 4) box(x, 261, 2, 83, "#f4af74");
  round(243, 264, 154, 78, "#762f45", 7);
  round(245, 266, 150, 74, "#d95956", 6);
  round(248, 268, 144, 70, "#ffb46e", 5);
  round(250, 270, 140, 66, "#b24352", 4);
  for (const y of [277, 302, 327]) {
    for (const x of [257, 382]) {
      star(x, y, "#ffb473", 3);
      box(x - 1, y - 1, 3, 3, "#ffb473");
    }
  }

  // 背墙、护墙板和窗帘。
  box(163, 123, 314, 36, "#4d2430");
  box(165, 126, 310, 28, "#b65845");
  box(165, 128, 310, 2, "#763537");
  for (let x = 168; x < 470; x += 8) {
    box(x, 130, 3, 22, "#d36d4a");
    box(x, 145, 7, 7, "#84363b");
  }
  box(166, 151, 308, 2, "#ef9b57");
  box(166, 154, 308, 2, "#8c4032");
  box(166, 124, 308, 2, "#eba35f");
  box(165, 346, 310, 6, "#763336");
  box(165, 346, 310, 2, "#f39c53");
  box(166, 350, 308, 1, "#aa4d3a");
  flip(() => {
    box(162, 125, 9, 227, "#6c3035");
    box(164, 128, 4, 221, "#b95b3e");
    box(167, 130, 1, 217, "#ee9356");
    box(170, 155, 2, 191, "#481c2a");
    box(172, 158, 4, 187, "#67253244");
    for (const y of [122, 155, 338]) {
      round(160, y, 15, 15, ink);
      round(162, y + 1, 11, 11, "#a54c37");
      box(163, y + 1, 9, 2, "#f7ad56");
      box(166, y + 5, 3, 3, "#6c2e2d");
    }
    // 小窗和系带窗帘。
    box(188, 125, 50, 31, ink);
    shade(191, 128, 44, 23, "#36336e", "#8a8bdb");
    star(204, 138, "#b1d5ff", 1);
    star(221, 133, "#e9daff", 1);
    box(211, 128, 3, 23, "#542e44");
    box(195, 140, 34, 2, "#542e44");
    box(186, 152, 54, 2, "#f8b168");
    for (let i = 0; i < 28; i++) {
      const w = 5 + Math.floor(Math.abs(17 - i) * 0.6);
      const y = 127 + i;
      for (const x of [186, 240 - w]) {
        box(x, y, w, 1, "#6b263a");
        box(x + 1, y, w - 2, 1, "#cf4351");
        box(x + 2, y, 1, 1, "#ff7a67");
      }
    }
    for (const x of [185, 233]) box(x, 143, 8, 3, "#ffc05b");
    round(183, 123, 60, 5, ink, 1);
    box(185, 124, 56, 2, "#ed9354");
    // 门边的黄铜壁灯、下垂的小灯串。
    box(275, 131, 12, 18, "#672d36");
    round(276, 132, 10, 14, "#f9a754");
    box(278, 133, 6, 11, "#fff4ae");
    box(275, 144, 12, 2, "#773130");
    light(281, 138, 35, "#ffcf6888");
    for (let j = 0; j < 16; j++) {
      const x = 240 + j * 2;
      const y = 126 + Math.round(Math.sin((Math.PI * j) / 15) * 10);
      box(x, y, 2, 2, "#5c2531");
      if (j % 4 === 2) {
        box(x - 1, y + 2, 3, 4, "#ffce51");
        box(x, y + 2, 1, 3, "#fff9ba");
        light(x, y + 3, 10, "#ffdf665e");
      }
    }
  });

  // 床头柜、褶皱灯罩和抽屉把手。
  function nightstand(x: number) {
    round(x - 18, 319, 36, 9, "#762f3677", 4);
    for (const dx of [-13, 9]) box(x + dx, 317, 5, 7, ink);
    box(x - 15, 301, 30, 20, ink);
    for (const y of [306, 313]) {
      box(x - 13, y, 26, 6, "#b35b3c");
      box(x - 13, y, 26, 1, "#e88a54");
      box(x - 3, y + 1, 6, 3, "#6b2a29");
      box(x - 2, y + 1, 4, 2, "#ffd46f");
    }
    box(x - 17, 299, 34, 7, ink);
    box(x - 16, 300, 32, 4, "#e2854e");
    box(x - 16, 300, 32, 1, "#ffd894");
    round(x - 8, 297, 16, 4, ink, 1);
    box(x - 6, 298, 12, 2, "#f09a4c");
    box(x - 2, 287, 4, 11, ink);
    box(x - 1, 289, 2, 9, "#f5b857");
    for (let j = 0; j < 7; j++) {
      const w = 7 + j;
      box(x - w, 278 + j * 2, w * 2, 2, "#742f32");
      if (j) box(x - w + 2, 278 + j * 2, w * 2 - 4, 2, "#ffcd5b");
      if (j) box(x - w + 5, 278 + j * 2, 3, 2, "#fff19b");
    }
    box(x - 13, 292, 26, 2, "#99382f");
    box(x - 10, 292, 20, 1, "#ffe088");
    box(x + 8, 293, 1, 4, ink);
    light(x, 288, 63, "#ffb42885");
    light(x, 290, 29, "#fff27680");
  }
  if (room) {
    // 新房的床边和后排用于生产。暖灯阁两侧是书柜，星空厅延伸到外墙。
    // 完整铺到最外排格子下方，中央走道和床始终保持原尺寸。
    if (width > 3) flip(() => {
      const edge = 320 - width * 42 - 32;
      box(edge - 5, 122, 183 - edge, 232, ink);
      box(edge, 126, 178 - edge, 224, "#763c44");
      for (let y = 157; y < 346; y += 13) {
        box(edge + 3, y, 175 - edge, 12, ["#ce764a", "#de804d", "#d57c4f"][rand(3)]);
        box(edge + 3, y, 175 - edge, 1, "#f6ac69");
        box(edge + 5 + rand(142 - edge), y, 1, 12, "#984139");
      }
      for (let x = edge + 4; x < 167; x += 12) {
        box(x, 129, 9, 22, "#bc5a48");
        star(x + 4, 140, "#ffcb81", 2);
      }
      box(edge, 153, 178 - edge, 2, "#ffb775");
      box(edge, 347, 178 - edge, 2, "#ffb775");
    });
    if (room === "loft" || width === 3) {
      for (const x of [194, 446]) {
        light(x, 215, 94, "#cc93ff55");
        for (let i = 0; i < 6; i++) star(x - 17 + rand(35), 168 + rand(166), "#ffe1be", 2);
      }
      ctx.restore();
      return;
    }
    flip(() => {
      box(206, 157, 6, 189, "#673137");
      box(209, 157, 2, 189, "#e69453");
      for (let y = 163; y < 270; y += 34) {
        box(173, y, 33, 30, "#512b38");
        for (let j = 0; j < 5; j++) {
          const h = rand(9) + 12;
          box(176 + 6 * j, y + 26 - h, 5, h, ["#c85751", "#518690", "#eda252"][rand(3)]);
          box(176 + 6 * j, y + 23 - h, 5, 2, "#ffd488");
        }
        box(173, y + 26, 33, 3, "#da8355");
      }
    });
    nightstand(450);
    nightstand(190);
    ctx.restore();
    return;
  }
  nightstand(235);
  nightstand(405);

  // 书、盆栽和熊玩偶。
  function books(x: number, y: number) {
    for (const [j, color] of ["#984053", "#4a7484", "#e5985e"].entries()) {
      const dx = x + (j === 1 ? 2 : 0);
      box(dx - 1, y - 5 * j, 18, 7, ink);
      box(dx, y + 1 - 5 * j, 16, 5, color);
      box(dx + 5, y + 2 - 5 * j, 11, 2, "#ffe2ac");
    }
  }
  function plant(x: number, y: number) {
    round(x - 12, y + 10, 25, 7, "#6d2f3699");
    box(x - 8, y + 2, 16, 12, ink);
    box(x - 6, y + 2, 12, 10, "#bb5746");
    box(x - 5, y + 3, 3, 9, "#eb8751");
    box(x - 10, y - 2, 20, 7, ink);
    box(x - 9, y, 18, 3, "#fbad71");
    for (const [dx, dy] of [[-10, -14], [2, -21], [-3, -10]]) {
      round(x + dx - 1, y + dy - 1, 12, 11, ink, 3);
      round(x + dx, y + dy, 10, 9, "#378671");
      box(x + dx + 2, y + dy + 1, 6, 2, "#95c56a");
      box(x + dx + 1, y + dy + 3, 2, 2, "#95c56a");
      box(x + dx + 3, y + dy + 6, 3, 3, "#34645a");
    }
  }
  plant(182, 226);
  plant(455, 307);
  books(448, 224);
  books(427, 327);
  books(211, 267);
  round(176, 320, 40, 10, "#742b3680", 4);
  round(181, 300, 28, 23, ink, 5);
  round(183, 302, 24, 19, "#bb633e", 4);
  round(188, 306, 14, 15, "#ffbc77", 4);
  for (const x of [179, 200]) {
    for (const y of [280, 312]) {
      round(x, y, 12, 12, ink, 3);
      round(x + 2, y + 2, 8, 8, "#cf7242");
      box(x + 4, y + 4, 4, 4, "#f59762");
    }
  }
  round(180, 284, 31, 22, ink, 5);
  round(182, 286, 27, 18, "#e68d51", 4);
  box(187, 286, 14, 2, "#ffc177");
  for (const x of [187, 201]) box(x, 293, 3, 4, ink);
  round(190, 296, 11, 7, "#ffe19a");
  box(194, 297, 3, 3, ink);
  box(187, 305, 16, 3, "#bd354a");
  box(192, 306, 6, 4, "#ff5871");
  ctx.restore();
}
