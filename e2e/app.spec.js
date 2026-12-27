import { test, expect } from '@playwright/test';
const ready = (page, n) => page.waitForSelector(`body[data-ready="${n}"]`);
const count = async (page, id) => +(await page.locator(`${id} p`).textContent()).match(/約(\d+)/)[1];
test('見本を開き、条件を変えると予想が変わる', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/web/'); await ready(page, 'towers.gcode.3mf');
  await page.screenshot({ path: 'tmp/01-towers-risk.png' });
  const wet = await count(page, '#cardString');
  await page.locator('[name=days]').fill('14');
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
  await page.goto('/web/'); await ready(page, 'towers.gcode.3mf');
  const a = await count(page, '#cardString');
  await page.check('[name=string][value="2"]'); await page.click('#record button');
  await expect.poll(() => count(page, '#cardString')).toBeGreaterThan(a);
  await page.reload(); await ready(page, 'towers.gcode.3mf');
  expect(await count(page, '#cardString')).toBeGreaterThan(a);
  await page.click('#records button'); expect(await count(page, '#cardString')).toBe(a);
});
test('狭い画面でも、押した場所が見える', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/web/'); await ready(page, 'towers.gcode.3mf');
  await page.locator('#spots button').first().click();
  await expect(page.locator('#view')).toBeInViewport({ ratio: 0.9 });
  await page.screenshot({ path: 'tmp/06-mobile.png' });
});
test('STL と、読めないファイル', async ({ page }) => {
  await page.goto('/web/'); await ready(page, 'towers.gcode.3mf');
  await page.setInputFiles('#file', 'samples/overhang.stl'); await ready(page, 'overhang.stl');
  await page.click('[data-axis=x]'); await ready(page, 'overhang.stl');
  await page.setInputFiles('#file', { name: 'a.stl', mimeType: 'x', buffer: Buffer.from('hello') });
  await expect(page.locator('#status')).toContainText('いま表示しているのは overhang.stl');
  await page.click('h1'); await expect(page.locator('#status')).toBeHidden();
  await expect(page.locator('#info')).toContainText('overhang.stl');
  await page.click('#upright'); await expect(page.locator('#upright')).toBeHidden();
});
