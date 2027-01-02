import { expect, it } from "vitest";
import type { Good } from "../src/game/run";
import { simulate } from "./run-sim";

const effects: Partial<Record<Parameters<typeof simulate>[1], Good[]>> = {
  workshop: ["spring"], volley: ["magazine","dynamo"], winter: ["watch","rime"], scout: ["lantern"],
};

it.each(["economy","fire","defense","workshop","volley","winter","scout","idle"] as const)("P12 无注资整局 · %s", style => {
  const games = Array.from({length:32},(_,i)=>simulate(i+1,style));
  const winners = games.filter(g=>g.win);
  const mean = (n:number[]) => Math.round(n.reduce((a,b)=>a+b,0)/n.length*10)/10;
  console.log(style, {
    wins:winners.length, finalKills:games.filter(g=>g.s.endReason==="boss-defeated").length,
    avgSeconds:mean((winners.length?winners:games).map(g=>g.s.elapsed)), avgKills:mean(games.map(g=>g.kills)),
    wave1Gold:mean(games.map(g=>g.first)), avgGold:mean(games.map(g=>g.gold)),
    evolved:games.filter(g=>g.evolved).length,
    triggers:effects[style]?.map(k=>[k,games.filter(g=>g.triggered.has(k)).length]),
    endWave:games.map(g=>g.s.wave).join(""), doorLv:mean(games.map(g=>g.s.dorms[0].doorLevel))
  });
  expect(games.every(g=>g.s.status==="ended")).toBe(true);
  if(style==="idle") expect(winners).toHaveLength(0);
  else {
    expect(winners.length).toBeGreaterThanOrEqual(16);
    expect(mean(winners.map(g=>g.s.elapsed))).toBeGreaterThanOrEqual(600);
    expect(winners.every(g=>g.s.elapsed<=900)).toBe(true);
    expect(winners.some(g=>g.s.endReason==="boss-defeated")).toBe(true);
    for (const key of effects[style] ?? []) expect(winners.some(g=>g.triggered.has(key))).toBe(true);
    if (style==="defense") expect(winners.some(g=>g.s.duo?.run?.reflected?.damage)).toBe(true);
    if (style==="economy") expect(winners.some(g=>g.s.duo?.run?.pulse?.damage)).toBe(true);
  }
});

it("同种子同寻宝策略，只改出门路线，记录第 1–3、4–6、7–8 波收益、风险与胜负", () => {
  const mean = (n:number[]) => Math.round(n.reduce((a,b)=>a+b,0)/n.length*10)/10;
  for (const route of ["stay","south","north"] as const) {
    const games = Array.from({length:32},(_,i)=>simulate(i+1,"scout",route));
    const small = games.filter(g=>g.small);
    const stages = [0,1,2].map(i=>Object.fromEntries(Object.keys(games[0].stages[i]).map(key=>
      [key, mean(games.map(g=>g.stages[i][key as keyof typeof g.stages[number]]))])));
    console.log("paired",route,JSON.stringify({ wins:games.filter(g=>g.win).length,
      boss:games.filter(g=>g.s.endReason==="boss-defeated").length, avgKills:mean(games.map(g=>g.kills)),
      small:[small.filter(g=>g.win).length,small.length], income:mean(games.map(g=>g.gold)), stages }));
    expect(games.every(g=>g.s.status==="ended")).toBe(true);
    expect(small.length).toBeGreaterThan(0);
    for(const stage of stages) {
      if(route==="stay") expect(stage.away).toBe(0);
      else expect(stage.deliveries).toBeGreaterThan(0);
      if(route==="north") expect(stage.buffs).toBeGreaterThan(0);
    }
  }
}, 20000);
