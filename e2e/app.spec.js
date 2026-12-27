import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
const ready = (page, n) => page.waitForSelector(`body[data-ready="${n}"]`);
const count = async (page, id) => +(await page.locator(`${id} p`).textContent()).match(/約(\d+)/)[1];
test('見本を開き、条件を変えると予想が変わる', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  await page.screenshot({ path: 'tmp/01-towers-risk.png' });
  const wet = await count(page, '#cardString');
  await page.locator('[name=days]').fill('14');
  await expect(page.locator('#recordEnv')).toContainText('14日');
  await expect(page.locator('#cardString .delta')).toHaveText(/^\d+ → \d+本に増えました$/);
  await page.screenshot({ path: 'tmp/09-inputs.png' });
  await expect.poll(() => count(page, '#cardString')).toBeGreaterThan(wet);
  await page.click('[data-mode=look]'); await page.screenshot({ path: 'tmp/02-towers-look.png' });
  await page.click('[data-mode=risk]'); await page.locator('#tips button').first().click();
  await expect.poll(() => count(page, '#cardString')).toBeLessThan(wet);
  const wetter = await page.locator('[name=days]').inputValue();
  await page.click('#undo'); await expect(page.locator('[name=days]')).toHaveValue('14'); await page.locator('[name=days]').fill(wetter);
  await page.selectOption('#sample', 'overhang.gcode.3mf'); await ready(page, 'overhang.gcode.3mf');
  await page.screenshot({ path: 'tmp/03-overhang.png' });
  await page.locator('#spots button').first().click(); await page.screenshot({ path: 'tmp/04-spot.png' });
  const bare = await count(page, '#cardDroop');
  await page.selectOption('#sample', 'overhang-support.gcode.3mf'); await ready(page, 'overhang-support.gcode.3mf');
  expect(await count(page, '#cardDroop')).toBeLessThan(bare / 5);
  await expect(page.locator('#spots button')).not.toHaveCount(0); // 「少し出る」なら、場所も挙げる
  await page.screenshot({ path: 'tmp/07-support.png' });
  await page.selectOption('#sample', 'bridge.gcode.3mf'); await ready(page, 'bridge.gcode.3mf');
  await page.click('[data-mode=look]'); await page.screenshot({ path: 'tmp/05-bridge-look.png' });
  expect(errors).toEqual([]);
});
test('記録すると補正され、開き直しても残る', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  const a = await count(page, '#cardString');
  await page.click('#recordBox summary');
  await page.check('[name=string][value="2"]'); await page.click('#record button');
  await expect.poll(() => count(page, '#cardString')).toBeGreaterThan(a);
  await page.reload(); await ready(page, 'towers.gcode.3mf');
  expect(await count(page, '#cardString')).toBeGreaterThan(a);
  await page.click('#recordBox summary'); await page.click('#records button'); expect(await count(page, '#cardString')).toBe(a);
});
test('狭い画面でも、押した場所が見える', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  await page.locator('#spots button').first().click();
  await expect(page.locator('#view')).toBeInViewport({ ratio: 0.9 });
  await page.screenshot({ path: 'tmp/06-mobile.png' });
});
test('STL と、読めないファイル', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  await page.setInputFiles('#file', 'samples/overhang.stl'); await ready(page, 'overhang.stl');
  await page.click('[data-axis=x]'); await ready(page, 'overhang.stl');
  await page.setInputFiles('#file', { name: 'a.stl', mimeType: 'x', buffer: Buffer.from('hello') });
  await expect(page.locator('#status')).toContainText('いま表示しているのは overhang.stl');
  await page.click('h1'); await expect(page.locator('#status')).toBeHidden();
  await expect(page.locator('#info')).toContainText('overhang.stl');
  await page.click('#upright'); await expect(page.locator('#upright')).toBeHidden();
});
test.describe('はじめて開いたとき', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  // 吹き出しが画面の中にあり、説明している所を隠していないこと
  const walk = async (page, tag) => {
    for (let k = 1; k <= 9; k++) {
      await expect(page.locator('#tourCount')).toHaveText(`${k} / 9`);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `tmp/tour-${tag}-${k}.png` });
      const r = await page.locator('#ring').boundingBox(), b = await page.locator('#bubble').boundingBox(), v = page.viewportSize();
      expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= v.width && b.y + b.height <= v.height, `${tag} ${k} 画面の中`).toBe(true);
      expect(r.height > 20 && (b.x >= r.x + r.width || b.x + b.width <= r.x || b.y >= r.y + r.height || b.y + b.height <= r.y), `${tag} ${k} 重ならない ${JSON.stringify([r, b])}`).toBe(true);
      await page.click('#tourNext');
    }
    await expect(page.locator('#tour')).toBeHidden();
  };
  test('吹き出しの案内が一度だけ出て、あとからも見られる', async ({ page }) => {
    await page.goto('/'); await ready(page, 'towers.gcode.3mf');
    await walk(page, 'wide');
    await page.reload(); await ready(page, 'towers.gcode.3mf'); await expect(page.locator('#tour')).toBeHidden();
    await page.click('#help'); await expect(page.locator('#guideTitle')).toBeInViewport({ ratio: 1 }); await page.screenshot({ path: 'tmp/08-guide.png' });
    await page.click('#again'); await expect(page.locator('#tour')).toBeVisible();
    await page.keyboard.press('Escape'); await expect(page.locator('#tour')).toBeHidden();
  });
  test('案内の途中で画面の大きさが変わっても、吹き出しが見える', async ({ page }) => {
    await page.goto('/'); await ready(page, 'towers.gcode.3mf');
    for (let k = 0; k < 5; k++) await page.click('#tourNext');
    for (const [width, height] of [[390, 844], [700, 500], [1440, 900]]) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(400);
      await expect(page.locator('#bubble')).toBeInViewport({ ratio: 0.99 });
    }
  });
  test('狭い画面でも案内が隠れない', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/'); await ready(page, 'towers.gcode.3mf');
    await walk(page, 'narrow');
  });
});
test('条件と予想が、小さめのパソコンの画面でも一度に見える', async ({ page }) => {
  for (const [w, h] of [[1440, 900], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/'); await ready(page, 'towers.gcode.3mf');
    for (const q of ['[name=temp]', '[name=fan]', '#cardDroop', '#cardString']) await expect(page.locator(q)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `tmp/10-${w}.png` });
  }
});
test('試した対策は、別のファイルにも次の起動にも持ち越さない', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  const days = page.locator('[name=days]');
  await page.locator('#tips button', { hasText: '乾かす' }).click();
  await expect(days).toHaveValue('0'); await expect(page.locator('#trying')).toContainText('乾かす');
  await page.selectOption('#sample', 'bridge.gcode.3mf'); await ready(page, 'bridge.gcode.3mf');
  await expect(days).toHaveValue('7'); await expect(page.locator('#trying')).toBeHidden();
});
test('続けて選んだら、あとから選んだほうが残る', async ({ page }) => {
  await page.route('**/samples/overhang.gcode.3mf', async (r) => { await new Promise((k) => setTimeout(k, 1500)); await r.continue(); });
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  await page.selectOption('#sample', 'overhang.gcode.3mf'); await page.selectOption('#sample', 'cube.stl'); await ready(page, 'cube.stl');
  await page.waitForTimeout(2500);
  await expect(page.locator('#info')).toContainText('cube.stl'); await expect(page.locator('#sample')).toHaveValue('cube.stl');
});
test('保存した条件が壊れていても、保存できなくても動く', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('print-sim-env', '{"humidity":"x","days":null}'); } catch {} Storage.prototype.setItem = () => { throw new Error('満杯'); }; });
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  expect(await count(page, '#cardString')).toBeGreaterThan(0);
  await page.locator('[name=days]').fill('14'); await expect(page.locator('#cardString .delta')).toContainText('増えました');
});
test('場所へ寄ったあと、全体に戻せる', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  await page.selectOption('#sample', 'overhang.gcode.3mf'); await ready(page, 'overhang.gcode.3mf');
  await page.locator('#spots button').first().click(); await page.click('#whole');
  await expect(page.locator('#layerText')).toContainText('80 / 80'); await expect(page.locator('#whole')).toBeHidden();
});
test('印刷してみると、下から順にできていき、止めて続きから見られる', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  const at = async () => +(await page.locator('#layerText').textContent()).split(' ')[0];
  await page.selectOption('#speed', 'fast'); await page.click('#play');
  await expect(page.locator('[data-mode=look]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => { const k = await at(); return k > 20 && k < 155; }, { timeout: 11000, intervals: [250] }).toBe(true); // 押した直後は、まだ全体の155層が出ている。土台が長く、20層まで4秒ほどかかる
  await page.click('#play'); await expect(page.locator('#play')).toHaveText('続きから');
  const k = await at(); await page.waitForTimeout(300); expect(await at()).toBe(k);
  await page.screenshot({ path: 'tmp/11-print.png' });
  await page.click('#play'); await expect(page.locator('#layerText')).toContainText('155 / 155', { timeout: 40000 });
  await expect(page.locator('#play')).toHaveText('印刷の様子を再生'); await expect(page.locator('#whole')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 }); await page.locator('#layer').fill('60'); await page.click('#play'); await page.waitForTimeout(500);
  for (const q of ['#play', '#speed', '#body', '#layerText', '#whole']) await expect(page.locator(q)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: 'tmp/12-print-narrow.png' });
});
test('糸が多いときは、一番効く対策を出す', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  await expect(page.locator('#cardDroop')).toContainText('垂れは目立たなそう');
  await page.locator('[name=days]').fill('30'); await expect(page.locator('#cardString')).toContainText('一番効くのは「フィラメントを乾かす」');
  await page.locator('[name=days]').fill('0'); await page.locator('[name=temp]').fill('260'); await page.locator('[name=retract]').fill('0.4');
  await expect(page.locator('#cardString')).toContainText('一番効くのは「引き戻しを'); await expect(page.locator('#cardString')).not.toContainText('乾かす');
});
test('STL でも、天面がふさがって見える', async ({ page }) => {
  await page.goto('/');
  for (const n of ['bridge', 'overhang']) {
    await page.setInputFiles('#file', `samples/${n}.stl`); await ready(page, `${n}.stl`);
    await page.screenshot({ path: `tmp/12-stl-${n}.png` });
  }
});
test('印刷の様子では、プリンター本体も動き、消せて、選んだことを覚えている', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  const pic = () => page.locator('#view').evaluate((c) => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(c.toDataURL())))));
  const before = await pic(), body = page.locator('#body');
  await page.locator('#layer').fill('100'); await page.selectOption('#speed', 'slow'); await page.click('#play'); await page.waitForTimeout(1500);
  await page.click('#play'); await page.screenshot({ path: 'tmp/13-printer-slow.png' });
  const on = await pic(); await body.click(); await expect(body).toHaveAttribute('aria-pressed', 'false');
  expect(await pic()).not.toBe(on); await page.screenshot({ path: 'tmp/13-printer-off.png' });
  await page.reload(); await ready(page, 'towers.gcode.3mf'); await expect(body).toHaveAttribute('aria-pressed', 'false');
  await body.click(); await page.selectOption('#speed', 'normal'); await page.locator('#layer').fill('60'); await page.click('#play'); await page.waitForTimeout(1500);
  await page.click('#play'); await page.screenshot({ path: 'tmp/13-printer-normal.png' });
  await page.locator('#layer').fill('155'); await page.click('[data-mode=risk]'); expect(await pic()).toBe(before); // 終わったら、見る位置も元に戻る
});

test('STL では、支えが要りそうな所を挙げ、押すとその層へ移る', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  await expect(page.locator('#support button')).toHaveCount(0);
  await page.setInputFiles('#file', 'samples/bridge.stl'); await ready(page, 'bridge.stl');
  await expect(page.locator('#support button')).toHaveCount(1);
  await expect(page.locator('#support')).toContainText('広い天井');
  const all = await page.locator('#layerText').textContent();
  await page.locator('#support button').click();
  await expect(page.locator('#layerText')).not.toHaveText(all);
  await page.locator('#spotsBox').scrollIntoViewIfNeeded(); await page.screenshot({ path: 'tmp/20-support.png' });
  await page.selectOption('#sample', 'cube.stl'); await ready(page, 'cube.stl');
  await expect(page.locator('#support button')).toHaveCount(0);
  await expect(page.locator('#need')).toContainText('支えが要りそうな所は見つかりません');
});

test('支えが要るかどうかを、3D の上で警告する', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  const need = page.locator('#need');
  await expect(need).toHaveAttribute('data-level', '0'); await expect(need.locator('#needGo')).toBeHidden(); await expect(need).toContainText('見本の結果');
  await page.selectOption('#sample', 'overhang.gcode.3mf'); await ready(page, 'overhang.gcode.3mf');
  await expect(need).toContainText('支えが必要そう');
  await page.selectOption('#sample', 'overhang-support.gcode.3mf'); await ready(page, 'overhang-support.gcode.3mf');
  await expect(need).toContainText('足りていそう'); await page.screenshot({ path: 'tmp/21-need-support.png' });
  await page.setInputFiles('#file', 'samples/bridge.stl'); await ready(page, 'bridge.stl');
  await expect(need).toContainText('広い天井 1か所'); await expect(need).not.toContainText('見本の結果', { useInnerText: true });
  await page.screenshot({ path: 'tmp/22-need.png' });
  const all = await page.locator('#layerText').textContent();
  await need.locator('#needGo').click(); await expect(page.locator('#layerText')).not.toHaveText(all);
  await expect(page.locator('#needFix')).toContainText('広い天井（高さ 15.2mm'); await page.screenshot({ path: 'tmp/24-need-go.png' });
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(200); await page.click('#needGo'); await page.waitForTimeout(200); await page.screenshot({ path: 'tmp/23-need-narrow.png' });
  const top = await page.locator('#player').boundingBox(), bar = await need.boundingBox(); expect(top.y - bar.y - bar.height, '模型を置く高さ').toBeGreaterThan(110);
  await page.locator('#layer').press('ArrowLeft'); await expect(page.locator('#needFix')).not.toContainText('広い天井');
  for (const [width, height] of [[844, 390], [390, 664], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => { const a = await need.boundingBox(), b = await page.locator('#player').boundingBox(); return b.y - a.y - a.height; }, { message: `${width}×${height} で警告と操作が重ならない` }).toBeGreaterThan(40);
    await page.screenshot({ path: `tmp/25-need-${width}x${height}.png` });
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await page.click('#needTurn'); await expect(page.locator('#rotate button').first()).toBeFocused(); await expect(page.locator('#rotate')).toBeInViewport({ ratio: 1 });
  const stage = await page.locator('#stage').boundingBox(), turn = await page.locator('#rotate').boundingBox(); expect(turn.y).toBeGreaterThanOrEqual(stage.y + stage.height);
});

test('キーボードだけで対策を試して戻せ、結果を読み上げる', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  await expect(page.locator('#legendLeft')).toHaveText(/約\d+本/);
  await page.locator('#tips button').first().press('Enter');
  await expect(page.locator('#undo')).toBeFocused(); await expect(page.locator('#trying')).toContainText(/糸引き 約\d+本 → 約\d+本/); await expect(page.locator('#say')).toContainText(/糸引き：\d+ → \d+本に減りました/);
  await page.keyboard.press('Enter'); await expect(page.locator('#tips button').first()).toBeFocused();
  await page.locator('[name=days]').press('ArrowRight'); await expect(page.locator('#say')).toContainText('増えました');
});

test('PLA 以外のファイルは、支えの判定にも注意を添える。見本と同じ名前でも自分のファイルとして扱う', async ({ page }) => {
  await page.goto('/'); await ready(page, 'towers.gcode.3mf');
  const files = unzipSync(readFileSync('samples/towers.gcode.3mf'));
  const text = strFromU8(files[Object.keys(files).find((k) => k.endsWith('.gcode'))]).replace(/^; filament_type = .*$/m, '; filament_type = PETG');
  await page.setInputFiles('#file', { name: 'petg.gcode', mimeType: 'text/plain', buffer: Buffer.from(text) }); await ready(page, 'petg.gcode');
  await expect(page.locator('#needLimit')).toHaveText('注意：素材が PETG（予想は PLA 用）'); await expect(page.locator('#need')).toHaveAttribute('data-level', '1');
  await page.setInputFiles('#file', 'samples/towers.gcode.3mf'); await ready(page, 'towers.gcode.3mf');
  await expect(page.locator('#needLimit')).toBeEmpty(); await expect(page.locator('#sample')).toHaveValue(''); await expect(page.locator('#needSample')).toBeHidden();
});
