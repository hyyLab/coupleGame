import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { PublicMatchState } from "../game/types";
import { meta } from "../meta";
import { achievements, souvenirs } from "../meta/catalog";
import { nightFor, rewards } from "../meta/progress";
import { Pixel } from "./MoonRoom";
import "../meta.css";

const MetaDorm = lazy(() => import("./MetaDorm"));

export function MetaEntry({ busy, result }: { busy?: boolean; result?: PublicMatchState }) {
  const [open, setOpen] = useState(false);
  const { profile, temporary } = useSyncExternalStore(meta.subscribe, meta.snapshot);
  const receipt = result && nightFor(profile, result)?.paid;
  const photo = receipt && profile.album.find(p => p.id === receipt);
  const parts = photo && rewards(photo.reason, photo.wave, photo.stats, photo.endless);
  return <>
    {result ? <div className="meta-reward">
      <div role="status">
        {photo && parts ? <>
          <b>★ +{photo.stars}　{souvenirs[photo.souvenir]} ×1</b>
          <small>结局 +{parts.base} · 波次 +{parts.waves} · 贡献 +{parts.contribution}</small>
          {photo.badges.length > 0 && <small>新称号 · {photo.badges.map(id => achievements[id][0]).join("、")}</small>}
        </> : <small>{receipt ? "本局奖励已领取" : "正在整理纪念品…"}</small>}
        {temporary && <small>存储不可用，仅本页有效</small>}
      </div>
      <button className="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>我们的宿舍</button>
    </div> : <button data-entry="dorm" className="secondary" disabled={busy} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Pixel name="bed" />
      <span>我们的宿舍</span>
      <small>★ {profile.stars} · 装修、成就与冒险相册</small>
    </button>}
    {open && createPortal(<Suspense fallback={<div role="status" className="meta-loading">正在打开宿舍…</div>}>
      <MetaDorm close={() => setOpen(false)} />
    </Suspense>, document.body)}
  </>;
}
