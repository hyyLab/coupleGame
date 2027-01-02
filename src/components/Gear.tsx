import { GOODS, rare, type Good, type Shop } from "../game/run";

// 16 像素轮廓与点光，装备栏、货架、图鉴和换装视图使用同一图标。
const icons: Partial<Record<Good, [string,string,string]>> = {
  spikes: ["#ffc273","M2 3h12v3H9v6H8v2H7v-2H6V6H2z","M3 3h6v1H3z"],
  ruby: ["#ff7895","M5 2h6v2h2v2h1v4h-2v2h-2v2H6v-2H4v-2H2V6h1V4h2z","M5 5h4v2H7v2H5z"],
  vein: ["#fbbe52","M1 12h2V7h2V5h3V2h3v4h2v3h2v4H1z","M6 6h2v3H6zm4 3h2v2h-2z"],
  scope: ["#8de1ff","M5 2h6v2h2v2h1v5h-2v2H4v-2H2V5h3zM5 5v5h6V5z","M7 1h2v6H7zm0 8h2v6H7zM1 7h6v2H1zm8 0h6v2H9z"],
  ice: ["#9deaff","M1 11h2V9h2V7h2V5h2V3h4v5h-2v2H9v2H7v2H3v-2H1z","M8 6h2v2H8zm2-2h2v2h-2z"],
  vault: ["#88dda1","M2 2h11v12H2z","M4 4h7v3H4zm0 6h4v1H4z"],
  prism: ["#cdb3ff","M7 1h2v3h2v3h2v3h2v4H1v-4h2V7h2V4h2z","M7 5h2v4H7zm-2 4h2v3H5z"],
  storm: ["#ffd172","M5 1h6v4h2v2h1v5h-2v2H4v-2H2V7h1V5h2zM5 7v5h6V7z","M6 2h4v2H6zm1 4h2v4H7z"],
  spring: ["#ffac77","M2 2h12v2H2zm2 2h2v2h6v2H4zm6 4h2v4H4v-2h6zm-8 4h12v2H2z","M3 2h6v1H3zm2 4h4v1H5z"],
  magazine: ["#ffba67","M2 4h3v9H2zm5-2h3v11H7zm5 3h2v8h-2z","M2 8h3v2H2zm5-2h3v2H7zm5 3h2v2h-2z"],
  watch: ["#b2e4ff","M6 1h4v3h2v2h2v6h-2v2H4v-2H2V6h2V4h2z","M7 5h2v4h2v2H7z"],
  lantern: ["#ff829a","M5 1h6v2h2v2H3V3h2zM3 6h10v6H3zm2 7h6v2H5z","M7 6h2v5H7z"],
  dynamo: ["#ffe261","M5 2h6v2h2v2h1v5h-2v2H4v-2H2V5h3zM6 6v4h4V6z","M5 3h5v1H5zM3 5h1v4H3z"],
  rime: ["#81d9ff","M7 1h2v14H7zM1 7h14v2H1zM3 3h2v2H3zm8 0h2v2h-2zM3 11h2v2H3zm8 0h2v2h-2z","M5 5h6v6H5z"],
  anvil: ["#94ccff","M1 3h14v3h-2v2H9v3h3v2H4v-2h2V8H4V6H1z","M2 3h11v1H2z"],
  comet: ["#ffb88c","M5 2h2v3h3v2H7v3H5V7H2V5h3zm4 7h2v2H9zm3 3h2v2h-2z","M5 5h2v2H5z"],
};

export function GearIcon({ item }: {item?:Good}) {
  const [color,shape,light] = item && icons[item] || ["#9581ac","M7 3h2v10H7zM3 7h10v2H3z",""];
  return <svg className="gear-icon" aria-hidden="true" viewBox="0 0 16 16" shapeRendering="crispEdges" data-rare={item && rare(item)}>
    <path fill={color} fillRule="evenodd" d={shape} /><path fill="#fff7dc" d={light} />
  </svg>;
}

export function GearSlots({ gear, open }: { gear:Shop["gear"]; open?:(item?:Good)=>void }) {
  return <div className="gear-slots">
    {[0,1].map(i=>{
      const content = <><GearIcon item={gear[i]} />{gear[i] ? GOODS[gear[i]].name : "空位 "+(i+1)}</>;
      return open ? <button className="secondary gear-slot" key={i} onClick={()=>open(gear[i])}>{content}</button> :
        <span className="gear-slot" key={i}>{content}</span>;
    })}
  </div>;
}
