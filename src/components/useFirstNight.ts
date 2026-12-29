import { useEffect, useState } from "react";

// 只保存引导已展示的标志。存储受限时，当前页面仍可正常游玩。
const seen = new Set<string>();

export function useFirstNight(mode: "duo" | "classic", active: boolean) {
  const key = "coupleGame.guide." + mode;
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!active) {
      setShow(false);
      return;
    }
    if (seen.has(key)) return;
    seen.add(key);
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch { /* 使用本页记录 */ }
    setShow(true);
  }, [key, active]);
  return show && active;
}
