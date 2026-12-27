import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from '../src/load.js';
import { analyzeGeometry } from '../src/geometry.js';
import { evaluate, DEFAULTS, histogram, gapLogit, fitBias, suggestions, stringLevel, droopLevel } from '../src/risk.js';
import { spots } from '../src/spots.js';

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
