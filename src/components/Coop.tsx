import { DUO_BUILDINGS, duoFloor, type DuoKind } from "../game/duo";
import { useEffect, useRef, useState } from "react";
import { BEATS, EVENTS, GESTURES, JOBS, SYMBOLS, type Gesture, type Job } from "../game/coop";
import { mapFor } from "../game/explore";
import type { ClientAction, DuoSeat, PublicMatchState } from "../game/types";
import "./coop.css";

type Props = {
  state: PublicMatchState;
  seat: DuoSeat;
  connected: boolean;
  act: (a: ClientAction) => void;
  close: () => void;
};

export function Inspection({ state: s }: Pick<Props, "state">) {
  const visit = s.duo?.night?.coop?.inspection;
  if (!visit) return null;
  return <div className="duo-threat charging roll-call" role="alert">
    <b>{visit.caught ? "宿管追来了！躲柜无效，快回床！" : "宿管查寝！所有人立即回床！"}</b>
    <strong>{visit.at + (visit.caught ? 10 : 0) - s.elapsed}s</strong>
  </div>;
}

function EventControls({ state: s, seat, act, close, connected }: Props) {
  const n = s.duo!.night!, c = n.coop!, ev = c.event!;
  const { kind, taken, at } = ev;
  const mine = !!(taken & (1 << seat));
  const r = n.explore!.out[seat];
  const ready = connected && s.players.length === 2 && s.players.every(p => p.alive && p.connected && p.inBed);
  const send = (value: number) => act({ type: "event", value, at, step: ev.step });
  const go = (cell: number) => {
    act(r ? { type: "explore-move", cell, wide: !!n.explore?.p10 } : { type: "leave-bed" });
    close();
  };
  const room = ["leak", "knock", "auction", "pulse", "choice", "code"].includes(kind);
  const { SITES, HOME, TRANSFER } = mapFor(n.explore!);
  const sites = SITES[kind];
  const beat = s.elapsed - at;
  const pulse = BEATS.includes(beat) && !(ev.beat === beat && mine);
  const relayTo = ev.step ? HOME : TRANSFER;
  const hint = c.jobs[seat] === "medium" && ev.danger !== undefined;
  return <div className="coop-event">
    <b>{EVENTS[kind][0]} · {ev.until - s.elapsed}s</b>
    <p>{EVENTS[kind][1]}</p>
    {hint && <p className="omen">灵视 · {ev.danger ? "凶，别靠近" : "吉，可以放心"}</p>}
    {room && !ready ? <small>需要两人都在线、存活且在床上</small> :
      <div className="coop-actions">
        {kind === "knock" && <button onClick={() => send(0)}>开门看看</button>}
        {kind === "leak" && <button disabled={mine} onClick={() => send(seat)}>
          {mine ? "等待搭档" : seat ? "清理积水" : "关紧水阀"}</button>}
        {kind === "choice" && (mine ? <small>已锁定 · 等待搭档</small> :
          ["60 金", "6 电"].map((item, i) => <button key={i} data-choice={i} onClick={() => send(i)}>{item}</button>))}
        {kind === "auction" && ["流火铃 · 速射 20s", "月光护符 · 门床盾 15s"].map((item, i) =>
          <button key={i} aria-pressed={ev.votes![seat] === i} onClick={() => send(i)}>
            {item}<small>{ev.votes![seat] === i ? "我已选" : ev.votes![1 - seat] === i ? "搭档已选" : "60 金"}</small>
          </button>)}
        {kind === "pulse" && <button className="beat" disabled={!pulse} onClick={() => send(beat)}>
          {pulse ? "♥ 现在按" : (BEATS.find(t => t > beat) ?? 16) - beat + "s"} · {ev.step ?? 0}/2
        </button>}
        {kind === "code" && (seat === 0 ? <button disabled={ev.hint !== undefined || s.clue === undefined} onClick={() => send(3)}>
          {ev.hint !== undefined ? "搭档输入中" : "发送提示 · " + SYMBOLS[s.clue!]} · {ev.step! + 1}/3
        </button> : ev.hint === undefined ? <small>等搭档传来第 {ev.step! + 1} 枚图案</small> :
          <><b>提示 · {SYMBOLS[ev.hint]}</b>{SYMBOLS.map((name,i) => <button key={name} onClick={() => send(i)}>{name}</button>)}</>)}
        {!room && !r && <button disabled={!connected} onClick={() => go(HOME)}>下床探索</button>}
        {r && (kind === "outage" || kind === "help") &&
          <button disabled={!connected || !!r.downUntil || !!r.carry || r.hidden || !!ev.diversion}
            onClick={() => { send(4); close(); }}>{ev.diversion ? "已使用" : kind === "help" ? "抛夜宵" : "开手电"}</button>}
        {r && sites && (kind === "relay" && ev.holder !== undefined ?
          <button disabled={!connected || !!r.downUntil || (!!ev.step && ev.holder !== seat)}
            onClick={() => go(relayTo)}>{ev.step ? ev.holder === seat ? "送箱回家" : "等搭档回家" : "去交接点"}</button> :
          sites.map((at, i) => <button disabled={!connected || !!r.downUntil || !!r.carry || !!(taken & (1 << i))}
            key={at} onClick={() => go(at)}>{taken & (1 << i) ? "已取" : "前往" + (sites.length === 1 ? "目标" : i + 1)}</button>))}
      </div>}
    <button className="skip-event" onClick={() => {
      if (kind === "auction" && ev.votes![seat] !== -1) send(-1);
      close();
    }}>{kind === "auction" && ev.votes![seat] !== -1 ? "撤回出价" : "暂不参与"}</button>
  </div>;
}

export function CoopDialog(props: Props & { eventAt?: number }) {
  const { state: s, seat, close, act, connected, eventAt } = props;
  const n = s.duo!.night!, c = n.coop!;
  const mine = c.jobs[seat], other = c.jobs[seat ? 0 : 1];
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    if (eventAt !== undefined && c.event?.at !== eventAt) close();
  }, [eventAt, c.event?.at]);
  const [gifting, setGifting] = useState(false);
  const { adjacent } = mapFor(n.explore!);
  const [a,b] = n.explore!.out;
  const near = a && b && adjacent(a.cell,b.cell) && !a.hidden && !b.hidden;
  const duo = connected && s.players.length === 2 && s.players.every(p => p.connected && p.alive);
  const cd = c.ready[seat] - s.elapsed;
  const picking = !!s.pickLeft;
  const aid = mine === "nurse" && near && !n.explore!.out[seat]?.carry && n.explore!.out[1-seat]?.downUntil
    && connected && s.players.length === 2 && s.players.every(p => p.connected);
  const items = s.dorms[0].buildings.filter(b => b.builtBy === seat && ["turret", "console", "mine"].includes(b.kind));
  const choices = (Object.keys(GESTURES) as Gesture[]).filter(k => {
    if (a || b) return aid ? k === "aid" : k === "hand";
    return k !== "hand" && k !== "aid" && (k !== "equipment" || items.length > 0);
  });
  return <dialog ref={ref} aria-labelledby="coop-title" className="night-dialog coop-dialog" onCancel={close}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <section>
      <div className="duo-line">
        <h2 id="coop-title">{picking ? "选择职业" : eventAt !== undefined ? "今晚的广播" : "搭档互动"}</h2>
        <button className="secondary dismiss" onClick={close}>关闭</button>
      </div>
      <Inspection state={s} />
      {eventAt !== undefined && c.event ? <EventControls {...props} /> : <>
        <p>我 · {JOBS[mine][0]}　搭档 · {JOBS[other][0]}</p>
        {picking ? <>
          <small>入住前可改选 · 默认职业也会生效</small>
          <div className="coop-grid">{(Object.keys(JOBS) as Job[]).map(job =>
            <button key={job} className="secondary" data-job={job} disabled={!connected}
              aria-pressed={job === mine} onClick={() => { act({type:"job", job}); close(); }}>
              {JOBS[job][0]}<small>{JOBS[job][1]}</small>
            </button>)}</div>
        </> : <>
          <small>{JOBS[mine][1]}</small>
          <p>{cd > 0 ? "互动冷却 · " + cd + "s" : aid ? "护士急救 · 30 秒冷却" : !duo ? "需要两位在线的生还者" : a || b ?
            near ? "发起人带路，搭档可点地砖松手" : "两人走到相邻格，出柜再牵手" : "点一次互动 · 共用 12 秒冷却"}</p>
          {gifting && !a && !b ? <>
            <small>转交后由搭档搬迁并获得后续伤害贡献。点选即送出。</small>
            <div className="coop-grid">{items.map(b => <button className="secondary" key={b.id} disabled={!duo || cd > 0}
              onClick={() => { act({ type:"gesture", kind:"equipment", building:b.id }); close(); }}>
              {duoFloor(s.duo).findIndex(p => p.x === b.x && p.y === b.y) + 1} 号 · {DUO_BUILDINGS[b.kind as DuoKind].name} Lv{b.level}
            </button>)}</div>
          </> : <div className="coop-grid">{choices.map(kind => <button className="secondary" key={kind} data-gesture={kind}
            disabled={(!duo && !aid) || cd > 0 || (kind === "hand" && !near) || kind === "gift" && (s.players.find(p => p.duoSeat === seat)?.coins ?? 0) < 50}
            onClick={() => {
              if (kind === "equipment") return setGifting(true);
              act({type:"gesture", kind}); close();
            }}>
            {GESTURES[kind][0]}<small>{GESTURES[kind][1]}</small>
          </button>)}</div>}
          <p className="mechanism">{c.chest === "locked" ? "两人分别停在家门上方的左、右踏板，解锁中路金箱。" :
            c.chest === "open" ? "机关已开！一人引鬼，一人点中路金箱，带回 260 金。" : "已取走机关宝箱"}</p>
        </>}
      </>}
    </section>
  </dialog>;
}
