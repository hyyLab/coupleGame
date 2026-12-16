import { describe, expect, it } from "vitest";
import { applyAction, createMatch, drawLoot, finishDormPick, respawnPlayer, setSeed, spawnWave, tick } from "../worker/game";
import { dormLayout } from "../src/game/catalog";
import type { DormState, MatchState } from "../src/game/types";

function lobby(): MatchState {
  const s = createMatch("ROOM1");
  s.players = [
    { id: "a", name: "A", ready: true, alive: true, dormId: null },
    { id: "b", name: "B", ready: true, alive: true, dormId: null },
  ];
  return s;
}

/** 把角色安置到其宿舍的床上（模拟准备阶段已走到床边并上床） */
function putInBed(p: MatchState["players"][number], dormId?: string): void {
  if (dormId) p.dormId = dormId;
  const layout = dormLayout(p.dormId!);
  p.inBed = true;
  p.x = layout.bed[0].x + 0.5;
  p.y = layout.bed[0].y + 0.5;
  p.moveDx = 0;
  p.moveDy = 0;
}

/** 开局并跳过 30 秒选房：两名真人同住 dorm-1 并上床；AI 也各自走到目标宿舍上床 */
function playing(): MatchState {
  const s = lobby();
  setSeed(s, 1);
  applyAction(s, "a", { type: "start" });
  for (const p of s.players.filter((x) => !x.isAI)) putInBed(p, "dorm-1");
  finishDormPick(s);
  for (const ai of s.players.filter((x) => x.isAI)) putInBed(ai, ai.aiTargetDormId ?? "dorm-6");
  return s;
}

function dorm(s: MatchState, id = "dorm-1"): DormState {
  return s.dorms.find((d) => d.id === id)!;
}

describe("game core（六宿舍基线）", () => {
  it("requires two players", () => {
    const s = createMatch("A");
    s.players = [{ id: "a", name: "A", ready: false, alive: true, dormId: "dorm-1" }];
    expect(() => applyAction(s, "a", { type: "start" })).toThrow();
  });

  it("starts two-player match with four AI companions", () => {
    const s = playing();
    expect(s.status).toBe("playing");
    expect(s.players).toHaveLength(6);
    expect(s.players.filter((p) => !p.isAI)).toHaveLength(2);
    expect(s.players.filter((p) => p.isAI)).toHaveLength(4);
    // 六间固定宿舍 + 本关随机开放的 2~4 间扩建房间
    expect(s.dorms.slice(0, 6).map((d) => d.id)).toEqual(["dorm-1", "dorm-2", "dorm-3", "dorm-4", "dorm-5", "dorm-6"]);
    expect(s.dorms.length).toBe(6 + (s.extraRooms?.length ?? 0));
    expect(s.extraRooms!.length).toBeGreaterThanOrEqual(2);
    expect(s.extraRooms!.length).toBeLessThanOrEqual(4);
  });

  it("upgrades shared bed inside the player's dorm", () => {
    const s = playing();
    applyAction(s, "a", { type: "upgrade-bed" });
    expect(dorm(s).bedLevel).toBe(2);
    expect(dorm(s).coins).toBe(150);
    expect(dorm(s, "dorm-2").bedLevel).toBe(1);
  });

  it("rejects unaffordable building", () => {
    const s = playing();
    const slot = dormLayout("dorm-1").slots[0];
    dorm(s).coins = 0;
    expect(() => applyAction(s, "a", { type: "build", kind: "turret", x: slot.x, y: slot.y })).toThrow("金币不足");
  });

  it("caps building slots per dorm", () => {
    const s = playing();
    dorm(s).coins = 10000;
    for (const slot of dormLayout("dorm-1").slots.slice(0, 6)) {
      applyAction(s, "a", { type: "build", kind: "wall", x: slot.x, y: slot.y });
    }
    const extra = dormLayout("dorm-1").slots[6];
    expect(() => applyAction(s, "a", { type: "build", kind: "wall", x: extra.x, y: extra.y })).toThrow("建筑数量已达上限");
  });

  it("draws loot and tracks pity", () => {
    const s = playing();
    expect(drawLoot("normal", s).id).toBeTruthy();
    expect(s.pity.legendary).toBe(1);
  });

  it("epic pity guarantees epic or better", () => {
    const s = playing();
    s.pity.epic = 9;
    expect(["epic", "legendary"]).toContain(drawLoot("normal", s).rarity);
  });

  it("ghost stats grow with wave level", () => {
    const s = playing();
    const hp1 = s.ghosts[0].maxHp;
    s.wave = 5;
    spawnWave(s);
    expect(s.ghosts[0].maxHp).toBeGreaterThan(hp1);
  });

  it("ticks economy", () => {
    const s = playing();
    const coins = dorm(s).coins;
    tick(s);
    expect(dorm(s).coins).toBeGreaterThan(coins);
  });

  it("ends match when all human players die", () => {
    const s = playing();
    const d = dorm(s);
    const ghost = s.ghosts[0];
    ghost.targetDormId = d.id;
    ghost.path = "brute";
    ghost.x = dormLayout(d.id).bed[0].x;
    ghost.y = dormLayout(d.id).bed[0].y;
    d.bedHp = 1;
    tick(s);
    expect(s.status).toBe("ended");
    expect(s.endReason).toBe("all-humans-dead");
    expect(s.players.filter((p) => !p.isAI).every((p) => !p.alive)).toBe(true);
  });
});
