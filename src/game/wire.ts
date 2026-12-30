import type { PublicMatchState } from "./types";

// Patches only operate on already-filtered JSON. A missing value deletes an
// optional property. Preserve null, false, zero and array order exactly.
type Path = (number | string)[];
export type Change = [Path, unknown] | [Path];
export type CombatEvent = "combo" | "revive" | "door" | "bed";
export interface Delta {
  type: "delta";
  base: number;
  seq: number;
  changes: Change[];
  events: CombatEvent[];
  // The log is newest first and capped. Send only new entries, even at capacity.
  log?: { prepend: string[]; length: number };
}
export interface Snapshot { type: "state"; state: PublicMatchState; seq?: number }

export function combatEvents(prev: PublicMatchState, next: PublicMatchState): CombatEvent[] {
  const events: CombatEvent[] = [];
  if (!prev.duo || !next.duo || prev.status !== "playing" || next.status === "lobby") return events;
  const before = prev.duo.team, after = next.duo.team;
  if (after.comboAt !== undefined && after.comboAt !== before.comboAt) events.push("combo");
  if (after.revives < before.revives || after.stats.some((v,i) => v.revives > before.stats[i].revives)) events.push("revive");
  if (next.dorms[0].doorHp < prev.dorms[0].doorHp) events.push("door");
  if (next.dorms[0].bedHp < prev.dorms[0].bedHp) events.push("bed");
  return events;
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function makeDelta(prev: PublicMatchState, next: PublicMatchState, base: number): Delta {
  const changes: Change[] = [];
  const delta: Delta = { type: "delta", base, seq: base + 1, changes, events: combatEvents(prev, next) };
  const path: Path = [];
  function diff(a: unknown, b: unknown) {
    if (a === b) return;
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      for (let i = 0; i < a.length; i++) {
        path.push(i);
        diff(a[i], b[i]);
        path.pop();
      }
    } else if (record(a) && record(b) && !Array.isArray(a) && !Array.isArray(b) && a.id === b.id) {
      for (const key of Object.keys(a)) if (!Object.hasOwn(b, key)) changes.push([[...path, key]]);
      for (const key of Object.keys(b)) {
        if (!path.length && key === "log") continue;
        path.push(key);
        diff(a[key], b[key]);
        path.pop();
      }
    } else {
      changes.push([[...path], b]);
    }
  }
  diff(prev, next);
  const log = next.log;
  let added = 0;
  while (added < log.length && (log[added] !== prev.log[0] ||
    !log.slice(added).every((line, i) => line === prev.log[i]))) added++;
  if (added || log.length !== prev.log.length) delta.log = { prepend: log.slice(0, added), length: log.length };
  return delta;
}

// Copy only touched branches. React and the scene may still hold the previous
// snapshot while the next message is arriving.
export function applyDelta(prev: PublicMatchState, delta: Delta): PublicMatchState {
  const next = { ...prev };
  for (const change of delta.changes) {
    const [path, value] = change;
    let old = prev as unknown as Record<string, unknown>;
    let out = next as unknown as Record<string, unknown>;
    for (let i = 0; i < path.length; i++) {
      const key = path[i];
      if (key === "__proto__" || key === "constructor" || key === "prototype") throw Error("Invalid key");
      if (i === path.length - 1) {
        if (change.length === 1) delete out[key];
        else out[key] = value;
      } else {
        const child = old[key];
        if (!record(child)) throw Error("Invalid path");
        if (out[key] === child) out[key] = Array.isArray(child) ? child.slice() : { ...child };
        old = child;
        out = out[key] as Record<string, unknown>;
      }
    }
  }
  if (delta.log) next.log = [...delta.log.prepend, ...prev.log].slice(0, delta.log.length);
  return next;
}

export const receivedEvents = new WeakMap<PublicMatchState, CombatEvent[]>();

export class Replica {
  private seq?: number;
  private state?: PublicMatchState;

  accept(packet: Delta | Snapshot) {
    if (packet.type === "state") {
      this.seq = packet.seq;
      return this.state = packet.state;
    }
    if (!this.state || packet.base !== this.seq || packet.seq !== packet.base + 1) return;
    const next = applyDelta(this.state, packet);
    receivedEvents.set(next, packet.events);
    this.seq = packet.seq;
    return this.state = next;
  }
}
