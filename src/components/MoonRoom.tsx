/** 开场插画和界面图标只依赖内联像素图形。 */
export function MoonRoom() {
  return (
    <section className="entry-hero">
      <h1>双人躺平<span>猛鬼进化</span></h1>
      <svg viewBox="0 0 160 86" shapeRendering="crispEdges" aria-hidden="true">
        <defs>
          <radialGradient id="lamplight">
            <stop stopColor="#ffb65d" stopOpacity=".8" />
            <stop offset="1" stopColor="#ff9863" stopOpacity="0" />
          </radialGradient>
          <g id="dozer">
            <path fill="#38243e" d="M0 18V6h2V0h4v2h3v2h8V2h3V0h4v6h2v12h-4v2H4v-2Z" />
            <path fill="currentColor" d="M2 16V8h2V3h2v2h2v1h10V5h2V3h2v5h2v8h-3v2H5v-2Z" />
            <path fill="#ffe1b8" d="M6 18v-7h2V9h10v2h2v7Z" />
            <path fill="#492a40" d="M7 12h4v1H7zm8 0h4v1h-4zm-3 2h2v1h-2z" />
            <path fill="#ef8886" d="M5 14h3v1H5zm13 0h3v1h-3z" />
          </g>
          <path id="spark" d="M0 -3h1v2h2v1H1v2H0V0h-2v-1h2Z" />
        </defs>
        <g fill="#ffdd9c">
          <use href="#spark" x="8" y="34" /><use href="#spark" x="39" y="10" />
          <use href="#spark" x="124" y="9" /><use href="#spark" x="150" y="49" />
        </g>
        <path fill="#b18be4" d="M14 11h2v2h-2zm11 9h1v1h-1zm5 14h2v2h-2zM147 6h2v2h-2zM115 36h1v1h-1z" />
        <path fill="#493052" d="M44 42V7h4V3h61v4h4v35Z" />
        <path fill="#6551a3" d="M49 9h59v32H49z" />
        <path fill="#ffe197" d="M68 12v3h-2v6h3v3h6v-2h2v4h-3v2h-9v-2h-3v-3h-2v-6h2v-3h3v-2Z" />
        <path fill="#453478" d="M49 40V27h5v4h4v-2h4v4h7v-3h5v6h9v-7h5v-4h4v7h4v-4h12v12Z" />
        <path fill="#eaab89" d="M65 35h2v2h-2zm21-3h2v2h-2zm6 4h2v2h-2z" />
        <use href="#spark" x="92" y="16" fill="#faf0bc" />
        <path fill="#96555a" d="M78 6h3v33h-3zM43 39h72v4H43z" />
        <path fill="#c66b70" d="M42 6h17v9h-3v6h-3v6h-7v-2h3v5h3v9H41zm74 0H99v9h3v6h3v6h7v-2h-3v5h-3v9h11Z" />
        <path fill="#ffaf80" d="M40 4h78v3H40zm1 21h12v3H41zm64 0h12v3h-12Z" />
        <g className="window-ghost">
          <path fill="#aaa1f3" d="M119 37V22h2v-4h3v-2h10v2h3v4h2v15h-4v-3h-4v3h-5v-3h-3v3Z" />
          <path fill="#eee4ff" d="M119 34V22h2v-4h3v-2h8v2h3v4h2v10h-5v-2h-4v3h-3v-2h-3v3Z" />
          <path fill="#462c51" d="M123 22h2v4h-2zm7 0h2v4h-2zm-4 5h3v2h-3Z" />
          <path fill="#fe9b9d" d="M121 26h3v1h-3zm10 0h3v1h-3Z" />
        </g>
        <path fill="#603d51" d="M11 78h138v3H11zM42 45h79v34H42z" />
        <path fill="#ae6151" d="M44 47h75v19H44zM15 62h25v16H15zm108 0h19v16h-19Z" />
        <circle cx="27" cy="50" r="31" fill="url(#lamplight)" />
        <path fill="#ffda88" d="M14 61h26v3H14zm6-20h13v4h2v5h2v3H17v-3h1v-5h2zm5 12h4v7h-4Z" />
        <path fill="#fff4bb" d="M20 48h13v4H20zm2 11h10v2H22Z" />
        <path fill="#733c4b" d="M16 71h23v2H16zm8-4h6v2h-6zm0 8h6v2h-6Z" />
        <path fill="#6cb7a0" d="M131 54h-4v-3h-3v-4h6v3h2v-7h5v6h-2v3h3v-2h5v4h-3v2h-9Z" />
        <path fill="#ffac75" d="M128 55h11v3h-2v4h-7v-4h-2zm-5 7h19v2h-19z" />
        <path fill="#ffe0ac" d="M48 51h65v17H48z" />
        <use href="#dozer" x="52" y="43" color="#fb9b67" />
        <use href="#dozer" x="84" y="43" color="#82ccc2" />
        <path fill="#b24a62" d="M46 60h70v15H46z" />
        <path fill="#fa7d73" d="M46 60h67v10H46z" />
        <path fill="#ffd7a2" d="M46 60h70v3H46zM56 64h3v6h-3zm16 0h3v6h-3zm16 0h3v6h-3zm16 0h3v6h-3Z" />
        <path fill="#f89961" d="M42 70h79v3H42zM42 59h5v18h-5zm74 0h5v18h-5z" />
        <path fill="#ff9294" d="M77 46v-5h3v2h2v-2h3v5h-2v2h-1v1h-2v-1h-1v-2Z" />
      </svg>
      <p>两个人，一间宿舍，守到天亮。</p>
    </section>
  );
}

const pixels = {
  invite: "M1 4h2V2h4v2h2V2h4v2h2v6h-2v2h-2v2H9v2H7v-2H5v-2H3v-2H1Z",
  match: "M8 1h5L9 7h5l-9 9 2-6H2Z",
  code: "M4 1h2v3h4V1h2v3h3v2h-3v4h3v2h-3v3h-2v-3H6v3H4v-3H1v-2h3V6H1V4h3ZM6 6v4h4V6Z",
  coin: "M5 1h6v2h2v2h2v6h-2v2h-2v2H5v-2H3v-2H1V5h2V3h2Zm2 3v8h2V4Z",
  ghost: "M1 15V5h2V3h2V1h6v2h2v2h2v10h-3v-2h-2v2H6v-2H4v2ZM5 6v3h2V6Zm5 0v3h2V6Z",
  moon: "M6 1h4L7 4v4h2v2h4l2-2v3h-2v2h-2v2H5v-2H3v-2H1V5h2V3h3Z",
  bed: "M0 3h2v5h2V5h4v3h1V6h5v2h2v6h-2v-2H2v2H0Z",
  door: "M2 15V1h12v14Zm8-8v2h2V7Z",
};

export function Pixel({ name }: { name: keyof typeof pixels }) {
  return <svg className="pixel" aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" fillRule="evenodd">
    <path d={pixels[name]} />
  </svg>;
}
