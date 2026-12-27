// 試し刷り用の見本（STL）を作る。向きのそろった三角形だけで組む。
import { writeFileSync } from 'node:fs';

const tri = [];
const quad = (a, b, c, d) => tri.push([a, b, c], [a, c, d]);
// 断面（xy の多角形、左回り）を z0→z1 に押し出す
function prism(poly, z0, z1, top = poly) {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], c = top[(i + 1) % n], d = top[i];
    quad([...a, z0], [...b, z0], [...c, z1], [...d, z1]);
  }
  for (let i = 1; i < n - 1; i++) {
    tri.push([[...poly[0], z0], [...poly[i + 1], z0], [...poly[i], z0]]);
    tri.push([[...top[0], z1], [...top[i], z1], [...top[i + 1], z1]]);
  }
}
const box = (x, y, w, d) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
const circle = (x, y, r, n = 48) => Array.from({ length: n }, (_, i) => [x + r * Math.cos((2 * Math.PI * i) / n), y + r * Math.sin((2 * Math.PI * i) / n)]);

function save(name) {
  const b = Buffer.alloc(84 + tri.length * 50);
  b.writeUInt32LE(tri.length, 80);
  tri.forEach((t, i) => t.forEach((p, j) => p.forEach((v, k) => b.writeFloatLE(v, 84 + i * 50 + 12 + j * 12 + k * 4))));
  writeFileSync(new URL(`../samples/${name}.stl`, import.meta.url), b);
  tri.length = 0;
}

// 1. 糸引きの見本：2本の塔（すき間 25mm）
prism(box(0, 0, 45, 14), 0, 1);
prism(circle(8, 7, 5), 1, 31, circle(8, 7, 2.5));
prism(circle(37, 7, 5), 1, 31, circle(37, 7, 2.5));
save('towers');

// 2. 張り出しの見本：垂直から 30・45・60・75 度に倒れた板
[30, 45, 60, 75].forEach((deg, i) => {
  const h = 12, lean = h * Math.tan((deg * Math.PI) / 180);
  const y = i * 16;
  prism(box(-10, y, 14, 12), 0, 4);
  prism(box(-6, y, 10, 12), 4, 4 + h, box(-6 + lean, y, 10, 12));
});
save('overhang');

// 3. 橋の見本：すき間 10mm と 40mm の門
[10, 40].forEach((g, i) => {
  const y = i * 16;
  prism(box(0, y, 6, 10), 0, 15);
  prism(box(6 + g, y, 6, 10), 0, 15);
  prism(box(0, y, 12 + g, 10), 15, 18);
});
save('bridge');

// 4. 何も起きないはずの見本：ただの箱
prism(box(0, 0, 20, 20), 0, 20);
save('cube');
