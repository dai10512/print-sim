// 危ない場所を近いものどうしでまとめ、上位を返す
// need: 予想が「出る」のとき true。小さく散らばっていても、いちばん危ない所は挙げる
export function spots(m, segLen, r, need = {}, max = 5) {
  const pick = (list, min, must) => { const k = list.filter((c) => c.weight >= min); return k.length || !must ? k : list.slice(0, 1); };
  const cells = new Map();
  const add = (kind, layer, x, y, z, weight, size) => {
    const k = `${kind}:${Math.floor(x / 12)}:${Math.floor(y / 12)}:${Math.floor(z / 8)}`;
    const c = cells.get(k) ?? { kind, weight: 0, x: 0, y: 0, z: 0, layer: 0, size: 0 };
    if (weight > (c.best ?? 0)) { c.best = weight; c.at = [x, y, z]; }
    c.weight += weight; c.x += x * weight; c.y += y * weight; c.z += z * weight;
    c.layer = Math.max(c.layer, layer); c.size = Math.max(c.size, size);
    cells.set(k, c);
  };
  m.gaps.forEach((g, i) => { if (r.gapP[i] >= 0.025) add('string', g.layer, (g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2, g.z, r.gapP[i], g.len); });
  m.layers.forEach((l, li) => { for (let i = l.start; i < l.end; i++) if (r.segP[i] >= 0.25) add(m.span[i] > 0 ? 'bridge' : 'droop', li, (m.x0[i] + m.x1[i]) / 2, (m.y0[i] + m.y1[i]) / 2, l.z, r.segP[i] * segLen[i], m.span[i] || m.unsupported[i]); });
  const all = [...cells.values()].map((c) => ({ ...c, x: c.x / c.weight, y: c.y / c.weight, z: c.z / c.weight }));
  // 近い場所は1つにまとめる。橋は、同じ高さで橋の長さの中にあれば同じ橋とみなす
  const merge = (list) => {
    const out = [];
    for (const c of list.sort((a, b) => b.weight - a.weight)) {
      const near = out.find((o) => o.kind === c.kind && Math.abs(o.z - c.z) < 8 && Math.hypot(o.x - c.x, o.y - c.y) < (c.kind === 'bridge' ? c.size : 14));
      if (near) { near.weight += c.weight; near.size = Math.max(near.size, c.size); } else out.push(c);
    }
    return out.sort((a, b) => b.weight - a.weight);
  };
  // 糸（本）と垂れ（mm）は単位が違うので、それぞれ上から取って交互に並べる
  const s = pick(merge(all.filter((c) => c.kind === 'string')), 1, need.string);
  const d = pick(merge(all.filter((c) => c.kind !== 'string')), 3, need.droop);
  const out = [];
  while (out.length < max && (s.length || d.length)) { if (d.length) out.push(d.shift()); if (s.length && out.length < max) out.push(s.shift()); }
  return out.map((c) => ({
    ...c,
    // 張り出しは、まとまりの真ん中だと部品の内側を指すので、いちばん危ない線そのものを指す
    ...(c.kind === 'droop' ? { x: c.at[0], y: c.at[1], z: c.at[2] } : {}),
    title: `高さ ${m.layers[c.layer].z.toFixed(1)}mm・${{ string: '糸引き', bridge: '長い橋', droop: '張り出し' }[c.kind]}`,
    note: c.kind === 'string' ? `約${Math.round(c.weight)}本。最長 ${c.size.toFixed(0)}mm のすき間` : c.kind === 'bridge' ? `支えのない長さ ${c.size.toFixed(0)}mm` : c.size >= 3 ? '下に支えがほとんどありません' : `下の層から線の幅の${c.size.toFixed(1)}倍はみ出し（垂直から約${Math.round((Math.atan2(c.size * 0.42, m.layers[c.layer].h) * 180) / Math.PI)}°）`,
  }));
}
