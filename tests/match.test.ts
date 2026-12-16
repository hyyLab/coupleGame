import { describe, expect, it } from "vitest";
import {
  applyAction,
  createMatch,
  finishDormPick,
  normalizeMatchState,
  respawnPlayer,
  setSeed,
  spawnWave,
  tick,
} from "../worker/game";
import { DORM_BASE_BED_HP, DORM_PICK_SECONDS, bedIncomePerSecond, dormLayout, pickupLimit } from "../src/game/catalog";
import type { DormState, GroundLoot, MatchState, PlayerState } from "../src/game/types";

function slot(dormId: string, index: number): { x: number; y: number } {
  return dormLayout(dormId).slots[index];
}

function dorm(s: MatchState, id = "dorm-1"): DormState {
  return s.dorms.find((d) => d.id === id)!;
}

/** 把玩家放到奖励所在格中心（模拟玩家已走到奖励旁，满足真实位置拾取校验） */
function standAt(p: PlayerState, loot: GroundLoot): void {
  p.x = loot.x + 0.5;
  p.y = loot.y + 0.5;
}

/** 把玩家安置到指定宿舍的床上（模拟准备阶段已经走到床边并上床） */
function putInBed(p: PlayerState, dormId?: string): void {
  if (dormId) p.dormId = dormId;
  const layout = dormLayout(p.dormId!);
  p.inBed = true;
  p.x = layout.bed[0].x + 0.5;
  p.y = layout.bed[0].y + 0.5;
  p.moveDx = 0;
  p.moveDy = 0;
}

/** 创建并开始一局（跳过 30 秒准备）：真人 A/B 住进指定宿舍（默认同住 dorm-1）并上床；AI 也直接上床 */
function startMatch(seed = 1, dormA = "dorm-1", dormB = "dorm-1"): MatchState {
  const s = createMatch("ROOM1");
  s.players = [
    { id: "a", name: "A", ready: true, alive: true, dormId: null },
    { id: "b", name: "B", ready: true, alive: true, dormId: null },
  ];
  setSeed(s, seed);
  applyAction(s, "a", { type: "start" });
  for (const [id, dormId] of [
    ["a", dormA],
    ["b", dormB],
  ] as const) {
    const p = s.players.find((x) => x.id === id)!;
    p.dormId = dormId;
    putInBed(p);
  }
  finishDormPick(s);
  for (const ai of s.players.filter((p) => p.isAI)) putInBed(ai, ai.aiTargetDormId ?? "dorm-6");
  return s;
}

/** 过关回到大厅后：双方重新准备 → 房主开始下一关 → 跳过准备阶段并让所有角色上床 */
function beginNextWave(s: MatchState): void {
  if (s.status === "lobby") {
    for (const p of s.players.filter((x) => !x.isAI)) applyAction(s, p.id, { type: "ready" });
    applyAction(s, "a", { type: "start" });
  }
  finishDormPick(s);
  for (const p of s.players.filter((x) => !x.isAI)) putInBed(p);
  for (const ai of s.players.filter((x) => x.isAI)) putInBed(ai, ai.aiTargetDormId ?? "dorm-6");
}

/** 模拟“所有猛鬼被击退”：过关后所有角色回到大厅重生（status 回到 lobby，wave+1） */
function clearWave(s: MatchState): void {
  for (const g of s.ghosts) g.hp = 0;
  tick(s);
}

describe("完整六宿舍对局流程", () => {
  it("大厅不选房：准备 → 开局 → 全员走廊出生 + 奖励立即刷新 → 30 秒准备 → 2 真人 + 4 AI 各就各位", () => {
    const s = createMatch("ROOM9");
    s.players = [
      { id: "a", name: "A", ready: false, alive: true, dormId: null },
      { id: "b", name: "B", ready: false, alive: true, dormId: null },
    ];
    expect(() => applyAction(s, "a", { type: "start" })).toThrow("等待双方都准备好");
    applyAction(s, "a", { type: "ready" });
    applyAction(s, "b", { type: "ready" });
    applyAction(s, "a", { type: "start" });

    expect(s.status).toBe("playing");
    expect(s.players).toHaveLength(6);
    expect(s.players.filter((p) => !p.isAI)).toHaveLength(2);
    expect(s.players.filter((p) => p.isAI)).toHaveLength(4);
    // 开局：30 秒准备阶段，所有角色都在走廊、未入住、不刷怪；走廊奖励开局就出现
    expect(s.pickLeft).toBe(DORM_PICK_SECONDS);
    expect(s.players.every((p) => p.dormId === null)).toBe(true);
    expect(s.players.every((p) => p.y! >= 44)).toBe(true);
    expect(s.ghosts).toHaveLength(0);
    expect(s.groundLoot.length).toBeGreaterThan(0);
    expect(s.wave).toBe(1);
    expect(s.highestWave).toBe(1);

    // 30 秒准备：两名真人都未走进宿舍，AI 从走廊走向各自目标宿舍并上床
    const base = Date.now();
    for (let i = 0; i < DORM_PICK_SECONDS; i++) tick(s, base + (i + 1) * 1000);
    expect(s.pickLeft).toBe(0);
    expect(s.ghosts.length).toBeGreaterThanOrEqual(1);
    // 未入住的真人被自动分到同一间宿舍
    const humans = s.players.filter((p) => !p.isAI);
    expect(humans[0].dormId).toBeTruthy();
    expect(humans[0].dormId).toBe(humans[1].dormId);
    // 每间宿舍不超过 2 人
    for (const d of s.dorms) {
      expect(s.players.filter((p) => p.dormId === d.id).length).toBeLessThanOrEqual(2);
    }
    // 4 名 AI 都走到了床上并分散入住其余 4 间宿舍，仍留 1 间空置
    const ais = s.players.filter((p) => p.isAI);
    expect(ais.every((p) => p.inBed)).toBe(true);
    expect(new Set(ais.map((p) => p.dormId)).size).toBe(4);
    // 六间固定宿舍里仍留 1 间空置（扩建房间留给真人挑选，AI 默认不住）
    const classic = s.dorms.filter((d) => !s.extraRooms?.some((r) => r.id === d.id));
    expect(classic.filter((d) => !s.players.some((p) => p.dormId === d.id))).toHaveLength(1);
  });

  it("每关重置：过关后所有人回到大厅重生，资源/建筑/床门等级/背包清空；图鉴与保底保留；下一关重新走 30 秒准备", () => {
    const s = startMatch();
    const d = dorm(s);
    d.coins = 999;
    d.tech = 7;
    d.teamEnergy = 3;
    d.abyssShards = 4;
    d.bedLevel = 3;
    d.bedMaxHp = 700;
    d.bedHp = 250;
    d.doorLevel = 3;
    d.doorMaxHp = 1400;
    d.doorHp = 400;
    d.inventory.push({
      id: "repair-kit-x",
      baseId: "repair-kit",
      name: "紧急维修包",
      rarity: "common",
      description: "修复房门120点",
      kind: "item",
      value: 120,
    });
    applyAction(s, "a", { type: "build", kind: "turret", ...slot("dorm-1", 0) });
    s.collection["moon-bed"] = 2;
    s.pity.epic = 6;
    s.pity.legendary = 11;

    clearWave(s);

    // 不自动进入下一关：回到大厅，所有人重生
    expect(s.status).toBe("lobby");
    expect(s.wave).toBe(2);
    expect(s.highestWave).toBe(2);
    expect(s.interLeft).toBe(0);
    expect(s.pickLeft).toBe(0);
    expect(s.ghosts).toHaveLength(0);
    expect(s.groundLoot).toHaveLength(0);
    expect(s.players.every((p) => p.alive && !p.inBed && p.dormId === null)).toBe(true);
    expect(s.players.filter((p) => !p.isAI).every((p) => !p.ready)).toBe(true);
    // 大厅里不能建造/操作
    expect(() => applyAction(s, "a", { type: "upgrade-door" })).toThrow("当前不在游戏中");

    expect(d.coins).toBe(300);
    expect(d.tech).toBe(0);
    expect(d.teamEnergy).toBe(1);
    expect(d.abyssShards).toBe(1);
    expect(d.bedLevel).toBe(1);
    expect(d.bedMaxHp).toBe(DORM_BASE_BED_HP);
    expect(d.bedHp).toBe(DORM_BASE_BED_HP);
    expect(d.doorHp).toBe(1000);
    expect(d.doorMaxHp).toBe(1000);
    expect(d.doorLevel).toBe(1);
    expect(d.buildings).toHaveLength(0);
    expect(d.inventory).toHaveLength(0);
    // 永久图鉴与保底跨关保留
    expect(s.collection["moon-bed"]).toBe(2);
    expect(s.pity.epic).toBe(6);
    expect(s.pity.legendary).toBe(11);
    // 所有宿舍都重置
    for (const other of s.dorms) {
      expect(other.status).toBe("active");
      expect(other.buildings).toHaveLength(0);
      expect(other.bedLevel).toBe(1);
      expect(other.doorHp).toBe(1000);
      expect(other.doorMaxHp).toBe(1000);
      expect(other.doorLevel).toBe(1);
    }

    // 双方重新准备 → 开始第 2 关：全员（含 AI）重新在走廊出生，30 秒准备，奖励立即刷新
    applyAction(s, "a", { type: "ready" });
    expect(() => applyAction(s, "a", { type: "start" })).toThrow("等待双方都准备好");
    applyAction(s, "b", { type: "ready" });
    applyAction(s, "a", { type: "start" });
    expect(s.status).toBe("playing");
    expect(s.wave).toBe(2);
    expect(s.pickLeft).toBe(DORM_PICK_SECONDS);
    expect(s.players).toHaveLength(6);
    expect(s.players.every((p) => p.dormId === null && !p.inBed && p.alive && p.y! >= 21)).toBe(true);
    expect(s.ghosts).toHaveLength(0);
    expect(s.groundLoot.length).toBeGreaterThan(0);
    expect(s.groundLoot.every((l) => !l.claimedBy)).toBe(true);
  });

  it("无尽推进：连续击退 12 关后回到大厅等待开始第 13 关，highestWave 同步增长", () => {
    const s = startMatch(3);
    for (let i = 0; i < 12; i++) {
      beginNextWave(s);
      expect(s.ghosts.length).toBeGreaterThan(0);
      expect(s.ghosts.every((g) => g.level === s.wave)).toBe(true);
      clearWave(s);
      expect(s.status).toBe("lobby");
    }
    expect(s.wave).toBe(13);
    expect(s.highestWave).toBe(13);
    // 第 13 关：准备阶段结束后生成猛鬼
    beginNextWave(s);
    expect(s.status).toBe("playing");
    expect(s.ghosts.length).toBeGreaterThanOrEqual(1);
    expect(s.ghosts.every((g) => g.level === 13)).toBe(true);
  });

  it("不同宿舍独立战斗：猛鬼只在房门外撞目标宿舍的门，另一宿舍的门床与资源不受影响", () => {
    const s = startMatch(1, "dorm-1", "dorm-2");
    const d1 = dorm(s, "dorm-1");
    const d2 = dorm(s, "dorm-2");
    const entry1 = dormLayout("dorm-1").entry;
    // 把全部猛鬼集中到 dorm-1 房门外（走廊入口格，而不是房门格）
    s.ghosts.splice(1);
    const g = s.ghosts[0];
    Object.assign(g, {
      targetDormId: "dorm-1",
      path: "brute",
      x: entry1.x,
      y: entry1.y,
      attack: 20,
      rage: 0,
      stun: 0,
      boost: 0,
      retargetCd: 99,
      healCd: 0,
      mode: "attack",
      homeX: 30,
      homeY: 0,
    });
    g.hp = g.maxHp;
    const d2Door = d2.doorHp;
    const d2Bed = d2.bedHp;
    tick(s);
    expect(d1.doorHp).toBe(1000 - 20);
    expect(d2.doorHp).toBe(d2Door);
    expect(d2.bedHp).toBe(d2Bed);
    // 床铺每秒产出金币（Lv1 = 4/秒）
    expect(bedIncomePerSecond(1)).toBe(4);
    expect(d2.coins).toBe(304);
    expect(d1.coins).toBe(304);
  });

  it("完整对局状态可 JSON 序列化并通过 normalizeMatchState 原样恢复", () => {
    const s = startMatch(5);
    dorm(s).coins = 1000;
    applyAction(s, "a", { type: "build", kind: "turret", ...slot("dorm-1", 0) });
    applyAction(s, "a", { type: "upgrade-bed" });
    applyAction(s, "a", { type: "upgrade-door" });
    // 让 AI 宿舍行动几次、人类拾取一次奖励
    tick(s);
    tick(s);
    tick(s);
    tick(s);
    const loot = s.groundLoot.find((l) => !l.claimedBy)!;
    const pb = s.players.find((p) => p.id === "b")!;
    pb.inBed = false;
    standAt(pb, loot);
    applyAction(s, "b", { type: "pickup-loot", lootId: loot.id });
    s.collection["pulse"] = 1;
    s.pity.epic = 3;

    const raw = JSON.parse(JSON.stringify(s));
    const restored = normalizeMatchState(raw)!;
    expect(restored.dorms).toHaveLength(s.dorms.length);
    expect(restored.extraRooms).toEqual(s.extraRooms);
    expect(restored.players).toHaveLength(6);
    expect(restored.ghosts).toHaveLength(s.ghosts.length);
    expect(restored.wave).toBe(s.wave);
    expect(restored.highestWave).toBe(s.highestWave);
    expect(restored.elapsed).toBe(s.elapsed);
    expect(restored.collection["pulse"]).toBe(1);
    expect(restored.pity.epic).toBe(3);
    expect(dorm(restored).bedLevel).toBe(2);
    expect(dorm(restored).doorLevel).toBe(2);
    expect(dorm(restored).doorMaxHp).toBe(1200);
    expect(dorm(restored).buildings).toHaveLength(1);
    expect(restored.groundLoot.find((l) => l.id === loot.id)!.claimedBy).toBe("b");
    expect(restored.players.find((p) => p.id === "b")!.pickupsThisWave).toBe(1);
    // 恢复后可继续推进
    const before = restored.elapsed;
    tick(restored);
    expect(restored.elapsed).toBe(before + 1);
  });

  it("旧存档缺少 doorLevel 时自动补为 1 并保留门耐久", () => {
    const s = startMatch(1);
    const raw = JSON.parse(JSON.stringify(s));
    delete raw.dorms[0].doorLevel;
    raw.dorms[0].doorHp = 800;
    raw.dorms[0].doorMaxHp = 1000;
    const restored = normalizeMatchState(raw)!;
    expect(restored.dorms[0].doorLevel).toBe(1);
    expect(restored.dorms[0].doorHp).toBe(800);
    expect(restored.dorms[0].doorMaxHp).toBe(1000);
  });

  it("两名真人分住不同宿舍时，各自只能操作自己的宿舍，不能拆除仍有活人的其他宿舍", () => {
    const s = startMatch(1, "dorm-1", "dorm-2");
    applyAction(s, "a", { type: "build", kind: "turret", ...slot("dorm-1", 0) });
    expect(dorm(s, "dorm-1").buildings).toHaveLength(1);
    expect(dorm(s, "dorm-2").buildings).toHaveLength(0);
    // B 在自己宿舍建造成功
    applyAction(s, "b", { type: "build", kind: "frost", ...slot("dorm-2", 0) });
    expect(dorm(s, "dorm-2").buildings[0].kind).toBe("frost");
    // A 不能升级/拆除 B 的建筑（B 还活着，宿舍未失守）
    expect(() => applyAction(s, "a", { type: "upgrade-building", ...slot("dorm-2", 0) })).toThrow("这里没有建筑");
    expect(() => applyAction(s, "a", { type: "sell", ...slot("dorm-2", 0) })).toThrow("这里没有建筑");
    expect(() => applyAction(s, "a", { type: "sell", ...slot("dorm-2", 0), dormId: "dorm-2" })).toThrow("只能拆除自己宿舍或已无人存活宿舍的建筑");
    // 不同宿舍的金币各自扣费
    expect(dorm(s, "dorm-1").coins).toBe(300 - 80);
    expect(dorm(s, "dorm-2").coins).toBe(300 - 110);
  });

  it("拾取额度每 3 关提升 1 件，且每名玩家独立计数", () => {
    const s = startMatch(9);
    // 第 1 关：每人 1 件
    const l1 = s.groundLoot.filter((l) => !l.claimedBy);
    const pa = s.players.find((p) => p.id === "a")!;
    const pb = s.players.find((p) => p.id === "b")!;
    pa.inBed = false;
    pb.inBed = false;
    standAt(pa, l1[0]);
    applyAction(s, "a", { type: "pickup-loot", lootId: l1[0].id });
    standAt(pa, l1[1]);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: l1[1].id })).toThrow("本关拾取额度已用完");
    standAt(pb, l1[1]);
    applyAction(s, "b", { type: "pickup-loot", lootId: l1[1].id });
    expect(s.players.find((p) => p.id === "a")!.pickupsThisWave).toBe(1);
    expect(s.players.find((p) => p.id === "b")!.pickupsThisWave).toBe(1);

    // 直接跳到第 7 关：回到大厅再开始第 7 关（准备阶段重新刷新奖励），每人 3 件
    s.wave = 7;
    s.status = "lobby";
    for (const p of s.players.filter((x) => !x.isAI)) p.ready = true;
    setSeed(s, 9);
    applyAction(s, "a", { type: "start" });
    finishDormPick(s);
    expect(pickupLimit(7)).toBe(3);
    expect(s.groundLoot.length).toBeGreaterThanOrEqual(3);
    pa.inBed = false;
    pb.inBed = false;
    const loots = s.groundLoot.filter((l) => !l.claimedBy);
    for (let i = 0; i < 3; i++) {
      standAt(pa, loots[i]);
      applyAction(s, "a", { type: "pickup-loot", lootId: loots[i].id });
    }
    expect(s.players.find((p) => p.id === "a")!.pickupsThisWave).toBe(3);
    if (loots.length > 3) {
      standAt(pa, loots[3]);
      expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: loots[3].id })).toThrow("本关拾取额度已用完");
    }
  });

  it("重开一局：清空对局进度、保留永久图鉴与保底，真人可重新走进宿舍选房", () => {
    const s = startMatch();
    s.wave = 5;
    s.highestWave = 5;
    s.collection["pulse"] = 2;
    s.pity.legendary = 9;
    s.players.filter((p) => !p.isAI).forEach((p) => (p.alive = false));
    tick(s);
    expect(s.status).toBe("ended");
    expect(s.endReason).toBe("all-humans-dead");

    applyAction(s, "a", { type: "restart" });
    expect(s.status).toBe("lobby");
    expect(s.wave).toBe(1);
    expect(s.highestWave).toBe(1);
    expect(s.players).toHaveLength(2);
    expect(s.players.every((p) => p.dormId === null && !p.ready && p.alive)).toBe(true);
    expect(s.collection["pulse"]).toBe(2);
    expect(s.pity.legendary).toBe(9);
    expect(s.ghosts).toHaveLength(0);

    // 重新准备开局：大厅不选房，全员走廊出生，准备阶段走进 dorm-5
    applyAction(s, "a", { type: "ready" });
    applyAction(s, "b", { type: "ready" });
    applyAction(s, "a", { type: "start" });
    expect(s.status).toBe("playing");
    expect(s.players).toHaveLength(6);
    expect(s.pickLeft).toBe(DORM_PICK_SECONDS);
    const l5 = dormLayout("dorm-5");
    for (const [i, id] of ["a", "b"].entries()) {
      const p = s.players.find((x) => x.id === id)!;
      p.x = l5.ox + i + 0.5;
      p.y = l5.oy + 0.5;
      applyAction(s, id, { type: "move", dx: 0, dy: 0 });
      expect(p.dormId).toBe("dorm-5");
    }
    finishDormPick(s);
    expect(s.players.filter((p) => !p.isAI).every((p) => p.dormId === "dorm-5")).toBe(true);
  });
});
