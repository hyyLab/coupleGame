import { describe, expect, it } from "vitest";
import { supplyHit } from "../src/game/duo";
import { DuoCamera } from "../src/game/duoCamera";
import { campus } from "../src/game/explore";
import { exploreHit } from "../src/game/exploreArt";
import { hallHit } from "../src/game/hallArt";
import { padsFor } from "../src/game/sceneFeedback";
import { createMatch, applyAction } from "../worker/game";
import type { PublicMatchState } from "../src/game/types";

const rect = { left: 0, top: 0, width: 390, height: 250, right: 390, bottom: 250 } as DOMRect;
const touch = (x: number, y: number, primary = true) => ({
  clientX: x, clientY: y, pointerId: primary ? 1 : 2, isPrimary: primary, button: 0,
  currentTarget: { setPointerCapture() {} },
}) as unknown as PointerEvent;

describe("拖动画布", () => {
  it("轻微抖动仍是点击，拖回原点、多指、取消和边界拖拽都不点击", () => {
    const view = new DuoCamera();
    view.resize(390, 250, false);
    const start = touch(100, 100);
    view.down(start);
    expect(view.up(touch(106, 103), rect)).toBeDefined();
    view.down(start);
    view.drag(touch(108, 100), rect);
    expect(view.up(start, rect)).toBeUndefined();
    view.down(start);
    view.down(touch(200, 100, false));
    expect(view.up(start, rect)).toBeUndefined();
    view.down(start);
    view.cancel();
    expect(view.up(start, rect)).toBeUndefined();
    view.down(start);
    expect(view.up(touch(100, 65), rect)).toBeUndefined();
    expect(view.top + view.height).toBe(360);
  });
  it.each([[390, 250], [320, 140], [930, 580]])("%ix%i 从床边能拖到两翼，旋转后回中", (w,h) => {
    const view = new DuoCamera();
    view.resize(w,h,false);
    expect(view.top + view.height).toBe(360);
    expect(view.left + view.width / 2).toBe(320);
    view.down(touch(100,100));
    view.drag(touch(2000,2000), rect);
    expect([view.left,view.top]).toEqual([0,0]);
    view.drag(touch(-2000,-2000), rect);
    expect([view.left + view.width,view.top + view.height]).toEqual([640,360]);
    view.resize(h,w,false);
    expect(view.up(touch(100,100),rect)).toBeUndefined();
    expect(view.left + view.width / 2).toBe(320);
  });
  it("探索投影不随拖动偏移，墙壁和越界不能误选，回床后恢复拖动", () => {
    const view = new DuoCamera();
    view.resize(320, 138, false, true);
    view.down(touch(50,50));
    expect(view.up(touch(200,150), rect)).toBeUndefined();
    expect([view.left,view.top,view.width,view.height]).toEqual([88,6,464,348]);
    expect(exploreHit(320,300)).toEqual({ x:5, y:6 });
    expect(exploreHit(480,300)).toEqual({ x:9, y:6 });
    expect(exploreHit(280,60)).toBeNull();
    expect(exploreHit(540,220)).toBeNull();
    view.resize(320,138,false);
    view.down(touch(100,100));
    view.drag(touch(200,100),rect);
    expect(view.left).toBeLessThan(320 - view.width / 2);
  });
  it.each([[320,138],[376,389],[920,580]])("%ix%i 大地图跟随、拖动、全图与点击共用投影", (w,h) => {
    const view = new DuoCamera();
    view.resize(w,h,false,false,campus.height);
    expect(w / view.width * 40).toBeGreaterThan(33);
    view.follow(40,60);
    expect([view.left,view.top]).toEqual([0,0]);
    view.down(touch(100,100));
    view.drag(touch(-1000,-1000),rect);
    expect(view.up(touch(-1000,-1000),rect)).toBeUndefined();
    view.follow(40,60);
    expect([view.left,view.top]).toEqual([640-view.width,campus.height-view.height]);
    view.resize(w,h,false,true,campus.height);
    expect([view.width,view.height]).toEqual([640,440]);
    for (let i=0;i<campus.COLS*campus.MAP.length;i++) {
      const hit = exploreHit(campus.px(i),campus.py(i),campus);
      expect(hit && campus.cell(hit.x,hit.y)).toBe(campus.walkable(i) ? i : null);
    }
  });
  it("放大后的竖屏能看到门旁盲盒，热区不占门、第一排或音效按钮", () => {
    const view = new DuoCamera();
    view.resize(376, 450, false);
    expect(view.height).toBeGreaterThan(238);
    expect(view.top + 46).toBeLessThan(107);
    expect(view.left + view.width).toBeGreaterThan(442);
    expect(supplyHit(378, 107)).toBe(true);
    expect(supplyHit(442, 163)).toBe(true);
    expect(supplyHit(358, 136)).toBe(false);
    expect(supplyHit(410, 165)).toBe(false);
  });
  it("走廊投影命中装备和门，地板缓存随房间宽度切换", () => {
    const s = createMatch("AB12","duo");
    s.players = ["a","b"].map(id => ({ id, name:id, alive:true, ready:true, connected:true }));
    applyAction(s,"a",{ type:"start", night:true });
    const pub = { ...s, countdown:0, matched:false } as PublicMatchState;
    expect(hallHit(pub,224,166)).toEqual({x:29,y:10});
    expect(hallHit(pub,384,80)).toEqual({x:34,y:8});
    const n = s.duo!.night!;
    n.room = "loft";
    for (const width of [4,5,4]) {
      n.widths!.loft = width;
      const pads = padsFor(s.duo);
      expect(pads).toHaveLength(8*width-4);
      expect(pads.at(-1)!.x).toBe(322 + width * 42);
    }
  });
});
