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
