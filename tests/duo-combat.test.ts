import { describe, expect, it } from "vitest";
import { buildingStats, doorDefenseMult, ghostKillBounty } from "../src/game/catalog";
import { DUO_FINAL_WAVE, DUO_LAYOUT } from "../src/game/duo";
import type { BuildingKind, GhostPath, MatchState } from "../src/game/types";
import { applyAction, createMatch, setSeed } from "../worker/game";
import { fightDuo, spawnDuoWave } from "../worker/game/duo-combat";

function attack(path: GhostPath, wave = 2) {
  const s = createMatch("AB12", "duo");
  setSeed(s, 1024);
  s.players = ["a", "b"].map(id => ({ id, name: id, connected: true, alive: true, ready: true }));
  applyAction(s, "a", { type: "start" });
  s.wave = wave;
  s.interLeft = 0;
  spawnDuoWave(s, path);
  return s;
}

function step(s: MatchState, seconds = 1) {
  for (let i = 0; i < seconds; i++) {
    s.elapsed++;
    fightDuo(s);
  }
}

function tower(s: MatchState, kind: BuildingKind, level = 1) {
  const buildings = s.dorms[0].buildings;
  const maxHp = buildingStats(kind, level).maxHp;
  const slot = DUO_LAYOUT.slots[buildings.length];
  const b = { ...slot, id: String(buildings.length), kind, level, hp: maxHp, maxHp };
  buildings.push(b);
  return b;
}

function charge(path: GhostPath) {
  const s = attack(path);
  const boss = s.ghosts.find(g => !g.summonKind)!;
  s.ghosts = [boss];
  Object.assign(boss, DUO_LAYOUT.entry, { rage: 100 });
  if (path === "shade") boss.y -= 4;
  step(s);
  expect(boss.chargeLeft).toBe(3);
  expect(s.log[0]).toContain("蓄力");
  step(s, 2);
  expect(boss.chargeLeft).toBe(1);
  expect(s.dorms[0].doorHp).toBe(s.dorms[0].doorMaxHp);
  return { s, d: s.dorms[0], boss };
}

describe("双人宿舍的进化与战斗", () => {
  it("首波只有小鬼，在开局 10–40 秒内到门；击退赏金分别到账且只结一次", () => {
    const s = attack("brute", 1);
    expect(s.ghosts).toHaveLength(1);
    const imp = s.ghosts[0];
    expect(imp.summonKind).toBe("imp");
    s.elapsed = 8;
    while (s.elapsed < 40 && imp.y < DUO_LAYOUT.entry.y) step(s);
    expect(imp.y).toBe(DUO_LAYOUT.entry.y);
    expect(s.elapsed).toBeGreaterThanOrEqual(10);
    expect(s.elapsed).toBeLessThan(40);
    imp.hp = 1;
    tower(s, "turret");
    step(s, 2);
    expect(s.ghosts).toHaveLength(0);
    const reward = ghostKillBounty(1, "imp").coins;
    expect(s.players.map(p => p.coins)).toEqual([80 + reward, 80 + reward]);
  });

  it("狂暴重击给足三秒预警，按释放时的房门等级减伤", () => {
    const { s, d, boss } = charge("brute");
    d.doorLevel = 5;
    step(s);
    expect(boss.chargeLeft).toBe(0);
    expect(d.doorMaxHp - d.doorHp).toBe(Math.round(boss.attack * 6 * doorDefenseMult(5)));
  });

  it("寒霜仅冻结部分输出塔三秒，期间另一座仍可射击，维修站不受影响", () => {
    const { s, d, boss } = charge("frost");
    tower(s, "turret");
    tower(s, "turret");
    tower(s, "repair");
    step(s);
    expect(d.buildings.filter(b => b.frozen)).toHaveLength(1);
    expect(d.buildings[2].frozen ?? 0).toBe(0);
    const hp = boss.hp;
    step(s, 3);
    expect(hp - boss.hp).toBe(3 * buildingStats("turret", 1).damage!);
    expect(d.buildings.every(b => !b.frozen)).toBe(true);
    step(s);
    expect(hp - boss.hp).toBe(5 * buildingStats("turret", 1).damage!);
  });

  it("腐蚀使守门伤害加深六秒后恢复", () => {
    const { s, d, boss } = charge("corrosive");
    step(s);
    expect(d.corrosion).toBe(6);
    const hp = d.doorHp;
    step(s, 6);
    expect(hp - d.doorHp).toBe(6 * boss.attack * 1.5);
    expect(d.corrosion).toBe(0);
    step(s);
    expect(hp - d.doorHp).toBe(10 * boss.attack);
  });

  it("腐蚀从下一秒统一算起，不让后行动的小鬼多享受一秒增伤", () => {
    const { s, d } = charge("corrosive");
    const imp = attack("corrosive", 1).ghosts[0];
    Object.assign(imp, DUO_LAYOUT.entry);
    s.ghosts.push(imp);
    step(s);
    expect(d.doorHp).toBe(d.doorMaxHp - imp.attack);
    expect(d.corrosion).toBe(6);
  });

  it("重击蓄力期间门先被撞破，取消重击且不会隔空伤床", () => {
    const { s, d, boss } = charge("brute");
    d.doorHp = 0;
    step(s);
    expect(boss.chargeLeft).toBe(0);
    expect(boss.y).toBeGreaterThan(DUO_LAYOUT.entry.y);
    expect(d.bedHp).toBe(d.bedMaxHp);
  });

  it("诡影突进三格并留分身，门未破前两者都不能入室", () => {
    const { s, boss } = charge("shade");
    const y = boss.y;
    step(s);
    expect(boss.y).toBe(y + 3);
    expect(s.ghosts.find(g => g.summonKind === "clone")?.summonerId).toBe(boss.id);
    step(s, 5);
    expect(s.ghosts.every(g => g.y === DUO_LAYOUT.entry.y)).toBe(true);
  });

  it("过量伤害也只让决战前的本体撤退，撤退取消蓄力，归来时保留身份并进化", () => {
    const { s, d, boss } = charge("brute");
    tower(s, "laser", 5);
    boss.hp = 1;
    step(s);
    expect(boss.mode).toBe("retreat");
    expect(boss.chargeLeft).toBe(0);
    step(s, 6);
    expect(boss.mode).toBe("heal");
    expect(boss.y).toBe(boss.homeY);
    expect(boss.hp).toBeGreaterThan(0);
    expect(d.doorHp).toBe(d.doorMaxHp);
    const prev = { ...boss };
    s.wave++;
    spawnDuoWave(s, "brute");
    const evolved = s.ghosts.filter(g => !g.summonKind);
    expect(evolved).toHaveLength(1);
    expect(evolved[0].id).toBe(prev.id);
    expect(evolved[0].evolution).toBeGreaterThan(prev.evolution);
    expect(evolved[0].attack).toBeGreaterThan(prev.attack);
    expect(evolved[0].hp).toBeGreaterThan(prev.maxHp);
  });

  it("首领持续派出小鬼，最终与无尽波均可直接击退本体", () => {
    for (const wave of [DUO_FINAL_WAVE, DUO_FINAL_WAVE + 1]) {
      const s = attack("brute", wave);
      const boss = s.ghosts.find(g => !g.summonKind)!;
      s.ghosts = [boss];
      s.dorms[0].doorHp = 100_000;
      step(s, 25);
      expect(s.ghosts.some(g => g.summonKind === "imp")).toBe(true);
      boss.hp = 1;
      tower(s, "turret");
      step(s);
      expect(boss.hp).toBe(0);
      expect(boss.mode).toBe("attack");
    }
  });

  it("激光只打最近单体，连发炮塔齐射，抗冻激光保留一半伤害", () => {
    const s = attack("brute");
    const boss = s.ghosts.find(g => !g.summonKind)!;
    const imp = s.ghosts.find(g => g.summonKind === "imp")!;
    Object.assign(boss, DUO_LAYOUT.entry);
    imp.y = DUO_LAYOUT.entry.y - 0.25;
    tower(s, "laser", 3);
    s.dorms[0].buildings[0].frozen = 1;
    tower(s, "turret", 3);
    step(s);
    expect(boss.maxHp - boss.hp).toBe(buildingStats("laser", 3).damage! / 2 + buildingStats("turret", 3).damage!);
    expect(imp.maxHp - imp.hp).toBe(buildingStats("turret", 3).damage! * 2);
  });

  it("寒冰装置减速、六秒脉冲定身，高级易伤只叠加一次", () => {
    const s = attack("brute");
    const boss = s.ghosts.find(g => !g.summonKind)!;
    s.ghosts = [boss];
    boss.y = DUO_LAYOUT.entry.y - 1.5;
    tower(s, "frost", 5);
    tower(s, "frost", 5);
    tower(s, "laser", 3);
    const y = boss.y;
    s.elapsed = 4;
    step(s);
    expect(boss.y - y).toBeCloseTo(boss.speed * (1 - buildingStats("frost", 5).slow!));
    expect(boss.maxHp - boss.hp).toBe(Math.round(buildingStats("laser", 3).damage! * 1.15));
    const chilled = boss.y;
    step(s);
    expect(boss.y).toBe(chilled);
  });

  it("先破门再沿中线进屋，抵达床铺才啃床、逐人击倒", () => {
    const s = attack("brute", 1);
    const d = s.dorms[0];
    const imp = s.ghosts[0];
    d.doorHp = 1;
    Object.assign(imp, DUO_LAYOUT.entry);
    step(s);
    expect(d.doorHp).toBe(0);
    expect(d.bedHp).toBe(d.bedMaxHp);
    expect(s.players.every(p => p.alive)).toBe(true);
    for (let i = 0; i < 20 && s.players.every(p => p.alive); i++) step(s);
    expect(imp.y).toBe(DUO_LAYOUT.bed[0].y);
    expect(d.bedHp).toBeLessThan(d.bedMaxHp);
    expect(s.players.filter(p => p.alive)).toHaveLength(1);
    const afterDown = d.bedHp;
    step(s, 4);
    expect(d.bedHp).toBe(afterDown); // 倒下后的四秒救援窗口
    step(s, 6);
    expect(s.players.every(p => !p.alive)).toBe(true);
    expect(d.bedHp).toBeGreaterThan(0);
  });
});
