// 書体工房のテスト（Playwright）。元書体は tests/fonts/ に置く（ワークフローがダウンロードする）
const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

const PAGE = 'file://' + path.resolve(__dirname, '..', 'index.html');
const FONT_DIR = path.resolve(__dirname, 'fonts');
const FONTS = ['ExtraLight', 'Light', 'Regular', 'Bold', 'Black'].map(w => path.join(FONT_DIR, 'NotoSerifJP-' + w + '.otf'));
const FONTS_GOTHIC = ['Thin', 'Light', 'Regular', 'Bold', 'Black'].map(w => path.join(FONT_DIR, 'NotoSansJP-' + w + '.otf'));
const CASES = path.resolve(__dirname, 'cases.json');

async function loadSources(page) {
  await page.goto(PAGE);
  await page.setInputFiles('#srcFiles', FONTS);
  await expect(page.locator('#slotTable .ok')).toHaveCount(5, { timeout: 120000 });
}

test('bt01 元書体5つが5段階に割り当てられる', async ({ page }) => {
  await loadSources(page);
  const vals = await page.locator('#slotTable tbody tr td:nth-child(3)').allInnerTexts();
  expect(vals).toEqual(['200', '300', '400', '700', '900']);
});

test('bt02 線の平均の太さが極細から極太へ順に大きくなる', async ({ page }) => {
  await loadSources(page);
  await page.click('nav button[data-tab=adj]');
  await expect(page.locator('#strokeTable tbody tr')).toHaveCount(5, { timeout: 120000 });
  const nums = (await page.locator('#strokeTable tbody tr td:nth-child(2)').allInnerTexts()).map(Number);
  for (let i = 1; i < nums.length; i++) expect(nums[i]).toBeGreaterThan(nums[i - 1]);
});

test('bt03 承認するまで「フォントを作る」は押せない', async ({ page }) => {
  await loadSources(page);
  await expect(page.locator('#buildBtn')).toBeDisabled();
  await page.click('nav button[data-tab=cmp]');
  await page.setInputFiles('#loadCases', CASES);
  await expect(page.locator('#cases .case')).toHaveCount(3);
  await page.click('[data-ap="0"]');
  await expect(page.locator('#buildBtn')).toBeEnabled();
  // 調整を変えると承認が外れる
  await page.click('nav button[data-tab=adj]');
  await page.fill('#n_width', '95'); await page.dispatchEvent('#n_width', 'change');
  await expect(page.locator('#buildBtn')).toBeDisabled();
});

test('bt04 5段階を書き出すと、収録6,879字・95字、読込テストOK、ZIPに5ファイル', async ({ page }) => {
  test.setTimeout(900000);
  await loadSources(page);
  await page.click('nav button[data-tab=cmp]');
  await page.setInputFiles('#loadCases', CASES);
  await page.click('[data-ap="0"]');
  await page.click('nav button[data-tab=out]');
  await page.click('#buildBtn');
  await expect(page.locator('#progMsg')).toHaveText(/^完了/, { timeout: 880000 });
  const rows = page.locator('#resTable tbody tr');
  await expect(rows).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    const t = await rows.nth(i).innerText();
    expect(t).toContain('6,879／6,879');
    expect(t).toContain('95／95');
    expect(t).toContain('114／114');
    expect(t).toContain('OK');
  }
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#zipBtn')]);
  const p = await dl.path();
  const buf = fs.readFileSync(p);
  const names = (buf.toString('latin1').match(/KoboMincho-[A-Za-z]+\.ttf/g) || []);
  expect(new Set(names).size).toBe(5);
});

test('bt05 調整（丸み・中抜き）をかけた標準を書き出せる', async ({ page }) => {
  test.setTimeout(600000);
  await loadSources(page);
  await page.click('nav button[data-tab=cmp]');
  await page.setInputFiles('#loadCases', CASES);
  await page.click('[data-ap="2"]');
  await page.click('nav button[data-tab=out]');
  for (const k of ['xl', 'l', 'b', 'h']) await page.uncheck(`[data-ow="${k}"]`);
  await page.click('#buildBtn');
  await expect(page.locator('#progMsg')).toHaveText(/^完了/, { timeout: 580000 });
  const t = await page.locator('#resTable tbody tr').first().innerText();
  expect(t).toContain('6,879／6,879');
  expect(t).toContain('OK');
});

test('bt06 名前に元書体名を入れると止まる', async ({ page }) => {
  await page.goto(PAGE);
  await page.click('nav button[data-tab=out]');
  await page.fill('#nameEn', 'Noto Kobo');
  await expect(page.locator('#nameMsg')).toContainText('noto');
});

test('bt07 縦画を+10にすると「川」の縦画が約+20、「三」の横画は変わらない', async ({ page }) => {
  await loadSources(page);
  await page.click('nav button[data-tab=adj]');
  await page.selectOption('#pvWeight', 'r');
  const row = page.locator('#strokeTable tbody tr').nth(2);
  await expect(page.locator('#strokeTable tbody tr')).toHaveCount(5, { timeout: 120000 });
  const before = (await row.locator('td.num').allInnerTexts()).map(Number);
  await page.fill('#n_vStroke', '10'); await page.dispatchEvent('#n_vStroke', 'change');
  await expect(async () => {
    const after = (await page.locator('#strokeTable tbody tr').nth(2).locator('td.num').allInnerTexts()).map(Number);
    expect(Math.abs(after[1] - before[1] - 20)).toBeLessThanOrEqual(3);
    expect(Math.abs(after[2] - before[2])).toBeLessThanOrEqual(2);
  }).toPass({ timeout: 60000 });
});

test('bt08 横画を+8にすると「三」の横画が約+16、「川」の縦画は変わらない', async ({ page }) => {
  await loadSources(page);
  await page.click('nav button[data-tab=adj]');
  await expect(page.locator('#strokeTable tbody tr')).toHaveCount(5, { timeout: 120000 });
  const before = (await page.locator('#strokeTable tbody tr').nth(2).locator('td.num').allInnerTexts()).map(Number);
  await page.fill('#n_hStroke', '8'); await page.dispatchEvent('#n_hStroke', 'change');
  await expect(async () => {
    const after = (await page.locator('#strokeTable tbody tr').nth(2).locator('td.num').allInnerTexts()).map(Number);
    expect(Math.abs(after[2] - before[2] - 16)).toBeLessThanOrEqual(3);
    expect(Math.abs(after[1] - before[1])).toBeLessThanOrEqual(2);
  }).toPass({ timeout: 60000 });
});

test('bt09 案の比較に参考画像と案が並ぶ', async ({ page }) => {
  await loadSources(page);
  await page.click('nav button[data-tab=cmp]');
  await page.setInputFiles('#loadRef', path.resolve(__dirname, 'ref-sample.png'));
  await page.setInputFiles('#loadCases', CASES);
  await expect(page.locator('#refImages img')).toHaveCount(1);
  await expect(page.locator('#refImages img')).toBeVisible();
  await expect(page.locator('#cases .case')).toHaveCount(3);
});

async function loadGothic(page) {
  await page.goto(PAGE);
  await page.setInputFiles('#srcFiles', FONTS_GOTHIC);
  await expect(page.locator('#slotTable .ok')).toHaveCount(5, { timeout: 120000 });
}

test('bt10 ゴシック5つが5段階に割り当てられ、名前が「工房ゴシック」になる', async ({ page }) => {
  await loadGothic(page);
  const vals = await page.locator('#slotTable tbody tr td:nth-child(3)').allInnerTexts();
  expect(vals).toEqual(['100', '300', '400', '700', '900']);
  await expect(page.locator('#baseInfo')).toContainText('ゴシック');
  await expect(page.locator('#nameJa')).toHaveValue('工房ゴシック');
  await expect(page.locator('#nameEn')).toHaveValue('Kobo Gothic');
});

test('bt11 ゴシック5段階を書き出すと、収録6,879字・95字、読込テストOK、ZIPに5ファイル、書体名と太さの値', async ({ page }) => {
  test.setTimeout(900000);
  await loadGothic(page);
  await page.click('nav button[data-tab=cmp]');
  await page.setInputFiles('#loadCases', CASES);
  await page.click('[data-ap="0"]');
  await page.click('nav button[data-tab=out]');
  await page.click('#buildBtn');
  await expect(page.locator('#progMsg')).toHaveText(/^完了/, { timeout: 880000 });
  const rows = page.locator('#resTable tbody tr');
  await expect(rows).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    const t = await rows.nth(i).innerText();
    expect(t).toContain('6,879／6,879');
    expect(t).toContain('95／95');
    expect(t).toContain('114／114');
    expect(t).toContain('OK');
  }
  // 書き出したファイルの名前表と太さの値
  const info = await page.evaluate(() => ['xl', 'l', 'r', 'b', 'h'].map(k => {
    const t = window.__kobo.state.results[k].r.ttf;
    const f = opentype.parse(t.buffer.slice(t.byteOffset, t.byteOffset + t.byteLength));
    return { ja: f.names.fontFamily.ja, en: f.names.fontFamily.en, wc: f.tables.os2.usWeightClass };
  }));
  expect(info.map(x => x.ja)).toEqual(['工房ゴシック 極細', '工房ゴシック 細', '工房ゴシック', '工房ゴシック 太', '工房ゴシック 極太']);
  expect(info.map(x => x.en)).toEqual(['Kobo Gothic Thin', 'Kobo Gothic Light', 'Kobo Gothic', 'Kobo Gothic Bold', 'Kobo Gothic Black']);
  expect(info.map(x => x.wc)).toEqual([250, 300, 400, 700, 900]);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#zipBtn')]);
  const buf = fs.readFileSync(await dl.path());
  const names = (buf.toString('latin1').match(/KoboGothic-[A-Za-z]+\.ttf/g) || []);
  expect(new Set(names).size).toBe(5);
});

test('bt12 明朝とゴシックを混ぜて選ぶと止まり、選び直すと種類が切り替わる', async ({ page }) => {
  await page.goto(PAGE);
  await page.setInputFiles('#srcFiles', [FONTS[2], FONTS_GOTHIC[2]]);
  await expect(page.locator('#srcMsg')).toContainText('混ざっています');
  await expect(page.locator('#slotTable .ok')).toHaveCount(0);
  // 明朝を読み込んだあとゴシックを読み込むと、ゴシックに切り替わる
  await page.setInputFiles('#srcFiles', FONTS);
  await expect(page.locator('#slotTable .ok')).toHaveCount(5, { timeout: 120000 });
  await expect(page.locator('#nameJa')).toHaveValue('工房明朝');
  await page.setInputFiles('#srcFiles', FONTS_GOTHIC);
  await expect(page.locator('#slotTable tbody tr td:nth-child(3)')).toHaveText(['100', '300', '400', '700', '900'], { timeout: 120000 });
  await expect(page.locator('#nameJa')).toHaveValue('工房ゴシック');
  await expect(page.locator('#srcMsg')).toContainText('ゴシックに切り替えました');
});
