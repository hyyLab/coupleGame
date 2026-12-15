import { describe, expect, it } from "vitest";
import {
  applyAction,
  createMatch,
  normalizeMatchState,
  setSeed,
  spawnWave,
  tick,
} from "../worker/game";
import { dormLayout, pickupLimit } from "../src/game/catalog";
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

/** 创建并开始一局：真人 A/B 住进指定宿舍（默认同住 dorm-1） */
function startMatch(seed = 1, dormA = "dorm-1", dormB = "dorm-1"): MatchState {
  const s = createMatch("ROOM1");
  s.players = [
    { id: "a", name: "A", ready: true, alive: true, dormId: dormA },
    { id: "b", name: "B", ready: true, alive: true, dormId: dormB },
  ];
  setSeed(s, seed);
  applyAction(s, "a", { type: "start" });
  return s;
}

/** 模拟“所有猛鬼被击退”以推进关卡（不改动经济/建筑断言相关逻辑） */
function clearWave(s: MatchState): void {
  for (const g of s.ghosts) g.hp = 0;
  tick(s);
}

describe("完整六宿舍对局流程", () => {
  it("大厅选房 → 准备 → 开局 → 2 真人 + 4 AI 各就各位", () => {
    const s = createMatch("ROOM9");
    s.players = [
      { id: "a", name: "A", ready: false, alive: true, dormId: null },
      { id: "b", name: "B", ready: false, alive: true, dormId: null },
    ];
    // 选同一间宿舍
    applyAction(s, "a", { type: "choose-dorm", dormId: "dorm-4" });
    applyAction(s, "b", { type: "choose-dorm", dormId: "dorm-4" });
    expect(() => applyAction(s, "a", { type: "start" })).toThrow("等待双方都准备好");
    applyAction(s, "a", { type: "ready" });
    applyAction(s, "b", { type: "ready" });
    applyAction(s, "a", { type: "start" });

    expect(s.status).toBe("playing");
    expect(s.players).toHaveLength(6);
    expect(s.players.filter((p) => !p.isAI).map((p) => p.dormId)).toEqual(["dorm-4", "dorm-4"]);
    expect(s.players.filter((p) => p.isAI)).toHaveLength(4);
    // 每间宿舍不超过 2 人
    for (const d of s.dorms) {
      expect(s.players.filter((p) => p.dormId === d.id).length).toBeLessThanOrEqual(2);
    }
    // 4 名 AI 分散入住其余 4 间宿舍，仍留 1 间空置
    expect(new Set(s.players.filter((p) => p.isAI).map((p) => p.dormId)).size).toBe(4);
    expect(s.ghosts.length).toBeGreaterThanOrEqual(1);
    expect(s.wave).toBe(1);
    expect(s.highestWave).toBe(1);
  });

  it("每关重置：资源、建筑、床门等级与背包清空；永久图鉴与保底保留", () => {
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

    expect(s.wave).toBe(2);
    expect(s.interLeft).toBe(3);
    expect(d.coins).toBe(300);
    expect(d.tech).toBe(0);
    expect(d.teamEnergy).toBe(1);
    expect(d.abyssShards).toBe(1);
    expect(d.bedLevel).toBe(1);
    expect(d.bedMaxHp).toBe(400);
    expect(d.bedHp).toBe(400);
    expect(d.doorHp).toBe(1000);
    expect(d.doorMaxHp).toBe(1000);
    expect(d.doorLevel).toBe(1);
    expect(d.buildings).toHaveLength(0);
    expect(d.inventory).toHaveLength(0);
    expect(d.groundLoot).toHaveLength(0);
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
  });

  it("无尽推进：连续击退 12 关后仍在第 13 关，highestWave 同步增长", () => {
    const s = startMatch(3);
    for (let i = 0; i < 12; i++) {
      // 等待下一关生成
      let guard = 0;
      while (s.ghosts.length === 0 && guard++ < 10) tick(s);
      expect(s.ghosts.length).toBeGreaterThan(0);
      clearWave(s);
    }
    expect(s.status).toBe("playing");
    expect(s.wave).toBe(13);
    expect(s.highestWave).toBe(13);
    // 第 13 关开始时（倒计时 3 秒后）会生成多只猛鬼
    for (let i = 0; i < 3; i++) tick(s);
    expect(s.ghosts.length).toBeGreaterThanOrEqual(1);
    expect(s.ghosts.every((g) => g.level === 13)).toBe(true);
  });

  it("不同宿舍独立战斗：猛鬼只攻击目标宿舍，另一宿舍的门床与资源不受影响", () => {
    const s = startMatch(1, "dorm-1", "dorm-2");
    const d1 = dorm(s, "dorm-1");
    const d2 = dorm(s, "dorm-2");
    const door1 = dormLayout("dorm-1").door;
    // 把全部猛鬼集中到 dorm-1 门口
    s.ghosts.splice(1);
    const g = s.ghosts[0];
    Object.assign(g, {
      targetDormId: "dorm-1",
      path: "brute",
      x: door1.x,
      y: door1.y,
      attack: 20,
      rage: 0,
      stun: 0,
      boost: 0,
      retargetCd: 99,
    });
    const d2Door = d2.doorHp;
    const d2Bed = d2.bedHp;
    tick(s);
    expect(d1.doorHp).toBe(1000 - 20);
    expect(d2.doorHp).toBe(d2Door);
    expect(d2.bedHp).toBe(d2Bed);
    expect(d2.coins).toBe(303);
    expect(d1.coins).toBe(303);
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
    const loot = dorm(s).groundLoot.find((l) => !l.claimedBy)!;
    standAt(s.players.find((p) => p.id === "b")!, loot);
    applyAction(s, "b", { type: "pickup-loot", lootId: loot.id });
    s.collection["pulse"] = 1;
    s.pity.epic = 3;

    const raw = JSON.parse(JSON.stringify(s));
    const restored = normalizeMatchState(raw)!;
    expect(restored.dorms).toHaveLength(6);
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
    expect(dorm(restored).groundLoot.find((l) => l.id === loot.id)!.claimedBy).toBe("b");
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

  it("两名真人分住不同宿舍时，各自只能操作自己的宿舍", () => {
    const s = startMatch(1, "dorm-1", "dorm-2");
    applyAction(s, "a", { type: "build", kind: "turret", ...slot("dorm-1", 0) });
    expect(dorm(s, "dorm-1").buildings).toHaveLength(1);
    expect(dorm(s, "dorm-2").buildings).toHaveLength(0);
    // B 在自己宿舍建造成功
    applyAction(s, "b", { type: "build", kind: "frost", ...slot("dorm-2", 0) });
    expect(dorm(s, "dorm-2").buildings[0].kind).toBe("frost");
    // A 不能升级/拆除 B 的建筑
    expect(() => applyAction(s, "a", { type: "upgrade-building", ...slot("dorm-2", 0) })).toThrow("这里没有建筑");
    expect(() => applyAction(s, "a", { type: "sell", ...slot("dorm-2", 0) })).toThrow("这里没有建筑");
    // 不同宿舍的金币各自扣费
    expect(dorm(s, "dorm-1").coins).toBe(300 - 80);
    expect(dorm(s, "dorm-2").coins).toBe(300 - 110);
  });

  it("拾取额度每 3 关提升 1 件，且每名玩家独立计数", () => {
    const s = startMatch(9);
    // 第 1 关：每人 1 件
    const l1 = dorm(s).groundLoot.filter((l) => !l.claimedBy);
    const pa = s.players.find((p) => p.id === "a")!;
    const pb = s.players.find((p) => p.id === "b")!;
    standAt(pa, l1[0]);
    applyAction(s, "a", { type: "pickup-loot", lootId: l1[0].id });
    standAt(pa, l1[1]);
    expect(() => applyAction(s, "a", { type: "pickup-loot", lootId: l1[1].id })).toThrow("本关拾取额度已用完");
    standAt(pb, l1[1]);
    applyAction(s, "b", { type: "pickup-loot", lootId: l1[1].id });
    expect(s.players.find((p) => p.id === "a")!.pickupsThisWave).toBe(1);
    expect(s.players.find((p) => p.id === "b")!.pickupsThisWave).toBe(1);

    // 直接跳到第 7 关：每人 3 件
    s.wave = 7;
    setSeed(s, 9);
    spawnWave(s);
    expect(pickupLimit(7)).toBe(3);
    const loots = dorm(s).groundLoot;
    expect(loots.length).toBeGreaterThanOrEqual(3);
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

  it("重开一局：清空对局进度、保留永久图鉴与保底、真人可重新选房", () => {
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

    // 重新选房并开局
    applyAction(s, "a", { type: "choose-dorm", dormId: "dorm-5" });
    applyAction(s, "b", { type: "choose-dorm", dormId: "dorm-5" });
    applyAction(s, "a", { type: "ready" });
    applyAction(s, "b", { type: "ready" });
    applyAction(s, "a", { type: "start" });
    expect(s.status).toBe("playing");
    expect(s.players).toHaveLength(6);
    expect(s.players.filter((p) => !p.isAI).every((p) => p.dormId === "dorm-5")).toBe(true);
  });
});
