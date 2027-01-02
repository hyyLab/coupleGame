import type { EventKind } from "./coop";
import type { ExploreState } from "./types";

export const BAG_LIMIT = 2;
export const WALK_MS = 200;

export function exposed(e: ExploreState | undefined, elapsed: number) {
  return !!e && ((e.openUntil > 0 && elapsed <= e.openUntil) || e.out.every(Boolean));
}

// 每版只建一次地形和路径缓存。相同的地标同时用于服务端、画布和快捷键。
function layout(wide: boolean) {
  const MAP = wide ? [
    "....###.###....",
    "...............",
    "#..##.#.#.##..#",
    "...##.....##...",
    "...............",
    "...##.....##...",
    "#..##.#.#.##..#",
    "...............",
    "....###.###....",
  ] : [
    "....#.#....",
    "...........",
    "##.##.##.##",
    "...........",
    "##.##.##.##",
    "...........",
    "....#.#....",
  ];
  const COLS = MAP[0].length;
  const cell = (x: number, y: number) => y * COLS + x;
  const mid = (COLS - 1) / 2, bottom = MAP.length - 1, lane = bottom / 2;
  const HOME = cell(mid, bottom);
  const LOCKERS = wide
    ? [cell(5, 1), cell(4, 4), cell(10, 4), cell(7, 6), cell(9, 1), cell(2, 7), cell(12, 7)]
    : [cell(5, 1), cell(3, 3), cell(7, 3), cell(5, 4)];
  const FINDS = [
    { name: "废弃教室", at: cell(1, 0), gold: 180, bolt: 0, repair: 0, parts: wide ? 2 : 0 },
    { name: "神秘商店", at: cell(COLS - 2, 0), gold: 60, bolt: 20, repair: 0, parts: wide ? 2 : 0 },
    { name: "邻居宿舍", at: cell(1, bottom), gold: 90, bolt: 0, repair: 0, parts: wide ? 1 : 0 },
    { name: "医务室", at: cell(wide ? 11 : 9, bottom), gold: 30, bolt: 5, repair: 120, parts: wide ? 1 : 0 },
  ];
  const PLATES = [cell(mid - 1, bottom - 1), cell(mid + 1, bottom - 1)];
  const CHEST = cell(mid, lane), HIDDEN = cell(mid, 0), TRANSFER = cell(mid, bottom - 1);
  const west = cell(2, lane), east = cell(COLS - 3, lane);
  const SITES: Partial<Record<EventKind, number[]>> = {
    outage: [east], red: [west, east],
    meteor: wide ? [cell(2, 1), cell(11, 7), cell(3, 7)] : [cell(2, 1), cell(8, 5), cell(2, 5)],
    help: [west], vault: [cell(mid, 2)], relay: [west],
  };
  const patrolStart = cell(0, wide ? 5 : lane), patrolEnd = cell(COLS - 1, wide ? 5 : lane);
  const warden = cell(mid, 1);
  function walkable(i: number) {
    return Number.isInteger(i) && i >= 0 && MAP[Math.floor(i / COLS)]?.[i % COLS] === ".";
  }
  function adjacent(a: number, b: number) {
    return Math.abs(a % COLS - b % COLS) + Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS)) <= 1;
  }
  function contents(bag: number[]) {
    return bag.reduce((total, i) => {
      const find = FINDS[i];
      total.gold += find.gold;
      total.bolt += find.bolt;
      total.repair += find.repair;
      total.parts += find.parts;
      return total;
    }, { gold: 0, bolt: 0, repair: 0, parts: 0 });
  }

  // 逆向 BFS 按目标缓存距离，最大地图 135 格，最长路径远小于 127。
  const distances = new Map<number, Int8Array>();
  function neighbors(i: number) {
    return [i - COLS, i + COLS, i - 1, i + 1].filter(j => walkable(j) && adjacent(i, j));
  }
  function routes(to: number) {
    const known = distances.get(to);
    if (known) return known;
    const dist = new Int8Array(COLS * MAP.length).fill(-1);
    dist[to] = 0;
    const queue = [to];
    for (const i of queue) for (const j of neighbors(i)) {
      if (dist[j] !== -1) continue;
      dist[j] = dist[i] + 1;
      queue.push(j);
    }
    distances.set(to, dist);
    return dist;
  }

  function nextCell(from: number, to: number) {
    const dist = routes(to);
    return neighbors(from).find(i => dist[i] === dist[from] - 1) ?? from;
  }

  const px = (i: number) => 320 + (i % COLS - mid) * 40;
  const py = (i: number) => 60 + Math.floor(i / COLS) * 40;
  return { wide, MAP, COLS, cell, HOME, LOCKERS, FINDS, PLATES, CHEST, HIDDEN, TRANSFER, SITES,
    patrolStart, patrolEnd, warden, walkable, adjacent, contents, routes, nextCell, px, py, lane, height: 80 + MAP.length * 40 };
}

export const legacy = layout(false);
export const campus = layout(true);
export type ExploreMap = typeof campus;
export const mapFor = (e: ExploreState) => e.p10 ? campus : legacy;

export const SALVO = 1;
export const ARMOR = 2;
export const TACTIC_PERCENT = 20;
export function tacticsText(mask: number) {
  return [mask & SALVO && "炮伤 +"+TACTIC_PERCENT+"%", mask & ARMOR && "门床减伤 "+TACTIC_PERCENT+"%"].filter(Boolean).join(" · ");
}

// 普通物资在回家时按当时的门上限结算。路线、背包预览和 Worker 共用一份报价。
export function cargo(e: ExploreState, bag: number[], maxHp: number, field: boolean) {
  const value = mapFor(e).contents(bag);
  let tactics = 0;
  if (field) for (const site of bag) {
    if (site === 0) tactics |= SALVO;
    if (site === 1) tactics |= ARMOR;
    if (site === 2) value.bolt += 12;
    if (site === 3) value.repair += Math.max(0, Math.ceil(maxHp * .18) - 120);
  }
  return { ...value, tactics };
}

// 沿去程与原路返回时的实际寻路格看最近距离。只提示当前巡逻位置，不预判下一次转向。
export function patrolDistance(e: ExploreState, site: number) {
  const distance = campus.routes(e.patrol);
  const goal = campus.FINDS[site].at;
  let cell = campus.HOME, closest = Infinity;
  for (const to of [goal,campus.HOME]) {
    while (cell !== to) {
      cell = campus.nextCell(cell,to);
      if (cell !== campus.HOME) closest = Math.min(closest,distance[cell]);
    }
  }
  return closest;
}
