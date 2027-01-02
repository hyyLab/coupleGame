import { createStore, decode, SAVE_KEY } from "./storage";
import type { Profile } from "./progress";

export type Account = "A" | "B";
const selected = "couplegame.account";
export function activeAccount(): Account {
  try { return sessionStorage.getItem(selected) === "B" ? "B" : "A"; }
  catch { return "A"; }
}

const dbName = "couplegame.local";
const table = "accounts";
let db: Promise<IDBDatabase> | undefined;
function open() {
  return db ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(table);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("数据库被占用"));
  });
}

type Change = (p: Profile) => Profile;
type RecordData = { name: string; profile: Profile };
type View = { profile: Profile; temporary: boolean };
const channel = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel(dbName) : undefined;

// 两个席位独立建档。每次结算与消费都在同一笔读写事务里重新取最新值。
export function accountStore(id: Account) {
  const key = id === "A" ? SAVE_KEY : SAVE_KEY + ".B";
  const fallback = createStore(() => window.localStorage, key);
  let view: View = fallback.snapshot();
  let name = id === "A" ? "玩家" : "玩家二";
  const listeners = new Set<() => void>();
  let offline = typeof window === "undefined";
  const publish = (next: View) => {
    view = next;
    for (const fn of listeners) fn();
  };
  fallback.subscribe(() => { if (offline) publish(fallback.snapshot()); });
  async function transact(change?: Change, nickname?: string) {
    if (!offline) {
      try {
        const connection = await open();
        await new Promise<void>((resolve, reject) => {
          const tx = connection.transaction(table, "readwrite");
          const store = tx.objectStore(table);
          const request = store.get(id);
          let next: RecordData;
          let dirty = false;
          request.onsuccess = () => {
            const row = request.result as RecordData | undefined;
            const before = row ? decode(JSON.stringify(row.profile)) : fallback.snapshot().profile;
            const profile = change ? change(before) : before;
            const previousName = typeof row?.name === "string" ? row.name.slice(0,12) : name;
            next = { profile, name: nickname ?? previousName };
            dirty = !row || profile !== before || next.name !== previousName;
            if (dirty) store.put(next, id);
          };
          tx.onabort = () => reject(tx.error);
          tx.oncomplete = () => {
            name = next.name;
            publish({ profile: next.profile, temporary: false });
            if (dirty) channel?.postMessage(id);
            resolve();
          };
        });
        return;
      } catch {
        offline = true;
        // 已有数据库记录时避免把旧版存档写回覆盖它。
        if (view.profile !== fallback.snapshot().profile) {
          publish({ ...view, temporary: true });
        }
      }
    }
    if (nickname) name = nickname;
    if (view.temporary) {
      if (change) publish({ profile: change(view.profile), temporary: true });
    } else if (change) await fallback.update(change);
    else fallback.refresh();
  }
  const refresh = () => transact();
  channel?.addEventListener("message", e => { if (e.data === id) void refresh(); });
  if (typeof window !== "undefined") window.addEventListener("storage", e => {
    if (offline && (e.key === key || e.key === null)) fallback.refresh();
  });
  return {
    refresh, update: (change: Change) => transact(change),
    name: () => name, rename: (value: string) => transact(undefined, value.trim().slice(0,12) || "玩家"),
    snapshot: () => view,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

export const accounts = { A: accountStore("A"), B: accountStore("B") };
export let meta = accounts[activeAccount()];
export function selectAccount(id: Account) {
  try { sessionStorage.setItem(selected, id); } catch { /* 仅当前页 */ }
  meta = accounts[id];
}
