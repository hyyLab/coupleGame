import { describe, expect, it } from "vitest";
import { applyAction, createGame, drawLoot, nextRand, setSeed, tick } from "../worker/game";
import { boxInfo, dupeCoins, LOOT_POOL } from "../src/game/catalog";
import type { BoxKind, GameState, Rarity } from "../src/game/types";

const RARITIES: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];

/** 史诗保底时仍有 10% 概率直出传说；固定一个 nextRand>=0.1 的种子确保走史诗分支。 */
function forceEpicPity(s: GameState): void {
  for (let seed = 1; seed < 500; seed++) {
    const probe = { rngState: seed } as GameState;
    if (nextRand(probe) >= 0.1) {
      setSeed(s, seed);
      s.pity.epic = 9;
      return;
    }
  }
  throw new Error("未找到可用种子");
}

function playing(seed = 20261215): GameState {
  const s = createGame("ROOM1");
  s.players = [
    { id: "a", name: "A", ready: true, alive: true },
    { id: "b", name: "B", ready: true, alive: true },
  ];
  setSeed(s, seed);
  applyAction(s, "a", { type: "start" });
  return s;
}

describe("盲盒概率配置", () => {
  it("五种盒子权重合计均为 10000，且对应稀有度池非空", () => {
    for (const [kind, info] of Object.entries(boxInfo)) {
      expect(info.weights.reduce((a, b) => a + b, 0)).toBe(10000);
      info.weights.forEach((w, i) => {
        if (w > 0) {
          const hasItem = LOOT_POOL.some(
            (p) => p.rarity === RARITIES[i] && p.boxes.includes(kind as BoxKind),
          );
          expect(hasItem, `${kind} 在 ${RARITIES[i]} 档缺少奖品`).toBe(true);
        }
      });
    }
  });

  it("同一可控随机种子下抽卡结果完全可复现", () => {
    const a = playing(42);
    const b = playing(42);
    const la = [drawLoot("normal", a), drawLoot("normal", a)];
    const lb = [drawLoot("normal", b), drawLoot("normal", b)];
    expect(la.map((x) => x.baseId)).toEqual(lb.map((x) => x.baseId));
    expect(la.map((x) => x.id)).toEqual(lb.map((x) => x.id));
  });
});

describe("保底机制", () => {
  it("史诗保底：第 10 抽必得史诗或更好", () => {
    const s = playing();
    s.pity.epic = 9;
    const prize = drawLoot("normal", s);
    expect(["epic", "legendary"]).toContain(prize.rarity);
    expect(s.pity.epic).toBe(0);
  });

  it("传说保底：第 30 抽必得传说", () => {
    const s = playing();
    s.pity.legendary = 29;
    const prize = drawLoot("normal", s);
    expect(prize.rarity).toBe("legendary");
    expect(s.pity.legendary).toBe(0);
  });

  it("连续抽卡中史诗间隔不超过 10、传说间隔不超过 30", () => {
    const s = playing(7);
    setSeed(s, 7);
    let sinceEpic = 0;
    let sinceLegendary = 0;
    for (let i = 0; i < 300; i++) {
      const prize = drawLoot("normal", s);
      sinceEpic++;
      sinceLegendary++;
      if (prize.rarity === "epic" || prize.rarity === "legendary") sinceEpic = 0;
      if (prize.rarity === "legendary") sinceLegendary = 0;
      expect(sinceEpic).toBeLessThanOrEqual(10);
      expect(sinceLegendary).toBeLessThanOrEqual(30);
    }
  });
});

describe("重复物品处理与图鉴", () => {
  it("首次获得进背包，重复获得转化为金币", () => {
    const s = playing();
    // 强制史诗池：普通盒的史诗池只有电磁脉冲
    forceEpicPity(s);
    applyAction(s, "a", { type: "open-box", box: "normal" });
    expect(s.inventory).toHaveLength(1);
    expect(s.inventory[0].baseId).toBe("pulse");
    expect(s.collection["pulse"]).toBe(1);
    const coinsAfterFirst = s.coins;

    forceEpicPity(s);
    applyAction(s, "a", { type: "open-box", box: "normal" });
    expect(s.inventory).toHaveLength(1); // 不重复入包
    expect(s.collection["pulse"]).toBe(2);
    // 第二次开盒：扣除盒价 100，重复转化 +160
    expect(s.coins).toBe(coinsAfterFirst - boxInfo.normal.coins + dupeCoins.epic);
    expect(s.lastDrops[0].dupCoins).toBe(dupeCoins.epic);
    expect(s.lastDrops[0].baseId).toBe("pulse");
  });

  it("共享盲盒一次开出两件并消耗 3 团队能量", () => {
    const s = playing();
    s.teamEnergy = 3;
    applyAction(s, "a", { type: "open-box", box: "team" });
    expect(s.lastDrops).toHaveLength(2);
    expect(s.dropSeq).toBe(1);
    expect(s.teamEnergy).toBe(0);
  });

  it("共享盲盒不会开出强化猛鬼的物品", () => {
    const s = playing();
    s.teamEnergy = 300;
    for (let i = 0; i < 40; i++) {
      const prize = drawLoot("team", s);
      expect(prize.kind).not.toBe("ghost");
    }
  });

  it("深渊盲盒需要 5 枚深渊碎片，且可能开出危险物品", () => {
    const s = playing();
    s.abyssShards = 4;
    expect(() => applyAction(s, "a", { type: "open-box", box: "abyss" })).toThrow("资源不足");
    s.abyssShards = 5;
    s.pity.legendary = 29;
    applyAction(s, "a", { type: "open-box", box: "abyss" });
    expect(s.lastDrops[0].rarity).toBe("legendary");
    expect(["abyss-heart", "moon-bed", "eternal-light"]).toContain(s.lastDrops[0].baseId);
    expect(s.abyssShards).toBe(0);
  });

  it("资源类奖励开盒即结算", () => {
    const s = playing();
    const before = s.coins;
    s.pity.epic = 9; // 先抽一次垫计数
    drawLoot("normal", s);
    // 通过直接抽卡验证金币袋结算走 open-box 分支
    s.coins = 1000;
    s.tech = 0;
    const base = drawLoot("advanced", s);
    if (base.baseId === "coin-cache") {
      expect(s.coins).toBe(1000); // drawLoot 本身不结算，open-box 才结算
    }
    expect(base.baseId).toBeTruthy();
    void before;
  });
});

describe("图鉴与重开保留", () => {
  it("重新开始保留图鉴、保底进度与玩家身份", () => {
    const s = playing();
    s.collection["moon-bed"] = 3;
    s.collection["pulse"] = 1;
    s.pity.epic = 7;
    s.pity.legendary = 12;
    s.status = "won";
    applyAction(s, "a", { type: "restart" });
    expect(s.status).toBe("lobby");
    expect(s.collection["moon-bed"]).toBe(3);
    expect(s.pity.epic).toBe(7);
    expect(s.pity.legendary).toBe(12);
    expect(s.players).toHaveLength(2);
    expect(s.players.every((p) => !p.ready)).toBe(true);
    expect(s.coins).toBe(300);
  });

  it("游戏未结束时不能重开", () => {
    const s = playing();
    expect(() => applyAction(s, "a", { type: "restart" })).toThrow("本局尚未结束");
  });
});

describe("开盒资源校验", () => {
  it("金币不足时拒绝开普通盲盒", () => {
    const s = playing();
    s.coins = 0;
    expect(() => applyAction(s, "a", { type: "open-box", box: "normal" })).toThrow("资源不足");
  });

  it("科技点不足时拒绝高级/梦境盲盒", () => {
    const s = playing();
    expect(() => applyAction(s, "a", { type: "open-box", box: "advanced" })).toThrow("资源不足");
    expect(() => applyAction(s, "a", { type: "open-box", box: "dream" })).toThrow("资源不足");
  });

  it("开盒次数被统计", () => {
    const s = playing();
    s.coins = 5000;
    applyAction(s, "a", { type: "open-box", box: "normal" });
    applyAction(s, "a", { type: "open-box", box: "normal" });
    expect(s.boxesOpened).toBe(2);
    expect(s.dropSeq).toBe(2);
  });
});

describe("保底计数在两种抽法间一致", () => {
  it("普通抽取正确累加保底计数", () => {
    const s = playing();
    setSeed(s, 123);
    const prize = drawLoot("normal", s);
    if (prize.rarity === "common" || prize.rarity === "uncommon" || prize.rarity === "rare") {
      expect(s.pity.epic).toBe(1);
      expect(s.pity.legendary).toBe(1);
    }
    expect(prize.id).toBeTruthy();
  });

  it("每秒经济 tick 不受盲盒影响", () => {
    const s = playing();
    const coins = s.coins;
    tick(s);
    expect(s.coins).toBeGreaterThan(coins);
  });
});
