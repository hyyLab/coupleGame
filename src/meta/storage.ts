import { badges, defaults, goods, items, keepsakes, type Badge, type Decor, type Item, type MetaEvent } from "./catalog";
import { newProfile, NIGHT_LIMIT, PHOTO_LIMIT, type Photo, type Profile } from "./progress";

export const SAVE_KEY = "couplegame.meta.v1";
type StoragePort = Pick<Storage, "getItem" | "setItem">;
type RecordValue = Record<string, unknown>;
const record = (v: unknown): v is RecordValue => v !== null && typeof v === "object" && !Array.isArray(v);
const natural = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const value = (v: unknown) => natural(v) ? v : 0;
function known<T extends string>(v: unknown, keys: readonly T[]): v is T {
  return typeof v === "string" && keys.includes(v as T);
}
function list<T extends string>(v: unknown, keys: readonly T[]): T[] {
  return Array.isArray(v) ? [...new Set(v.filter((id): id is T => known(id, keys)))] : [];
}

function decorFrom(raw: unknown, owned: Item[]): Decor {
  const decor = { ...defaults };
  if (record(raw)) for (const id of owned) {
    const { slot } = goods[id];
    if (raw[slot] === id) Object.assign(decor, { [slot]: id });
  }
  return decor;
}

function readPhoto(v: unknown, owned: Item[], earned: Badge[]): Photo | undefined {
  if (!record(v) || !natural(v.id) || !natural(v.date) || v.date > 8.64e15 || !natural(v.wave)
    || !natural(v.seconds) || !natural(v.stars) || !record(v.stats) || !known(v.souvenir, keepsakes)
    || !known(v.reason, ["dawn", "boss-defeated", "bed-destroyed", "all-humans-dead"] as const)) return;
  const { income, damage, repair, revives } = v.stats;
  return {
    id: v.id, date: v.date, wave: v.wave, seconds: v.seconds, stars: v.stars, reason: v.reason,
    room: known(v.room, ["loft", "nook"] as const) ? v.room : undefined,
    route: known(v.route, ["brute", "frost", "shade", "corrosive"] as const) ? v.route : undefined,
    stats: { income: value(income), damage: value(damage), repair: value(repair), revives: value(revives) },
    endless: v.endless === true, souvenir: v.souvenir, badges: list(v.badges, earned),
    decor: decorFrom(v.decor, owned), title: known(v.title, earned) ? v.title : undefined,
  };
}

export function decode(raw: string | null): Profile {
  const p = newProfile();
  if (!raw) return p;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return p; }
  if (!record(v) || v.version !== 1) return p;
  p.stars = value(v.stars);
  p.games = value(v.games);
  p.wins = Math.min(value(v.wins), p.games);
  p.bestWave = value(v.bestWave);
  p.badges = list(v.badges, badges);
  p.owned = list(v.owned, items).filter(id => goods[id].cost > 0);
  p.decor = decorFrom(v.decor, p.owned);
  if (known(v.title, p.badges)) p.title = v.title;
  if (record(v.souvenirs)) for (const key of keepsakes) {
    if (natural(v.souvenirs[key])) p.souvenirs[key] = v.souvenirs[key];
  }
  if (Array.isArray(v.album)) for (const entry of v.album.slice(0, PHOTO_LIMIT)) {
    const photo = readPhoto(entry, p.owned, p.badges);
    if (photo) p.album.push(photo);
  }
  if (Array.isArray(v.nights)) for (const n of v.nights.slice(0, NIGHT_LIMIT)) {
    if (!record(n) || typeof n.room !== "string" || !/^[A-Z0-9]{1,12}$/i.test(n.room)) continue;
    p.nights.push({
      room: n.room, endless: n.endless === true, paid: value(n.paid) || undefined,
      arrivals: Array.isArray(n.arrivals) ? n.arrivals.filter(natural).slice(0, 4) : [],
      events: list<MetaEvent>(n.events, ["carry", "chased", "sync"]),
      stayed: n.stayed === true, spent: n.spent === true, hallway: n.hallway === true,
    });
  }
  return p;
}

// 在锁内重新读档，防止两个标签页按各自旧余额覆盖对方的奖励或消费。
export function createStore(storage: () => StoragePort, key = SAVE_KEY) {
  const listeners = new Set<() => void>();
  let current = { profile: newProfile(), temporary: false };
  let raw: string | null | undefined;
  function publish(profile: Profile, temporary: boolean) {
    current = { profile, temporary };
    for (const listener of listeners) listener();
  }
  function refresh() {
    if (current.temporary) return;
    try {
      const text = storage().getItem(key);
      if (text !== raw) {
        raw = text;
        publish(decode(raw), false);
      }
    } catch { publish(current.profile, true); }
  }
  function update(change: (profile: Profile) => Profile) {
    function commit() {
      refresh();
      const next = change(current.profile);
      if (next === current.profile) return;
      if (!current.temporary) {
        try {
          const text = JSON.stringify(next);
          storage().setItem(key, text);
          raw = text;
        } catch { return publish(next, true); }
      }
      publish(next, current.temporary);
    }
    if (typeof navigator !== "undefined" && navigator.locks) {
      return navigator.locks.request(key, commit).catch(() => commit());
    }
    commit();
  }
  refresh();
  return {
    update, refresh, snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
