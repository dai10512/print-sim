// はじめて開いた人への案内。画面の一部を明るく残し、吹き出しで順に説明する
const STEPS = [
  ['.file', 'まず、ファイルを入れる', 'Bambu Studio でスライスして書き出した .gcode.3mf を選びます。いま出ているのは見本です。'],
  ['#inputs', '刷る条件を動かす', '温度・引き戻し・ファンはファイルから入ります。湿度と日数は自分で合わせます。動かすと、すぐ下の予想と3D の色が変わります。'],
  ['#legend', '色で危ない所を見る', '赤と黄色が、うまく刷れないかもしれない所です。3D はドラッグで回せます。'],
  ['#need', '支えが要るかを見る', '支え（サポート）なしで刷れそうかどうかを、ここに出します。「場所を見る」で、その場所へ寄ります。'],
  ['#cardDroop', '先に「張り出し」を見る', '「多く出る」なら、サポートを付けるか、置く向きを変えます。形が崩れやすいので、ここが一番大事です。'],
  ['#cardString', '次に「糸引き」を見る', '「少し出る」くらいなら、刷ったあとに手で取れば、たいてい済みます。'],
  ['#spotsBox', 'その場所へ寄る', 'ここを押すと、3D がその場所へ寄ります。'],
  ['#player', '印刷の様子を見る', '「印刷の様子を再生」を押すと、ノズルが実際の順番どおりに動いて、できていく様子を早送りで見られます。本体がじゃまなときは「本体を表示」で消せます。'],
  ['#recordBox', '刷ったら結果を残す', '予想はまだ目安です。実際の結果を記録すると、少しずつ合っていきます。'],
];
const $ = (s) => document.querySelector(s);
let at = 0;

function place() {
  if (!$('#tour').open) return;
  const t = $(STEPS[at][0]).getBoundingClientRect(), b = $('#bubble'), W = innerWidth, H = innerHeight, pad = 6, gap = 18;
  const r = { left: Math.max(2, t.left - pad), top: Math.max(2, t.top - pad), right: Math.min(W - 2, t.right + pad), bottom: Math.min(H - 2, t.bottom + pad) };
  Object.assign($('#ring').style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` });
  const w = b.offsetWidth, h = b.offsetHeight, mid = (a, z, size, max) => Math.min(max - size - 8, Math.max(8, (a + z - size) / 2));
  const side = W - r.right > w + gap + 8 && r.left < W / 3 ? 'right' : r.left > w + gap + 8 && r.right > (W * 2) / 3 ? 'left' : H - r.bottom > h + gap + 8 ? 'below' : 'above';
  const x = side === 'right' ? r.right + gap : side === 'left' ? r.left - gap - w : mid(r.left, r.right, w, W);
  const y = side === 'below' ? r.bottom + gap : side === 'above' ? Math.max(8, r.top - gap - h) : mid(r.top, r.bottom, h, H);
  b.dataset.side = side;
  Object.assign(b.style, { left: `${x}px`, top: `${y}px` });
  // しっぽは、いつも明るい所の真ん中を指す
  const row = side === 'right' || side === 'left', c = row ? (r.top + r.bottom) / 2 - y : (r.left + r.right) / 2 - x;
  b.style.setProperty('--tail', `${Math.min((row ? h : w) - 20, Math.max(20, c))}px`);
}

// 畳んである所は、説明する間だけ開く
let opened = null;
function unfold(on) {
  if (!on) { if (opened) opened.open = false; opened = null; return; }
  const t = $(STEPS[at][0]);
  if (t.tagName === 'DETAILS' && !t.open) { t.open = true; opened = t; }
}

// 狭い画面では3D が上に固定されるので、説明する所を下端にそろえて隠れないようにする
function reveal() { $(STEPS[at][0]).scrollIntoView({ block: innerWidth <= 1000 ? 'end' : 'nearest' }); place(); }

function go(k) {
  unfold(false);
  at = k;
  const [, title, text] = STEPS[k];
  $('#bubble h2').textContent = title; $('#bubble p').textContent = text;
  $('#tourCount').textContent = `${k + 1} / ${STEPS.length}`;
  $('#tourBack').hidden = k === 0;
  $('#tourNext').textContent = k === STEPS.length - 1 ? '始める' : '次へ';
  unfold(true);
  reveal(); $('#tourNext').focus();
}

export function startTour() { if (!$('#tour').open) { $('#tour').showModal(); go(0); } }
export function initTour(onEnd) {
  const end = () => { onEnd(); $('#tour').close(); }; // close の知らせは少し遅れて届くので、先に覚える
  $('#tourNext').onclick = () => (at < STEPS.length - 1 ? go(at + 1) : end());
  $('#tourBack').onclick = () => go(at - 1);
  $('#tourSkip').onclick = end;
  $('#tour').onclose = () => { unfold(false); onEnd(); };
  addEventListener('resize', () => { if ($('#tour').open) reveal(); }); addEventListener('scroll', place, true);
}
