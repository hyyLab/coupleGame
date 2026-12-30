import type { PublicMatchState } from "../game/types";
import type { MetaEvent } from "./catalog";
import { observe } from "./progress";
import { createStore, SAVE_KEY } from "./storage";

export const meta = createStore(() => window.localStorage);
if (typeof window !== "undefined") {
  window.addEventListener("storage", e => {
    if (e.key === SAVE_KEY || e.key === null) meta.refresh();
  });
}

// 在 React 合并连续快照前采样，普通收入帧不读写 localStorage。
export function trackNight(state: PublicMatchState) {
  const { profile } = meta.snapshot();
  if (state.status !== "ended" && observe(profile, state) === profile) return;
  return meta.update(p => observe(p, state));
}

// P9-A/B 在事件真正发生后调用，重复上报只记一次，随本局结算解锁。
export function reportMetaEvent(state: PublicMatchState, event: MetaEvent) {
  return meta.update(p => observe(p, state, event));
}
