// ファイルの種類を見分けて、印刷の経路にする
import { unzipSync, strFromU8 } from 'fflate';
import { parseGcode } from './gcode.js';
import { parseStl, rotateTriangles, sliceTriangles } from './stl.js';

export function load(name, buffer, { rotate = '' } = {}) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.3mf')) {
    let files;
    try { files = unzipSync(new Uint8Array(buffer), { filter: (f) => /^Metadata\/plate_\d+\.gcode$/.test(f.name) }); } catch { throw new Error('3MF を開けませんでした。ファイルが壊れていないか確かめてください。'); }
    const plates = Object.keys(files).sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]));
    if (!plates.length) throw new Error('この 3MF には印刷の経路が入っていません。Bambu Studio でスライスしてから「プレートのスライス済みファイルを書き出し」で保存してください。');
    const tp = parseGcode(strFromU8(files[plates[0]]));
    tp.meta.plates = plates.length;
    return tp;
  }
  if (lower.endsWith('.gcode')) return parseGcode(new TextDecoder().decode(buffer));
  if (lower.endsWith('.stl')) {
    let t = parseStl(buffer);
    for (const a of rotate) t = rotateTriangles(t, a);
    return sliceTriangles(t);
  }
  throw new Error('読めるのは .gcode.3mf・.gcode・.stl です。');
}
