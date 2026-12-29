import type { GhostPath, GhostSummonKind } from "./types";

type Pose = "idle" | "float" | "charge" | "strike" | "retreat";

// 每行由暗到亮。轮廓、眼睛和牙齿共用颜色，保证在紫色走廊上也能读清表情。
const shades: Record<GhostPath, string[]> = {
  brute:     ["#8b2744", "#de3c46", "#ff7648", "#ffc665", "#fff19d"],
  frost:     ["#3754ac", "#438ce6", "#55d8fa", "#a3ffff", "#fcffff"],
  corrosive: ["#296152", "#4ea646", "#a2db35", "#e1ff6c", "#fff899"],
  shade:     ["#482379", "#8240be", "#bc67ef", "#ff8bde", "#ffc4ff"],
};

/** 每一帧是 24×24 像素的剪影。只在生成 48×48 纹理时绘制，镜像以两眼中线为轴。 */
export function paintGhost(
  ctx: CanvasRenderingContext2D,
  path: GhostPath,
  evolution: number,
  kind: GhostSummonKind | null,
  pose: Pose,
): void {
  const imp = kind === "imp";
  const clone = kind === "clone";
  const rank = Math.max(1, Math.min(7, evolution));
  const [d, m, h, l, a] = clone && path === "shade"
    ? ["#353170", "#6554b7", "#a690ed", "#bfccff", "#ffb5ef"]
    : shades[path];
  const ink: Record<string, string> = {
    "#": "#1b122f", v: "#382045", w: "#fff9df", g: "#ffbd4a", r: "#ff6084",
    d, m, h, l, e: pose === "strike" || pose === "charge" ? "#fff276" : a,
  };
  // 斜线换行，点留空。将同色横线合为一次 fillRect。
  function stamp(x: number, y: number, art: string, pair = false) {
    for (const row of art.split("/")) {
      for (let i = 0; i < row.length;) {
        const mark = row[i];
        let j = i + 1;
        while (row[j] === mark) j++;
        if (mark !== ".") {
          ctx.fillStyle = ink[mark];
          ctx.fillRect((x + i) * 2, y * 2, (j - i) * 2, 2);
          if (pair) ctx.fillRect((24 - x - j) * 2, y * 2, (j - i) * 2, 2);
        }
        i = j;
      }
      y++;
    }
  }
  const both = (x: number, y: number, art: string) => stamp(x, y, art, true);
  const floating = pose === "float";
  const charge = pose === "charge";
  const strike = pose === "strike";
  const flee = pose === "retreat";
  const y = charge ? 5 : strike ? 6 : floating || flee ? 3 : 4;

  if (imp) {
    // 小鬼是兜帽里探头的小夜灵，缝线尾巴在两帧之间摆动。
    stamp(floating ? 4 : 6, y + 9, floating
      ? "......#####/.....#dhhm#/##..#mhhmd#/#h##mhhmd#/.#mmmmdd#/..#ddd##/...###"
      : "...#####/..#mhhlh#/..#dhhhm#/...#dmhhm#/...#ddmhh##/....##dmmhh#/......#####");
    both(3, y, "..##...##/..#h###ll/.#lhhllhh/.#hhmmmmh/#hhmddddd/#hmdddddd/#hmd....v/#hmd...../#mmd...../#dmm...../.#dmhmmmm/..#ddhhhh/...######");
    both(5, y + 4, "..#####/.#vvvvv/#vvvvvv/#vvvvvv/#vvvvvv/.#vvvvv/..#####");
    both(7, y + 6, flee ? ".w./w.w/lll" : charge ? "w./.e/.." : strike ? "www/wew/eee" : "ww/we/ee");
    both(6, y + 9, "rr");
    stamp(11, y + 8, "##/rr");
    both(strike ? 4 : 2, y + (charge ? 6 : strike ? 11 : 9), ".##./#ll#/#hm#/.##.");
    return;
  }

  // 三阶长出侧鳍，六阶在侧鳍外镶上金边。
  if (rank >= 3) {
    const wing = {
      brute: "##/#l##/#hhm##/.#hmm#/##mmmd#/#lhmmd#/..#dd#/...##",
      frost: "..#/.#l#/#wlh#/#hlh#/#mhhm#/.#mhd#/#lmmmd#/.#dd##/..#",
      corrosive: ".##/#wl#/#hh#/.##/..###/.#wlh#/#lhhmm#/#hhmmd#/.#ddd#/..###",
      shade: ".###/#llh##/#hhmmd#/#mddmd#/#d#dmd#/#.#dmd#/.#mdd#/..#d#/...#",
    }[path];
    both(0, y + (floating ? 1 : 3), rank >= 6 ? wing.replaceAll("l", "g") : wing);
  }
  switch (path) {
    case "brute":
      // 胖嘟嘟的灶火鬼。进阶时牛角转为双叉。
      both(3, y, "....#####/..##lhhhh/.#lhhmmmm/#lhmmmmmm/#hmmddddd/#hmmddddd/#hmdddddd/#mmdddddd/#dmdddddd/#dmmddddd/.#dmmdddd/.#ddmmmmm/..#dhhmmm/..#mdhhmm/...#ddddd/....#####");
      both(rank >= 4 ? 0 : 2, y - 2, rank >= 4
        ? ".##...#/.#w#.#w#/#lw#.#g#/#lw##gg#/#gwwwg#/.#ggg#/..###"
        : ".#/#w#/#wg##/#gwwg#/.#gg#/..##");
      both(6, y + 10, "#wwmm#/.#w##/..#");
      break;
    case "frost":
      // 穿冰棱裙的雪精，长冠和冰刺沿对角线向外生长。
      both(4, y, ".....###/...##wll/..#lllhh/.#llhhhm/#llhhmmm/#lhhmmmm/#hhmmmmm/#hmmmmmm/#mhmmmmm/#mhhmmmm/#mhhlmmm/#mhlhlhh/#hhlmhll/#lhmmhmm/#hm##mh#/#m#..#m#/.#....#");
      both(rank >= 4 ? 1 : 3, y - 3, rank >= 4
        ? "....#/#..#w#/#l##wl#/#wl#lh#/.#wllh#/.#lhhm#/..#mmm#/...###"
        : ".#/.#w#/.#wl#/.#lh#/.#hm#/..##");
      break;
    case "corrosive":
      // 荧光史莱姆，前缘滴下毒液，泡泡错位浮动。
      both(2, y, "......####/....##lllh/...#llhhhh/..#llhhmmm/..#lhmmmmm/.#lhmmmmmm/.#hhmmmmmm/.#hmmmmmmm/.#mmmmmmmm/#hmmmmmmmm/#mhhmmmmmm/#mhllhmmmh/#mmhhllllh/#dmmmhhhmm/.#dddmmddd/..########");
      stamp(5, y + 14, "#hm#/.##");
      stamp(15, y + 14, "#lh#/#hm#/.##");
      stamp(3, y - 1, ".##/#wl#/#hm#/.##");
      stamp(14, y - 3, rank >= 4 ? "..###/.#wwlh#/#wlhhh#/#lhhhm#/.#mmm#/..###" : ".##/#wh#/#hm#/.##");
      if (rank >= 4) stamp(6, y - 3, ".###/#wll#/#lhm#/.#m#");
      break;
    case "shade":
      // 夜猫面具，披风逐阶展开。分身保留猫耳和两道横向残影。
      both(4, y, "...#####/..#lllhh/.#lhhmmm/#lhmmmmh/#hmmmmmm/#hmmdmmm/#mmdmmmm/#mdmmmmm/#dmmmmmm/#ddmmmmm/.#ddmmmm/.#hdmmmm/#hmmdddd/#mdd#dhm/#d##.#dm/##....#d/.......#");
      both(rank >= 4 ? 1 : 3, y - 2, rank >= 4
        ? "##/#h##/#lhm##/#lmmd##/#hmrvvd#/.#mrvvd#/.#mdddm/..#mm"
        : "#/#h##/#lhm#/#hmvd#/.#mrd#/.#hm");
      if (rank < 3) both(1, y + 5, ".###/#hhm#/#mmd#/#d#d#/#..#d#");
      break;
  }

  if (rank >= 2) {
    // 二阶获得围脖与坠饰，六阶变为金色护甲。
    both(5, y + 10, rank >= 6 ? "#gggwww/.#gghhg/..##gg#/....#w#/.....#" : "#llhhhh/.#hhmm#/..##mm#/....#l#/.....#");
  }
  both(5, y + 4, "..#####/.#vvvvv/#vvvvvv/#vvvvvv/#vvvvvv/.#vvvvv/..#####");
  if (flee) {
    both(7, y + 6, ".w./w.w/ll./hh.");
    stamp(11, y + 8, "ww");
  } else {
    const eye = {
      brute: "ww./.we/.ee",
      frost: ".w./wew/.e.",
      corrosive: ".ww/wee/.ee",
      shade: "ww./eee/.ee",
    }[path];
    both(7, y + 6, charge ? "w../.ee/..w" : strike ? "www/wew/eee" : eye);
    both(6, y + 9, "rr");
    if (strike) stamp(10, y + 8, "####/w##w/.rr.");
    else stamp(11, y + 9, charge ? "ww" : "rr");
  }
  // 五阶长出带护腕的大爪子。蓄力抬手，出击时双爪落在脸下。
  const hand = rank >= 5
    ? "..###/.#wlh#/#lhhhm#/#hmhmh#/#mmmmm#/.#gwg#/..###"
    : ".###/#lhh#/#hmm#/#mmd#/.###";
  both(charge ? 0 : strike || flee ? 3 : 1, charge ? 3 : strike ? 17 : y + (floating ? 7 : 9), hand);
  if (rank >= 6) both(0, floating ? 1 : 0, ".w./wgw/.w.");
  if (rank >= 7) {
    both(7, Math.max(0, y - 4), "....#/#..#w/#g##w/#gwgl/.#ggg/.#wwr/..###");
  } else if (rank >= 2) {
    both(10, y + 1, ".#/#l/#h/.#");
  }
  if (clone) {
    stamp(1, y + 8, "lllll");
    stamp(16, y + 11, "hhhhhhh");
  }
}

\n