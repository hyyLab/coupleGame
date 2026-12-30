import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DUO_ROUTES, ROOMS } from "../game/duo";
import { paintDorm } from "../game/metaArt";
import { meta } from "../meta";
import {
  achievements, badges, goods, items, keepsakes, slots, souvenirs,
  type Decor, type Item, type Slot, type Souvenir,
} from "../meta/catalog";
import { equip, isWin, owns, PHOTO_LIMIT, wearTitle, type Photo, type Profile } from "../meta/progress";
import { Pixel } from "./MoonRoom";

function Picture({ decor, animate = false, dawn = false }: { decor: Decor; animate?: boolean; dawn?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!.getContext("2d");
    if (!c) return;
    paintDorm(c, decor, false, dawn);
    if (!animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // 预先画好第二帧，动画期间不再逐像素换色。
    const frames = [false, true].map(alternate => {
      const frame = document.createElement("canvas");
      frame.width = 256;
      frame.height = 144;
      if (alternate) paintDorm(frame.getContext("2d")!, decor, true, dawn);
      else frame.getContext("2d")!.drawImage(c.canvas, 0, 0);
      return frame;
    });
    let i = 0;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      i = 1 - i;
      c.drawImage(frames[i], 0, 0);
    }, 1100);
    return () => window.clearInterval(timer);
  }, [decor, animate, dawn]);
  return <canvas ref={ref} width={256} height={144} role="img" className="meta-picture"
    aria-label={Object.values(decor).map((id: Item) => goods[id].name).join("、")} />;
}

const swatches: Record<Item, string> = {
  peach: "#ff887c", moon: "#c292f2", orbit: "#6778bf", coral: "#55ccb7", lemon: "#ffd260", berry: "#e37dda",
  none: "transparent", tabby: "#ffaf49", puppy: "#ffe5ad", tuxedo: "#524962", shiba: "#df7542",
  grape: "#784e8c", tide: "#378596", rose: "#b7536c", oak: "#c96d4e", chess: "#9280b2", cream: "#efba85",
  books: "#e17562", garden: "#8cce72", radio: "#ef903d", sleep: "#8281e7", turn: "#ff8e9f", snore: "#9adef9",
};

function DressingRoom({ profile: p }: { profile: Profile }) {
  const [slot, setSlot] = useState<Slot>("bed");
  const [preview, setPreview] = useState<Item>();
  const current = preview ?? p.decor[slot];
  const item = goods[current];
  const price = owns(p, current) ? 0 : item.cost;
  const using = p.decor[slot] === current;
  const short = price - p.stars;
  const decor = using ? p.decor : { ...p.decor, [slot]: current };
  return <div className="meta-dressing">
    <section className="meta-portrait">
      <Picture decor={decor} animate />
      <div className="meta-caption" aria-live="polite">
        <strong>{p.title ? achievements[p.title][0] : "见习守夜人"}</strong>
        <span>{using ? "当前布置" : "预览"} · {item.name}</span>
      </div>
    </section>
    <section className="meta-choices" aria-label="宿舍装修">
      <div className="meta-slots" role="group" aria-label="装修分类">
        {(Object.keys(slots) as Slot[]).map(id =>
          <button key={id} aria-pressed={slot === id} onClick={() => { setSlot(id); setPreview(undefined); }}>
            {slots[id]}
          </button>)}
      </div>
      <div className="meta-items" role="group" aria-label={slots[slot]}>
        {items.filter(id => goods[id].slot === slot).map(id =>
          <button key={id} aria-pressed={current === id} onClick={() => setPreview(id)}>
            <i style={{ backgroundColor: swatches[id] }} aria-hidden="true" />
            {goods[id].name}
            <small>{p.decor[slot] === id ? "使用中" : owns(p, id) ? "已拥有" : "★ " + goods[id].cost}</small>
          </button>)}
      </div>
      <button className="meta-apply" disabled={using || short > 0} onClick={() => meta.update(old => equip(old, current))}>
        {using ? "正在使用" : short > 0 ? "还差 " + short + " 颗星星" : price ? "花 " + price + " 颗星星解锁并使用" : "使用" + item.name}
      </button>
      <small>点选预览 · 解锁后可免费换回</small>
    </section>
  </div>;
}

function Honors({ profile: p }: { profile: Profile }) {
  return <>
    <div className="meta-subhead">
      <b>成就称号　{p.badges.length} / {badges.length}</b>
      <span>当前 · {p.title ? achievements[p.title][0] : "见习守夜人"}</span>
    </div>
    <div className="meta-honors">
      {badges.map(id => {
        const earned = p.badges.includes(id);
        const wearing = p.title === id;
        return <article key={id} data-earned={earned}>
          <Pixel name={earned ? "invite" : "moon"} />
          <div><strong>{achievements[id][0]}</strong><small>{achievements[id][1]}{!earned && (id === "carry" || id === "chased" || id === "sync") && " · 待开放"}</small></div>
          {earned ? <button aria-pressed={wearing} onClick={() => meta.update(old => wearTitle(old, wearing ? undefined : id))}>
            {wearing ? "摘下" : "佩戴"}
          </button> : <small>未解锁</small>}
        </article>;
      })}
    </div>
  </>;
}

const shelf: Record<Souvenir, [string, string, string]> = {
  shard: ["前 3 波失守", "#c6b1ff", "M7 1h4v2H9v2H7v5h2v2h5v-2h1v3h-2v2H5v-2H3v-2H1V6h2V4h2V2h2Z"],
  key: ["第 4 波起失守", "#ffc068", "M8 1h6v2h2v6h-2v2H9V9H7v3H5v3H1v-4h2V9h2V7h2V3h1ZM10 4v3h3V4Z"],
  feather: ["失守时贡献奖励达到 2 星", "#8fe4cb", "M10 1h5v6h-2V5h-2v3h2v2h-3v2H6v2H4v2H1v-2h2v-2h1V8h2V5h2V3h2Z"],
  sun: ["坚持到天亮", "#ffdf70", "M7 0h2v3H7zM3 2h2v3H3zm8 0h2v3h-2zM0 7h3v2H0zm13 0h3v2h-3zM3 11h2v3H3zm8 0h2v3h-2zm-4 2h2v3H7zM6 4h4v2h2v4h-2v2H6v-2H4V6h2z"],
  crown: ["击退最终猛鬼", "#ff909a", "M1 4h2v2h2v2h1V5h1V2h2v3h1v3h1V6h2V4h2v5h-1v3H2V9H1zm2 9h10v2H3z"],
  comet: ["完成一次无尽守夜", "#80d4ff", "M2 9h2V7h3V5h3V3h3V1h3v3h-2v3h-2v3h-2v3H8v2H2v-2H0v-3h2zm2 1v2h2v-2Z"],
};

function Cabinet({ profile: p }: { profile: Profile }) {
  return <>
    <div className="meta-subhead"><b>纪念品　{Object.keys(p.souvenirs).length} / {keepsakes.length}</b><span>每次结算珍藏一件</span></div>
    <div className="meta-cabinet">
      {keepsakes.map(id => {
        const [hint, color, path] = shelf[id];
        const count = p.souvenirs[id] ?? 0;
        return <article key={id} data-earned={count > 0}>
          <svg viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
            <path fill={count ? color : "currentColor"} fillRule="evenodd" d={path} />
          </svg>
          <strong>{souvenirs[id]} ×{count}</strong>
          <small>{hint}</small>
        </article>;
      })}
    </div>
  </>;
}

function Postcard({ photo }: { photo: Photo }) {
  const { stats, reason, route, room, title } = photo;
  const date = new Date(photo.date);
  return <article>
    <Picture decor={photo.decor} dawn={reason === "dawn"} />
    <div className="meta-album-line">
      <strong>{photo.endless ? "无尽" : room ? ROOMS[room].name : "双人宿舍"} · 第 {photo.wave} 波</strong>
      <b data-win={isWin(reason)}>{reason === "dawn" ? "守到天亮" : isWin(reason) ? "击退猛鬼" : "宿舍失守"}</b>
    </div>
    <small>{date.toLocaleDateString("zh-CN")} · {date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}　★ +{photo.stars} · {souvenirs[photo.souvenir]}</small>
    <details>
      <summary>回看双人贡献</summary>
      <small>{route ? DUO_ROUTES[route] + "路线 · " : ""}守夜 {photo.seconds} 秒{title && " · " + achievements[title][0]}</small>
      <small>收入 {stats.income} · 伤害 {stats.damage} · 维修 {stats.repair} · 救援 {stats.revives}</small>
      {photo.badges.length > 0 && <small>新称号 · {photo.badges.map(id => achievements[id][0]).join("、")}</small>}
    </details>
  </article>;
}

function Album({ profile: p }: { profile: Profile }) {
  return <>
    <div className="meta-subhead"><b>共同冒险相册</b><span>守夜 {p.games} 次 · 胜利 {p.wins} 次 · 最高 {p.bestWave} 波</span></div>
    {p.album.length ? <div className="meta-album">
      {p.album.map(photo => <Postcard key={photo.id} photo={photo} />)}
    </div> : <div className="meta-empty">
      <Picture decor={p.decor} />
      <strong>等你们的第一张合照</strong>
      <small>和搭档完成一局守夜，结算时会自动拍下这间宿舍。</small>
    </div>}
  </>;
}

const pages = { dorm: "装修", honors: "成就", cabinet: "纪念品", album: "冒险相册" };
export default function MetaDorm({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<keyof typeof pages>("dorm");
  const { profile, temporary } = useSyncExternalStore(meta.subscribe, meta.snapshot);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog className="meta-dorm" ref={dialog} aria-labelledby="meta-title" onCancel={close}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="meta-shell">
      <div className="meta-header">
        <h2 id="meta-title"><Pixel name="moon" /> 我们的宿舍</h2>
        <strong aria-live="polite">★ {profile.stars}</strong>
        <button onClick={close} aria-label="关闭宿舍">×</button>
      </div>
      <nav aria-label="我们的宿舍">
        {(Object.keys(pages) as (keyof typeof pages)[]).map(id =>
          <button key={id} aria-pressed={page === id} onClick={() => setPage(id)}>{pages[id]}</button>)}
      </nav>
      <div className="meta-body" key={page}>
        {page === "dorm" ? <DressingRoom profile={profile} /> : page === "honors" ? <Honors profile={profile} />
          : page === "cabinet" ? <Cabinet profile={profile} /> : <Album profile={profile} />}
      </div>
      <div className="meta-footer">
        {temporary ? <span role="alert">本地存储不可用，刷新后将丢失本页进度。</span>
          : <>仅保存在此浏览器 · {page === "album" ? "保留最近 " + PHOTO_LIMIT + " 张合照" : "完成双人守夜赚星星"}</>}
      </div>
    </div>
  </dialog>;
}
