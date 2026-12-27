// 印刷の経路をためる入れ物。G-code からも、STL の簡易スライスからも、同じ形で作る。
export const F = { OUTER: 0, INNER: 1, OVERHANG: 2, BRIDGE: 3, FILL: 4, SURFACE: 5, SUPPORT: 6, OTHER: 7 };
export const FEATURE_NAMES = ['外側の壁', '内側の壁', '張り出しの壁', 'ブリッジ', '中の詰め物', '面', 'サポート', 'その他'];
export const isWall = (f) => f === F.OUTER || f === F.OVERHANG;

const MAX_WALL = 2; // 壁はこの長さ（mm）で分けて、場所ごとに判定する

export class Toolpath {
  constructor() {
    this.x0 = []; this.y0 = []; this.x1 = []; this.y1 = [];
    this.w = []; this.feat = []; this.speed = [];
    this.layers = []; // { z, h, start, end, travels, solid? }
    this.meta = {};
  }
  get count() { return this.x0.length; }
  beginLayer(z, h) {
    this.endLayer();
    this.layers.push({ z, h, start: this.count, end: this.count, travels: [] });
  }
  endLayer() {
    const l = this.layers[this.layers.length - 1];
    if (l) l.end = this.count;
  }
  get layer() { return this.layers[this.layers.length - 1]; }
  add(x0, y0, x1, y1, w, feat, speed) {
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 1e-4) return;
    const n = isWall(feat) ? Math.max(1, Math.ceil(len / MAX_WALL)) : 1;
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 1) / n;
      this.x0.push(x0 + (x1 - x0) * a); this.y0.push(y0 + (y1 - y0) * a);
      this.x1.push(x0 + (x1 - x0) * b); this.y1.push(y0 + (y1 - y0) * b);
      this.w.push(w); this.feat.push(feat); this.speed.push(speed);
    }
  }
  // 樹脂を出さない移動。points は [x,y,x,y,...]
  travel(points, retract, speed) {
    if (this.layer && points.length >= 4) this.layer.travels.push({ points, retract, speed, at: this.count });
  }
}
