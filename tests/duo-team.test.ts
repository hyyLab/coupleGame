import { describe, expect, it } from "vitest";
import { DUO_LAYOUT } from "../src/game/duo";
import { buildingStats } from "../src/game/catalog";
import type { DuoBoon, MatchState } from "../src/game/types";
import { applyAction, createMatch, normalizeMatchState, setSeed, tick } from "../worker/game";

function pair() {
  const s = createMatch("TEAM", "duo");
  s.players = ["a", "b"].map(id => ({ id, name: id, ready: true, alive: true, connected: true }));
  setSeed(s, 7);
  applyAction(s, "a", { type: "start" });
  return s;
}

function run(s: MatchState, seconds: number) {
  for (let i = 0; i < seconds; i++) tick(s);
}

const guard = { type: "skill", skill: "guard" } as const;
const rapid = { type: "skill", skill: "rapid" } as const;
const swap = { type: "swap-skill" } as const;

describe("技能与合击", () => {
  it("修门按上限截断，挡五次伤害，24 秒前拒绝重复释放", () => {
    const s = pair();
    run(s, 8);
    const d = s.dorms[0], imp = s.ghosts[0];
    imp.y = DUO_LAYOUT.entry.y;
    d.doorHp -= 90;
    applyAction(s, "a", guard);
    expect(d.doorHp).toBe(d.doorMaxHp);
    expect(s.duo!.team.stats[0].repair).toBe(90);
    run(s, 5);
    expect(d.doorHp).toBe(d.doorMaxHp);
    run(s, 1);
    expect(d.doorHp).toBe(d.doorMaxHp - imp.attack);
    run(s, 17);
    expect(() => applyAction(s, "a", guard)).toThrow("冷却");
    run(s, 1);
    applyAction(s, "a", guard);
    expect(s.duo!.team.readyAt.guard).toBe(56);
  });
  it("火力全开同时加速炮塔和激光，持续六次射击", () => {
    const s = pair();
    run(s, 8);
    const imp = s.ghosts[0];
    Object.assign(imp, DUO_LAYOUT.entry, { hp: 5000 });
    applyAction(s, "a", { type: "build", kind: "turret", ...DUO_LAYOUT.slots[0] });
    s.players[1].coins = 800;
    applyAction(s, "b", { type: "build", kind: "laser", ...DUO_LAYOUT.slots[1] });
    const hit = buildingStats("turret", 1).damage! + buildingStats("laser", 1).damage!;
    applyAction(s, "b", rapid);
    run(s, 6);
    expect(imp.hp).toBe(5000 - hit * 12);
    run(s, 1);
    expect(imp.hp).toBe(5000 - hit * 13);
  });
  it.each([0, 3000, 3001])("按服务器毫秒判定合击边界 %i，只伤门外进攻目标", ms => {
    const s = pair();
    run(s, 8);
    const imp = s.ghosts[0];
    const inside = { ...imp, id: "inside", y: DUO_LAYOUT.door.y + 1 };
    const resting = { ...imp, id: "rest", mode: "heal" as const };
    s.ghosts.push(inside, resting, { ...imp, id: "also" });
    applyAction(s, "b", rapid, 100);
    applyAction(s, "a", guard, 100 + ms);
    expect(s.ghosts).toHaveLength(ms > 3000 ? 4 : 2);
    expect([inside.hp, resting.hp]).toEqual([180, 180]);
    expect(s.duo!.team.comboAt).toBe(ms > 3000 ? undefined : 8);
    expect(s.duo!.team.stats.map(x => x.damage)).toEqual(ms > 3000 ? [0, 0] : [180, 180]);
    const coins = s.players[0].coins!;
    run(s, 1);
    expect(s.players[0].coins).toBe(coins + 2);
  });
  it("双向确认才能交换，重放不能刷新技能或单人成交，重建保留状态", () => {
    const s = pair();
    applyAction(s, "a", guard);
    applyAction(s, "a", swap);
    expect(() => applyAction(s, "a", swap)).toThrow("确认");
    applyAction(s, "b", swap);
    expect(() => applyAction(s, "b", guard)).toThrow("冷却");
    expect(() => applyAction(s, "b", rapid)).toThrow("变化");
    expect(() => applyAction(s, "a", swap)).toThrow("一次");
    applyAction(s, "a", rapid);
    expect(s.duo!.team.comboAt).toBeUndefined();
    expect(normalizeMatchState(structuredClone(s))!.duo).toEqual(s.duo);
    const old = JSON.parse(JSON.stringify(s));
    delete old.duo.team;
    for (const p of old.players) delete p.duoSeat;
    const migrated = normalizeMatchState(old)!;
    expect(migrated.players.map(p => p.duoSeat)).toEqual([0, 1]);
    expect(migrated.duo!.team.skills).toEqual(["guard", "rapid"]);
  });
  it("合击有独立冷却，两种个人技能仍可用", () => {
    const s = pair();
    for (const time of [1, 25, 49]) {
      run(s, time - s.elapsed);
      applyAction(s, "a", guard);
      applyAction(s, "b", rapid);
      expect(s.duo!.team.comboAt).toBe(time === 25 ? 1 : time);
    }
  });
});

function grant(s: MatchState, boon: DuoBoon) {
  s.duo!.team.offer = { wave: s.wave, seat: 0, choices: [boon], until: s.elapsed + 15 };
  applyAction(s, "a", { type: "pick-boon", wave: s.wave, boon });
}

describe("轮选与全队强化", () => {
  it("三个不同选项，断线归来保留；拒绝越权、过期、伪造与连点", () => {
    const s = pair();
    run(s, 48);
    const offer = s.duo!.team.offer!;
    expect(offer).toMatchObject({ wave: 2, seat: 0, until: 63 });
    expect(new Set(offer.choices).size).toBe(3);
    const a = { type: "pick-boon", wave: 2, boon: offer.choices[0] } as const;
    expect(() => applyAction(s, "b", a)).toThrow("搭档");
    expect(() => applyAction(s, "a", { ...a, wave: 0 })).toThrow("结束");
    expect(() => applyAction(s, "a", { ...a, boon: "supply" })).toThrow("提供");
    const r = normalizeMatchState(structuredClone(s))!;
    expect(r.duo!.team.offer).toEqual(offer);
    const before = r.players.map(p => p.coins);
    applyAction(r, "a", a);
    expect(r.players.map(p => p.coins)).toEqual(before);
    expect(() => applyAction(r, "a", a)).toThrow("结束");
    expect(r.duo!.team.picks).toMatchObject([{ seat: 0, boon: a.boon, name: "a", auto: false }]);
    r.dorms[0].doorHp = r.dorms[0].doorMaxHp = 50000;
    run(r, 87);
    const next = r.duo!.team.offer!;
    expect(next.seat).toBe(1);
    expect(next.choices).not.toContain(a.boon);
    r.players[1].connected = false;
    run(r, 16);
    expect(r.duo!.team.picks[1]).toMatchObject({ wave: 4, name: "b", auto: true, boon: next.choices[0] });
    expect(r.duo!.team.offer).toBeUndefined();
  });
  it("睡得更香精确累计 40% 床收入，工厂不重复放大", () => {
    const s = pair();
    grant(s, "sleep");
    s.players[0].coins = 200;
    applyAction(s, "a", { type: "build", kind: "generator", ...DUO_LAYOUT.slots[0] });
    run(s, 5);
    expect(s.players.map(p => p.coins)).toEqual([109, 109]);
  });
  it("荆棘按门实际损失反伤，击退只发一次赏金，护盾期间不反弹", () => {
    const s = pair();
    run(s, 8);
    grant(s, "thorns");
    const imp = s.ghosts[0];
    Object.assign(imp, DUO_LAYOUT.entry, { hp: 12 });
    run(s, 1);
    expect(imp.hp).toBe(6);
    applyAction(s, "a", guard);
    run(s, 5);
    expect(imp.hp).toBe(6);
    const coins = s.players[0].coins!;
    run(s, 2);
    expect(s.ghosts).toHaveLength(0);
    expect(s.players[0].coins).toBe(coins + 4 + 12);
  });
  it("双重射击使用种子随机，极寒梦境只作用于减速目标，与装置顺序无关", () => {
    const s = pair();
    grant(s, "double");
    grant(s, "ice");
    applyAction(s, "a", { type: "build", kind: "turret", ...DUO_LAYOUT.slots[0] });
    run(s, 8);
    const imp = s.ghosts[0];
    Object.assign(imp, DUO_LAYOUT.entry, { hp: 1000 });
    setSeed(s, 7);
    run(s, 1);
    expect(imp.hp).toBe(976);
    s.players[1].coins = 200;
    applyAction(s, "b", { type: "build", kind: "frost", ...DUO_LAYOUT.slots[1] });
    setSeed(s, 1);
    run(s, 1);
    expect(imp.hp).toBe(976 - Math.round(12 * 1.35));
  });
  it("绝处逢生只挡一次致命打击，持续八秒", () => {
    const s = pair();
    run(s, 8);
    grant(s, "lastStand");
    Object.assign(s.ghosts[0], DUO_LAYOUT.entry);
    s.dorms[0].doorHp = 3;
    run(s, 9);
    expect(s.dorms[0].doorHp).toBe(1);
    run(s, 1);
    expect(s.dorms[0].doorHp).toBe(0);
  });
  it("心有灵犀同步缩短已开始的合击冷却", () => {
    const s = pair();
    applyAction(s, "a", guard);
    applyAction(s, "b", rapid);
    expect(s.duo!.team.comboReadyAt).toBe(40);
    grant(s, "sync");
    run(s, 24);
    applyAction(s, "b", rapid);
    applyAction(s, "a", guard);
    expect(s.duo!.team.comboAt).toBe(24);
    expect(s.duo!.team.comboReadyAt).toBe(48);
  });
});

describe("破门危机与救援", () => {
  function breach() {
    const s = pair();
    run(s, 8);
    s.dorms[0].doorHp = 1;
    Object.assign(s.ghosts[0], DUO_LAYOUT.entry, { attack: 200 });
    run(s, 1);
    return s;
  }
  const revive = { type: "revive" } as const;
  it("高波破门仍留有救援时间，倒下时能护床但不能建塔，救起后能继续建造", () => {
    const s = breach();
    const d = s.dorms[0];
    expect(s.duo!.team.crisisUntil).toBe(s.elapsed + 8);
    expect(() => applyAction(s, "b", revive)).toThrow("无法");
    const g = s.ghosts[0];
    g.y = DUO_LAYOUT.bed[0].y;
    run(s, 3);
    expect(d.bedHp).toBe(340);
    expect(s.players[0].alive).toBe(false);
    const build = { type: "build", kind: "turret", ...DUO_LAYOUT.slots[0] } as const;
    expect(() => applyAction(s, "a", build)).toThrow("存活");
    expect(() => applyAction(s, "a", revive)).toThrow("无法");
    applyAction(s, "a", guard);
    run(s, 5);
    expect(d.bedHp).toBe(340);
    applyAction(s, "b", revive);
    expect(g.y).toBe(DUO_LAYOUT.entry.y);
    expect(s.players[0].inBed).toBe(true);
    expect(s.duo!.team.stats[1].revives).toBe(1);
    expect(() => applyAction(s, "b", revive)).toThrow("无法");
    expect(s.duo!.team.revives).toBe(1);
    applyAction(s, "a", build);
    expect(d.buildings).toHaveLength(1);
  });
  it("每局两次，重建后仍有效，双倒下只要床还在就能施法，床毁后重开清零", () => {
    const s = breach();
    const [a, b] = s.players;
    for (const target of [a, b]) {
      target.alive = target.inBed = false;
      applyAction(s, target === a ? "b" : "a", revive);
    }
    a.alive = a.inBed = false;
    const r = normalizeMatchState(structuredClone(s))!;
    expect(() => applyAction(r, "b", revive)).toThrow("用尽");
    r.players[1].alive = r.players[1].inBed = false;
    run(r, 1);
    expect(r.status).toBe("playing");
    applyAction(r, "a", guard);
    applyAction(r, "b", rapid);
    expect(r.duo!.team.comboAt).toBe(r.elapsed);
    r.dorms[0].bedHp = 0;
    run(r, 1);
    expect(r.endReason).toBe("bed-destroyed");
    expect(() => applyAction(r, "a", guard)).toThrow();
    applyAction(r, "a", { type: "restart" });
    expect(r.duo!.team).toEqual(pair().duo!.team);
    expect(r.players.every(p => p.alive && p.duoSeat === undefined)).toBe(true);
  });
});

describe("一键信号与贡献", () => {
  it("同伴升床展示实际收益，信号仅限三种，双方限频独立", () => {
    const s = pair(), t = s.duo!.team;
    applyAction(s, "b", { type: "upgrade-bed", expectedLevel: 1 });
    expect(t.bedUp).toEqual({ seat: 1, from: 2, to: 4, until: 5 });
    expect(() => applyAction(s, "a", { type: "signal", kind: "invalid" as "bed" })).toThrow("不支持");
    applyAction(s, "a", { type: "signal", kind: "combo" });
    expect(t.signal).toEqual({ seat: 0, kind: "combo", until: 5 });
    expect(() => applyAction(s, "a", { type: "signal", kind: "bed" })).toThrow("冷却");
    applyAction(s, "b", { type: "signal", kind: "door" });
    run(s, 3);
    applyAction(s, "a", { type: "signal", kind: "bed" });
    expect(t.signal?.kind).toBe("bed");
    expect(t.stats.map(x => x.income)).toEqual([12, 12]);
  });
  it("双塔按实际命中比例分摊尾刀，不重复记赏金或超杀，升级者可操作搭档建筑", () => {
    const s = pair();
    applyAction(s, "a", { type: "build", kind: "turret", ...DUO_LAYOUT.slots[0] });
    applyAction(s, "b", { type: "build", kind: "turret", ...DUO_LAYOUT.slots[1] });
    run(s, 8);
    s.players[1].coins = 80;
    applyAction(s, "b", { type: "upgrade-building", ...DUO_LAYOUT.slots[0], expectedLevel: 1 });
    Object.assign(s.ghosts[0], DUO_LAYOUT.entry, { hp: 19 });
    run(s, 2);
    expect(s.duo!.team.stats).toMatchObject([{ damage: 13, income: 32 }, { damage: 6, income: 32 }]);
  });
  it("维修按实际修复记给建造者，升级门增加的上限不计入贡献", () => {
    const s = pair(), d = s.dorms[0];
    s.players.forEach(p => { p.coins = 900; });
    applyAction(s, "b", { type: "build", kind: "repair", ...DUO_LAYOUT.slots[1] });
    d.doorHp -= 2;
    run(s, 2);
    d.doorHp -= 50;
    applyAction(s, "a", { type: "upgrade-door", expectedLevel: 1 });
    expect(s.duo!.team.stats.map(x => x.repair)).toEqual([50, 2]);
  });
});
