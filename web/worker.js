import { load } from '../src/load.js';
import { analyzeGeometry } from '../src/geometry.js';
import { findSupportNeeds } from '../src/support.js';

self.onmessage = ({ data: { id, name, buffer, options } }) => {
  try {
    self.postMessage({ id, progress: 0, step: '読み込んでいます' });
    const tp = load(name, buffer, options);
    const geo = analyzeGeometry(tp, (p) => self.postMessage({ id, progress: p, step: '1層ずつ調べています' }));
    const support = tp.meta.source === 'stl' ? findSupportNeeds(tp.layers) : null;
    const out = {
      x0: Float32Array.from(tp.x0), y0: Float32Array.from(tp.y0), x1: Float32Array.from(tp.x1), y1: Float32Array.from(tp.y1),
      w: Float32Array.from(tp.w), feat: Uint8Array.from(tp.feat),
      unsupported: geo.unsupported, span: geo.span,
    };
    self.postMessage({ id, result: { ...out, layers: tp.layers.map(({ z, h, start, end }) => ({ z, h, start, end })), gaps: geo.gaps, bounds: geo.bounds, support, meta: tp.meta } }, Object.values(out).map((a) => a.buffer));
  } catch (e) {
    self.postMessage({ id, error: e.message });
  }
};
