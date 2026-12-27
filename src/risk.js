// 素材・湿度・設定から、起きやすさを出す。係数は一般的な傾向から置いた仮の値で、記録で補正する。
const sig = (v) => 1 / (1 + Math.exp(-v));

// 動かせる範囲。画面のつまみも、ファイルや保存から入る値も、この中に収める
export const RANGE = { temp: [180, 280], humidity: [10, 90], days: [0, 30], retract: [0, 2], fan: [0, 100] };
export const DEFAULTS = { temp: 220, humidity: 60, days: 7, retract: 0.8, fan: 100 };

// 数でない値は既定に戻し、範囲の外は端に寄せる
export function clean(s) {
  const out = {};
  for (const [k, [a, b]] of Object.entries(RANGE)) out[k] = typeof s?.[k] === 'number' && Number.isFinite(s[k]) ? Math.min(b, Math.max(a, s[k])) : DEFAULTS[k];
  return out;
}

const goodHist = (h) => !!h && typeof h === 'object' && Object.entries(h).every(([l, w]) => l.trim() !== '' && Number.isFinite(+l) && typeof w === 'number' && Number.isFinite(w) && w >= 0);
export const validRecord = (r) => !!r && typeof r === 'object' && typeof r.name === 'string' && ['string', 'overhang'].every((k) => !r[k] || ([0, 1, 2].includes(r[k].result) && goodHist(r[k].hist)));

// 樹脂がどれだけ湿気を吸ったか（0〜1）。乾いた状態から、1週間ほどかけて部屋の湿度に近づく（仮の値）
export const moisture = (s) => (s.humidity / 100) * (1 - Math.exp(-s.days / 7));

export function gapLogit(g, s) {
  const r = g.retract > 0 ? s.retract : 0; // 引き戻しなしで動く所は、設定を変えても引き戻さない
  return -5.3 + 0.09 * (s.temp - 220) + 5 * moisture(s) + 3.75 * (0.8 - Math.min(r, 1.6)) + 0.5 * Math.log(Math.min(g.len, 30) / 10);
}

export function overhangLogit(u, span, s) {
  const heat = 0.03 * (s.temp - 220) + 0.025 * (100 - s.fan);
  if (span > 0) return (span - 25) / 8 + heat;
  return (u - 1.2) / 0.2 + heat;
}

export function evaluate(geo, segLen, s, bias = { string: 0, overhang: 0 }) {
  const gapP = new Float32Array(geo.gaps.length);
  let strings = 0;
  geo.gaps.forEach((g, i) => { strings += gapP[i] = sig(gapLogit(g, s) + bias.string); });
  const segP = new Float32Array(geo.unsupported.length);
  let droop = 0;
  for (let i = 0; i < segP.length; i++) {
    if (geo.unsupported[i] < 0.4) continue;
    segP[i] = sig(overhangLogit(geo.unsupported[i], geo.span[i], s) + bias.overhang);
    droop += segP[i] * segLen[i];
  }
  return { gapP, segP, strings, droop };
}

export const LEVELS = ['ほぼ出ない', '少し出る', '多く出る'];
export const stringLevel = (n) => (n < 3 ? 0 : n < 25 ? 1 : 2);
export const droopLevel = (mm) => (mm < 5 ? 0 : mm < 60 ? 1 : 2);

// 記録用：補正前のロジットを粗い度数分布にする（あとから補正を計算し直せるように）
export function histogram(logits, weights) {
  const h = {};
  logits.forEach((l, i) => { const k = Math.round(l * 4) / 4; h[k] = (h[k] ?? 0) + (weights ? weights[i] : 1); });
  return h;
}
const total = (h, b) => Object.entries(h).reduce((a, [l, w]) => a + w * sig(+l + b), 0);

const TARGET = { string: [1, 9, 60], overhang: [2, 18, 150] };
// 実際に刷った結果（0〜2）に合うよう、補正の値を1つ決める。記録が少ないうちは控えめに動く
export function fitBias(records, kind) {
  let best = 0, bestCost = Infinity;
  for (let b = -5; b <= 5.001; b += 0.05) {
    let cost = (b * b) / (2 * 1.5 ** 2);
    for (const r of records) {
      const o = r[kind]; if (!o || !goodHist(o.hist)) continue;
      const e = Math.log(total(o.hist, b) + 0.5), t = Math.log(TARGET[kind][o.result] + 0.5);
      let d = e - t;
      if (o.result === 0) d = Math.max(0, d); // 「出ない」より少なく予想しても、外れではない
      if (o.result === 2) d = Math.min(0, d);
      cost += (d * d) / (2 * 0.7 ** 2);
    }
    if (cost < bestCost - 1e-9) { bestCost = cost; best = b; }
  }
  return Math.round(best * 100) / 100 || 0;
}

// 設定を1つずつ変えて、実際に予想が良くなるものだけを勧める
export function suggestions(geo, segLen, s, bias) {
  const base = evaluate(geo, segLen, s, bias);
  const out = [];
  const tryIt = (label, patch, kind) => {
    const r = evaluate(geo, segLen, { ...s, ...patch }, bias);
    const a = base[kind], b = r[kind];
    if (a - b > Math.max(kind === 'strings' ? 1 : 3, a * 0.15)) out.push({ label, patch, kind, from: a, to: b });
  };
  if (stringLevel(base.strings) > 0) {
    if (s.days > 0) tryIt('フィラメントを乾かす', { days: 0 }, 'strings');
    if (s.temp >= 215) tryIt('ノズルを5℃下げる', { temp: s.temp - 5 }, 'strings'); // 下げすぎると詰まりや層のはがれが出るので、210℃まで
    if (s.retract < 1.2) tryIt('引き戻しを0.2mm増やす', { retract: +(s.retract + 0.2).toFixed(1) }, 'strings');
  }
  if (droopLevel(base.droop) > 0) {
    if (s.fan < 100) tryIt('張り出し・橋のファンを100%にする', { fan: 100 }, 'droop');
    if (s.temp >= 215) tryIt('ノズルを5℃下げる', { temp: s.temp - 5 }, 'droop');
  }
  return out.sort((a, b) => b.from - b.to - (a.from - a.to));
}
