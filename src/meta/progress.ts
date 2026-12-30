import type { DuoStats, GhostPath, NightRoom, PublicMatchState } from "../game/types";
import { DUO_FINAL_WAVE } from "../game/duo";
import {
  badges, defaults, goods, type Badge, type Decor, type Item, type MetaEvent, type Souvenir,
} from "./catalog";

export const PHOTO_LIMIT = 24;
export const NIGHT_LIMIT = 64;
export type Reason = NonNullable<PublicMatchState["endReason"]>;
export interface Photo {
  id: number;
  date: number;
  wave: number;
  seconds: number;
  room?: NightRoom;
  route?: GhostPath;
  endless: boolean;
  reason: Reason;
  stats: DuoStats;
  stars: number;
  souvenir: Souvenir;
  badges: Badge[];
  decor: Decor;
  title?: Badge;
}

// 只记录判定所需的事实。两端共用一个浏览器时也只有一份奖励。
interface Night {
  room: string;
  endless: boolean;
  arrivals: number[];
  hallway: boolean;
  spent: boolean;
  stayed: boolean;
  events: MetaEvent[];
  paid?: number;
}
export interface Profile {
  version: 1;
  stars: number;
  games: number;
  wins: number;
  bestWave: number;
  souvenirs: Partial<Record<Souvenir, number>>;
  badges: Badge[];
  owned: Item[];
  decor: Decor;
  title?: Badge;
  album: Photo[];
  nights: Night[];
}

export function newProfile(): Profile {
  return {
    version: 1, stars: 0, games: 0, wins: 0, bestWave: 0, souvenirs: {},
    badges: [], owned: [], decor: { ...defaults }, album: [], nights: [],
  };
}

export function owns(p: Profile, item: Item) {
  return goods[item].cost === 0 || p.owned.includes(item);
}

export function equip(p: Profile, item: Item): Profile {
  const { slot, cost } = goods[item];
  const price = owns(p, item) ? 0 : cost;
  if (p.stars < price || p.decor[slot] === item) return p;
  return {
    ...p, stars: p.stars - price, owned: price ? [...p.owned, item] : p.owned,
    decor: { ...p.decor, [slot]: item },
  };
}

export function wearTitle(p: Profile, title?: Badge): Profile {
  return title && !p.badges.includes(title) ? p : { ...p, title };
}

export function isWin(reason: Reason) {
  return reason === "boss-defeated" || reason === "dawn";
}

export function rewards(reason: Reason, wave: number, stats: DuoStats, endless: boolean) {
  const won = isWin(reason);
  const base = won ? 8 : 3;
  const waves = Math.min(12, Math.max(0, wave - (endless ? DUO_FINAL_WAVE : 0)));
  const contribution = Math.min(6, Math.floor(stats.income / 1000) + Math.floor(stats.damage / 1500)
    + Math.floor(stats.repair / 500) + stats.revives * 2);
  const souvenir: Souvenir = endless ? "comet" : reason === "boss-defeated" ? "crown" : won ? "sun"
    : contribution >= 2 ? "feather" : wave >= 4 ? "key" : "shard";
  return { stars: base + waves + contribution, souvenir, base, waves, contribution };
}

export function nightFor(p: Profile, s: PublicMatchState) {
  return p.nights.find(n => n.room === s.roomId && n.endless === s.duo?.endless);
}

function award(p: Profile, s: PublicMatchState, night: Night, reason: Reason, date: number): Profile {
  const { team, path, endless } = s.duo!;
  const [a, b] = team.stats;
  const stats = {
    income: a.income + b.income, damage: a.damage + b.damage,
    repair: a.repair + b.repair, revives: a.revives + b.revives,
  };
  const { stars, souvenir } = rewards(reason, s.wave, stats, endless);
  const won = isWin(reason);
  const met: Record<Badge, boolean> = {
    spend: night.spent,
    stubborn: reason === "dawn" && s.dorms[0].doorHp <= 0,
    lazy: !endless && night.stayed && !stats.revives,
    combo: team.comboAt !== undefined,
    rescue: stats.revives > 0,
    bloom: (s.duo!.night?.treeUntil ?? 0) > 0,
    victory: won,
    carry: night.events.includes("carry"),
    chased: night.events.includes("chased"),
    sync: night.events.includes("sync"),
  };
  const unlocked = badges.filter(id => met[id] && !p.badges.includes(id));
  const id = p.games + 1;
  const photo: Photo = {
    id, date, wave: s.wave, seconds: s.elapsed, room: s.duo!.night?.room, route: path,
    endless, reason, stats, stars, souvenir, badges: unlocked, decor: { ...p.decor }, title: p.title,
  };
  return {
    ...p, games: id, wins: p.wins + Number(won), bestWave: Math.max(p.bestWave, s.wave),
    stars: p.stars + stars, badges: [...p.badges, ...unlocked],
    souvenirs: { ...p.souvenirs, [souvenir]: (p.souvenirs[souvenir] ?? 0) + 1 },
    album: [photo, ...p.album].slice(0, PHOTO_LIMIT),
    nights: p.nights.map(n => n === night ? { ...n, paid: id } : n),
  };
}

export function observe(p: Profile, s: PublicMatchState, event?: MetaEvent, now = Date.now()): Profile {
  if (!s.duo || s.status === "lobby" || !s.dorms[0]) return p;
  const playing = s.status === "playing";
  const hallway = s.pickLeft > 0;
  // 走廊只接受显式事件。上床和消费从实际入住才开始判定。
  if ((hallway && !event) || (event && !playing)) return p;
  const pair = s.players.filter(x => !x.isAI && x.duoSeat !== undefined);
  const together = pair.length === 2 && pair[0].duoSeat !== pair[1].duoSeat;
  const inBed = together && pair.every(x => x.inBed && x.alive);
  const spent = !hallway && s.elapsed <= 60 && together && pair.every(x => x.coins === 0);
  // P8 走过门槛后 moveAt 固定，换人时保留另一席的时间。重开会重置两席。
  // 结算后的离开、补位、重连都不能重领奖励。
  const arrivals = hallway ? [] : pair.flatMap(x => x.moveAt === undefined ? [] : [x.moveAt]);
  const last = nightFor(p, s);
  const changedPair = last && last.arrivals.length > 0 && arrivals.length > 0
    && !arrivals.some(at => last.arrivals.includes(at));
  const restart = playing && last && ((hallway && !last.hallway) || changedPair
    || (last.paid && !last.arrivals.length));
  const prev = restart ? undefined : last;
  if (prev?.paid) return p;
  // 床毁结算会强制清空 inBed，此时保留最后一帧守夜状态。
  const fromStart = prev && !prev.hallway ? prev.stayed : playing && s.elapsed === 0;
  const stayed = !hallway && fromStart && (s.endReason === "bed-destroyed" || inBed);
  const events = prev?.events ?? [];
  const addEvent = event && !events.includes(event);
  if (playing && prev && hallway === prev.hallway && (!spent || prev.spent) && stayed === prev.stayed
    && !addEvent && arrivals.every(at => prev.arrivals.includes(at))) return p;
  const night: Night = {
    room: s.roomId, endless: s.duo.endless, hallway,
    arrivals: [...new Set([...arrivals, ...(prev?.arrivals ?? [])])].slice(0, 4),
    spent: spent || !!prev?.spent, stayed,
    events: addEvent ? [...events, event] : events,
  };
  const next = { ...p, nights: [night, ...p.nights.filter(n => n !== last)].slice(0, NIGHT_LIMIT) };
  return !playing && s.endReason ? award(next, s, night, s.endReason, now) : next;
}
