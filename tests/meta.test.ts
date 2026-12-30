import { describe, expect, it } from "vitest";
import { applyAction, createMatch, syncMovement, tick } from "../worker/game";
import { duoFloor } from "../src/game/duo";
import type { PublicMatchState } from "../src/game/types";
import { equip, newProfile, observe, PHOTO_LIMIT, rewards, wearTitle } from "../src/meta/progress";
import { createStore, decode } from "../src/meta/storage";
import { meta, reportMetaEvent, trackNight } from "../src/meta";

function start(room = "TEST1", now = 1000) {
  const s = Object.assign(createMatch(room, "duo"), { countdown: 0, matched: false });
  s.players = ["a", "b"].map(id => ({ id, name: "守夜人" + id, connected: true, alive: true, ready: true }));
  applyAction(s, "a", { type: "start", night: true, blind: true });
  applyAction(s, "a", { type: "check-in", room: "loft" }, now);
  for (let i = 1; i <= 25 && s.pickLeft; i++) syncMovement(s, now + 200 * i);
  expect(s.pickLeft).toBe(0);
  return s;
}
function end(s: PublicMatchState, reason: NonNullable<PublicMatchState["endReason"]> = "dawn"): PublicMatchState {
  return { ...s, status: "ended", endReason: reason, wave: 8, elapsed: 420 };
}
const saved = (p: ReturnType<typeof newProfile>) => decode(JSON.stringify(p));

describe("P9-C · 每场守夜", () => {
  it("走廊、大厅和旧六宿舍不采集、不结算", () => {
    const s = start();
    const p = newProfile();
    expect(observe(p, { ...s, pickLeft: 1 })).toBe(p);
    expect(observe(p, { ...s, status: "lobby" })).toBe(p);
    expect(observe(p, { ...end(s), duo: undefined })).toBe(p);
  });

  it("真实 P8 双人花光 320 金、重新产金、刷新再结算", () => {
    const s = start();
    let p = observe(newProfile(), s);
    for (const [i, cell] of duoFloor(s.duo).slice(0, 4).entries()) {
      applyAction(s, i < 2 ? "a" : "b", { type: "build", kind: "turret", ...cell });
      p = observe(p, s);
    }
    expect(s.players.map(x => x.coins)).toEqual([0, 0]);
    tick(s);
    expect(s.players.every(x => x.coins! > 0)).toBe(true);
    const result = observe(saved(p), end(s));
    expect(result.badges).toEqual(["spend", "lazy", "victory"]);
    expect(result.album[0].badges).toEqual(result.badges);
    expect(result.album[0].stats.income).toBe(s.players[0].coins! * 2);
    expect(JSON.stringify(result)).not.toContain("守夜人");
  });

  it.each([[60, 0, true], [61, 0, false], [60, 1, false]])("第 %i 秒、搭档剩 %i 金时判定败家情侣", (elapsed, coins, pass) => {
    const s = start();
    s.elapsed = elapsed;
    s.players[0].coins = 0;
    s.players[1].coins = coins;
    const p = observe(newProfile(), s);
    expect(observe(p, end(s)).badges.includes("spend")).toBe(pass);
  });

  it("破门后须真正天亮，提前击退或床毁不算", () => {
    const s = start();
    expect(observe(newProfile(), end(s)).badges).not.toContain("stubborn");
    s.dorms[0].doorHp = 0;
    expect(observe(newProfile(), end(s)).badges).toContain("stubborn");
    for (const reason of ["boss-defeated", "bed-destroyed"] as const) {
      expect(observe(newProfile(), end(s, reason)).badges).not.toContain("stubborn");
    }
  });

  it("中途下床再回床、补位和只看到结算都不能获得整局在床", () => {
    const s = start();
    const initial = observe(newProfile(), s);
    s.elapsed = 20;
    s.players[1].inBed = false;
    const interrupted = saved(observe(initial, s));
    s.players[1].inBed = true;
    for (const p of [newProfile(), interrupted, observe(newProfile(), s)]) {
      expect(observe(p, end(s)).badges).not.toContain("lazy");
    }
    s.duo!.team.stats[0].revives = 1;
    s.duo!.team.comboAt = 0;
    s.duo!.night!.treeUntil = 15;
    expect(observe(initial, end(s)).badges).toEqual(["combo", "rescue", "bloom", "victory"]);
  });

  it("真实 P8 无操作直到床毁，合计贡献、相册和奖励只发一次", () => {
    const s = start();
    let p = observe(newProfile(), s);
    for (let i = 0; i < 420 && s.status === "playing"; i++) {
      tick(s);
      p = observe(p, s);
    }
    expect(s.endReason).toBe("bed-destroyed");
    expect(p.games).toBe(1);
    expect(p.wins).toBe(0);
    expect(p.badges).not.toContain("lazy");
    expect(p.album[0].stars).toBe(p.stars);
    expect(p.souvenirs[p.album[0].souvenir]).toBe(1);
    const reloaded = saved(p);
    expect(observe(reloaded, s)).toBe(reloaded);
    s.players.reverse().pop();
    expect(observe(reloaded, s)).toBe(reloaded);
    const next = start(s.roomId, 900000);
    const again = observe(observe(reloaded, next), end(next));
    expect(again.games).toBe(2);
    expect(again.wins).toBe(1);
  });

  it("普通局与转无尽分开结算，丢弃迟到的旧帧，重复成就不再弹出", () => {
    const s = start();
    s.duo!.team.comboAt = 3;
    const normal = observe(newProfile(), end(s));
    expect(observe(normal, s)).toBe(normal);
    const extra = { ...s, duo: { ...s.duo!, endless: true }, elapsed: 426 };
    const final = { ...end(extra, "bed-destroyed"), wave: 10, elapsed: 500 };
    const p = observe(observe(normal, extra), final);
    expect(p.album[0]).toMatchObject({ souvenir: "comet", badges: [], stars: 5 });
    expect(p.games).toBe(2);
    expect(observe(p, final)).toBe(p);
    expect(observe(p, end(s))).toBe(p);
  });

  it("按胜负、波次和收入、伤害、维修、救援发星，贡献与波次封顶", () => {
    const stats = { income: 1000, damage: 1500, repair: 500, revives: 1 };
    expect(rewards("bed-destroyed", 3, stats, false)).toMatchObject({ stars: 11, souvenir: "feather" });
    expect(rewards("boss-defeated", 8, stats, false)).toMatchObject({ stars: 21, souvenir: "crown" });
    expect(rewards("bed-destroyed", 90, { ...stats, income: 99999 }, true).stars).toBe(21);
  });

  it("走廊显式追逐可跨刷新带入，走廊移动不算下床或消费", () => {
    const s = start();
    const hall = { ...s, pickLeft: 8, players: s.players.map(x => ({ ...x, moveAt: 10, inBed: false, coins: 0 })) };
    const pending = saved(observe(newProfile(), hall, "chased"));
    const entering = observe(pending, s);
    const done = observe(entering, end(s));
    expect(done.badges).toEqual(["lazy", "victory", "chased"]);
    expect(done.nights[0].events).toEqual(["chased"]);
    const next = observe(done, start(s.roomId, 800000));
    expect(next.nights[0].events).toEqual([]);
  });

  it("床毁的强制离床不影响此前全程在床的判定", () => {
    const s = start();
    const before = observe(newProfile(), s);
    const destroyed = end(s, "bed-destroyed");
    destroyed.players.forEach(x => { x.alive = x.inBed = false; });
    expect(observe(before, destroyed).badges).toEqual(["lazy"]);
  });

  it("另一席补位不中断首分钟的观测，重复结算且刷新后仍只发一次", () => {
    const s = start();
    s.players.forEach(x => { x.coins = 0; });
    const before = observe(newProfile(), s);
    s.elapsed = 70;
    Object.assign(s.players[1], { moveAt: 900000, coins: 500 });
    const paid = observe(observe(before, s), end(s));
    expect(paid.badges).toContain("spend");
    const reload = saved(paid);
    expect(observe(reload, end(s))).toBe(reload);
  });

  it("P9-A/B 事件显式上报、去重并限本局，P8 合击不替代默契", async () => {
    const s = start("HOOK1");
    await trackNight(s);
    for (const event of ["carry", "carry", "chased", "sync"] as const) await reportMetaEvent(s, event);
    expect(meta.snapshot().profile.badges).toEqual([]);
    await trackNight(end(s));
    expect(meta.snapshot().profile.badges.slice(-3)).toEqual(["carry", "chased", "sync"]);
    expect(observe(newProfile(), end(s), "sync").badges).toEqual([]);
  });
});

describe("P9-C · 本地收藏", () => {
  it("余额不足、重复购买、换装、称号门槛和历史照片", () => {
    const p = newProfile();
    expect(equip(p, "tabby")).toBe(p);
    expect(wearTitle(p, "victory")).toBe(p);
    const won = observe(p, end(start()));
    const dressed = wearTitle(equip(won, "tabby"), "victory");
    const again = equip(equip(dressed, "none"), "tabby");
    expect(again.stars).toBe(won.stars - 4);
    expect(again.owned).toEqual(["tabby"]);
    expect(again.album[0].decor.pet).toBe("none");
    expect(saved(again)).toEqual(again);
    expect(wearTitle(again).title).toBeUndefined();
  });

  it("保留最近的照片，累计星星、场次和纪念品不截断", () => {
    let p = newProfile();
    for (let i = 0; i < PHOTO_LIMIT + 3; i++) p = observe(p, end(start("ROOM" + i)));
    expect(saved(p).album).toHaveLength(PHOTO_LIMIT);
    expect(p.album.at(-1)?.id).toBe(4);
    expect(p.souvenirs.sun).toBe(p.games);
    expect(p.stars).toBe(16 * p.games);
  });

  it("损坏的 JSON、错误版本、非法装饰和残缺的照片安全降级", () => {
    for (const raw of [null, "?", "null", '{"version":99,"stars":123}']) expect(decode(raw)).toEqual(newProfile());
    const p = decode(JSON.stringify({
      version: 1, stars: -1, badges: ["combo", "combo", "fake"], owned: ["tabby", "fake"],
      decor: { pet: "puppy", bed: "tabby" }, title: "sync", album: [null, {}, 1], nights: [null, []],
    }));
    expect(p.stars).toBe(0);
    expect(p.owned).toEqual(["tabby"]);
    expect(p.badges).toEqual(["combo"]);
    expect(p.title).toBeUndefined();
    expect(p.decor).toEqual(newProfile().decor);
    expect(p.album).toEqual([]);
    expect(p.nights).toEqual([]);
  });

  it("跨标签先读再写，结算重播不覆盖新装饰", async () => {
    let raw: string | null = null;
    const port = () => ({ getItem: () => raw, setItem: (_: string, text: string) => { raw = text; } });
    const a = createStore(port), b = createStore(port);
    const final = end(start());
    await a.update(p => observe(p, final));
    await b.update(p => equip(p, "tabby"));
    await a.update(p => observe(p, final));
    expect(decode(raw)).toMatchObject({ stars: 12, games: 1, decor: { pet: "tabby" } });
  });

  it("禁用存储或空间不足仍能在当前页面继续操作", async () => {
    const blocked = () => { throw Error("blocked"); };
    for (const store of [createStore(blocked), createStore(() => ({ getItem: () => null, setItem: blocked }))]) {
      await store.update(p => observe(p, end(start())));
      await store.update(p => equip(p, "puppy"));
      expect(store.snapshot()).toMatchObject({ temporary: true, profile: { games: 1, stars: 12 } });
    }
  });
});
