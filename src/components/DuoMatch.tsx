import { memo, useState, useEffect, type RefObject } from "react";
import {
  MAX_BUILDING_LEVEL, buildingStats,
  doorBuffText,
} from "../game/catalog";
import {
  DUO_BEDS, DUO_BOONS, DUO_WAVES, DUO_BUILDINGS, DUO_DAWN, DUO_FINAL_WAVE, DUO_LAYOUT, DUO_ROUTES,
  duoFloor, occupied, fixtureAt, PICK_LIMIT, HALL_ITEMS, ROOMS, roomPlan, upgradePrice, duoBedIncome, duoFactoryIncome, doorGain, mineRate, type DuoKind,
} from "../game/duo";
import type { SceneSelection } from "../game/GameScene";
import type { Building, BuildingKind, ClientAction, GhostPath, PublicMatchState } from "../game/types";
import { GearSlots } from "./Gear";
import { Market, WaveResult } from "./Market";
import { type Good, BATTLE, BOSS_AT, YIELD, refund, summonBonus } from "../game/run";
import { FixturePanel, FloorGrid, Hall, NightActions, NightDialog, priceText, NightRecord, Rooms } from "./Night";
import { Explore, Routes, TripStatus } from "./Explore";
import { CoopDialog, Inspection } from "./Coop";
import { capacity, EVENTS, personalRate, price } from "../game/coop";
import { sortie, firstStop } from "../game/sortie";
import { cargo, exposed, mapFor, tacticsText } from "../game/explore";
import { Pixel } from "./MoonRoom";
import { MetaEntry } from "./MetaEntry"; // P9-C
import { useFirstNight } from "./useFirstNight";
import { DuoCrisis, DuoBoons, DuoPicks, DuoTeam, DuoResults } from "./DuoTeam";

interface Props {
  state: PublicMatchState;
  selfId: string;
  connected: boolean;
  onLeave: () => void;
  canBuild: boolean;
  mountRef: RefObject<HTMLDivElement | null>;
  selection: SceneSelection | null;
  setPreview: (kind: BuildingKind | null) => void;
  selectCell: (x: number, y: number) => void;
  clear: () => void;
  centerRoom: (gate?: boolean) => void;
  act: (action: ClientAction) => void;
}

const attacks: Record<GhostPath, string> = {
  brute: "重击", frost: "冰冻半数炮塔",
  corrosive: "腐蚀房门", shade: "突进分身",
};

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function effect(kind: DuoKind, level: number, duo: PublicMatchState["duo"]) {
  if (duo?.run && (kind === "mine" || kind === "console" || kind === "generator")) {
    const rate = YIELD[kind][level - 1];
    return kind === "console" ? "+" + rate + " 电/秒" : "每人 +" + rate + " 金/秒";
  }
  if (kind === "console") return "+" + buildingStats(kind, level).lightning + " 闪电/秒";
  if (kind === "mine") return "每人 +" + buildingStats(kind, level).coins + " 金币/秒";
  if (kind === "generator") return `每人 +${duoFactoryIncome(level)} 金币/秒`;
  const { damage, slow, range, repair } = buildingStats(kind, level);
  if (repair) return `修门 +${repair}/秒${level === 5 ? "，危急时翻倍" : ""}`;
  const base = slow ? `减速 ${Math.round(slow * 100)}%` : `伤害 ${damage}/秒`;
  return `${base} · ${range?.toFixed(1)} 格`;
}

type DockProps = Props & { routes: () => void; gear: (item?:Good) => void; market: () => void; inspect: () => void; open: (b?: Building) => void };
function BuildingPanel(props: DockProps) {
  const { state, selection, setPreview, canBuild, selfId, clear, act, open } = props;
  const [confirm, setConfirm] = useState<string>();
  const night = state.duo?.night;
  const floor = duoFloor(state.duo);
  const fullRoom = night?.room && occupied(state.dorms[0],night) >= roomPlan(night).limit;
  const slot = floor.findIndex(c => c.x === selection?.x && c.y === selection.y);
  if (slot < 0) return null;
  const item = fixtureAt(night,slot);
  if (item) return <FixturePanel {...props} item={item} slot={slot} close={clear} />;
  const { x, y } = floor[slot];
  const coins = state.players.find(p => p.id === selfId)?.coins ?? 0;
  const building = state.dorms[0].buildings.find(b => b.x === x && b.y === y);
  const back = <button className="secondary back-to-room" onClick={clear}>返回</button>;
  if (building) {
    const { level } = building;
    const offer = building.id + "-" + level;
    const value = refund(building);
    const sale = state.duo?.run && building.builtBy === state.players.find(p => p.id === selfId)?.duoSeat;
    const kind = building.kind as DuoKind;
    const full = level >= MAX_BUILDING_LEVEL;
    const price = upgradePrice(kind, level, state.duo);
    const perks = kind === "repair" ? [] : buildingStats(kind, level).perks;
    return (
      <section className="duo-build duo-inspect" aria-label="选中目标操作">
        <div className="duo-line">
          <strong>{slot + 1} 号 · {DUO_BUILDINGS[kind].name} Lv{level}</strong>
          {night && building.builtBy === state.players.find(p => p.id === selfId)?.duoSeat &&
            <button className="secondary relocate" disabled={!canBuild} onClick={() => open(building)}>搬迁</button>}
          {back}
        </div>
        <div className="duo-stats">
          <b>{effect(kind, level, state.duo)}</b>{!full && <em> → {effect(kind, level + 1, state.duo)}</em>}
          <small>{night?.blind && "余额 " + coins + " 金 · " + state.dorms[0].lightning + " 电 ｜ "}{perks.join(" · ") || DUO_BUILDINGS[kind].desc}</small>
        </div>
        <div className="sale-row">
          {sale && <button className="secondary sell" disabled={!canBuild}
            onClick={() => {
              if (confirm !== offer) return setConfirm(offer);
              act({ type: "sell", x, y, expectedId: building.id, expectedLevel: level });
              clear();
            }}>{confirm === offer ? "确认出售" : "出售"} · {value.cost}金{value.bolt ? " " + value.bolt + "电" : ""}</button>}
          <button className="upgrade-building" disabled={!canBuild || full || coins < price.cost || state.dorms[0].lightning < price.bolt}
            onClick={() => act({ type: "upgrade-building", x, y, expectedLevel: level, expectedId: building.id })}>
            {full ? "已满级" : `升级到 Lv${level + 1} · ${priceText(price)}`}
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="duo-build" aria-label="选中目标操作">
      <div className="duo-line"><strong>{slot + 1} 号位 · {fullRoom ? "房间已满" : "选择建筑"}</strong>
        {night && <small>共享 {state.dorms[0].lightning} 电</small>}{back}</div>
      <div className={night ? "duo-shop night-shop" : "duo-shop"}>
        {(Object.keys(DUO_BUILDINGS) as DuoKind[]).map(k => {
          if (!night && (k === "console" || k === "mine")) return null;
          const info = price(DUO_BUILDINGS[k], night, state.players.find(p => p.id === selfId)!.duoSeat!, "build");
          const range = buildingStats(k, 1).range;
          const distant = !(k !== "frost" && night?.mods.includes("chase")) && range !== undefined && Math.hypot(x - DUO_LAYOUT.entry.x, y - DUO_LAYOUT.entry.y) > range;
          return (
            <button key={k} className={`secondary build-option-${k}`}
              disabled={!canBuild || !!fullRoom || coins < info.cost || state.dorms[0].lightning < (info.bolt ?? 0)} title={`${info.desc} · ${effect(k, 1, state.duo)}`}
              onMouseEnter={() => setPreview(k)} onMouseLeave={() => setPreview(null)}
              onFocus={() => setPreview(k)} onBlur={() => setPreview(null)}
              onClick={() => { act({ type: "build", kind: k, x, y }); clear(); }}>
              {info.name}
              <small>{info.bolt ? info.bolt + " 电" : info.cost + " 金"}{distant && <em> · 短</em>}</small>
            </button>
          );
        })}
        <small>短 = 一级<br />打不到门外</small>
      </div>
    </section>
  );
}

function RoomPanel(props: DockProps) {
  const { state: s, selfId, selection, canBuild, selectCell, act } = props;
  const me = s.players.find(p => p.id === selfId);
  if (!me?.alive) return (
    <section className="duo-build fallen">
      <strong>倒下后仍能协作</strong>
      <span>用技能支援搭档。轮到你时仍能选择强化。</span>
    </section>
  );
  if (selection?.kind === "slot") return <BuildingPanel {...props} />;
  const dorm = s.dorms[0];
  const { bedLevel, doorLevel } = dorm;
  const bed = DUO_BEDS[bedLevel - 1];
  const nextBed = DUO_BEDS[bedLevel];
  const gain = doorGain(doorLevel, s.duo);
  const doorCost = upgradePrice("door", doorLevel, s.duo);
  const bedCost = upgradePrice("bed", bedLevel, s.duo);
  return (
    <section className="duo-build" aria-label="宿舍升级与建造">
      <div className="duo-upgrades">
        <button className="upgrade-bed" title={bed.name} data-selected={selection?.kind === "bed"}
          disabled={!canBuild || !nextBed || (me.coins ?? 0) < bedCost.cost || dorm.lightning < bedCost.bolt}
          onClick={() => act({ type: "upgrade-bed", expectedLevel: bedLevel })}>
          {nextBed ? `升级床铺 · ${priceText(bedCost)}` : "床铺已满级"}
          <small>每人 +{duoBedIncome(bedLevel, s.duo)}{nextBed && ` → +${duoBedIncome(bedLevel + 1, s.duo)}`}/秒</small>
        </button>
        <button className="upgrade-door secondary" data-selected={selection?.kind === "door"}
          disabled={!canBuild || dorm.doorHp <= 0 || (me.coins ?? 0) < doorCost.cost || dorm.lightning < doorCost.bolt}
          title={`升级后 ${dorm.doorMaxHp + gain} · ${doorBuffText(doorLevel + 1)}`}
          onClick={() => act({ type: "upgrade-door", expectedLevel: doorLevel })}>
          {dorm.doorHp > 0 ? `升级房门 · ${priceText(doorCost)}` : "房门已破"}
          <small>{dorm.doorHp > 0 ? `耐久上限 +${gain} 并回满` : "加固技能可护床"}</small>
        </button>
      </div>
      {s.duo!.night ? <NightActions {...props} open={() => props.open()} /> :
        <Slots buildings={dorm.buildings} canBuild={canBuild} selectCell={selectCell} />}
      {s.duo!.run && <div className="battle-gear" aria-label="我的装备">
        <GearSlots gear={s.duo!.run.shops[me.duoSeat!].gear} open={props.gear} />
        {s.duo!.night?.fixtures && <button className="secondary route-open" onClick={props.routes}>探索路线</button>}
      </div>}
    </section>
  );
}

const Slots = memo(function Slots({ buildings, canBuild, selectCell }: Pick<Props, "canBuild" | "selectCell"> & {
  buildings: PublicMatchState["dorms"][number]["buildings"];
}) {
  return (
    <div className="duo-slots" role="group" aria-label="建筑位">
      {DUO_LAYOUT.slots.map(({ x, y }, i) => {
        const b = buildings.find(item => item.x === x && item.y === y);
        const name = b ? DUO_BUILDINGS[b.kind as DuoKind].name : "空位";
        return (
          <button key={i} className={b ? "occupied" : "secondary"} disabled={!canBuild}
            aria-label={`${i + 1} 号位 · ${name}${b ? " Lv" + b.level : ""}`} onClick={() => selectCell(x, y)}>
            <b>{i + 1}</b> {name}{b && <small>Lv{b.level}</small>}
          </button>
        );
      })}
    </div>
  );
});

const Wallet = memo(function Wallet({ coins, income, mine }: { coins: number; income: number; mine: number }) {
  return (
    <div className="wallet">
      <small>{mine ? "矿 +" + mine + "/秒" : <><Pixel name="coin" /> 金币</>}</small>
      <b key={coins}>{coins}</b>
      <small title={mine ? "含矿石机直接产金 +" + mine + "/秒" : undefined}>+{income}/秒</small>
    </div>
  );
});

const Partner = memo(function Partner({ name, status, connected, coins, open }: {
  open?: () => void;
  name?: string; status: string; connected?: boolean; coins?: number;
}) {
  return (
    <div className={status === "在线" ? "partner" : "partner low"}>
      <small>{open && status === "在线" ? "搭档互动 ▾" : "搭档 · " + status}</small>
      {open && <button aria-label="搭档互动" className="coop-open" onClick={open} />}
      <b>{name ?? "等待加入"}</b>
      {name !== undefined && <small>{status === "倒下" && !connected ? "掉线 · " : ""}{coins ?? 0} 金币</small>}
    </div>
  );
});

const Durability = memo(function Durability({ kind, hp, max, level }: { kind: "door" | "bed"; hp: number; max: number; level: number }) {
  return (
    <div className={hp <= max * .25 ? "low" : ""}>
      <small><Pixel name={kind} /> {kind === "bed" ? "床" : "门"} Lv{level}</small>
      <b>{Math.ceil(hp)}/{max}</b>
      <meter min={0} max={max} value={hp} aria-label={kind === "bed" ? "床耐久" : "门耐久"} />
    </div>
  );
});

function Threat({ state: s, seat, act, ready }: {
  state: PublicMatchState; seat: 0 | 1; act: Props["act"]; ready: boolean;
}) {
  const boss = s.ghosts.find(g => !g.summonKind && g.hp > 0);
  const minions = s.ghosts.filter(g => g.summonKind && g.hp > 0).length;
  const dorm = s.dorms[0];
  const frozen = dorm.buildings.filter(b => (b.frozen ?? 0) > 0).length;
  const charging = boss && (boss.chargeLeft ?? 0) > 0;
  const run = s.duo?.run;
  const age = s.elapsed - s.duo!.waveStartedAt;
  const nextWave = DUO_WAVES.find(at => at > s.elapsed);
  const danger = frozen ? `${frozen} 座塔冻结` : dorm.corrosion ? `腐蚀 ${dorm.corrosion} 秒`
    : boss?.mode === "retreat" ? "撤退" : boss?.mode === "heal" ? "回血" : "";
  const title = boss ? DUO_ROUTES[boss.path] + "猛鬼 · " + Math.ceil(boss.hp) + "/" + boss.maxHp
    : minions ? "小鬼 × " + minions : s.duo?.night?.explore?.out.some(Boolean) ? "门前暂无敌人" : "走廊暂时安全";
  const detail = charging ? "蓄力 " + boss.chargeLeft + " 秒 · " + attacks[boss.path]
    : danger || (run && !boss && !s.interLeft ? "首领 " + Math.max(0, BOSS_AT - age) + "s" : boss ? "小鬼 / 分身 × " + minions : s.interLeft ? s.interLeft + " 秒后来袭"
      : nextWave ? "下一波 · " + (nextWave - s.elapsed) + " 秒" : "");
  const tip = s.duo?.night?.explore?.p10 ? sortie(s, seat) : undefined;
  if (run && s.interLeft) {
    const wave = (run.last?.wave ?? 0) + 1;
    return <div className="duo-threat">
      {tip && <em className="sortie" data-safe={tip.safe}>{tip.text}</em>}
      <b>{run.cache && ready ? "★ " + mapFor(s.duo!.night!.explore!).FINDS[run.cache.site].name : s.interLeft + "s 后开波"}</b>
      {ready && <button className="rush-wave" onClick={() => act({type:"summon", wave})}>
        提前开波 +{summonBonus(s.interLeft, wave)}金</button>}
    </div>;
  }
  return <ThreatBar title={title} detail={detail} charging={!!charging} tip={tip?.text} safe={tip?.safe} />;
}

const ThreatBar = memo(function ThreatBar({ title, detail, charging, tip, safe }: {
  title: string; detail: string; charging: boolean; tip?: string; safe?: boolean;
}) {
  return (
    <div className={charging ? "duo-threat charging" : "duo-threat"}>
      {tip ? <em className="sortie" data-safe={safe}>{tip}</em> : <Pixel name="ghost" />}
      <b>{title}</b>
      {charging ? <strong role="alert">{detail}</strong> : <span>{detail}</span>}
    </div>
  );
});

export function DuoMatch(props: Props) {
  const { state: s, selfId, connected, mountRef, selection, act } = props;
  const [market, setMarket] = useState<"shop" | "gear">();
  const [gearItem,setGearItem] = useState<Good>();
  const [routes, setRoutes] = useState(false);
  const run = s.duo!.run;
  const [grid, setGrid] = useState<{ moving?: Building }>();
  const night = s.duo!.night;
  const picking = !!night && s.pickLeft > 0;
  const [panel, setPanel] = useState<"partner" | number>();
  const [inspecting, setInspecting] = useState(false);
  const supply = selection?.kind === "supply";
  const [historyOpen, setHistoryOpen] = useState(false);
  const [deferredWave, setDeferredWave] = useState<number>();
  const me = s.players.find(p => p.id === selfId);
  const partner = s.players.find(p => p.id !== selfId);
  const dorm = s.dorms[0];
  const ended = s.status === "ended";
  const won = s.endReason === "dawn" || s.endReason === "boss-defeated";
  const { endless, team } = s.duo!;
  const offer = team.offer;
  const showChoices = offer && (run ? deferredWave === -1 : offer.wave !== deferredWave);
  const timed = !endless && !ended;
  const guide = useFirstNight("duo", !ended && s.elapsed < DUO_WAVES[1]);
  const building = selection?.kind === "slot" && dorm.buildings.find(b => b.x === selection.x && b.y === selection.y);
  const seat = night && me && night.seats[me.duoSeat!];
  const walking = !!night?.widths && picking;
  const other = partner && night?.seats[partner.duoSeat!].carrying;
  const situationHint = walking ? night.room ? "一起走进" + ROOMS[night.room].name + "，过门后自动安放"
    : seat?.carrying ? "选一间房，搭档会跟你一起入住" : night.blind ? "走到盲盒前开装备 · 拖动查看四周" : "轻点走路捡装备，每人一件 · 拖动看四周"
    : picking ? seat?.side !== undefined ? "已上床，等待搭档挑选空床" :
    !seat?.pickups ? "先点地上资源，再点房间里的床" : seat.pickups >= PICK_LIMIT ? "口袋满了，选一张床吧" : "还可捡一件，也可直接选床，先入住者定房"
    : night && night.seats.some(t => t.boxes) ? null : !guide ? null
    : building ? "对比下一级属性和升级费用"
    : selection?.kind === "slot" ? "先看射程，门边适合建连发炮塔"
    : !dorm.buildings.length && (me?.duoSeat === 1 || dorm.bedLevel > 1) ? "点门边空地，建连发炮塔"
    : dorm.bedLevel === 1 ? "升床能增加两人收入，和搭档分工建塔"
    : night?.blind ? "点门右宝箱，抽炮塔或矿石机"
    : !team.lastCast ? "与搭档在 3 秒内依次放技能触发合击" : null;
  const explore = !picking && !ended ? night?.explore : undefined;
  const away = me && explore?.out[me.duoSeat!];
  const friend = partner && explore?.out[partner.duoSeat!];
  const danger = exposed(explore, s.elapsed);
  const coop = night?.coop, ev = coop?.event;
  const outcome = coop?.result && coop.result.until > s.elapsed ? coop.result.text : undefined;
  const mySeat = me?.duoSeat ?? 0;
  const openPartner = () => setPanel("partner");
  useEffect(() => { setPanel(undefined); setMarket(undefined); setRoutes(false); }, [picking, ended, !!away, !!me?.alive]);
  const partnerStatus = !partner ? "空席" : !partner.alive ? "倒下" : !partner.connected ? "掉线"
    : friend?.carry ? "背人" : friend?.hidden ? "躲藏" : friend && explore?.chase === partner.duoSeat ? "被追" : friend ? "外出" : "在线";
  const bag = away && explore && cargo(explore,away.bag,dorm.doorMaxHp,!!run?.expedition);
  const trail = friend?.downUntil && !away?.downUntil && !away?.carry ? "搭档倒地，快背回家" : away && bag && explore?.p10 && (away.bag.length || away.treasure)
    ? "带回 " + (bag.gold + (away.treasure ?? 0)) + "金 " + bag.bolt + "电" + (bag.repair ? " 修门" + bag.repair : "") + (bag.tactics ? " 下波 "+tacticsText(bag.tactics) : "")
    : danger ? "门易损 · 受伤 +50%"
    : away ? away.bag.length >= capacity(night!, mySeat) ? "背包已满，回家入账" : explore?.p10 ? "拖动看路 · 被追点躲近柜" : "点宝箱取物资 · 点柜子躲藏"
    : friend ? "搭档在门外 · 背包 " + friend.bag.length + "/" + capacity(night!, mySeat ? 0 : 1) : undefined;
  const first = explore && firstStop(explore, mySeat);
  const kit = explore?.p10;
  const objective = kit && !friend && !away && !selection
    ? first !== undefined ? "首趟 · " + mapFor(explore!).FINDS[first].name + "取件回床"
      : kit.parts > 0 && !Object.values(kit.levels).some(Boolean) ? "点门右盲盒领奇物"
      : kit.parts > 0 && Object.values(kit.levels).includes(1) ? "点奇物 · 用组件升级" : undefined
    : undefined;
  const direct = explore?.p10 ? mineRate(dorm, s.duo) : 0;
  const age = s.elapsed - s.duo!.waveStartedAt;
  const cache = run?.cache;
  const treasure = cache && explore && !away && !selection && s.interLeft > 0
    ? "★ " + mapFor(explore).FINDS[cache.site].name + " +" + cache.gold + "金" : undefined;
  const latest = team.picks.at(-1);
  const phase = walking && night.room ? "一起入住" : picking ? "选房 · " + s.pickLeft + "s" : ended ? (won ? "守夜成功" : "宿舍失守")
    : run && s.interLeft ? (run.last ? "休整" : "发育") + " · " + ((run.last?.wave ?? 0) + 1) + " 波" : endless ? `无尽 · 第 ${s.wave} 波` : `第 ${s.wave} / ${DUO_FINAL_WAVE} 波`;

  // 选中地图上的建筑时，暂收强化面板，倒计时和重开入口留在顶栏。
  useEffect(() => {
    if ((selection && !supply) || away && explore?.p10) setDeferredWave(offer?.wave);
  }, [selection, !!away, offer?.wave]);
  useEffect(() => {
    if (!offer) setDeferredWave(undefined);
  }, [offer]);
  useEffect(() => {
    if (!historyOpen) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setHistoryOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [historyOpen]);

  return (
    <>
      {run?.expedition && routes && me?.inBed && !ended && !picking &&
        <Routes state={s} seat={mySeat} act={a=>{props.clear();setGrid(undefined);act(a);}} close={()=>setRoutes(false)} connected={connected} />}
      {run && market && me?.inBed && !ended && !picking && <Market {...props} gearOnly={market==="gear"} first={gearItem} view={(mode,item)=>{setGearItem(item);setMarket(mode);}} close={() => setMarket(undefined)} />}
      {night && !picking && !ended && me && (supply || inspecting) && <NightDialog {...props} supply={supply}
        close={() => { setInspecting(false); if (supply) props.clear(); }} />}
      {coop && !ended && panel !== undefined && <CoopDialog {...props} seat={mySeat}
        eventAt={typeof panel === "number" ? panel : undefined} close={() => setPanel(undefined)} />}
      <header className="duo-bar">
        <h1><Pixel name="moon" /> 双人躺平 <small>#{s.roomId}</small></h1>
        <b>{phase}</b>
        {run && !picking && !ended ? <time>{s.interLeft ? "开波" : "战斗"} {clock(s.interLeft || BATTLE - age)}</time> :
        <time><span>{timed ? "天亮" : "守夜"} </span>{clock(timed ? Math.max(0, DUO_DAWN - s.elapsed) : s.elapsed)}</time>}
        {!connected && <strong role="status">重连中</strong>}
        {offer && !ended && (
          <button className="boon-toggle" aria-expanded={showChoices}
            onClick={() => setDeferredWave(showChoices ? offer.wave : run ? -1 : undefined)}>
            {showChoices ? away ? "探索" : "建造" : `强化 ${Math.max(0, offer.until - s.elapsed)}s`}
          </button>
        )}
        <button className="secondary journal-toggle" aria-expanded={historyOpen} aria-controls="night-log"
          onClick={() => setHistoryOpen(!historyOpen)}>{historyOpen ? "收起" : "记录"}</button>
        <button className="secondary leave-duo" aria-label="退出房间" onClick={props.onLeave}>退出</button>
      </header>

      <section className="duo-hud" aria-label="宿舍状态">
        <Wallet coins={me?.coins ?? 0} mine={me?.alive ? direct : 0}
          income={!ended && me?.alive ? personalRate(dorm, s.duo!, mySeat, !!me.inBed) + (me.inBed && night && night.treeUntil > s.elapsed ? 3 : 0) : 0} />
        <Durability kind="door" level={dorm.doorLevel} hp={dorm.doorHp} max={dorm.doorMaxHp} />
        <Durability kind="bed" level={dorm.bedLevel} hp={dorm.bedHp} max={dorm.bedMaxHp} />
        <Partner open={coop && !ended ? openPartner : undefined} name={partner?.name} status={partnerStatus} connected={partner?.connected} coins={partner?.coins} />
      </section>

      <section className={away ? explore?.p10 ? "game-stage walk-stage exploring campus" : "game-stage walk-stage exploring" : night?.widths ? "game-stage walk-stage" : "game-stage"} aria-label="双人宿舍">
        {walking ? <div className="duo-threat">
          <b>{seat?.carrying ? (seat.advanced ? "高级 · " : "抱着 · ") + HALL_ITEMS[seat.carrying] : me?.moveTarget ? "正在走过去…" : night.blind ? "点盲盒走过去" : "点装备抱起来"}</b>
          <span>{other ? "搭档 · " + (night.seats[partner!.duoSeat!].advanced ? "高级" : "") + HALL_ITEMS[other] : "一人选房 · 自动同住"}</span>
        </div> : picking ? <div className="duo-threat"><b>走廊寻宝 · {seat?.pickups}/{PICK_LIMIT}</b><span>共享闪电 {dorm.lightning} · 超时自动入住</span></div> : !ended && (coop?.inspection ? <Inspection state={s} /> : <Threat state={s} seat={mySeat} act={act} ready={connected && !!me?.inBed} />)}
        <div className="duo-frame">
          <div className="canvas" ref={mountRef} aria-label={away ? "点格子走路，点柜子躲藏，点家门返回" : walking ? "轻点走去拾取，轻点房门一起入住" : night?.blind ? "点门右侧的盲盒，点地板建造，拖动查看宿舍" : "拖动查看宿舍，轻点地板建造"} />
          {run?.expedition && me?.inBed && !ended && !picking && !grid && !historyOpen && <TripStatus state={s} seat={mySeat} recent />}
          {run && !picking && !ended && !grid && !historyOpen && (
            s.interLeft && run.last && s.elapsed - run.last.at < 6 ?
              <div className="wave-cue" role="status"><WaveResult report={run.last} seat={mySeat} /></div> :
            !s.interLeft && (age < 3 || age >= BOSS_AT && age < BOSS_AT + 2) ?
              <div className="wave-cue" role="status" key={age < 3 ? "wave" : "boss"}>{age < 3
                ? "◆ 第 " + s.wave + " 波来袭" + (run.early ? " · 抢开 +" + run.early : "")
                : "首领现身 · 速杀有赏"}{age < 3 && !!run.expedition?.active && <div>{tacticsText(run.expedition.active)}</div>}</div> : null
          )}
          {picking && !walking && <Hall {...props} />}
          {grid && !ended && !picking && <FloorGrid state={s} moving={grid.moving} close={() => setGrid(undefined)}
            choose={(x, y) => {
              const b = grid.moving;
              if (b) act({ type: "relocate", id: b.id, x, y, fromX: b.x, fromY: b.y });
              else props.selectCell(x, y);
              setGrid(undefined);
            }} />}
          <section id="night-log" hidden={!historyOpen} aria-label="守夜记录">
            <h2>房间 #{s.roomId} · 守夜记录</h2>
            {historyOpen && <>
              {run?.last && <WaveResult report={run.last} seat={mySeat} />}
              <TripStatus state={s} seat={mySeat} />
              {night && <NightRecord {...props} />}
              <DuoPicks state={s} />
              {s.log.slice(0, 8).map((line, i) => <p key={i}>{line}</p>)}
            </>}
          </section>
        </div>
        {!ended && (
          <div className="duo-message">
            {night?.widths && !away && <>
              {!walking && <button className="secondary center-room" onClick={() => props.centerRoom(true)}>看门</button>}
              <button className="secondary center-room" onClick={() => props.centerRoom()}>
                {walking ? "回中" : "看床"}
              </button>
            </>}
            {away && explore?.p10 && <>
              <button className="secondary center-room map-overview" onClick={() => props.centerRoom(true)}>全图</button>
              <button className="secondary center-room map-follow" onClick={() => props.centerRoom()}>跟随</button>
            </>}
            {explore && me?.inBed && <button className="leave-bed" disabled={!connected}
              title={explore.p10 ? "取物资回床获得组件，矿石机照常产金。进出门 3 秒承伤 +50%" : "下床停产，出入门 3 秒内门承伤增加 50%"}
              onClick={() => { props.clear(); setGrid(undefined); act({ type: "leave-bed" }); }}>
              {friend?.downUntil ? "出门救人" : "下床探索"}
            </button>}
            {ev && <button className="bulletin" onClick={() => setPanel(ev.at)} aria-haspopup="dialog">
              {EVENTS[ev.kind][0]} {ev.until - s.elapsed}s ›
            </button>}
            {dorm.doorHp <= 0 ? <DuoCrisis {...props} /> : ev ? null :
              <>
                {latest && !outcome && !trail && <span className="duo-picks">✦ {DUO_BOONS[latest.boon].name}</span>}
                <span className={situationHint || objective ? "night-guide" : "latest-event"}>
                  {outcome ?? trail ?? objective ?? situationHint ?? treasure ?? s.log[0] ?? "守住双人床"}
                </span>
              </>}
          </div>
        )}
      </section>

      {picking ? <Rooms {...props} chooseJob={openPartner} /> : ended ? (
        <section className="duo-results" aria-label="守夜结算">
          <h2><Pixel name={won ? "moon" : "ghost"} /> {won ? "守夜成功" : "宿舍失守"}</h2>
          <p>{s.endReason === "dawn" ? "天亮了" : s.endReason === "boss-defeated" ? "击退最终猛鬼"
            : s.endReason === "bed-destroyed" ? "双人床被摧毁" : "守夜人全部倒下"} · 第 {s.wave} 波 · {clock(s.elapsed)}</p>
          {run?.last && <WaveResult report={run.last} seat={mySeat} />}
          <DuoResults state={s} selfId={selfId} />
          {night && <small>AI 小栗 · 补刀伤害 {night.helperDamage} · 修门 {night.helperRepair}</small>}
          {/* P9-C · 本机奖励 */}
          <MetaEntry result={s} />
          <div className="duo-replay">
            {won && <button disabled={!connected || !partner?.connected} onClick={() => act({ type: "endless" })}>继续无尽</button>}
            <button className={won ? "secondary" : ""} disabled={!connected || !partner}
              onClick={() => act({ type: "restart" })}>再来一局</button>
          </div>
          {!partner?.connected && <small>等待搭档回来，或退出房间重新组队。</small>}
        </section>
      ) : (
        <aside className="duo-dock">
          {showChoices ? <DuoBoons {...props} /> : away && me ?
            <Explore {...props} seat={me.duoSeat!} /> : <RoomPanel {...props} routes={()=>setRoutes(true)} gear={item=>{setGearItem(item);setMarket("gear");}} market={() => setMarket("shop")} inspect={() => setInspecting(true)} open={moving => {
            props.clear();
            setHistoryOpen(false);
            setGrid({ moving });
          }} />}
          <DuoTeam {...props} />
        </aside>
      )}
    </>
  );
}
