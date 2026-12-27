// Bambu Studio / OrcaSlicer の G-code を読む。
import { Toolpath, F } from './toolpath.js';

const FEATURE = {
  'outer wall': F.OUTER, 'inner wall': F.INNER, 'overhang wall': F.OVERHANG,
  // PrusaSlicer の呼び方
  'external perimeter': F.OUTER, perimeter: F.INNER, 'overhang perimeter': F.OVERHANG,
  'solid infill': F.FILL, 'top solid infill': F.SURFACE, 'gap fill': F.FILL,
  'support material': F.SUPPORT, 'support material interface': F.SUPPORT,
  // Bambu Studio が壁の内側に足す詰め物。名前は壁でも、外からは見えない
  'floating vertical shell': F.FILL,
  bridge: F.BRIDGE, 'internal bridge': F.FILL,
  'sparse infill': F.FILL, 'internal solid infill': F.FILL, 'gap infill': F.FILL,
  'top surface': F.SURFACE, 'bottom surface': F.SURFACE, ironing: F.SURFACE,
  support: F.SUPPORT, 'support interface': F.SUPPORT, 'support transition': F.SUPPORT,
  brim: F.OTHER, skirt: F.OTHER, 'prime tower': F.OTHER,
};

const num = (s) => { const v = parseFloat(s); return Number.isFinite(v) ? v : undefined; };

export function parseGcode(text) {
  const tp = new Toolpath();
  const cfg = {};
  let x = 0, y = 0, e = 0, feed = 0;
  let relE = false, absXY = true;
  let feat = null, width = 0.42, pendingZ = null, started = false;
  let z = 0;
  let retracted = 0, maxRetract = 0, travel = null, travelSpeed = 0;

  const flushTravel = () => {
    if (travel && started) tp.travel(travel, maxRetract, travelSpeed);
    travel = null; maxRetract = Math.max(0, retracted); travelSpeed = 0;
  };

  const move = (nx, ny, de, pts) => {
    if (de > 0 && started && feat !== null) {
      flushTravel(); retracted = 0; maxRetract = 0;
      let px = x, py = y;
      for (let i = 0; i < pts.length; i += 2) {
        tp.add(px, py, pts[i], pts[i + 1], width, feat, feed / 60);
        px = pts[i]; py = pts[i + 1];
      }
    } else {
      if (de < 0) { retracted -= de; maxRetract = Math.max(maxRetract, retracted); }
      if (!travel) travel = [x, y];
      travel.push(...pts);
      travelSpeed = Math.max(travelSpeed, feed / 60);
    }
    x = nx; y = ny;
  };

  let pos = 0;
  while (pos < text.length) {
    let nl = text.indexOf('\n', pos);
    if (nl < 0) nl = text.length;
    const line = text.slice(pos, nl).trim();
    pos = nl + 1;
    if (!line) continue;

    if (line[0] === ';') {
      const c = line.slice(1).trim();
      let m;
      if (c === 'CHANGE_LAYER' || c === 'LAYER_CHANGE') { flushTravel(); pendingZ = { z: null, h: 0.2 }; } // 同じ種類の線が次の層へ続くと、FEATURE は書かれない（花瓶モードなど）
      else if ((m = /^(?:Z_HEIGHT|Z):\s*([\d.]+)/.exec(c)) && pendingZ) pendingZ.z = +m[1];
      else if ((m = /^(?:LAYER_HEIGHT|HEIGHT):\s*([\d.]+)/.exec(c)) && pendingZ) {
        pendingZ.h = +m[1];
        tp.beginLayer(pendingZ.z ?? z, pendingZ.h);
        started = true; pendingZ = null;
      } else if ((m = /^(?:FEATURE|TYPE):\s*(.+)$/.exec(c))) {
        const k = m[1].toLowerCase();
        feat = k === 'custom' ? null : FEATURE[k] ?? F.OTHER;
      } else if ((m = /^(?:LINE_WIDTH|WIDTH):\s*([\d.]+)/.exec(c))) width = +m[1];
      else if ((m = /^([a-z_0-9]+) = (.*)$/.exec(c))) cfg[m[1]] = m[2];
      continue;
    }

    const code = line.split(';')[0].trim();
    const sp = code.indexOf(' ');
    const cmd = sp < 0 ? code : code.slice(0, sp);
    if (cmd === 'M83') { relE = true; continue; }
    if (cmd === 'M82') { relE = false; continue; }
    if (cmd === 'G90') { absXY = true; continue; }
    if (cmd === 'G91') { absXY = false; continue; }
    if (cmd !== 'G0' && cmd !== 'G1' && cmd !== 'G2' && cmd !== 'G3' && cmd !== 'G92') continue;

    let X, Y, Z, E, R, I = 0, J = 0;
    const re = /([XYZEFIJR])\s*(-?\d*\.?\d+)/g;
    let m;
    while ((m = re.exec(code))) {
      const v = +m[2];
      switch (m[1]) {
        case 'X': X = v; break; case 'Y': Y = v; break; case 'Z': Z = v; break;
        case 'E': E = v; break; case 'I': I = v; break; case 'J': J = v; break; case 'R': R = v; break;
        case 'F': if (cmd !== 'G92') feed = v; break;
      }
    }
    if (cmd === 'G92') { if (E !== undefined) e = E; continue; }
    if (Z !== undefined) z = absXY ? Z : z + Z;
    let de = 0;
    if (E !== undefined) { de = relE ? E : E - e; e = relE ? e + E : E; }
    // X・Y のない弧は、元の場所へ戻る1周の円。樹脂を出すものだけを線として読む
    const circle = (cmd === 'G2' || cmd === 'G3') && de > 0 && (I || J);
    if (X === undefined && Y === undefined && !circle) {
      // その場での引き戻し・戻し（ノズルを上げる渦巻きの動きも、XY は元の場所に戻る）
      if (de < 0) { retracted -= de; maxRetract = Math.max(maxRetract, retracted); }
      else if (de > 0) retracted = Math.max(0, retracted - de);
      continue;
    }
    const nx = X === undefined ? x : absXY ? X : x + X;
    const ny = Y === undefined ? y : absXY ? Y : y + Y;
    const pts = [];
    if (cmd === 'G2' || cmd === 'G3') {
      if (R) { // 半径だけの弧は、中心を求めて I・J に直す
        const dx = nx - x, dy = ny - y, d = Math.hypot(dx, dy) || 1e-9;
        const h = Math.sqrt(Math.max(0, R * R - (d * d) / 4)) * ((cmd === 'G3') === R > 0 ? 1 : -1);
        I = dx / 2 - (dy / d) * h; J = dy / 2 + (dx / d) * h;
      }
      const cx = x + I, cy = y + J, r = Math.hypot(I, J);
      const a0 = Math.atan2(y - cy, x - cx);
      let da = Math.atan2(ny - cy, nx - cx) - a0;
      if (cmd === 'G2') { while (da >= -1e-9) da -= 2 * Math.PI; } else { while (da <= 1e-9) da += 2 * Math.PI; }
      const n = Math.max(1, Math.ceil(Math.abs(da) / Math.max(0.05, Math.acos(Math.max(0, 1 - 0.02 / Math.max(r, 0.03))) * 2)));
      for (let i = 1; i < n; i++) pts.push(cx + r * Math.cos(a0 + (da * i) / n), cy + r * Math.sin(a0 + (da * i) / n));
    }
    pts.push(nx, ny);
    move(nx, ny, de, pts);
  }
  tp.endLayer();

  const first = (k) => (cfg[k] === undefined ? undefined : cfg[k].split(/[,;]/)[0].replace(/"/g, '').trim());
  tp.meta = {
    source: 'gcode',
    printer: first('printer_model'),
    filament: first('filament_type'),
    filamentName: cfg.filament_settings_id?.split(';')[0].replace(/"/g, ''),
    nozzleTemp: num(first('nozzle_temperature')),
    layerHeight: num(first('layer_height')),
    fan: num(first('overhang_fan_speed')),
    retract: num(first('filament_retraction_length')) ?? num(first('retraction_length')), // 素材の側が nil なら、プリンターの側の値
    supports: first('enable_support') === '1',
  };
  tp.layers = tp.layers.filter((l) => l.end > l.start);
  if (!tp.layers.length && /^;\s*LAYER:\d/m.test(text)) throw new Error('Cura の形式には対応していません。Bambu Studio でスライスしてください。');
  if (!tp.layers.length) throw new Error('印刷の経路が見つかりませんでした。Bambu Studio でスライスしたファイルか確かめてください。');
  if (!tp.feat.some((f) => f === F.OUTER || f === F.OVERHANG)) throw new Error('外側の壁がどこか読み取れませんでした。Bambu Studio でスライスしたファイルを使ってください。');
  return tp;
}
