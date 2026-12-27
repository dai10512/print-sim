// A1 mini のおおまかな形（mm）。公式の図面ではなく、見た目の目安。
// 台は手前と奥（Y）、ノズルは左右（X）、腕は上下（Z）に動く。柱は正面から見て右にある。
import * as THREE from 'three';

export const GANTRY_Y = 90; // 腕の位置。ノズルはいつもこの上にあり、台のほうが前後に動く

// 中の印刷物が見えるように半透明にし、形は縁の線で見せる
function box(parent, [x0, x1], [y0, y1], [z0, z1], color, opacity) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  const o = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 }));
  o.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  o.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: '#5d6b67', transparent: true, opacity: 0.45, depthWrite: false })));
  parent.add(o);
}

export function makePrinter() {
  const body = new THREE.Group(), arm = new THREE.Group(), head = new THREE.Group(), plate = new THREE.Group();
  box(body, [15, 250], [-55, 235], [-75, -28], '#c9d0cd', 0.45); // 土台
  box(body, [206, 246], [102, 146], [-28, 285], '#c9d0cd', 0.35); // 柱
  box(body, [192, 248], [-52, -12], [-28, -4], '#3a4441', 0.6); // 画面
  box(body, [62, 74], [-50, 230], [-28, -20], '#8c9894', 0.6); // 台のレール
  box(body, [106, 118], [-50, 230], [-28, -20], '#8c9894', 0.6);
  box(arm, [-55, 206], [112, 130], [38, 60], '#aeb8b4', 0.4); // 腕。高さはノズルの先から測る
  box(arm, [200, 252], [96, 150], [26, 72], '#8c9894', 0.4);
  box(head, [-24, 24], [-26, 22], [11, 84], '#dfe4e2', 0.22); // ヘッド。真ん中がノズル
  box(plate, [-2, 182], [-2, 182], [-5, -0.4], '#59645f', 1); // 台。印刷物と一緒に動く。濃くして、印刷物を目立たせる
  return { body, arm, head, plate };
}
