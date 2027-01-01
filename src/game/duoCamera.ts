// 宿舍 640×360，扩建走廊 640×440。只改变裁切窗口，底图、动态层、触控共用同一个左上角。
export class DuoCamera {
  left = 0;
  top = 0;
  width = 640;
  height = 360;
  private press?: { id: number; x: number; y: number; left: number; top: number; dragged: boolean };

  private overview = false;
  private worldHeight = 360;
  private following = false;

  resize(w: number, h: number, hall: boolean, overview = false, worldHeight = 360) {
    this.cancel();
    this.worldHeight = worldHeight;
    this.overview = overview;
    this.following = worldHeight > 360 && !overview;
    if (worldHeight > 360) {
      // 默认至少 34 CSS 像素一格。手动拖动后停在观察位置，按「跟随」恢复。
      const scale = Math.max(w / 640, h / worldHeight, 0.85);
      this.width = overview ? 640 : Math.max(2, 2 * Math.round(w / scale / 2));
      this.height = overview ? worldHeight : Math.max(2, 2 * Math.round(h / scale / 2));
      return this.move(320 - this.width / 2, worldHeight - this.height);
    }
    if (overview) {
      this.width = 464;
      this.height = 348;
      return this.home(true);
    }
    const scale = Math.max(w / 640, h / 360, hall ? Math.min(w / 320, h / 330)
      : Math.max(Math.min(w / 276, h / 164, Math.max(1.2, w / 500)),
        // 竖屏放大主体，同时在「看门」与「看床」之间留出纵向拖动空间。
        w < 620 ? Math.min(h / 302, w / 250) : 0));
    this.width = 2 * Math.round(w / scale / 2);
    this.height = 2 * Math.round(h / scale / 2);
    this.home(hall);
  }

  home(hall: boolean, gate = false) {
    this.move(320 - this.width / 2, hall ? 180 - this.height / 2 : gate ? 0 : 360 - this.height);
  }

  follow(x: number, y: number) {
    if (this.following && !this.press) this.move(x - this.width / 2, y - this.height / 2);
  }

  private move(left: number, top: number) {
    this.left = Math.max(0, Math.min(640 - this.width, Math.round(left)));
    this.top = Math.max(0, Math.min(this.worldHeight - this.height, Math.round(top)));
  }

  down(e: PointerEvent) {
    if (!e.isPrimary || this.press) return this.cancel();
    if (e.button !== 0) return;
    this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, left: this.left, top: this.top, dragged: false };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  }

  drag(e: PointerEvent, rect: DOMRectReadOnly) {
    const p = this.press;
    if (!p || e.pointerId !== p.id || !rect.width || !rect.height) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    // 以 CSS 像素为准，DPR 和低配纹理缩放不改变手势阈值。拖回起点也不会变成点击。
    if (Math.hypot(dx, dy) >= 8) p.dragged = true;
    if (p.dragged && !this.overview) {
      this.following = false;
      this.move(p.left - dx * this.width / rect.width, p.top - dy * this.height / rect.height);
    }
  }

  up(e: PointerEvent, rect: DOMRectReadOnly) {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    this.drag(e, rect);
    this.cancel();
    if (p.dragged || e.clientX < rect.left || e.clientX >= rect.right || e.clientY < rect.top || e.clientY >= rect.bottom) return;
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  }

  cancel() { this.press = undefined; }
}
