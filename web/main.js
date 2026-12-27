import { Viewer } from './viewer.js';
import { evaluate, suggestions, DEFAULTS, LEVELS, stringLevel, droopLevel, histogram, gapLogit, overhangLogit, fitBias } from '../src/risk.js';
import { spots } from '../src/spots.js';
import { initTour, startTour } from './tour.js';

const $ = (s) => document.querySelector(s);
const viewer = new Viewer($('#view'));
const KEY = 'print-sim-records', ENV = 'print-sim-env', GUIDE = 'print-sim-guide';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const valid = (r) => r && typeof r === 'object' && typeof r.name === 'string' && ['string', 'overhang'].every((k) => !r[k] || ([0, 1, 2].includes(r[k].result) && r[k].hist && typeof r[k].hist === 'object'));

let records = read(KEY, []); if (!Array.isArray(records)) records = []; records = records.filter(valid);
let s = { ...DEFAULTS, ...read(ENV, {}) };
let model = null, segLen = null, result = null, look = false, bias = { string: 0, overhang: 0 };
let source = null, asked = null, undo = null, job = 0, worker = null;

const status = (t) => { $('#status').hidden = !t; $('#status').textContent = t ?? ''; };

function open(name, buffer, rotate = '') {
  stop();
  worker?.terminate();
  worker = new Worker('dist/worker.js', { type: 'module' });
  const id = ++job;
  asked = { name, buffer, rotate };
  worker.onerror = () => status('計算が途中で止まりました。ファイルが大きすぎるかもしれません。');
  worker.onmessage = ({ data }) => {
    if (data.id !== job) return;
    if (data.error) {
      status(source ? `${data.error} いま表示しているのは ${source.name} のままです。` : data.error);
      if (source) document.body.dataset.ready = source.name;
      return;
    }
    if (!data.result) { status(`${data.step}（${Math.round(data.progress * 100)}%）`); return; }
    model = data.result; source = asked; undo = null;
    $('#rotate').hidden = !name.toLowerCase().endsWith('.stl');
    $('#upright').hidden = !rotate;
    if (![...$('#sample').options].some((o) => o.value === name)) $('#sample').value = '';
    segLen = Float32Array.from(model.x0, (x, i) => Math.hypot(model.x1[i] - x, model.y1[i] - model.y0[i]));
    const m = model.meta;
    if (m.nozzleTemp) s.temp = m.nozzleTemp;
    if (m.fan !== undefined) s.fan = m.fan;
    syncInputs();
    const [x0, y0, x1, y1] = model.bounds;
    $('#info').textContent = `${name}：${(x1 - x0).toFixed(0)}×${(y1 - y0).toFixed(0)}×${model.layers.at(-1).z.toFixed(0)}mm・${model.layers.length}層${m.nozzleTemp ? `・ファイルの温度 ${m.nozzleTemp}℃` : ''}`;
    const w = [];
    if (m.source === 'stl') w.push('STL は外側の壁だけで調べるので、糸引きは実際より少なめに出ます。スライスしたファイルのほうが正確です。');
    if (m.filament && m.filament !== 'PLA') w.push(`このファイルの素材は ${m.filament} です。予想は PLA 用なので当てになりません。`);
    if (m.printer && !/A1 mini/i.test(m.printer)) w.push(`このファイルは ${m.printer} 用です。`);
    if (m.plates > 1) w.push(`${m.plates}枚のプレートのうち、1枚目だけを調べています。`);
    if (Math.max(x1 - x0, y1 - y0, model.layers.at(-1).z) > 180) w.push('A1 mini で刷れる大きさ（180mm 角）を超えています。');
    $('#warn').hidden = !w.length; $('#warn').textContent = w.join(' ');
    $('#layer').max = model.layers.length; $('#layer').value = model.layers.length;
    viewer.until = undefined;
    viewer.setModel(model);
    status();
    update(); viewer.home(result); showLayer();
    document.body.dataset.ready = name;
    if (!localStorage.getItem(GUIDE)) startTour();
  };
  delete document.body.dataset.ready;
  worker.postMessage({ id, name, buffer, options: { rotate } });
}

function syncInputs() {
  for (const el of document.querySelectorAll('#inputs input')) {
    el.value = s[el.name];
    el.parentElement.querySelector('output').textContent = `${s[el.name]}${el.dataset.unit}`;
  }
  $('#envText').textContent = `${s.temp}℃・湿度${s.humidity}%・${s.days ? `${s.days}日` : '乾かした直後'}`;
}

function item(title, note, onClick) {
  const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('small');
  b.type = 'button'; b.textContent = title; n.textContent = note; b.append(n); b.onclick = onClick; li.append(b);
  return li;
}
const plain = (t) => { const li = document.createElement('li'); li.textContent = t; return li; };

// 結果を見て、何をすればよいか
const ADVICE = {
  string: ['気にしなくて大丈夫そうです。', '刷ったあとに手で取れば、たいてい済みます。', '取る手間が増えそうです。先にフィラメントを乾かすのがおすすめです。'],
  droop: ['このまま刷れそうです。', '下側が少し荒れそうです。見える面なら、向きやサポートを見直します。', '形が崩れるかもしれません。サポートか、置く向きを見直してください。'],
};
function card(id, level, text, advice) {
  const c = $(id); c.dataset.level = level;
  c.querySelector('strong').textContent = LEVELS[level]; c.querySelector('p').textContent = text; c.querySelector('em').textContent = advice[level];
}

let queued = 0;
const later = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; update(); }); };

function update() {
  if (!model) return;
  bias = { string: fitBias(records, 'string'), overhang: fitBias(records, 'overhang') };
  result = evaluate(model, segLen, s, bias);
  card('#cardString', stringLevel(result.strings), `すき間を渡る移動 ${model.gaps.length}回のうち、糸が残るのは約${Math.round(result.strings)}本`, ADVICE.string);
  card('#cardDroop', droopLevel(result.droop), `垂れそうな壁は、のべ約${Math.round(result.droop)}mm`, ADVICE.droop);
  const tips = suggestions(model, segLen, s, bias);
  const unit = { strings: (v) => `糸 約${Math.round(v)}本`, droop: (v) => `垂れ 約${Math.round(v)}mm` };
  const needShape = droopLevel(result.droop) > 0, sup = model.meta.supports;
  $('#tips').replaceChildren(
    ...tips.map((t) => item(t.label, `${unit[t.kind](t.from)} → ${unit[t.kind](t.to)}。押すと条件に入れます`, () => { undo ??= { ...s }; Object.assign(s, t.patch); save(); syncInputs(); update(); })),
    ...(needShape ? [plain(sup ? '残りの張り出しは、向きを変えるか、サポートの範囲を広げると減ります。' : '張り出しは、向きを変えるかサポートを付けるのが一番効きます。')] : []),
    ...(!tips.length && !needShape ? [plain('このままで大丈夫そうです。')] : []),
  );
  $('#undo').hidden = !undo;
  const list = spots(model, segLen, result, { string: stringLevel(result.strings) > 0, droop: needShape });
  $('#spots').replaceChildren(...(list.length ? list.map((p) => item(p.title, p.note, () => { stop(); $('#layer').value = p.layer + 1; showLayer(); viewer.focus(p.x, p.y, p.z); $('#stage').scrollIntoView({ block: 'nearest' }); })) : [plain('目立つ場所はありません。')]));
  viewer.paint(result, look);
  renderRecords();
}

function showLayer() {
  const k = +$('#layer').value, l = model.layers[k - 1];
  $('#layerText').textContent = `${k} / ${model.layers.length}層（高さ ${l.z.toFixed(1)}mm）`;
  viewer.show(l.end);
}

let timer = 0;
function stop() { cancelAnimationFrame(timer); timer = 0; $('#play').textContent = '再生'; }
$('#play').onclick = () => {
  if (timer) return stop();
  if (!model) return;
  viewer.marker.visible = false;
  const n = model.layers.length, from = +$('#layer').value >= n ? 0 : +$('#layer').value, t0 = performance.now(), dur = 12000 * (1 - from / n);
  $('#play').textContent = '止める';
  const tick = (t) => {
    const a = Math.min(1, Math.max(0, (t - t0) / dur)), v = from + (n - from) * a, k = Math.min(n - 1, Math.floor(v)), l = model.layers[k];
    $('#layer').value = k + 1; showLayer();
    if (a < 1) { viewer.show(Math.floor(l.start + (l.end - l.start) * (v - k))); timer = requestAnimationFrame(tick); } else stop();
  };
  timer = requestAnimationFrame(tick);
};
$('#layer').oninput = () => { if (model) { stop(); showLayer(); } };

const save = () => localStorage.setItem(ENV, JSON.stringify({ humidity: s.humidity, days: s.days }));
for (const el of document.querySelectorAll('#inputs input')) el.oninput = () => { undo = null; s[el.name] = +el.value; save(); syncInputs(); later(); };
for (const b of document.querySelectorAll('#mode button')) b.onclick = () => {
  look = b.dataset.mode === 'look';
  document.querySelectorAll('#mode button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  $('#legendRisk').hidden = look; $('#legendLook').hidden = !look;
  if (model) viewer.paint(result, look);
};

async function openFile(f) {
  if (!f) return;
  open(f.name, await f.arrayBuffer());
}
$('#file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', (e) => { e.preventDefault(); $('#stage').classList.add('drop'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('#stage').classList.remove('drop'); });
addEventListener('drop', (e) => { e.preventDefault(); $('#stage').classList.remove('drop'); openFile(e.dataTransfer.files[0]); });
async function openSample(name) {
  const r = await fetch(`../samples/${name}`);
  if (!r.ok) return status('見本を読めませんでした。');
  open(name, await r.arrayBuffer());
}
$('#sample').onchange = (e) => openSample(e.target.value);
$('#undo').onclick = () => { s = undo; undo = null; save(); syncInputs(); update(); };
$('#upright').onclick = () => open(source.name, source.buffer);
addEventListener('pointerdown', () => { if (document.body.dataset.ready) status(); });
for (const b of document.querySelectorAll('#rotate [data-axis]')) b.onclick = () => open(source.name, source.buffer, source.rotate + b.dataset.axis);

$('#record').onsubmit = (e) => {
  e.preventDefault();
  const d = new FormData(e.target), r = { name: source?.name ?? '', at: new Date().toISOString(), s: { ...s } };
  if (!model) return;
  if (d.has('string')) r.string = { result: +d.get('string'), hist: histogram(model.gaps.map((g) => gapLogit(g, s))) };
  if (d.has('overhang')) {
    const L = [], W = [];
    model.unsupported.forEach((u, i) => { if (u >= 0.4) { L.push(overhangLogit(u, model.span[i], s)); W.push(segLen[i]); } });
    r.overhang = { result: +d.get('overhang'), hist: histogram(L, W) };
  }
  if (!r.string && !r.overhang) { $('#calib').textContent = '糸引きか張り出しの、どちらかを選んでください。'; return; }
  records.push(r); store(); e.target.reset(); update();
};
const store = () => localStorage.setItem(KEY, JSON.stringify(records));
const RES = ['なし', '少し', '多い'];
function renderRecords() {
  const word = (b) => (Math.abs(b) < 0.15 ? 'そのまま' : b > 0 ? '出やすい側に補正' : '出にくい側に補正');
  $('#calib').textContent = records.length ? `記録 ${records.length}件。糸引き：${word(bias.string)}、張り出し：${word(bias.overhang)}` : 'まだ記録がないので、一般的な傾向だけで予想しています。';
  $('#records').replaceChildren(...records.map((r, i) => {
    const li = document.createElement('li'), t = document.createElement('span'), b = document.createElement('button');
    t.textContent = `${r.name}：${[r.string && `糸 ${RES[r.string.result]}`, r.overhang && `垂れ ${RES[r.overhang.result]}`].filter(Boolean).join('・')}`;
    b.type = 'button'; b.textContent = '消す'; b.onclick = () => { records.splice(i, 1); store(); update(); };
    li.append(t, b); return li;
  }));
}
$('#export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(records, null, 1)], { type: 'application/json' }));
  a.download = 'print-sim-records.json'; a.click(); URL.revokeObjectURL(a.href);
};
$('#import').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  try {
    const j = JSON.parse(await f.text());
    if (!Array.isArray(j) || !j.every(valid)) throw 0;
    const seen = new Set(records.map((r) => r.at + r.name));
    records.push(...j.filter((r) => !seen.has(r.at + r.name))); store(); update();
  } catch { $('#calib').textContent = '記録のファイルとして読めませんでした。'; }
};

syncInputs();
openSample('towers.gcode.3mf');

// 使い方と見方。はじめて開いたときは、画面の案内（吹き出し）を自動で出す
initTour(() => localStorage.setItem(GUIDE, 'seen'));
$('#help').onclick = () => $('#guide').showModal();
$('#again').onclick = () => { $('#guide').close(); startTour(); };
$('#guide').onclick = (e) => { if (e.target === $('#guide')) { const r = e.target.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close(); } };
