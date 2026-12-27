import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makePrinter, GANTRY_Y } from './printer.js';

const OK = [159, 176, 171], MID = [224, 161, 0], BAD = [209, 52, 43], INNER = [196, 203, 200], SUPPORT = [120, 150, 190];
export const colorOf = (p) => (p < 0.25 ? OK : p < 0.6 ? MID : BAD);
const lin = (c) => { const k = new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace); return [k.r, k.g, k.b]; };
const hash = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const IDX = [0, 4, 1, 1, 4, 5, 1, 5, 2, 2, 5, 6, 2, 6, 3, 3, 6, 7, 3, 7, 0, 0, 7, 4];

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#eef0ee');
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.5, 2000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener('change', () => this.draw());
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#8d9995', 2.2));
    const sun = new THREE.DirectionalLight('#ffffff', 1.8);
    sun.position.set(-60, -120, 160);
    this.scene.add(sun);
    const grid = new THREE.GridHelper(180, 18, '#aab4b1', '#d3d9d7'); // A1 mini の台（180mm 角）
    grid.rotation.x = Math.PI / 2; grid.position.set(90, 90, 0);
    this.bed = new THREE.Group(); // 台と一緒に前後へ動くもの
    this.group = new THREE.Group();
    this.bed.add(grid, this.group);
    this.scene.add(this.bed);
    this.printer = makePrinter();
    this.bed.add(this.printer.plate);
    this.scene.add(this.printer.body, this.printer.arm);
    this.showPrinter = false; this.printing = false; this.saved = null;
    // 印刷の様子を見せるときの、ノズルと、いま引いている途中の線
    this.nozzle = new THREE.Group();
    const part = (r0, r1, h, z, color) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, h, 24), new THREE.MeshLambertMaterial({ color })); o.rotation.x = Math.PI / 2; o.position.z = z + h / 2; this.nozzle.add(o); };
    part(0.35, 2.2, 3, 0, '#c99a3c'); part(3.4, 3.4, 1.6, 3, '#c99a3c'); part(4.6, 4.6, 6, 4.6, '#3a4441');
    this.tip = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: new THREE.Color().setRGB(...lin(OK)) }));
    this.nozzle.visible = this.tip.visible = false;
    this.nozzle.add(this.printer.head);
    this.bed.add(this.nozzle, this.tip);
    this.syncPrinter();
    this.inset = { top: 0, bottom: 0 };
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    // 上下に重なるものがあるときは、残りの高さを画面いっぱいとみなし、はみ出す分も描く
    const { top, bottom } = this.inset, free = Math.max(80, h - top - bottom);
    if (top + bottom) this.camera.setViewOffset(w, free, 0, -top, w, h);
    else { this.camera.clearViewOffset(); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
    this.draw();
  }
  setInset(top, bottom) { if (top !== this.inset.top || bottom !== this.inset.bottom) { this.inset = { top, bottom }; this.resize(); } }

  draw() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = 0; this.faceMarker(); this.renderer.render(this.scene, this.camera); });
  }

  // 選んだ場所の輪は、いつもこちらを向き、小さい画面でも半径14px より小さくしない
  faceMarker() {
    if (!this.marker?.visible) return;
    const free = Math.max(80, this.canvas.parentElement.clientHeight - this.inset.top - this.inset.bottom);
    const mm = (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.position.distanceTo(this.marker.position)) / free;
    this.marker.scale.setScalar(Math.max(1, (14 * mm) / 3)); this.marker.quaternion.copy(this.camera.quaternion);
  }

  setModel(m) {
    this.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    this.group.clear();
    this.m = m;
    const n = m.x0.length;
    this.pos = new Float32Array(n * 24);
    const nor = new Int8Array(n * 24), idx = new Uint32Array(n * 24);
    this.col = new Uint8Array(n * 24);
    this.segLayer = new Uint32Array(n);
    m.layers.forEach((l, li) => this.segLayer.fill(li, l.start, l.end));
    for (let i = 0; i < n; i++) {
      const dx = m.x1[i] - m.x0[i], dy = m.y1[i] - m.y0[i], len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const N = [[nx, ny, 0], [0, 0, 1], [-nx, -ny, 0], [0, 0, -1]];
      for (let v = 0; v < 8; v++) for (let k = 0; k < 3; k++) nor[i * 24 + v * 3 + k] = N[v % 4][k] * 127;
      for (let k = 0; k < 24; k++) idx[i * 24 + k] = i * 8 + IDX[k];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const [x0, y0, x1, y1] = m.bounds, top = m.layers.at(-1).z;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, top / 2), Math.hypot(x1 - x0, y1 - y0, top));
    this.mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    this.group.add(this.mesh);
    this.strings = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }));
    this.strings.frustumCulled = false;
    this.group.add(this.strings);
    this.marker = new THREE.Mesh(new THREE.TorusGeometry(3, 0.2, 8, 40), new THREE.MeshBasicMaterial({ color: '#1f2624', depthTest: false, transparent: true }));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(3, 0.45, 8, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true }));
    rim.renderOrder = 9; this.marker.renderOrder = 10; // 白い縁の上に黒い輪。模型の線にも紛れない
    this.marker.add(rim);
    this.marker.visible = false;
    this.group.add(this.marker);
  }

  // 危ない場所が見える側（四隅のどれか）から見せる
  home(e) {
    const [x0, y0, x1, y1] = this.m.bounds, top = this.m.layers.at(-1).z;
    const c = new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, top / 2);
    const r = Math.hypot(x1 - x0, y1 - y0, top) / 2;
    const fov = Math.min(35, 2 * Math.atan(Math.tan((35 * Math.PI) / 360) * this.camera.aspect) * (180 / Math.PI));
    const d = (r / Math.sin((fov * Math.PI) / 360)) * 1.1;
    this.controls.target.copy(c);
    let rx = 0, ry = 0;
    e.segP.forEach((p, i) => { if (p > 0.25) { rx += p * (this.m.x0[i] - c.x); ry += p * (this.m.y0[i] - c.y); } });
    this.camera.position.copy(c).add(new THREE.Vector3(rx > 0 ? 0.6 : -0.6, ry > 0 ? 0.8 : -0.8, 0.35).normalize().multiplyScalar(d));
    this.controls.update(); this.draw();
  }

  // e: evaluate() の結果、look: 仕上がりの予想の表示か
  paint(e, look) {
    const m = this.m, n = m.x0.length;
    for (let i = 0; i < n; i++) {
      const l = m.layers[this.segLayer[i]], f = m.feat[i], p = e.segP[i];
      const dx = m.x1[i] - m.x0[i], dy = m.y1[i] - m.y0[i], len = Math.hypot(dx, dy) || 1;
      const outer = f === 0 || f === 2, bold = !look && outer && p >= 0.25 ? 2 : 1; // 危ない線は太く描いて、遠くからも見えるようにする
      const hw = (m.w[i] / 2) * bold, nx = (-dy / len) * hw, ny = (dx / len) * hw;
      const drop = look ? p * l.h * Math.min(3, m.unsupported[i] || 1) : 0, o = i * 24;
      for (let s = 0; s < 2; s++) {
        const x = s ? m.x1[i] : m.x0[i], y = s ? m.y1[i] : m.y0[i], q = o + s * 12;
        const zm = l.z - l.h / 2 - drop * (1 + 0.6 * Math.sin(x * 0.9 + y * 1.3 + l.z * 5));
        this.pos.set([x + nx, y + ny, zm, x, y, zm + l.h * 0.55 * bold, x - nx, y - ny, zm, x, y, zm - l.h * 0.55 * bold], q);
      }
      const c = f === 6 ? SUPPORT : outer ? (look ? OK : colorOf(p)) : INNER;
      for (let v = 0; v < 8; v++) { this.col[o + v * 3] = c[0]; this.col[o + v * 3 + 1] = c[1]; this.col[o + v * 3 + 2] = c[2]; }
    }
    for (const k of ['position', 'color']) this.mesh.geometry.attributes[k].needsUpdate = true;

    const P = [], C = [], T = 8;
    this.stringEnd = [];
    m.gaps.forEach((g, i) => {
      const p = e.gapP[i], shown = look ? hash(i) < p : p >= 0.025;
      if (shown) {
        const c = look ? lin([110, 122, 118]) : lin(colorOf(p * 6));
        const sag = look ? Math.min(4, g.len * 0.12) * (0.4 + hash(i + 7)) : 0;
        const at = (t) => [g.x0 + (g.x1 - g.x0) * t, g.y0 + (g.y1 - g.y0) * t, Math.max(0.1, g.z - sag * 4 * t * (1 - t))];
        const k = look ? T : 1;
        for (let j = 0; j < k; j++) { P.push(...at(j / k), ...at((j + 1) / k)); C.push(...c, ...c); }
      }
      this.stringEnd.push(P.length / 3);
    });
    const sg = this.strings.geometry;
    sg.dispose();
    this.strings.geometry = new THREE.BufferGeometry();
    this.strings.geometry.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    this.strings.geometry.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    this.show(this.until ?? n);
  }

  // 何本目の線まで見せるか
  show(until) {
    this.until = until;
    this.mesh.geometry.setDrawRange(0, until * 24);
    let k = 0;
    while (k < this.m.gaps.length && this.m.gaps[k].at < until) k++;
    this.strings.geometry.setDrawRange(0, k ? this.stringEnd[k - 1] : 0);
    this.draw();
  }

  // プリンター本体は、印刷の様子を見せている間だけ出す。見る位置は、終わったら元に戻す
  syncPrinter() {
    const on = this.showPrinter && this.printing, { body, arm, head, plate } = this.printer;
    for (const o of [body, arm, head, plate]) o.visible = on;
    if (on === !!this.saved) return;
    const at = this.camera.position, to = this.controls.target;
    if (on) {
      this.saved = [at.clone(), to.clone()];
      const fit = Math.min(1, this.camera.aspect * 0.95);
      to.set(95, 90, 60);
      at.copy(to).add(new THREE.Vector3(-0.5, -0.85, 0.42).setLength(560 / fit));
    } else { at.copy(this.saved[0]); to.copy(this.saved[1]); this.saved = null; this.bed.position.y = 0; }
    this.controls.update(); this.draw();
  }
  setPrinter(v) { this.showPrinter = v; this.syncPrinter(); }

  // 台を動かして、ノズルを腕の下に合わせる。早送りでは揺れて見えないので、smooth 秒ぶんならして動かす
  moveBed(dt, smooth) {
    if (!this.saved) return;
    const want = GANTRY_Y - this.nozzle.position.y, b = this.bed.position;
    b.y += (want - b.y) * (smooth ? 1 - Math.exp(-dt / smooth) : 1);
    this.printer.arm.position.z = this.nozzle.position.z;
  }

  // 印刷の途中を見せる。i 本目の線を a（0〜1）まで引いた所。t があれば、i 本目を引き終えて次へ渡る途中（0〜1）
  head(i, a, t) {
    const m = this.m, l = m.layers[this.segLayer[i]], x0 = m.x0[i], y0 = m.y0[i], dx = m.x1[i] - x0, dy = m.y1[i] - y0;
    this.printing = this.nozzle.visible = true; this.tip.visible = t === undefined && a > 0;
    if (t === undefined) {
      this.nozzle.position.set(x0 + dx * a, y0 + dy * a, l.z);
      this.tip.position.set(x0 + (dx * a) / 2, y0 + (dy * a) / 2, l.z - l.h / 2);
      this.tip.scale.set(Math.max(1e-3, Math.hypot(dx, dy) * a), m.w[i], l.h);
      this.tip.rotation.z = Math.atan2(dy, dx);
      this.show(i);
    } else {
      const z = m.layers[this.segLayer[i + 1]].z;
      this.nozzle.position.set(m.x1[i] + (m.x0[i + 1] - m.x1[i]) * t, m.y1[i] + (m.y0[i + 1] - m.y1[i]) * t, l.z + (z - l.z) * t);
      this.show(i + 1);
    }
  }
  headOff() { this.printing = this.nozzle.visible = this.tip.visible = false; this.syncPrinter(); this.draw(); }

  focus(x, y, z) {
    const d = this.camera.position.clone().sub(this.controls.target).setLength(Math.max(90, this.mesh.geometry.boundingSphere.radius * 1.6) * (this.inset.bottom ? 0.65 : 1)); // 狭い画面では、もっと寄る
    this.controls.target.set(x, y, z);
    this.camera.position.copy(this.controls.target).add(d);
    this.marker.position.set(x, y, z);
    this.marker.visible = true;
    this.controls.update(); this.draw();
  }
}
