import type { MatchState } from "../../src/game/types";

export const MAX_LOG = 60;

export function pushLog(s: MatchState, msg: string): void {
  s.log.unshift(msg);
  if (s.log.length > MAX_LOG) s.log.length = MAX_LOG;
}

/** mulberry32 的状态随对局持久化，测试可注入固定种子。 */
export function nextRand(s: MatchState): number {
  s.rngState = (s.rngState + 0x6d2b79f5) | 0;
  let t = s.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
