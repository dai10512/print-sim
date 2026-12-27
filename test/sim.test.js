import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from '../src/load.js';
import { analyzeGeometry } from '../src/geometry.js';
import { evaluate, clean, validRecord, DEFAULTS, histogram, gapLogit, fitBias, suggestions, stringLevel, droopLevel } from '../src/risk.js';
import { spots } from '../src/spots.js';
import { findSupportNeeds, supportNeeds, supportVerdict } from '../src/support.js';

const run = (f, options) => {
  const b = readFileSync(new URL(`../samples/${f}`, import.meta.url));
  const tp = load(f, b.buffer.slice(b.byteOffset, b.byteOffset + b.length), options);
  const g = analyzeGeometry(tp);
  return { tp, geo: { ...tp, layers: tp.layers, ...g }, len: tp.x0.map((x, i) => Math.hypot(tp.x1[i] - x, tp.y1[i] - tp.y0[i])) };
};
const at = (m, p = {}) => evaluate(m.geo, m.len, { ...DEFAULTS, ...p });
const towers = run('towers.gcode.3mf'), bridge = run('bridge.gcode.3mf'), overhang = run('overhang.gcode.3mf'), cube = run('cube.stl');

test('ただの箱は、何も出ないと予想する', () => {
  const r = at(cube, { days: 30 });
  assert.equal(stringLevel(r.strings), 0); assert.equal(droopLevel(r.droop), 0);
});
test('塔は糸だけ、門と倒れた板は垂れも予想する', () => {
  assert.equal(stringLevel(at(towers).strings), 1); assert.equal(droopLevel(at(towers).droop), 0);
  assert.equal(droopLevel(at(bridge).droop), 2); assert.equal(droopLevel(at(overhang).droop), 2);
});
test('湿気・高温・短い引き戻しで糸が増え、弱いファンで垂れが増える', () => {
  const s = at(towers).strings;
  for (const p of [{ days: 14 }, { humidity: 80 }, { temp: 230 }, { retract: 0.4 }]) assert.ok(at(towers, p).strings > s, JSON.stringify(p));
  assert.ok(at(overhang, { fan: 40 }).droop > at(overhang).droop);
});
test('短い橋より長い橋を危ないとみる', () => {
  const r = at(bridge), p = { short: 0, long: 0 };
  bridge.geo.span.forEach((v, i) => { if (v > 5 && v < 15) p.short = Math.max(p.short, r.segP[i]); if (v > 35) p.long = Math.max(p.long, r.segP[i]); });
  assert.ok(p.short < 0.25 && p.long > 0.7, JSON.stringify(p));
});
test('G-code と STL で、垂れの長さが大きくずれない', () => {
  const a = at(overhang).droop, b = at(run('overhang.stl')).droop;
  assert.ok(a / b > 0.7 && a / b < 1.4, `${a} ${b}`);
});
test('記録で予想が実際に近づき、矛盾する記録では大きく動かない', () => {
  const hist = histogram(towers.geo.gaps.map((g) => gapLogit(g, DEFAULTS)));
  const rec = (result) => ({ string: { result, hist } });
  assert.equal(fitBias([], 'string'), 0);
  assert.ok(fitBias([rec(0)], 'string') < -0.5); assert.ok(fitBias([rec(2)], 'string') > 0.5);
  const one = fitBias([rec(0)], 'string'), three = fitBias([rec(0), rec(0), rec(0)], 'string');
  assert.ok(three < one);
  assert.equal(stringLevel(evaluate(towers.geo, towers.len, DEFAULTS, { string: three, overhang: 0 }).strings), 0);
  assert.ok(Math.abs(fitBias([rec(0), rec(2)], 'string')) < 1);
});
test('対策は、実際に減るものだけを挙げる', () => {
  for (const t of suggestions(towers.geo, towers.len, DEFAULTS, { string: 0, overhang: 0 })) assert.ok(t.to < t.from);
  assert.deepEqual(suggestions(cube.geo, cube.len, DEFAULTS, { string: 0, overhang: 0 }), []);
});
test('同じ橋を何度も挙げない', () => assert.equal(spots(bridge.geo, bridge.len, at(bridge, { days: 0 })).filter((x) => x.kind === 'bridge').length, 1));
test('壊れたファイルは、理由つきで断る', () => {
  const buf = (t) => new TextEncoder().encode(t).buffer;
  for (const n of ['a.stl', 'a.gcode', 'a.3mf', 'a.txt']) assert.throws(() => load(n, buf('hello')), /[ぁ-ん]/);
});
test('面の向きが裏返った STL でも、同じ予想になる', () => {
  const b = readFileSync(new URL('../samples/overhang.stl', import.meta.url));
  const dv = new DataView(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  for (let o = 84; o < dv.byteLength; o += 50) for (let k = 0; k < 12; k += 4) { const v = dv.getFloat32(o + 24 + k, true); dv.setFloat32(o + 24 + k, dv.getFloat32(o + 36 + k, true), true); dv.setFloat32(o + 36 + k, v, true); }
  const tp = load('a.stl', dv.buffer), g = analyzeGeometry(tp);
  const d = evaluate(g, tp.x0.map((x, i) => Math.hypot(tp.x1[i] - x, tp.y1[i] - tp.y0[i])), DEFAULTS).droop, want = at(run('overhang.stl')).droop;
  assert.ok(Math.abs(d - want) < want * 0.05, `${d} ${want}`);
});
const gc = (body, name = 'Outer wall') => new TextEncoder().encode(`M83\n; CHANGE_LAYER\n; Z_HEIGHT: 0.2\n; LAYER_HEIGHT: 0.2\n; FEATURE: ${name}\nG1 X60 Y50 F3000\n${body}\n`).buffer;
test('半径で書かれた弧は、中心で書かれた弧と同じ長さになる', () => {
  const total = (t) => { const p = load('a.gcode', gc(t)); return p.x0.reduce((a, x, i) => a + Math.hypot(p.x1[i] - x, p.y1[i] - p.y0[i]), 0); };
  for (const [r, ij] of [['G3 X50 Y60 R10 E1', 'G3 X50 Y60 I-10 J0 E1'], ['G2 X50 Y60 R-10 E1', 'G2 X50 Y60 I-10 J0 E1'], ['G2 X50 Y60 R10 E1', 'G2 X50 Y60 I0 J10 E1']]) assert.ok(Math.abs(total(r) - total(ij)) < 0.05, `${r}: ${total(r)} ${total(ij)}`);
});
test('ほかのスライサー：PrusaSlicer は読み、読めないものは断る', () => {
  assert.equal(load('a.gcode', gc('G1 X70 E1', 'External perimeter')).feat[0], 0);
  assert.throws(() => load('a.gcode', gc('G1 X70 E1', 'Mystery')), /外側の壁/);
  assert.throws(() => load('a.gcode', new TextEncoder().encode(';LAYER:0\n;TYPE:WALL-OUTER\nG1 X1 Y1 E1\n').buffer), /Cura/);
});
test('サポートを付けると、垂れが大きく減り、糸は増えない', () => {
  const a = at(run('overhang-support.gcode.3mf')), b = at(overhang);
  assert.ok(a.droop < b.droop / 5, `${a.droop} ${b.droop}`); assert.ok(a.strings < b.strings * 1.2, `${a.strings} ${b.strings}`);
});
test('花瓶モードでも、全部の層を読む', () => assert.ok(run('../test/fixtures/vase.gcode.3mf').tp.layers.length >= 100));
test('X・Y を書かない1周の円も、線として読む', () => {
  const p = load('a.gcode', gc('G2 I-10 J0 E5')), len = p.x0.reduce((a, x, i) => a + Math.hypot(p.x1[i] - x, p.y1[i] - p.y0[i]), 0);
  assert.ok(Math.abs(len - 20 * Math.PI) < 0.2, `${len}`);
});
test('ファイルの引き戻しは、素材の側が nil ならプリンターの側を使う', () => {
  const g = (t) => load('a.gcode', new TextEncoder().encode(new TextDecoder().decode(gc('G1 X70 E1')) + t).buffer).meta;
  assert.equal(g('; filament_retraction_length = nil\n; retraction_length = 0.8\n').retract, 0.8);
  assert.equal(g('; filament_retraction_length = 0.4\n; retraction_length = 0.8\n').retract, 0.4);
  assert.equal(g('; filament_type = PLA;PETG\n').filament, 'PLA');
});
test('壊れた条件や記録が混ざっても、予想は数字のまま', () => {
  assert.deepEqual(clean({ humidity: 'x', days: NaN, temp: 999, retract: null }), { ...DEFAULTS, temp: 280 });
  assert.deepEqual(clean(null), DEFAULTS);
  const bad = (hist) => ({ name: 'a', string: { result: 2, hist } }), good = bad({ '-5': 100 });
  for (const h of [{ '-5': null }, { '-5': NaN }, { '-5': '100' }, { x: 1 }, { '-5': -1 }, null]) assert.equal(validRecord(bad(h)), false, JSON.stringify(h));
  assert.ok(validRecord(good));
  assert.equal(fitBias([good, bad({ '-5': NaN })], 'string'), fitBias([good], 'string'));
});
test('STL は、上と下の面をふさいで見せる（中の層はふさがない）', () => {
  const b = readFileSync(new URL('../samples/cube.stl', import.meta.url)), p = load('a.stl', b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const area = (l) => { let a = 0; for (let i = l.start; i < l.end; i++) if (p.feat[i] === 5) a += (p.x1[i] - p.x0[i]) * p.w[i]; return a; };
  const want = p.meta.size[0] * p.meta.size[1];
  for (const l of [p.layers[0], p.layers.at(-1)]) assert.ok(Math.abs(area(l) - want) < want * 0.05, `${area(l)} / ${want}`);
  assert.equal(area(p.layers[5]), 0);
});
test('大きすぎる・数字でない座標は、理由つきで断る', () => {
  assert.throws(() => analyzeGeometry(load('a.gcode', gc('G1 X90000 E1'))), /大きすぎ/);
  const b = readFileSync(new URL('../samples/cube.stl', import.meta.url)), c = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  new DataView(c).setFloat32(84 + 12, NaN, true);
  assert.throws(() => load('a.stl', c), /座標/);
});

// 箱を並べた形を層にする（内側の向きは反時計回り）
const boxes = (list, top) => Array.from({ length: Math.round(top / 0.2) }, (_, i) => {
  const z = (i + 1) * 0.2;
  return { z, solid: list.filter((b) => z > b[4] + 1e-6 && z <= b[5] + 1e-6).flatMap(([x0, y0, x1, y1]) => [x0, y0, x1, y0, x1, y0, x1, y1, x1, y1, x0, y1, x0, y1, x0, y0]) };
});
const kinds = (list, top) => findSupportNeeds(boxes(list, top)).map((o) => o.kind);
test('支えが要る所：浮いた箱・出っぱり・広い天井を見分け、短いものは挙げない', () => {
  assert.deepEqual(kinds([[0, 0, 10, 10, 0, 10]], 10), []);
  assert.deepEqual(kinds([[0, 0, 10, 10, 0, 10], [20, 0, 25, 5, 4, 8]], 10), ['island']);
  assert.deepEqual(kinds([[0, 0, 10, 10, 0, 10], [0, 0, 16, 10, 5, 10]], 10), ['ledge']);
  assert.deepEqual(kinds([[0, 0, 10, 10, 0, 10], [0, 0, 11.5, 10, 5, 10]], 10), []);
  assert.deepEqual(kinds([[0, 0, 5, 10, 0, 10], [25, 0, 30, 10, 0, 10], [0, 0, 30, 10, 10, 12]], 12), ['bridge']);
  assert.deepEqual(kinds([[0, 0, 5, 10, 0, 10], [11, 0, 16, 10, 0, 10], [0, 0, 16, 10, 10, 12]], 12), []);
});
test('支えが要る所：見本の門は天井を1か所、箱と塔は0か所', () => {
  assert.deepEqual(findSupportNeeds(run('bridge.stl').tp.layers).map((o) => o.kind), ['bridge']);
  for (const f of ['cube.stl', 'towers.stl']) assert.equal(findSupportNeeds(run(f).tp.layers).length, 0, f);
});
test('支えが要るかの結論：見本ごとに、必要・足りている・不要を見分ける', () => {
  const lv = (f) => { const { tp, geo } = run(f), l = supportNeeds(tp, geo); return [supportVerdict(l, tp.meta.supports).level, ...new Set(l.map((o) => o.kind))].join(); };
  assert.equal(lv('towers.gcode.3mf'), '0'); assert.equal(lv('cube.stl'), '0');
  assert.equal(lv('overhang.gcode.3mf'), '2,slope'); assert.equal(lv('overhang.stl'), '2,slope');
  assert.equal(lv('overhang-support.gcode.3mf'), '0');
  assert.equal(lv('bridge.gcode.3mf'), '2,bridge'); assert.equal(lv('bridge.stl'), '2,bridge');
});
test('支えが要るかの結論：大きさで、必要と、あったほうがよいを分ける', () => {
  const lv = (kind, size) => supportVerdict([{ kind, size }]).level;
  assert.equal(lv('island', 0), 2); assert.equal(lv('ledge', 3), 1); assert.equal(lv('ledge', 6), 2); assert.equal(lv('bridge', 12), 1); assert.equal(lv('bridge', 37), 2);
});
