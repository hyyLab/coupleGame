import { BOXES, duoFloor, roomPlan, NEIGHBORS, DUO_BUILDINGS, boltRate, MIRRORS, MIRROR_DURATION, MODS, PICK_LIMIT, ROOMS, type DuoKind } from "../game/duo";
import type { Building, ClientAction, NightRoom, PublicMatchState } from "../game/types";
import { Pixel } from "./MoonRoom";
import "./night.css";

interface Play {
  state: PublicMatchState;
  selfId: string;
  connected: boolean;
  act: (action: ClientAction) => void;
}
function seatOf(s: PublicMatchState, id: string) {
  return s.duo!.night!.seats[s.players.find(p => p.id === id)!.duoSeat!];
}

export function Hall({ state: s, selfId, connected, act }: Play) {
  const seat = seatOf(s, selfId);
  return <div className="hall-floor">
    <div className="hall-banner"><Pixel name="moon" /> 深夜走廊 <Pixel name="moon" /></div>
    <div className="hall-loot">
      {s.groundLoot.map(l => <button className={"hall-item " + l.kind} key={l.id} data-amount={l.amount}
        disabled={!connected || !!l.claimedBy || seat.pickups >= PICK_LIMIT || seat.side !== undefined}
        onClick={() => act({ type: "pickup-loot", lootId: l.id })}>
        {l.claimedBy ? <span className="looter">
          <svg aria-hidden="true" viewBox="0 0 20 19" shapeRendering="crispEdges">
            <path fill="#201831" d="M2 0h4v2h8V0h4v5h2v9h-3v5H3v-5H0V5h2z" />
            <path fill={l.claimedBy === selfId ? "#fd879c" : "#77e6d1"} d="M3 2h2v2h10V2h2v4h1v7h-3v4H5v-4H2V6h1z" />
            <path fill="#ffe6b7" d="M4 7h12v6H4z" />
            <path fill="#321f37" d="M6 9h2v2H6zm6 0h2v2h-2z" />
          </svg>{l.claimedBy === selfId ? "我" : "搭档"}</span> : <>
          {l.kind === "coins" ? <Pixel name="coin" /> : <span className="spark">ϟ</span>}
          <b>+{l.amount} {l.kind === "coins" ? "金" : "电"}</b>
        </>}
      </button>)}
    </div>
  </div>;
}

export function Rooms({ state: s, selfId, connected, act }: Play) {
  const n = s.duo!.night!;
  const seat = seatOf(s, selfId);
  return <aside className="duo-dock hall-rooms">
    {(Object.keys(ROOMS) as NightRoom[]).map(key => {
      const room = roomPlan(n, key);
      const closed = n.room && n.room !== key;
      return <section className={"duo-build suite " + key} key={key} data-closed={!!closed}>
        <div className="duo-line">
          <strong>{room.name}</strong>
          <b>{room.shield ? "厚门 +250" : "宽敞大房"}</b>
        </div>
        <div className="room-plan" aria-hidden="true">
          {Array.from({ length: room.width * 2 + 1 }, (_, i) =>
            i === room.width ? <Pixel key={i} name="bed" /> : <i key={i} />)}
        </div>
        <small>{room.cells.length} 格空地 · 可建 {room.limit} 座 {closed && !n.widths ? " · 搭档已选另一个房间" : ""}</small>
        {n.widths ? <button className={"check-in enter-" + key} disabled={!connected || !!n.room}
          onClick={() => act({ type: "check-in", room: key })}>
          {closed ? "已关闭" : n.room ? "一起进房中…" : "一起住" + room.name}
        </button> : <div className="duo-upgrades">
          {([0, 1] as const).map(side => {
            const taken = !closed && n.seats.some(t => t.side === side);
            return <button key={side} className={"check-in " + key + "-" + side}
              disabled={!connected || !seat.pickups || !!closed || seat.side !== undefined || taken}
              onClick={() => act({ type: "check-in", room: key, side })}>
              {side ? "右床" : "左床"} · {taken ? (seat.side === side ? "我" : "搭档") : closed ? "关闭" : "入住"}
            </button>;
          })}
        </div>}
      </section>;
    })}
  </aside>;
}

export function NightActions({ state: s, selfId, connected, act, open }: Play & { open: () => void }) {
  const n = s.duo!.night!;
  const d = s.dorms[0];
  const coins = s.players.find(p => p.id === selfId)?.coins ?? 0;
  const { boxes: count, nextBoxAt } = seatOf(s, selfId);
  const rest = (nextBoxAt ?? 0) - s.elapsed;
  const box = BOXES[count % BOXES.length];
  const cd = n.readyAt - s.elapsed;
  const active = n.treeUntil - s.elapsed;
  const attack = s.ghosts.some(g => g.mode === "attack" && g.hp > 0);
  const bolt = boltRate(d, s.duo);
  const ready = connected && rest <= 0 && coins >= box.cost && d.lightning >= box.bolt;
  return <div className="night-tools">
    <button className="night-box" disabled={!ready} title={box.desc}
      onClick={() => act({ type: "night-box", expected: count })}>
      {rest > 0 ? "补货 · " + rest + "s" : "盲盒 " + (count % BOXES.length + 1) + " · " + box.name}
      <small>{box.cost} 金{box.bolt ? " + " + box.bolt + " 电" : " · 随机装备"}</small>
    </button>
    <button className="secondary night-mirror" disabled={!connected || !n.mirror || cd > 0 || !attack}
      onClick={() => act({ type: "mirror" })}>
      {n.mirror ? MIRRORS[n.mirror] : "照妖镜 · 未获得"}
      <small>{!n.mirror ? "第 3 盒保底" : active > 0 ? "开花 " + active + "s" : cd > 0 ? "冷却 " + cd + "s"
        : attack ? "每秒 −3% · " + MIRROR_DURATION[n.mirror] + "s" : "等鬼出现"}</small>
    </button>
    <button className="secondary night-layout" onClick={open}>
      地板 · {d.buildings.length}/{roomPlan(n).limit}
      <small>{d.name} · 点格建造</small>
    </button>
    <button className="secondary night-evolve"
      disabled={!connected || n.mirror !== 1 || active > 0 || coins < 120 || d.lightning < 10}
      onClick={() => act({ type: "evolve-mirror" })}>
      {d.lightning} 电 · +{bolt}/秒
      <small>{n.mirror === 1 ? "进化镜 · 120金10电" : n.mirror > 1 ? "宝镜已进化" : bolt ? "共享闪电" : "建游戏机产电"}</small>
    </button>
  </div>;
}

export function FloorGrid({ state: s, moving, close, choose }: {
  state: PublicMatchState;
  moving?: Building;
  close: () => void;
  choose: (x: number, y: number) => void;
}) {
  const room = roomPlan(s.duo!.night!);
  const w = room.width;
  return <section className="floor-picker">
    <div className="duo-line"><b>{moving ? "搬到空格" : room.name + " · 上方是门"}</b>
      <button className="secondary" onClick={close}>取消</button></div>
    <div className="floor-grid" style={{ gridTemplateColumns: "repeat(" + (w * 2) + ",1fr)" }}>
      {duoFloor(s.duo).map(({ x, y }, i) => {
        const b = s.dorms[0].buildings.find(t => t.x === x && t.y === y);
        return <button key={i} className={b ? "filled" : "secondary"} disabled={!!b && !!moving}
          data-cell={i + 1} style={{ gridRow: y - 15, gridColumn: x - 32 + w + (x < 32 ? 1 : 0) }}
          onClick={() => choose(x, y)}>{b ? DUO_BUILDINGS[b.kind as DuoKind].name : "+" + (i + 1)}
          {b && <small>Lv{b.level}</small>}</button>;
      })}
      <div className="floor-bed" style={{ gridColumn: w + " / span 2", gridRow: "3 / span 2" }}><Pixel name="bed" /></div>
    </div>
  </section>;
}

export function NightRecord({ state: s, selfId }: Play) {
  const n = s.duo!.night!;
  return <div className="night-record">
    <b>室友小栗 · AI 补刀伤害 {n.helperDamage} · 修门 {n.helperRepair}</b>
    <p>每 6 秒，门低于 60% 时修 12，否则只打受伤的小鬼。补刀赏金照发。</p>
    {n.neighbors?.map((room, i) => <div key={i}>
      <b>{NEIGHBORS[i].name} · {NEIGHBORS[i].pair}（AI）</b>
      <p>{!room.hp ? "失守" : s.wave > 3 ? "休息" : "同床守夜"} · 门 {room.hp}/{NEIGHBORS[i].hp} · 小炮 {room.towers}/2 · 分担 {room.blocked} · 伤害 {room.damage}</p>
    </div>)}
    {n.widths && <p>前三波邻居会建小炮，分担部分小鬼攻击。拖动画面可看两翼和邻居，点「看床」回到床边。</p>}
    <b>共享装备 · 无需放置</b>
    <p>游戏机 +{n.gear.console} 电/秒 · 矿石 +{n.gear.ore} 金/秒 · 雪糕减速 {n.gear.ice}%</p>
    <p>炮塔和激光改造 · {n.mods.map(m => MODS[m]).join(" / ") || "待开启"}</p>
    <p>我的上次开奖 · {seatOf(s, selfId).prize ?? "尚未开盒"}</p>
    <p>每人四盒循环，整轮开完等 20 秒补货。前两盒有 10% 机会出照妖镜，其余装备高低各半，重复换 8 电。第三盒随机道具，补齐镜子。第四盒随机改炮，全部改满后开出 15 秒速射。</p>
    <p>照妖镜每秒伤害 3% 最大生命，开花时每人 +3 金/秒，冷却 35 秒。可进化一次，65% 玉米镜，35% 玉米炮。</p>
  </div>;
}
