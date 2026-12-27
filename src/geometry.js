// 経路から「糸が渡る空間」と「下に支えのない割合」を取り出す。素材や湿度によらない、形だけの計算。
import { F, isWall } from './toolpath.js';

const MARGIN = 2;
export const REACH = 3; // 張り出しは、線の幅の3倍まで測る

export function analyzeGeometry(tp, onProgress = () => {}) {
  const n = tp.count;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, tp.x0[i], tp.x1[i]); maxX = Math.max(maxX, tp.x0[i], tp.x1[i]);
    minY = Math.min(minY, tp.y0[i], tp.y1[i]); maxY = Math.max(maxY, tp.y0[i], tp.y1[i]);
  }
  minX -= MARGIN; minY -= MARGIN; maxX += MARGIN; maxY += MARGIN;
  if (!(Math.max(maxX - minX, maxY - minY) < 1000)) throw new Error('印刷の範囲が大きすぎます（1m 超）。ファイルの座標を確かめてください。');
  const area = (maxX - minX) * (maxY - minY);
  const cell = Math.min(0.2, Math.max(0.1, Math.sqrt((area * tp.layers.length) / 6e8) ));
  const W = Math.ceil((maxX - minX) / cell), H = Math.ceil((maxY - minY) / cell);
  const EMPTY = 0, SOLID = 1, WALL = 2, AIR = 3;
  let cur = new Uint8Array(W * H), prev = new Uint8Array(W * H);
  const supportAt = new Float32Array(W * H).fill(-100);
  const stack = new Int32Array(W * H);

  const stamp = (i, v, z) => {
    const r = (tp.w[i] / 2) / cell;
    const ax = (tp.x0[i] - minX) / cell, ay = (tp.y0[i] - minY) / cell;
    const bx = (tp.x1[i] - minX) / cell, by = (tp.y1[i] - minY) / cell;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9, L = Math.sqrt(L2);
    const ylo = Math.max(0, Math.floor(Math.min(ay, by) - r)), yhi = Math.min(H - 1, Math.ceil(Math.max(ay, by) + r));
    for (let y = ylo; y <= yhi; y++) {
      const cy = y + 0.5;
      // この行で線の太さに入りうる x の範囲だけを見る
      let xa = Math.min(ax, bx) - r, xb = Math.max(ax, bx) + r;
      if (Math.abs(dy) > 1e-6) {
        const xc = ax + ((cy - ay) / dy) * dx, half = (r * L) / Math.abs(dy) + r;
        xa = Math.max(xa, xc - half); xb = Math.min(xb, xc + half);
      }
      for (let x = Math.max(0, Math.floor(xa)), xe = Math.min(W - 1, Math.ceil(xb)); x <= xe; x++) {
        const cx = x + 0.5;
        let s = ((cx - ax) * dx + (cy - ay) * dy) / L2;
        s = s < 0 ? 0 : s > 1 ? 1 : s;
        const ex = cx - ax - s * dx, ey = cy - ay - s * dy;
        if (ex * ex + ey * ey > r * r) continue;
        const k = y * W + x;
        if (v === -1) supportAt[k] = z;
        else if (cur[k] < v) cur[k] = v;
      }
    }
  };

  const fillSolid = (segs) => {
    const rows = Array.from({ length: H }, () => []);
    for (let i = 0; i < segs.length; i += 4) {
      const y0 = segs[i + 1], y1 = segs[i + 3];
      const lo = Math.max(0, Math.ceil((Math.min(y0, y1) - minY) / cell - 0.5)), hi = Math.min(H - 1, Math.floor((Math.max(y0, y1) - minY) / cell - 0.5));
      for (let r = lo; r <= hi; r++) {
        const py = minY + (r + 0.5) * cell;
        if (y0 <= py === y1 <= py) continue;
        rows[r].push([segs[i] + ((py - y0) / (y1 - y0)) * (segs[i + 2] - segs[i]), y1 > y0 ? 1 : -1]);
      }
    }
    cur.fill(AIR);
    rows.forEach((row, r) => {
      row.sort((a, b) => a[0] - b[0]);
      let w = 0;
      for (let i = 0; i < row.length - 1; i++) {
        w += row[i][1];
        if (!w) continue;
        const a = Math.max(0, Math.ceil((row[i][0] - minX) / cell - 0.5)), b = Math.min(W - 1, Math.floor((row[i + 1][0] - minX) / cell - 0.5));
        for (let x = a; x <= b; x++) cur[r * W + x] = SOLID;
      }
    });
  };

  // 外側の壁に面した空間だけを「外の空気」とする。中の詰め物のすき間は、見えないので数えない
  const markAir = () => {
    const limit = 0.6 / (cell * cell);
    const flood = (seed) => {
      let head = 0, tail = 0;
      stack[tail++] = seed; cur[seed] = AIR;
      while (head < tail) {
        const k = stack[head++], x = k % W;
        if (x > 0 && cur[k - 1] === EMPTY) { cur[k - 1] = AIR; stack[tail++] = k - 1; }
        if (x < W - 1 && cur[k + 1] === EMPTY) { cur[k + 1] = AIR; stack[tail++] = k + 1; }
        if (k >= W && cur[k - W] === EMPTY) { cur[k - W] = AIR; stack[tail++] = k - W; }
        if (k < W * (H - 1) && cur[k + W] === EMPTY) { cur[k + W] = AIR; stack[tail++] = k + W; }
      }
      if (tail < limit) for (let i = 0; i < tail; i++) cur[stack[i]] = SOLID;
    };
    flood(0);
    for (let k = W; k < W * (H - 1); k++) {
      if (cur[k] !== WALL) continue;
      if (cur[k - 1] === EMPTY) flood(k - 1);
      if (cur[k + 1] === EMPTY) flood(k + 1);
      if (cur[k - W] === EMPTY) flood(k - W);
      if (cur[k + W] === EMPTY) flood(k + W);
    }
  };

  const unsupported = new Float32Array(n); // 下の層からのはみ出し（線の幅の何倍か。0〜3）
  const span = new Float32Array(n); // 両端が支えられた、まっすぐな橋の長さ（mm）。橋でなければ 0
  const gaps = []; // 糸が渡りうる空間

  tp.layers.forEach((layer, li) => {
    if (li % 20 === 0) onProgress(li / tp.layers.length);
    if (layer.solid) fillSolid(layer.solid);
    else {
      cur.fill(EMPTY);
      for (let i = layer.start; i < layer.end; i++) {
        const f = tp.feat[i];
        if (f === F.SUPPORT) stamp(i, -1, layer.z);
        else stamp(i, f === F.OUTER ? WALL : SOLID);
      }
      markAir();
    }

    // Bambu Studio の「張り出しの壁」には内側の壁も混ざる。空気に面していないものは内側とみなす
    if (!layer.solid) for (let i = layer.start; i < layer.end; i++) {
      if (tp.feat[i] !== F.OVERHANG) continue;
      const dx = tp.x1[i] - tp.x0[i], dy = tp.y1[i] - tp.y0[i], len = Math.hypot(dx, dy), d = tp.w[i] * 0.8;
      const mx = (tp.x0[i] + tp.x1[i]) / 2, my = (tp.y0[i] + tp.y1[i]) / 2;
      const air = (s) => cur[Math.floor((my + (s * dx * d) / len - minY) / cell) * W + Math.floor((mx - (s * dy * d) / len - minX) / cell)] === AIR;
      if (!air(1) && !air(-1)) tp.feat[i] = F.INNER;
    }

    if (li > 0) {
      for (let i = layer.start; i < layer.end; i++) {
        if (!isWall(tp.feat[i])) continue;
        const dx = tp.x1[i] - tp.x0[i], dy = tp.y1[i] - tp.y0[i], len = Math.hypot(dx, dy);
        const nx = -dy / len, ny = dx / len;
        // STL の輪郭は線の外端、G-code の経路は線の中心
        const shift = layer.solid ? tp.w[i] / 2 : 0;
        const m = Math.max(1, Math.round(len / 0.5));
        const w = tp.w[i], at = (grid, x, y) => grid[Math.floor((y - minY) / cell) * W + Math.floor((x - minX) / cell)];
        const supported = (x, y) => {
          const k = Math.floor((y - minY) / cell) * W + Math.floor((x - minX) / cell);
          return k >= 0 && k < prev.length && (prev[k] !== AIR || layer.z - supportAt[k] <= 0.65);
        };
        // 空気の側の縁から内側へ、支えに当たるまでの距離を線の幅で割る
        let sum = 0;
        for (let a = 0; a < m; a++) {
          const s = (a + 0.5) / m, px = tp.x0[i] + dx * s + nx * shift, py = tp.y0[i] + dy * s + ny * shift;
          let best = REACH;
          for (const d of [1, -1]) { // d：内側の向き
            const ax = px - d * nx * w * 0.8, ay = py - d * ny * w * 0.8;
            if (layer.solid ? d < 0 : at(cur, ax, ay) !== AIR) continue;
            for (let r = 0.1; r < best; r += 0.1) {
              if (supported(px + d * nx * w * (r - 0.5), py + d * ny * w * (r - 0.5))) { best = r - 0.1; break; }
            }
          }
          if (best === REACH && supported(px, py)) best = 0;
          sum += best;
        }
        unsupported[i] = sum / m;
      }
      markSpans(tp, layer, unsupported, span);
    }

    // サポートは本体と違う高さで刷られることがある。サポートだけの層は「下の層」にせず、移動も下の本体の形で判定する
    let body = !!layer.solid;
    for (let i = layer.start; i < layer.end && !body; i++) body = tp.feat[i] !== F.SUPPORT;
    const shape = body ? cur : prev;

    for (const t of layer.travels) {
      // サポートどうしの間に残る糸は、サポートと一緒に外れるので数えない
      if (t.at > layer.start && t.at < layer.end && tp.feat[t.at - 1] === F.SUPPORT && tp.feat[t.at] === F.SUPPORT) continue;
      const p = t.points;
      const STEP = 0.1;
      let run = null, lx = p[0], ly = p[1];
      const close = () => {
        if (run && run.len >= 0.8) gaps.push({ layer: li, z: layer.z, x0: run.x, y0: run.y, x1: lx, y1: ly, len: run.len, retract: t.retract, speed: t.speed, at: t.at });
        run = null;
      };
      for (let i = 2; i < p.length; i += 2) {
        const len = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
        const m = Math.max(1, Math.ceil(len / STEP));
        for (let j = 1; j <= m; j++) {
          const x = p[i - 2] + ((p[i] - p[i - 2]) * j) / m, y = p[i - 1] + ((p[i + 1] - p[i - 1]) * j) / m;
          const gx = Math.floor((x - minX) / cell), gy = Math.floor((y - minY) / cell);
          const air = gx < 0 || gy < 0 || gx >= W || gy >= H || shape[gy * W + gx] === AIR;
          if (air) { if (!run) run = { x: lx, y: ly, len: 0 }; run.len += len / m; }
          lx = x; ly = y;
          if (!air) close();
        }
      }
      // 移動の終わりが壁の縁なら、そこに糸がつく
      close();
    }
    if (body) [cur, prev] = [prev, cur];
  });
  return { unsupported, span, gaps, cell, bounds: [minX + MARGIN, minY + MARGIN, maxX - MARGIN, maxY - MARGIN] };
}

function markSpans(tp, layer, unsupported, span) {
  const joined = (i) => i > layer.start && Math.hypot(tp.x0[i] - tp.x1[i - 1], tp.y0[i] - tp.y1[i - 1]) < 0.02;
  let i = layer.start;
  while (i < layer.end) {
    if (!isWall(tp.feat[i]) || unsupported[i] < 0.9) { i++; continue; }
    let j = i + 1, len = Math.hypot(tp.x1[i] - tp.x0[i], tp.y1[i] - tp.y0[i]);
    while (j < layer.end && isWall(tp.feat[j]) && unsupported[j] >= 0.9 && joined(j)) {
      len += Math.hypot(tp.x1[j] - tp.x0[j], tp.y1[j] - tp.y0[j]); j++;
    }
    const chord = Math.hypot(tp.x1[j - 1] - tp.x0[i], tp.y1[j - 1] - tp.y0[i]);
    const anchored = joined(i) && isWall(tp.feat[i - 1]) && j < layer.end && joined(j) && isWall(tp.feat[j]);
    if (anchored && chord > len * 0.98) for (let k = i; k < j; k++) span[k] = len;
    i = j;
  }
}
