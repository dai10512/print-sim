// 端末で結果を見る：node scripts/check.js <ファイル…>
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { load } from '../src/load.js';
import { analyzeGeometry } from '../src/geometry.js';
import { evaluate, DEFAULTS } from '../src/risk.js';
for (const f of process.argv.slice(2)) {
  try {
    const b = readFileSync(f), t0 = performance.now();
    const tp = load(basename(f), b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const t1 = performance.now(), g = analyzeGeometry(tp), t2 = performance.now();
    const len = tp.x0.map((x, i) => Math.hypot(tp.x1[i] - x, tp.y1[i] - tp.y0[i]));
    const r = (p) => { const e = evaluate(g, len, { ...DEFAULTS, ...p }); return `糸${e.strings.toFixed(1)} 垂${e.droop.toFixed(0)}mm`; };
    console.log(basename(f), `層${tp.layers.length} 線${tp.count} すき間${g.gaps.length}(引戻なし${g.gaps.filter((x) => !x.retract).length}) cell${g.cell.toFixed(2)} 読${(t1 - t0) | 0}ms 計${(t2 - t1) | 0}ms | 乾`, r({ days: 0 }), '| 60%3日', r({}), '| 60%14日', r({ days: 14 }));
  } catch (e) { console.log(basename(f), 'NG', e.message); }
}
