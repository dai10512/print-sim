// 下に何もない所（宙に浮いて始まる所・広い天井・片側だけで支える出っぱり）を、層ごとの中身の形から見つける。
// 輪郭のある STL だけが対象。スライス済みのファイルは、下の wallNeeds で外側の壁から見る。
const CELL = 0.25;
const TOL = 0.3; // 下の層からこれだけはみ出しても、支えがあるとみなす（mm）
const MIN_AREA = 0.5; // これより小さい所は挙げない（mm²）
const REACH = 1; // 1層でここまでのはみ出しは、ふつうの傾斜とみなす（mm）
// 支えなしで渡せる目安（mm）。公式の数字ではなく、一般に言われる値を控えめに置いた仮の値
export const LIMIT = { bridge: 10, ledge: 2 };

// 1つの順に並べる：宙に浮く所を先に、あとは大きい順
export function supportNeeds(tp, geo) {
  const sliced = tp.meta.source !== 'stl';
  const list = [...(sliced ? [] : findSupportNeeds(tp.layers)), ...wallNeeds(tp, geo, sliced)];
  return list.sort((a, b) => (b.kind === 'island') - (a.kind === 'island') || b.size / (HEAVY[b.kind] || 1) - a.size / (HEAVY[a.kind] || 1));
}

export function findSupportNeeds(layers) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of layers) {
    if (!l.solid) return [];
    for (let i = 0; i < l.solid.length; i += 2) {
      minX = Math.min(minX, l.solid[i]); maxX = Math.max(maxX, l.solid[i]);
      minY = Math.min(minY, l.solid[i + 1]); maxY = Math.max(maxY, l.solid[i + 1]);
    }
  }
  minX -= 1; minY -= 1;
  const W = Math.ceil((maxX + 1 - minX) / CELL), H = Math.ceil((maxY + 1 - minY) / CELL), N = W * H;
  // 外周は必ず空なので、となりのマスは番号の足し引きだけで見られる
  const near4 = [-1, 1, -W, W];
  let cur = new Uint8Array(N), prev = new Uint8Array(N);
  const held = new Uint8Array(N), lab = new Int32Array(N), dist = new Float32Array(N), stack = new Int32Array(N);
  const found = [];

  const fill = (segs) => {
    cur.fill(0);
    const rows = Array.from({ length: H }, () => []);
    for (let i = 0; i < segs.length; i += 4) {
      const y0 = segs[i + 1], y1 = segs[i + 3];
      const lo = Math.max(0, Math.ceil((Math.min(y0, y1) - minY) / CELL - 0.5)), hi = Math.min(H - 1, Math.floor((Math.max(y0, y1) - minY) / CELL - 0.5));
      for (let r = lo; r <= hi; r++) {
        const py = minY + (r + 0.5) * CELL;
        if (y0 <= py === y1 <= py) continue;
        rows[r].push([segs[i] + ((py - y0) / (y1 - y0)) * (segs[i + 2] - segs[i]), y1 > y0 ? 1 : -1]);
      }
    }
    rows.forEach((row, r) => {
      row.sort((a, b) => a[0] - b[0]);
      let w = 0;
      for (let i = 0; i < row.length - 1; i++) {
        w += row[i][1];
        if (!w) continue;
        const a = Math.max(0, Math.ceil((row[i][0] - minX) / CELL - 0.5)), b = Math.min(W - 1, Math.floor((row[i + 1][0] - minX) / CELL - 0.5));
        for (let x = a; x <= b; x++) cur[r * W + x] = 1;
      }
    });
  };
  // つながった所に番号を振る。want：1＝支えのある所、0＝宙の所
  const label = (want, from) => {
    let n = from;
    for (let s = 0; s < N; s++) {
      if (!cur[s] || held[s] !== want || lab[s]) continue;
      n++; let sp = 0; stack[sp++] = s; lab[s] = n;
      while (sp) { const k = stack[--sp]; for (const d of near4) { const q = k + d; if (cur[q] && held[q] === want && !lab[q]) { lab[q] = n; stack[sp++] = q; } } }
    }
    return n;
  };
  const measure = () => { // 支えのある所までの、おおよその距離
    const R = Math.SQRT2;
    for (let k = 0; k < N; k++) dist[k] = cur[k] && held[k] ? 0 : 1e9;
    for (let k = W + 1; k < N - W - 1; k++) dist[k] = Math.min(dist[k], dist[k - 1] + 1, dist[k - W] + 1, dist[k - W - 1] + R, dist[k - W + 1] + R);
    for (let k = N - W - 2; k > W; k--) dist[k] = Math.min(dist[k], dist[k + 1] + 1, dist[k + W] + 1, dist[k + W + 1] + R, dist[k + W - 1] + R);
  };

  const grow = Math.max(1, Math.round(TOL / CELL));
  layers.forEach((layer, li) => {
    fill(layer.solid);
    if (li > 0) {
      held.set(prev);
      for (let t = 0; t < grow; t++) {
        const b = held.slice();
        for (let k = W; k < N - W; k++) if (!b[k] && (b[k - 1] || b[k + 1] || b[k - W] || b[k + W])) held[k] = 1;
      }
      let air = false;
      for (let k = 0; k < N && !air; k++) air = !!cur[k] && !held[k];
      if (air) {
        lab.fill(0);
        const base = label(1, 0), n = label(0, base);
        measure();
        const parts = Array.from({ length: n - base }, () => ({ cells: 0, far: 0, at: 0, open: 0, holds: new Set(), box: [Infinity, Infinity, -Infinity, -Infinity] }));
        for (let k = 0; k < N; k++) {
          if (lab[k] <= base) continue;
          const o = parts[lab[k] - base - 1], x = k % W, y = (k - x) / W;
          o.cells++;
          if (dist[k] < 1e8 && dist[k] > o.far) { o.far = dist[k]; o.at = k; }
          if (!o.at) o.at = k;
          o.box = [Math.min(o.box[0], x), Math.min(o.box[1], y), Math.max(o.box[2], x), Math.max(o.box[3], y)];
          for (const d of near4) { const q = k + d; if (!cur[q]) o.open++; else if (held[q]) o.holds.add(lab[q]); }
        }
        for (const o of parts) {
          const area = o.cells * CELL * CELL, far = o.far * CELL;
          if (area < MIN_AREA) continue;
          const kind = !o.holds.size ? 'island' : o.holds.size > 1 || !o.open ? 'bridge' : 'ledge';
          if (kind !== 'island' && far < REACH) continue;
          const x = o.at % W, y = (o.at - x) / W;
          found.push({ kind, layer: li, z: layer.z, area, size: kind === 'bridge' ? far * 2 : far, x: minX + (x + 0.5) * CELL, y: minY + (y + 0.5) * CELL, box: o.box });
        }
      }
    }
    [cur, prev] = [prev, cur];
  });

  // 層をまたいで続く同じ種類は、1か所にまとめる
  const out = [];
  for (const o of found) {
    const f = out.find((f) => f.kind === o.kind && f.last === o.layer - 1 && f.box[0] < o.box[2] + 3 && o.box[0] < f.box[2] + 3 && f.box[1] < o.box[3] + 3 && o.box[1] < f.box[3] + 3);
    if (!f) { out.push({ ...o, last: o.layer }); continue; }
    f.last = o.layer; f.area += o.area;
    f.box = [Math.min(f.box[0], o.box[0]), Math.min(f.box[1], o.box[1]), Math.max(f.box[2], o.box[2]), Math.max(f.box[3], o.box[3])];
    if (o.size > f.size) Object.assign(f, { size: o.size, x: o.x, y: o.y, z: o.z, layer: o.layer });
  }
  return out.filter((o) => o.kind === 'island' || o.size > LIMIT[o.kind])
    .map(({ box, last, ...o }) => o);
}

// 外側の壁から見つける分。急な斜面（高さ 2mm 以上続くもの）は、どのファイルでも見る。
// スライス済みのファイルは中身の形が分からないので、長い橋と、下に何もない壁もここで拾う
export function wallNeeds(tp, geo, sliced) {
  const out = [];
  const scan = (kind, hit, enough, size) => {
    let run = null;
    const close = () => { if (run && size(run) >= enough) out.push({ kind, layer: run.layer, z: tp.layers[run.layer].z, size: size(run), area: run.length, x: run.x, y: run.y }); run = null; };
    tp.layers.forEach((l, li) => {
      let length = 0, worst = -1, max = 0;
      for (let i = l.start; i < l.end; i++) {
        if (!hit(i)) continue;
        length += Math.hypot(tp.x1[i] - tp.x0[i], tp.y1[i] - tp.y0[i]);
        const v = kind === 'bridge' ? geo.span[i] : geo.unsupported[i];
        if (v > max) { max = v; worst = i; }
      }
      if (length <= 1) return close();
      run ??= { from: l.z - l.h, length: 0, max: 0 };
      run.to = l.z; run.length += length;
      if (max > run.max) Object.assign(run, { max, layer: li, x: (tp.x0[worst] + tp.x1[worst]) / 2, y: (tp.y0[worst] + tp.y1[worst]) / 2 });
    });
    close();
  };
  scan('slope', (i) => geo.unsupported[i] > 0.8 && !geo.span[i], 2, (r) => r.to - r.from);
  if (sliced) {
    scan('bridge', (i) => geo.span[i] > LIMIT.bridge, LIMIT.bridge, (r) => r.max);
    scan('wall', (i) => geo.unsupported[i] >= 3 && !geo.span[i], 5, (r) => r.length);
  }
  return out;
}

// 支え（サポート）が要るかどうかの結論。level：0＝なしでよさそう、1＝あったほうがよい、2＝必要そう
// 境目（mm）は、実機と比べていない仮の値。宙に浮く所は、大きさによらず必要とみなす
const HEAVY = { island: 0, ledge: 5, bridge: 20, slope: 5, wall: 30 };
export const NAMES = { island: '宙に浮く所', ledge: '出っぱり', wall: '下に何もない壁', slope: '急な斜面', bridge: '広い天井' };
export function supportVerdict(list, supports = false) {
  const level = list.some((o) => o.size >= HEAVY[o.kind]) ? 2 : list.length ? 1 : 0;
  const reason = Object.entries(NAMES).map(([k, t]) => [t, list.filter((o) => o.kind === k).length]).filter(([, n]) => n).map(([t, n]) => `${t} ${n}か所`).join('・');
  return { level, reason, title: supports ? (level ? 'サポートを足したほうがよさそうです' : 'いまのサポートで足りていそうです') : ['支えが要りそうな所は見つかりません', '支えがあったほうがよさそうです', 'このままだと、支えが必要そうです'][level] };
}
