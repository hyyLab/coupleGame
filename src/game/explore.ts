import type { ExploreState } from "./types";

// 门外坐标独立于宿舍。格号按行排列，网络只需传一个整数。
export const MAP = [
  "....#.#....",
  "...........",
  "##.##.##.##",
  "...........",
  "##.##.##.##",
  "...........",
  "....#.#....",
];
export const COLS = MAP[0].length;
export const cell = (x: number, y: number) => y * COLS + x;
export const HOME = cell(5, 6);
export const LOCKERS = [cell(5, 1), cell(3, 3), cell(7, 3), cell(5, 4)];
export const FINDS = [
  { name: "废弃教室", at: cell(1, 0), gold: 180, bolt: 0, repair: 0 },
  { name: "神秘商店", at: cell(9, 0), gold: 60, bolt: 20, repair: 0 },
  { name: "邻居宿舍", at: cell(1, 6), gold: 90, bolt: 0, repair: 0 },
  { name: "医务室", at: cell(9, 6), gold: 30, bolt: 5, repair: 120 },
];
export const BAG_LIMIT = 2;
export const WALK_MS = 200;

export function walkable(i: number) {
  return Number.isInteger(i) && i >= 0 && MAP[Math.floor(i / COLS)]?.[i % COLS] === ".";
}

export function exposed(e: ExploreState | undefined, elapsed: number) {
  return !!e && ((e.openUntil > 0 && elapsed <= e.openUntil) || e.out.every(Boolean));
}

export function adjacent(a: number, b: number) {
  return Math.abs(a % COLS - b % COLS) + Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS)) <= 1;
}

export function contents(bag: number[]) {
  return bag.reduce((total, i) => {
    const find = FINDS[i];
    total.gold += find.gold;
    total.bolt += find.bolt;
    total.repair += find.repair;
    return total;
  }, { gold: 0, bolt: 0, repair: 0 });
}

// 静态地图逆向 BFS，每个目标至多一张 77 字节距离表。巡逻、发现与逃跑走相同的四邻格。
const distances = new Map<number, Int8Array>();
function neighbors(i: number) {
  return [i - COLS, i + COLS, i - 1, i + 1].filter(j => walkable(j) && adjacent(i, j));
}
export function routes(to: number) {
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

export function nextCell(from: number, to: number) {
  const dist = routes(to);
  return neighbors(from).find(i => dist[i] === dist[from] - 1) ?? from;
}
