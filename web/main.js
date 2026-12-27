import { Viewer } from './viewer.js';
import { evaluate, suggestions, clean, validRecord as valid, RANGE, LEVELS, stringLevel, droopLevel, histogram, gapLogit, overhangLogit, fitBias } from '../src/risk.js';
import { spots } from '../src/spots.js';
import { supportVerdict, NAMES } from '../src/support.js';
import { initTour, startTour } from './tour.js';

const $ = (s) => document.querySelector(s);
const viewer = new Viewer($('#view'));
const KEY = 'print-sim-records', ENV = 'print-sim-env', GUIDE = 'print-sim-guide', BODY = 'print-sim-body';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let kept = true; // 保存できないブラウザ（プライベート表示など）でも、操作は続けられるようにする
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { kept = false; } };
let guided = false; try { guided = !!localStorage.getItem(GUIDE); } catch { /* 読めなければ、案内を出す */ }

let records = read(KEY, []); if (!Array.isArray(records)) records = [];
const broken = records.length; records = records.filter(valid); const dropped = broken - records.length;
let s = clean(read(ENV, {}));
let model = null, segLen = null, result = null, look = false, bias = { string: 0, overhang: 0 };
let source = null, asked = null, undo = null, tried = [], job = 0, worker = null, want = 0;

const status = (t) => { $('#status').hidden = !t; $('#status').textContent = t ?? ''; };

// 読めなかったときは、いま表示しているものに選択を戻す
function back() { if (source) { document.body.dataset.ready = source.name; pickSample(); } }
function pickSample() { $('#sample').value = source.sample ? source.name : ''; }

function open(name, buffer, rotate = '', sample = false) {
  stop();
  worker?.terminate();
  worker = new Worker('dist/worker.js', { type: 'module' });
  const id = ++job; want++;
  asked = { name, buffer, rotate, sample };
  worker.onerror = () => status('計算が途中で止まりました。ファイルが大きすぎるかもしれません。');
  worker.onmessage = ({ data }) => {
    if (data.id !== job) return;
    if (data.error) {
      status(source ? `${data.error} いま表示しているのは ${source.name} のままです。` : data.error);
      back();
      return;
    }
    if (!data.result) { status(`${data.step}（${Math.round(data.progress * 100)}%）`); return; }
    stop();
    if (undo) { s = undo; undo = null; tried = []; } // 試していた対策は、別のファイルへ持ち越さない
    model = data.result; source = asked; before = null; way = null;
    $('#rotate').hidden = !name.toLowerCase().endsWith('.stl');
    $('#upright').hidden = !rotate;
    pickSample();
    segLen = Float32Array.from(model.x0, (x, i) => Math.hypot(model.x1[i] - x, model.y1[i] - model.y0[i]));
    const m = model.meta;
    s = clean({ ...s, temp: m.nozzleTemp || s.temp, fan: m.fan ?? s.fan, retract: m.retract ?? s.retract });
    syncInputs();
    const [x0, y0, x1, y1] = model.bounds;
    $('#info').textContent = `${name}：${(x1 - x0).toFixed(0)}×${(y1 - y0).toFixed(0)}×${model.layers.at(-1).z.toFixed(0)}mm・${model.layers.length}層${m.nozzleTemp ? `・ファイルの温度 ${m.nozzleTemp}℃` : ''}`;
    const w = [], limit = []; // limit: 予想が当てにならない理由。支えの判定にも添える
    if (m.source === 'stl') w.push('STL は外側の壁だけで調べるので、糸引きは実際より少なめに出ます。スライスしたファイルのほうが正確です。');
    if (m.filament && m.filament !== 'PLA') w.push(`このファイルの素材は ${m.filament} です。予想は PLA 用なので当てになりません。`), limit.push(`素材が ${m.filament}（予想は PLA 用）`);
    if (m.filament === 'PLA' && /silk|marble|wood|glow|sparkle|metal|-CF/i.test(m.filamentName ?? '')) w.push(`素材が ${m.filamentName} です。予想はふつうの PLA 用なので、ずれるかもしれません。`);
    if (m.printer && !/A1 mini/i.test(m.printer)) w.push(`このファイルは ${m.printer} 用です。`);
    if (m.plates > 1) w.push(`${m.plates}枚のプレートのうち、1枚目だけを調べています。`);
    if (Math.max(x1 - x0, y1 - y0, model.layers.at(-1).z) > 180) w.push('A1 mini で刷れる大きさ（180mm 角）を超えています。'), limit.push('A1 mini で刷れる大きさを超えています');
    model.limit = limit.join('・');
    $('#warn').hidden = !w.length; $('#warn').textContent = w.join(' ');
    $('#layer').max = model.layers.length; $('#layer').value = model.layers.length;
    viewer.until = undefined;
    viewer.setModel(model);
    status();
    renderSupport(); update(); viewer.home(result); showLayer();
    document.body.dataset.ready = name;
    if (!guided) startTour();
  };
  delete document.body.dataset.ready;
  worker.postMessage({ id, name, buffer, options: { rotate } });
}

function syncInputs() {
  for (const el of document.querySelectorAll('#inputs input')) {
    el.value = s[el.name];
    el.parentElement.querySelector('output').textContent = `${s[el.name]}${el.dataset.unit}`;
  }
  $('#recordEnv').textContent = `いまの条件（${envText(s)}）で刷った結果として残します。${undo ? '対策を試している途中です。刷ったときの条件に合わせてから記録してください。' : ''}`;
}
const envText = (e) => `湿度${e.humidity}%・${e.days ? `乾かしてから${e.days}日` : '乾かした直後'}・${e.temp}℃・引き戻し${e.retract}mm・ファン${e.fan}%`;

const setIcon = (el, name) => el.querySelector('use').setAttribute('href', `#i-${name}`);
function icon(name) { const i = $('#need svg').cloneNode(true); setIcon(i, name); return i; }
function item(title, note, onClick, kind) {
  const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('small');
  b.type = 'button'; b.textContent = title; n.textContent = note; b.append(n); if (kind) { b.classList.add('pic'); b.prepend(icon(kind)); } b.onclick = onClick; li.append(b);
  return li;
}
const plain = (t) => { const li = document.createElement('li'); li.textContent = t; return li; };

// 下に支えのない所。形だけで決まるので、条件を動かしても変わらない
const SUPPORT = {
  island: () => '下に何もなく、このままでは刷れません',
  ledge: (v) => `片側だけで支えて、約${v.toFixed(0)}mm 突き出ています`,
  wall: () => '外側の壁の下に、支えがほとんどありません',
  slope: (v) => `垂直から約60°を超える傾きが、高さ約${v.toFixed(0)}mm 続きます`,
  bridge: (v) => `支えのない幅が、最大で約${v.toFixed(0)}mm`,
};
const SHOWN = 4;
const height = (p, note) => `高さ ${p.z.toFixed(1)}mm。${note}`;
function renderSupport() {
  const list = model.support, more = list.length - SHOWN, v = supportVerdict(list, model.meta.supports), n = $('#need');
  $('#support').replaceChildren(...list.slice(0, SHOWN).map((p) => item(NAMES[p.kind], height(p, SUPPORT[p.kind](p.size)), () => goToSupport(p), p.kind)));
  $('#supportHead').hidden = !list.length;
  $('#supportHint').textContent = list.length ? `${more > 0 ? `支えが要りそうな所は、ほかに${more}か所あります。` : ''}部品を分けて平らな面を下にするか、向きを変えるか、サポートを付けます。` : '';
  // 支えが要るかどうかは、3D の上にもいつも出しておく
  n.hidden = false; n.dataset.level = v.level || (model.limit ? 1 : 0); setIcon(n, v.level || model.limit ? 'warn' : 'check');
  $('#needLimit').textContent = model.limit && `注意：${model.limit}`;
  n.querySelector('strong').textContent = v.title;
  n.querySelector('small').textContent = v.reason || (model.meta.source === 'stl' ? '' : '外側の壁だけを見た結果です');
  $('#needSample').hidden = !source.sample;
  $('#needGo').hidden = !list.length; $('#needGo').onclick = () => goToSupport(list[0]);
  $('#needTurn').hidden = !list.length || model.meta.source !== 'stl';
  needFix();
}
// 直し方を、警告のすぐ下に出す。場所を選んでいるときは、その場所の話も添える
function needFix(p) {
  const how = model.meta.source === 'stl' ? '直し方：置き方を変える・部品を分ける・サポートを付ける' : '直し方：スライサーで、向きを変えるか、サポートを付けてスライスし直す';
  const text = model.support.length ? `${p ? `${NAMES[p.kind]}（高さ ${p.z.toFixed(1)}mm）。` : ''}${how}` : '';
  if ($('#needFix').textContent !== text) $('#needFix').textContent = text; // 同じ文を何度も読み上げさせない
}
function goToSupport(p) { goTo(p); needFix(p); }
$('#needTurn').onclick = () => { $('#rotate').scrollIntoView({ block: 'nearest' }); $('#rotate button').focus({ preventScroll: true }); };
function goTo(p) { stop(); $('#layer').value = p.layer + 1; showLayer(); viewer.focus(p.x, p.y, p.z); $('#stage').scrollIntoView({ block: 'nearest' }); }

// 結果を見て、何をすればよいか
const ADVICE = {
  string: ['気にしなくて大丈夫そうです。', '刷ったあとに手で取れば、たいてい済みます。', '取る手間が増えそうです。'],
  droop: ['垂れは目立たなそうです。', '下側が少し荒れそうです。見える面なら、向きやサポートを見直します。', '形が崩れるかもしれません。サポートか、置く向きを見直してください。'],
};
function card(id, level, text, advice, delta) {
  const c = $(id); c.dataset.level = level;
  c.querySelector('strong').textContent = LEVELS[level]; c.querySelector('.delta').textContent = delta; c.querySelector('p').textContent = text; c.querySelector('em').textContent = advice[level];
}

// 動かす前の予想と比べて、何がどう変わったかを出す
let before = null, start = null; // start: 対策を試し始める前の予想
const now = () => ({ strings: Math.round(result.strings), droop: Math.round(result.droop), level: { strings: stringLevel(result.strings), droop: droopLevel(result.droop) } });
const mark = () => { if (result) before = now(); };
const change = (k, unit) => {
  if (!before) return '';
  const a = before[k], b = Math.round(result[k]);
  return a === b ? '' : `${a} → ${b}${unit}に${b > a ? '増えました' : '減りました'}`;
};

// 画面を見なくても、変わった結果が分かるように読み上げる
function say() {
  if (!result) return;
  const level = now().level;
  const of = (name, k, unit) => { const d = change(k, unit); return d || (before && before.level[k] !== level[k]) ? `${name}：${d && `${d}。`}${LEVELS[level[k]]}。` : ''; };
  $('#say').textContent = of('張り出しの垂れ', 'droop', 'mm') + of('糸引き', 'strings', '本') || '予想は変わりません。';
}

// つまみを動かす間は、数字を先に変え、3D の色は少し遅れて追いつかせる
let queued = 0, painting = 0, cost = 0;
const later = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; update(true); }); };
function paint() {
  clearTimeout(painting); painting = 0;
  const t = performance.now(); viewer.paint(result, look); cost = performance.now() - t;
}

function update(dragging = false) {
  if (!model) return;
  bias = { string: fitBias(records, 'string'), overhang: fitBias(records, 'overhang') };
  result = evaluate(model, segLen, s, bias);
  const tips = suggestions(model, segLen, s, bias), best = tips.find((t) => t.kind === 'strings');
  const forString = [...ADVICE.string]; if (best) forString[2] += `一番効くのは「${best.label}」です。`;
  const forDroop = [...ADVICE.droop]; if (supportVerdict(model.support).level < 2) forDroop[2] = '小さな段差の下側が荒れそうです。支えが要るほどの大きさではなさそうです。';
  if (model.meta.supports && !model.support.length) forDroop[1] = 'サポートはおおむね足りています。届いていない短い線の下側が、少し荒れそうです。';
  card('#cardString', stringLevel(result.strings), `すき間を渡る移動 ${model.gaps.length}回のうち、糸が残るのは約${Math.round(result.strings)}本`, forString, change('strings', '本'));
  card('#cardDroop', droopLevel(result.droop), `垂れそうな外側の壁は、のべ約${Math.round(result.droop)}mm`, forDroop, change('droop', 'mm'));
  $('#legendLeft').textContent = `残りそうな糸は 約${Math.round(result.strings)}本`;
  const unit = { strings: (v) => `糸 約${Math.round(v)}本`, droop: (v) => `垂れ 約${Math.round(v)}mm` };
  const needShape = droopLevel(result.droop) > 0, sup = model.meta.supports;
  const about = { strings: '糸引き', droop: '垂れ' };
  $('#tips').replaceChildren(
    ...(model.support.length ? [plain('支えが要りそうな所は、条件では直りません。部品の分け方・向き・サポートで直します。')] : []),
    ...tips.map((t) => item(model.support.length ? `${about[t.kind]}：${t.label}` : t.label, `${unit[t.kind](t.from)} → ${unit[t.kind](t.to)}。押すと条件に入れます`, (e) => { mark(); if (!undo) { undo = { ...s }; start = before; } tried.push(t.label); Object.assign(s, t.patch); syncInputs(); update(); say(); $('#undo').focus({ preventScroll: e.detail > 0 }); })),
    ...(stringLevel(result.strings) > 0 && model.meta.source === 'gcode' ? [plain('Bambu Studio の「Avoid crossing walls（壁をまたがない）」を入れると、すき間を渡る移動そのものが減ります。')] : []),
    ...(needShape ? [plain(sup ? '残りの張り出しは、向きを変えるか、サポートの範囲を広げると減ります。' : '張り出しは、向きを変えるかサポートを付けるのが一番効きます。')] : []),
    ...(!tips.length && !needShape && !model.support.length ? [plain('いまの条件で、変えたほうがよい所は見つかりません。')] : []),
  );
  $('#undo').hidden = $('#trying').hidden = !undo; if (undo) {
    const n = now(), diff = [['糸引き', 'strings', '本'], ['垂れ', 'droop', 'mm']].filter(([, k]) => start[k] !== n[k]).map(([t, k, u]) => `${t} 約${start[k]}${u} → 約${n[k]}${u}`);
    $('#trying').textContent = `試している対策：${tried.join('、')}${diff.length ? `（${diff.join('、')}）` : ''}`;
  }
  const list = spots(model, segLen, result, { string: stringLevel(result.strings) > 0, droop: needShape })
    .filter((p) => p.kind === 'string' || !model.support.some((q) => Math.abs(q.z - p.z) < 1 && Math.hypot(q.x - p.x, q.y - p.y) < 25))
    .sort((a, b) => (a.kind === 'string') - (b.kind === 'string'));
  $('#spots').replaceChildren(...(list.length ? list.map((p) => item(p.title, height(p, p.note), () => goTo(p), p.kind)) : [plain('目立つ場所はありません。')]));
  if (dragging) painting ||= setTimeout(paint, Math.max(60, cost * 2)); else { paint(); renderRecords(); }
}

function showLayer() {
  needFix(); viewer.marker.visible = false; // 選んだ場所の説明と印は、いっしょに消す
  const k = +$('#layer').value, l = model.layers[k - 1];
  $('#whole').hidden = k === model.layers.length;
  layerText(k - 1); viewer.show(l.end);
}
const layerText = (k) => { $('#layerText').textContent = `${k + 1} / ${model.layers.length}層（高さ ${model.layers[k].z.toFixed(1)}mm）`; };

// 印刷の様子を早送りで見せる。ノズルは、ファイルに書かれた順番どおりに動く
let timer = 0, done = null; // done: どこまで進んだか（mm）。止めている間も覚えておく
const HOP = 0.3; // 樹脂を出さない移動は、刷るときより速く見せる
let way = null; // way[i]: i 本目の線を引き始めるまでに動く長さ
function measure() {
  const m = model, n = m.x0.length;
  way = new Float64Array(n + 1);
  for (let i = 1; i < n; i++) way[i] = way[i - 1] + segLen[i - 1] + HOP * Math.hypot(m.x0[i] - m.x1[i - 1], m.y0[i] - m.y1[i - 1]);
  way[n] = way[n - 1] + segLen[n - 1];
}
const seconds = () => ({ slow: Math.max(60, model.layers.length * 1.5), normal: 40, fast: 12 })[$('#speed').value];
function pause() { cancelAnimationFrame(timer); timer = 0; $('#play').textContent = done === null ? '印刷の様子を再生' : '続きから'; }
function stop() { done = null; pause(); viewer.headOff(); }
function setLook(v) {
  look = v;
  document.querySelectorAll('#mode button').forEach((x) => x.setAttribute('aria-pressed', (x.dataset.mode === 'look') === v));
  $('#legendRisk').hidden = v; $('#legendLook').hidden = !v;
  if (model) paint();
}
function drawHead(dt = 0) {
  let i = 0, z = model.x0.length - 1;
  while (i < z) { const c = (i + z + 1) >> 1; if (way[c] <= done) i = c; else z = c - 1; }
  const over = done - way[i] - segLen[i];
  if (over <= 0 || i === model.x0.length - 1) viewer.head(i, Math.min(1, (done - way[i]) / segLen[i]));
  else viewer.head(i, 1, Math.min(1, over / (way[i + 1] - way[i] - segLen[i])));
  viewer.syncPrinter(); viewer.moveBed(dt, { slow: 0, normal: 0.6, fast: 1 }[$('#speed').value]);
  const k = viewer.segLayer[i];
  $('#layer').value = k + 1; layerText(k); $('#whole').hidden = false;
}
$('#play').onclick = () => {
  if (timer) return pause();
  if (!model) return;
  viewer.marker.visible = false; needFix();
  if (done === null) {
    const k = +$('#layer').value;
    if (!way) measure();
    done = k < model.layers.length ? way[model.layers[k].start] : 0;
    if (!look) setLook(true); // できあがりの想像図のほうで見せる
  }
  $('#play').textContent = '一時停止';
  let last = performance.now();
  const tick = (t) => {
    const total = way[model.x0.length];
    const dt = Math.min(100, Math.max(0, t - last)) / 1000;
    done += (dt / seconds()) * total; last = t;
    if (done >= total) { stop(); $('#layer').value = model.layers.length; return showLayer(); }
    drawHead(dt); timer = requestAnimationFrame(tick);
  };
  timer = requestAnimationFrame(tick);
};
function setBody(v) { $('#body').setAttribute('aria-pressed', v); viewer.setPrinter(v); if (done !== null) drawHead(); }
$('#body').onclick = () => { const v = !viewer.showPrinter; write(BODY, v); setBody(v); };
setBody(read(BODY, true) !== false);
$('#layer').oninput = () => { if (model) { stop(); showLayer(); } };

$('#whole').onclick = () => { stop(); viewer.marker.visible = false; $('#layer').value = model.layers.length; showLayer(); viewer.home(result); };

const save = () => write(ENV, JSON.stringify({ humidity: s.humidity, days: s.days }));
let held = false; // つまみを持っている間は、持つ前の予想と比べ続ける
for (const el of document.querySelectorAll('#inputs input')) {
  [el.min, el.max] = RANGE[el.name];
  el.oninput = () => { if (!held) { mark(); held = true; } undo = null; tried = []; s[el.name] = +el.value; save(); syncInputs(); later(); };
  el.onchange = () => { held = false; requestAnimationFrame(say); };
}
for (const b of document.querySelectorAll('#mode button')) b.onclick = () => setLook(b.dataset.mode === 'look');

// 読んでいる間に別のファイルが選ばれたら、古いほうは捨てる
async function openFile(f) {
  if (!f) return;
  const t = ++want;
  let b; try { b = await f.arrayBuffer(); } catch { if (t === want) { status('ファイルを読めませんでした。'); back(); } return; }
  if (t === want) open(f.name, b);
}
$('#file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', (e) => { e.preventDefault(); $('#stage').classList.add('drop'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('#stage').classList.remove('drop'); });
addEventListener('drop', (e) => { e.preventDefault(); $('#stage').classList.remove('drop'); openFile(e.dataTransfer.files[0]); });
async function openSample(name) {
  const t = ++want;
  let b = null;
  try { const r = await fetch(`samples/${name}`); if (r.ok) b = await r.arrayBuffer(); } catch { /* 下で知らせる */ }
  if (t !== want) return;
  if (b) open(name, b, '', true); else { status('見本を読めませんでした。'); back(); }
}
$('#sample').onchange = (e) => openSample(e.target.value);
$('#undo').onclick = (e) => { mark(); s = undo; undo = null; tried = []; syncInputs(); update(); say(); $('#tips button')?.focus({ preventScroll: e.detail > 0 }); };
$('#upright').onclick = () => open(source.name, source.buffer, '', source.sample);
addEventListener('pointerdown', () => { if (document.body.dataset.ready) status(); });
for (const b of document.querySelectorAll('#rotate [data-axis]')) b.onclick = () => open(source.name, source.buffer, source.rotate + b.dataset.axis, source.sample);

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
const store = () => write(KEY, JSON.stringify(records));
const RES = ['なし', '少し', '多い'];
function renderRecords() {
  const word = (b) => (Math.abs(b) < 0.15 ? 'そのまま' : b > 0 ? '出やすい側に補正' : '出にくい側に補正');
  const note = `${dropped ? `壊れていた記録 ${dropped}件は使っていません。` : ''}${kept ? '' : 'このブラウザには保存できません。残すには書き出してください。'}`;
  $('#calib').textContent = note + (records.length ? `記録 ${records.length}件。糸引き：${word(bias.string)}、張り出し：${word(bias.overhang)}` : 'まだ記録がないので、一般的な傾向だけで予想しています。');
  $('#records').replaceChildren(...records.map((r, i) => {
    const li = document.createElement('li'), t = document.createElement('span'), n = document.createElement('small'), b = document.createElement('button');
    t.textContent = `${r.name}：${[r.string && `糸 ${RES[r.string.result]}`, r.overhang && `垂れ ${RES[r.overhang.result]}`].filter(Boolean).join('・')}`;
    b.type = 'button'; b.textContent = '消す'; b.onclick = () => { records.splice(i, 1); store(); update(); };
    if (r.s && typeof r.s === 'object') { n.textContent = envText(clean(r.s)); t.append(n); }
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
  if (!f) return;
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
initTour(() => { guided = true; write(GUIDE, 'seen'); });
// 狭い画面では、上の帯と下の操作を除いた所に、模型を収める
const narrow = matchMedia('(max-width: 1000px)');
const inset = () => {
  const box = $('#stage').getBoundingClientRect();
  if (narrow.matches) viewer.setInset($('#need').getBoundingClientRect().bottom - box.top, box.bottom - $('#player').getBoundingClientRect().top); else viewer.setInset(0, 0);
};
const watch = new ResizeObserver(inset); for (const q of ['#stage', '#need', '#player']) watch.observe($(q));
$('#help').onclick = () => $('#guide').showModal();
$('#again').onclick = () => { $('#guide').close(); startTour(); };
$('#guide').onclick = (e) => { if (e.target === $('#guide')) { const r = e.target.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close(); } };
