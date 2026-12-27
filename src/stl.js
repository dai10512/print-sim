// STL を読んで、外側の壁だけの簡易スライスをする（スライサーがなくても試せるように）。
import { Toolpath, F } from './toolpath.js';

export function parseStl(buffer) {
  const dv = new DataView(buffer);
  if (buffer.byteLength >= 84) {
    const n = dv.getUint32(80, true);
    if (84 + n * 50 === buffer.byteLength) {
      const t = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) t[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
      return t;
    }
  }
  const text = new TextDecoder().decode(buffer);
  const out = [];
  for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) out.push(+m[1], +m[2], +m[3]);
  if (!out.length || out.length % 9 || out.some((v) => !Number.isFinite(v))) throw new Error('STL として読めませんでした。');
  return new Float32Array(out);
}

export function rotateTriangles(t, axis) {
  const o = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    const [x, y, z] = [t[i], t[i + 1], t[i + 2]];
    const r = axis === 'x' ? [x, -z, y] : [z, y, -x];
    o[i] = r[0]; o[i + 1] = r[1]; o[i + 2] = r[2];
  }
  return o;
}

// segs: [x0,y0,x1,y1,...]。向きつきなので、部品が重なっていても巻き数で内外が決まる
export function windingAt(segs, px, py) {
  let w = 0;
  for (let i = 0; i < segs.length; i += 4) {
    const y0 = segs[i + 1], y1 = segs[i + 3];
    if (y0 <= py === y1 <= py) continue;
    const x = segs[i] + ((py - y0) / (y1 - y0)) * (segs[i + 2] - segs[i]);
    if (x > px) w += y1 > y0 ? 1 : -1;
  }
  return w;
}

function chain(pieces) {
  // 端がつながる線分を、ひと続きの線にまとめる
  const key = (x, y) => `${Math.round(x * 200)},${Math.round(y * 200)}`;
  const from = new Map();
  pieces.forEach((p, i) => { const k = key(p[0], p[1]); (from.get(k) ?? from.set(k, []).get(k)).push(i); });
  const hasPrev = new Set(pieces.map((p) => key(p[2], p[3])));
  const used = new Uint8Array(pieces.length);
  const lines = [];
  const walk = (i) => {
    const line = [pieces[i][0], pieces[i][1]];
    while (i !== undefined) {
      used[i] = 1;
      line.push(pieces[i][2], pieces[i][3]);
      i = from.get(key(pieces[i][2], pieces[i][3]))?.find((j) => !used[j]);
    }
    lines.push(line);
  };
  pieces.forEach((p, i) => { if (!used[i] && !hasPrev.has(key(p[0], p[1]))) walk(i); });
  pieces.forEach((p, i) => { if (!used[i]) walk(i); });
  return lines;
}

// 横線を等間隔に引いて、中身のある区間を求める。rows.get(j) は y=(j+0.5)*pitch での [始まり, 終わり, ...]
function fillRows(segs, pitch) {
  const rows = new Map();
  for (let i = 0; i < segs.length; i += 4) {
    const y0 = segs[i + 1], y1 = segs[i + 3];
    for (let j = Math.floor(Math.min(y0, y1) / pitch - 0.5); j <= Math.ceil(Math.max(y0, y1) / pitch - 0.5); j++) {
      const y = (j + 0.5) * pitch;
      if (y0 <= y === y1 <= y) continue;
      (rows.get(j) ?? rows.set(j, []).get(j)).push([segs[i] + ((y - y0) / (y1 - y0)) * (segs[i + 2] - segs[i]), y1 > y0 ? 1 : -1]);
    }
  }
  for (const [j, hits] of rows) {
    hits.sort((a, b) => a[0] - b[0]);
    const out = [];
    let w = 0;
    for (const [x, d] of hits) { if (w === 0) out.push(x); w += d; if (w === 0) out.push(x); }
    if (out.length % 2) out.pop();
    rows.set(j, out);
  }
  return rows;
}

// 区間 a のうち、b に覆われていない所
function uncovered(a, b = []) {
  const out = [];
  for (let i = 0; i < a.length; i += 2) {
    let x = a[i];
    for (let k = 0; k < b.length && b[k] < a[i + 1]; k += 2) { if (b[k] > x) out.push([x, b[k]]); x = Math.max(x, b[k + 1]); }
    if (x < a[i + 1]) out.push([x, a[i + 1]]);
  }
  return out;
}

export function sliceTriangles(t, { layerHeight = 0.2, width = 0.42 } = {}) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < t.length; i += 3) {
    minX = Math.min(minX, t[i]); maxX = Math.max(maxX, t[i]);
    minY = Math.min(minY, t[i + 1]); maxY = Math.max(maxY, t[i + 1]);
    minZ = Math.min(minZ, t[i + 2]); maxZ = Math.max(maxZ, t[i + 2]);
  }
  // 面の向きがすべて裏返った STL は、体積が負になる。表に直してから使う
  let vol = 0;
  for (let i = 0; i < t.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [t[i] - minX, t[i + 1] - minY, t[i + 2] - minZ, t[i + 3] - minX, t[i + 4] - minY, t[i + 5] - minZ, t[i + 6] - minX, t[i + 7] - minY, t[i + 8] - minZ];
    vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  if (vol < 0) {
    t = t.slice();
    for (let i = 0; i < t.length; i += 9) for (let k = 0; k < 3; k++) [t[i + 3 + k], t[i + 6 + k]] = [t[i + 6 + k], t[i + 3 + k]];
  }
  const size = [maxX - minX, maxY - minY, maxZ - minZ];
  if (!size.every(Number.isFinite)) throw new Error('STL の中に、数字として読めない座標があります。書き出し直してください。');
  if (Math.max(...size) > 400) throw new Error('大きすぎます（400mm 超）。単位が mm か確かめてください。');
  const ox = 90 - (minX + maxX) / 2, oy = 90 - (minY + maxY) / 2;
  const n = Math.max(1, Math.round(size[2] / layerHeight));
  const buckets = Array.from({ length: n }, () => []);
  for (let i = 0; i < t.length; i += 9) {
    const z0 = Math.min(t[i + 2], t[i + 5], t[i + 8]) - minZ, z1 = Math.max(t[i + 2], t[i + 5], t[i + 8]) - minZ;
    const a = Math.max(0, Math.ceil(z0 / layerHeight - 0.5)), b = Math.min(n - 1, Math.floor(z1 / layerHeight - 0.5));
    for (let k = a; k <= b; k++) buckets[k].push(i);
  }
  const sections = [];
  for (let k = 0; k < n; k++) {
    // 頂点とちょうど重なると交点が決まらないので、わずかにずらす
    const zc = minZ + (k + 0.5) * layerHeight + 1.7e-5;
    const segs = [];
    for (const i of buckets[k]) {
      let ax, ay, bx, by, na = 0, nb = 0;
      for (let e = 0; e < 3; e++) {
        const p = i + e * 3, q = i + ((e + 1) % 3) * 3;
        const dp = t[p + 2] - zc, dq = t[q + 2] - zc;
        if (dp > 0 === dq > 0) continue;
        const s = dp / (dp - dq);
        const x = t[p] + s * (t[q] - t[p]) + ox, y = t[p + 1] + s * (t[q + 1] - t[p + 1]) + oy;
        // 上から下へ抜ける辺 → 始点。中身が左側に来る向きになる
        if (dp > 0) { ax = x; ay = y; na++; } else { bx = x; by = y; nb++; }
      }
      if (na === 1 && nb === 1 && Math.hypot(ax - bx, ay - by) > 1e-6) segs.push(ax, ay, bx, by);
    }
    sections.push(segs);
  }
  const tp = new Toolpath(), rows = sections.map((v) => fillRows(v, width));
  let lastX = 90, lastY = 90;
  for (let k = 0; k < n; k++) {
    const segs = sections[k];
    if (!segs.length) continue;
    tp.beginLayer((k + 1) * layerHeight, layerHeight);
    tp.layer.solid = new Float32Array(segs);
    const pieces = [];
    const D = 0.03;
    for (let i = 0; i < segs.length; i += 4) {
      const [x0, y0, x1, y1] = [segs[i], segs[i + 1], segs[i + 2], segs[i + 3]];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      const m = Math.max(1, Math.ceil(len / 0.5));
      let run = -1;
      for (let j = 0; j <= m; j++) {
        let vis = false;
        if (j < m) {
          const s = (j + 0.5) / m, cx = x0 + (x1 - x0) * s, cy = y0 + (y1 - y0) * s;
          vis = (windingAt(segs, cx + nx * D, cy + ny * D) !== 0) !== (windingAt(segs, cx - nx * D, cy - ny * D) !== 0);
        }
        if (vis && run < 0) run = j;
        if (!vis && run >= 0) {
          pieces.push([x0 + ((x1 - x0) * run) / m, y0 + ((y1 - y0) * run) / m, x0 + ((x1 - x0) * j) / m, y0 + ((y1 - y0) * j) / m]);
          run = -1;
        }
      }
    }
    const lines = chain(pieces);
    while (lines.length) {
      let best = 0, bd = Infinity;
      lines.forEach((l, i) => { const d = Math.hypot(l[0] - lastX, l[1] - lastY); if (d < bd) { bd = d; best = i; } });
      const [l] = lines.splice(best, 1);
      if (bd > 0.5) tp.travel([lastX, lastY, l[0], l[1]], 0.8, 700);
      for (let i = 2; i < l.length; i += 2) tp.add(l[i - 2], l[i - 1], l[i], l[i + 1], width, F.OUTER, 200);
      lastX = l[l.length - 2]; lastY = l[l.length - 1];
    }
    // 上か下が空いている所は、面でふさぐ（見た目のため。壁の幅に隠れる細い帯は描かない）
    for (const [j, a] of rows[k]) for (const near of [rows[k + 1], rows[k - 1]]) {
      const y = (j + 0.5) * width;
      for (const [x0, x1] of uncovered(a, near?.get(j))) if (x1 - x0 > width) tp.add(x0, y, x1, y, width, F.SURFACE, 200);
    }
  }
  tp.endLayer();
  tp.meta = { source: 'stl', size, layerHeight };
  tp.layers = tp.layers.filter((l) => l.end > l.start);
  if (!tp.layers.length) throw new Error('形が薄すぎて、層に分けられませんでした。');
  return tp;
}
