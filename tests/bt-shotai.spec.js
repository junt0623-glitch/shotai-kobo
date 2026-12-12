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

// ---------- このPCのフォント（Chrome の queryLocalFonts をテスト用の見本に置き換える） ----------
const STYLES_SERIF = ['ExtraLight', 'Light', 'Regular', 'Bold', 'Black'];
const STYLES_SANS = ['Thin', 'Light', 'Regular', 'Bold', 'Black'];
function serifFaces() { return STYLES_SERIF.map((st, i) => ({ family: 'Noto Serif JP', fullName: 'Noto Serif JP ' + st, postscriptName: 'NotoSerifJP-' + st, style: st, buffer: fs.readFileSync(FONTS[i]) })); }
function sansFaces() { return STYLES_SANS.map((st, i) => ({ family: 'Noto Sans JP', fullName: 'Noto Sans JP ' + st, postscriptName: 'NotoSansJP-' + st, style: st, buffer: fs.readFileSync(FONTS_GOTHIC[i]) })); }
// 同じ長さの文字列に置き換える（ASCIIとUTF-16BEの両方）
function patch(buf, pairs) {
  let b = Buffer.from(buf);
  for (const [a, c] of pairs) {
    if (a.length !== c.length) throw new Error('長さが違う');
    for (const enc of ['latin1', 'utf16be']) {
      const fa = enc === 'latin1' ? Buffer.from(a, 'latin1') : Buffer.from(a, 'utf16le').swap16();
      const fc = enc === 'latin1' ? Buffer.from(c, 'latin1') : Buffer.from(c, 'utf16le').swap16();
      let i = 0; while ((i = b.indexOf(fa, i)) >= 0) { fc.copy(b, i); i += fa.length; }
    }
  }
  return b;
}
const NOT_OFL = [['Open Font License', 'Private License!!'], ['sil.org/OFL', 'sil.org/XYZ'], ['openfontlicense', 'privatelicense!']];
// .ttc（複数の書体をまとめたファイル）をテストの中で組み立てる
function makeTTC(files) {
  const bufs = files.map(f => fs.readFileSync(f));
  let off = 12 + 4 * bufs.length; const offs = [];
  for (const b of bufs) { offs.push(off); off += (b.length + 3) & ~3; }
  const out = Buffer.alloc(off);
  out.write('ttcf', 0, 'latin1'); out.writeUInt32BE(0x00010000, 4); out.writeUInt32BE(bufs.length, 8);
  bufs.forEach((b, i) => {
    out.writeUInt32BE(offs[i], 12 + 4 * i); b.copy(out, offs[i]);
    const n = b.readUInt16BE(4);
    for (let t = 0; t < n; t++) { const p = offs[i] + 12 + t * 16 + 8; out.writeUInt32BE(out.readUInt32BE(p) + offs[i], p); }
  });
  return out;
}
async function fakeLocalFonts(page, list) {
  const bufs = list.map(x => x.buffer);
  await page.route('http://local-fonts.test/**', route => {
    const i = Number(route.request().url().split('/').pop());
    route.fulfill({ status: 200, body: bufs[i], headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/octet-stream' } });
  });
  const meta = list.map(({ family, fullName, postscriptName, style }) => ({ family, fullName, postscriptName, style }));
  await page.addInitScript(meta => {
    window.queryLocalFonts = async () => meta.map((m, i) => Object.assign({}, m, { blob: async () => (await fetch('http://local-fonts.test/' + i)).blob() }));
  }, meta);
}
function localRow(page, family) { return page.locator('#localTable tbody tr').filter({ has: page.locator('td:nth-child(2)', { hasText: new RegExp('^' + family + '$') }) }); }

test('bt13 PCのフォント一覧に Noto Serif JP・Noto Sans JP が「使えます」と出て、選ぶと5段階に割り当てられ書き出せる', async ({ page }) => {
  test.setTimeout(900000);
  await fakeLocalFonts(page, serifFaces().concat(sansFaces()));
  await page.goto(PAGE);
  await page.click('#localBtn');
  await expect(page.locator('#localMsg')).toContainText('2書体（10ファイル）', { timeout: 120000 });
  await expect(localRow(page, 'Noto Serif JP')).toContainText('使えます');
  await expect(localRow(page, 'Noto Sans JP')).toContainText('使えます');
  await localRow(page, 'Noto Serif JP').locator('button').click();
  await expect(page.locator('#slotTable .ok')).toHaveCount(5, { timeout: 120000 });
  expect(await page.locator('#slotTable tbody tr td:nth-child(3)').allInnerTexts()).toEqual(['200', '300', '400', '700', '900']);
  await expect(page.locator('#baseInfo')).toContainText('明朝');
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
    expect(t).toContain('6,879／6,879'); expect(t).toContain('95／95'); expect(t).toContain('114／114'); expect(t).toContain('OK');
  }
});

test('bt14 最初は使えるフォントだけ表示。外すとOFLでないフォントが「使えません」と出て選べず、ファイルで選んでも止まる', async ({ page }) => {
  const fake = patch(fs.readFileSync(FONTS[2]), NOT_OFL);
  await fakeLocalFonts(page, [{ family: 'Fake Mincho', fullName: 'Fake Mincho Regular', postscriptName: 'NotoSerifJP-Regular', style: 'Regular', buffer: fake }].concat(sansFaces()));
  await page.goto(PAGE);
  await page.click('#localBtn');
  await expect(page.locator('#localMsg')).toContainText('使えるのは 1書体', { timeout: 120000 });
  // 最初は使えるフォントだけ表示
  await expect(page.locator('#localTable tbody tr')).toHaveCount(1);
  await expect(localRow(page, 'Noto Sans JP')).toContainText('使えます');
  await expect(localRow(page, 'Fake Mincho')).toHaveCount(0);
  // 「使えるフォントだけ表示」を外すと、使えないものも理由つきで出る
  await page.uncheck('#localUsableOnly');
  await expect(page.locator('#localTable tbody tr')).toHaveCount(2);
  await expect(localRow(page, 'Fake Mincho')).toContainText('使えません');
  await expect(localRow(page, 'Fake Mincho').locator('button')).toBeDisabled();
  await page.setInputFiles('#srcFiles', { name: 'fake.otf', mimeType: 'font/otf', buffer: fake });
  await expect(page.locator('#srcMsg')).toContainText('SIL Open Font License と確かめられない');
  await expect(page.locator('#slotTable .ok')).toHaveCount(0);
});

test('bt15 PCのフォントを一覧にできないブラウザでは案内が出る', async ({ page }) => {
  await page.addInitScript(() => { delete Window.prototype.queryLocalFonts; delete window.queryLocalFonts; });
  await page.goto(PAGE);
  await expect(page.locator('#localMsg')).toContainText('このブラウザでは、PCのフォントを一覧にできません');
  await expect(page.locator('#localBtn')).toBeHidden();
});

test('bt16 その他の書体（太さ1つ）は標準だけ作られ、名前は「工房書体」、元の書体名は名前に使えない', async ({ page }) => {
  test.setTimeout(600000);
  const kiri = patch(fs.readFileSync(FONTS_GOTHIC[2]), [['Noto Sans JP', 'Kiri Kaku JP']]);
  await fakeLocalFonts(page, [{ family: 'Kiri Kaku JP', fullName: 'Kiri Kaku JP Regular', postscriptName: 'NotoSansJP-Regular', style: 'Regular', buffer: kiri }]);
  await page.goto(PAGE);
  await page.click('#localBtn');
  await expect(localRow(page, 'Kiri Kaku JP')).toContainText('使えます', { timeout: 120000 });
  await localRow(page, 'Kiri Kaku JP').locator('button').click();
  await expect(page.locator('#slotTable .ok')).toHaveCount(1, { timeout: 120000 });
  await expect(page.locator('#baseInfo')).toContainText('その他（Kiri Kaku JP');
  await expect(page.locator('#nameJa')).toHaveValue('工房書体');
  await expect(page.locator('#nameEn')).toHaveValue('Kobo Shotai');
  await page.click('nav button[data-tab=cmp]');
  await page.setInputFiles('#loadCases', CASES);
  await page.click('[data-ap="0"]');
  await page.click('nav button[data-tab=out]');
  expect(await page.locator('[data-ow]').evaluateAll(a => a.filter(x => !x.disabled).map(x => x.dataset.ow))).toEqual(['r']);
  await page.click('#buildBtn');
  await expect(page.locator('#progMsg')).toHaveText(/^完了/, { timeout: 580000 });
  const t = await page.locator('#resTable tbody tr').first().innerText();
  expect(t).toContain('6,879／6,879'); expect(t).toContain('OK');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#zipBtn')]);
  const buf = fs.readFileSync(await dl.path());
  expect(buf.toString('latin1')).toContain('KoboShotai-Regular.ttf');
  expect(buf.toString('utf8')).toContain('Kiri Kaku JP（SIL Open Font License 1.1）をもとにした改変版');
  await page.fill('#nameEn', 'Kiri Kaku');
  await expect(page.locator('#nameMsg')).toContainText('元書体の名前「Kiri Kaku」は使えません');
});

test('bt17 .ttc（複数の書体をまとめたファイル）から1つずつ取り出して割り当てる', async ({ page }) => {
  const ttc = makeTTC([FONTS_GOTHIC[2], FONTS_GOTHIC[3]]);
  await fakeLocalFonts(page, [
    { family: 'Noto Sans JP', fullName: 'Noto Sans JP Regular', postscriptName: 'NotoSansJP-Regular', style: 'Regular', buffer: ttc },
    { family: 'Noto Sans JP', fullName: 'Noto Sans JP Bold', postscriptName: 'NotoSansJP-Bold', style: 'Bold', buffer: ttc }
  ]);
  await page.goto(PAGE);
  await page.click('#localBtn');
  await expect(localRow(page, 'Noto Sans JP')).toContainText('使えます', { timeout: 120000 });
  await localRow(page, 'Noto Sans JP').locator('button').click();
  await expect(page.locator('#slotTable .ok')).toHaveCount(2, { timeout: 120000 });
  expect(await page.locator('#slotTable tbody tr td:nth-child(3)').allInnerTexts()).toEqual(['—', '—', '400', '700', '—']);
});

// ---------- Googleフォント（取り寄せ先 raw.githubusercontent.com を tests/fonts/gf/ のファイルに置き換える） ----------
const GF_DIR = path.join(FONT_DIR, 'gf');
async function fakeGoogleFonts(page) {
  await page.route('https://raw.githubusercontent.com/**', route => {
    const name = decodeURIComponent(route.request().url().split('/').pop());
    const f = [path.join(GF_DIR, name), path.join(FONT_DIR, name)].find(x => fs.existsSync(x));
    if (f) route.fulfill({ status: 200, body: fs.readFileSync(f), headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/octet-stream' } });
    else route.abort('internetdisconnected');
  });
}
function gfRow(page, name) { return page.locator('#gfTable tbody tr').filter({ has: page.locator('td:nth-child(2)', { hasText: new RegExp('^' + name + '$') }) }); }
// 太さの値（OS/2 usWeightClass）を書き換える
function setWeight(buf, wc) {
  const b = Buffer.from(buf); const n = b.readUInt16BE(4);
  for (let i = 0; i < n; i++) { const o = 12 + i * 16; if (b.toString('latin1', o, o + 4) === 'OS/2') b.writeUInt16BE(wc, b.readUInt32BE(o + 8) + 4); }
  return b;
}

test('bt18 インターネットの一覧に52書体が出て、Klee One を取り寄せると標準・太に割り当てられ書き出せる', async ({ page }) => {
  test.setTimeout(600000);
  await fakeGoogleFonts(page);
  await page.goto(PAGE);
  await expect(page.locator('#gfTable tbody tr')).toHaveCount(52);
  await expect(gfRow(page, 'Klee One')).toContainText('6,878／6,879');
  await gfRow(page, 'Klee One').locator('button').click();
  await expect(page.locator('#gfMsg')).toContainText('「Klee One」の 2 件を取り寄せて読み込みました', { timeout: 120000 });
  expect(await page.locator('#slotTable tbody tr td:nth-child(3)').allInnerTexts()).toEqual(['—', '—', '400', '600', '—']);
  await expect(page.locator('#baseInfo')).toContainText('その他（Klee One');
  await page.click('nav button[data-tab=cmp]');
  await page.setInputFiles('#loadCases', CASES);
  await page.click('[data-ap="0"]');
  await page.click('nav button[data-tab=out]');
  await page.click('#buildBtn');
  await expect(page.locator('#progMsg')).toHaveText(/^完了/, { timeout: 580000 });
  const rows = page.locator('#resTable tbody tr');
  await expect(rows).toHaveCount(2);
  for (let i = 0; i < 2; i++) { const t = await rows.nth(i).innerText(); expect(t).toContain('6,878／6,879'); expect(t).toContain('OK'); }
});

test('bt19 太さの割り当てで太さの順が崩れない', async ({ page }) => {
  const base = fs.readFileSync(FONTS_GOTHIC[2]);
  const famA = patch(base, [['Noto Sans JP', 'Kiri Kaku JP']]);
  await page.goto(PAGE);
  await page.setInputFiles('#srcFiles', [400, 500, 600, 700, 800].map(w => ({ name: 'A-' + w + '.otf', mimeType: 'font/otf', buffer: setWeight(famA, w) })));
  await expect(page.locator('#slotTable tbody tr td:nth-child(3)')).toHaveText(['—', '—', '400', '700', '800'], { timeout: 120000 });
  const famB = patch(base, [['Noto Sans JP', 'Nara Kaku JP']]);
  await page.setInputFiles('#srcFiles', [100, 300, 400, 500, 700, 800, 900].map(w => ({ name: 'B-' + w + '.otf', mimeType: 'font/otf', buffer: setWeight(famB, w) })));
  await expect(page.locator('#slotTable tbody tr td:nth-child(3)')).toHaveText(['100', '300', '400', '700', '900'], { timeout: 120000 });
});

test('bt20 足りない字の数が出て書き出せる。取り寄せに失敗すると案内が出る', async ({ page }) => {
  test.setTimeout(600000);
  await fakeGoogleFonts(page);
  await page.goto(PAGE);
  await page.setInputFiles('#srcFiles', path.join(GF_DIR, 'SawarabiMincho-Regular.ttf'));
  await expect(page.locator('#covInfo')).toContainText('3,649／6,879（足りない3,230字）', { timeout: 120000 });
  await page.click('nav button[data-tab=cmp]');
  await page.setInputFiles('#loadCases', CASES);
  await page.click('[data-ap="0"]');
  await page.click('nav button[data-tab=out]');
  await page.click('#buildBtn');
  await expect(page.locator('#progMsg')).toHaveText(/^完了/, { timeout: 580000 });
  await expect(page.locator('#resTable tbody tr').first()).toContainText('3,649／6,879');
  // 手元にない書体（BIZ UDPMincho）は取り寄せに失敗する
  await page.click('nav button[data-tab=src]');
  await gfRow(page, 'BIZ UDPMincho').locator('button').click();
  await expect(page.locator('#gfMsg')).toContainText('取り寄せられませんでした', { timeout: 60000 });
  await expect(page.locator('#gfMsg')).toContainText('https://github.com/google/fonts/tree/main/ofl/bizudpmincho');
});

test('bt21 インターネットの一覧のすべての行に「愛」の見本の画像が表示される', async ({ page }) => {
  await page.goto(PAGE);
  await expect(page.locator('#gfTable tbody tr')).toHaveCount(52);
  await expect(page.locator('#gfTable tbody tr img.thumb')).toHaveCount(52);
  const widths = await page.locator('#gfTable tbody tr img.thumb').evaluateAll(a => a.map(i => i.complete ? i.naturalWidth : 0));
  expect(widths.every(w => w === 96)).toBe(true);
});

test('bt22 インターネットの一覧の Noto Serif JP（7太さ）を取り寄せると、明朝として5段階に割り当てられる', async ({ page }) => {
  await fakeGoogleFonts(page);
  await page.goto(PAGE);
  await gfRow(page, 'Noto Serif JP').locator('button').click();
  await expect(page.locator('#gfMsg')).toContainText('「Noto Serif JP」の 7 件を取り寄せて読み込みました', { timeout: 180000 });
  await expect(page.locator('#baseInfo')).toContainText('明朝（源ノ明朝／Noto Serif JP）');
  await expect(page.locator('#slotTable tbody tr td:nth-child(3)')).toHaveText(['200', '300', '400', '700', '900']);
});

test('bt23 PCのフォントの一覧の各行に「愛」の見本が描かれる', async ({ page }) => {
  await fakeLocalFonts(page, serifFaces().concat(sansFaces()));
  await page.goto(PAGE);
  await page.click('#localBtn');
  await expect(page.locator('#localMsg')).toContainText('2書体（10ファイル）', { timeout: 120000 });
  await expect(page.locator('#localTable tbody tr img.thumb')).toHaveCount(2);
  const widths = await page.locator('#localTable tbody tr img.thumb').evaluateAll(a => a.map(i => i.complete ? i.naturalWidth : 0));
  expect(widths).toEqual([96, 96]);
});

// ---------- 押したボタンの反応（重い調整の見本を描いている最中でも、すぐ知らせが出る） ----------
async function setParam(page, key, v) {
  if (key === 'deco') await page.selectOption('#p_deco', v);
  else { await page.fill('#n_' + key, String(v)); await page.dispatchEvent('#n_' + key, 'change'); }
}

test('bt24 重い調整の見本を描いている最中に承認を押しても、0.5秒以内に「承認しました」と出る', async ({ page }) => {
  await loadSources(page);
  await page.click('nav button[data-tab=adj]');
  for (const [k, v] of [['round', 20], ['bleed', 3], ['kasure', 0.5], ['deco', 'inline']]) await setParam(page, k, v);
  await page.waitForTimeout(600); // 見本の描画が始まっている状態にする
  const t0 = Date.now();
  await page.click('#approveCurrent');
  await expect(page.locator('#statusBanner')).toContainText('承認しました', { timeout: 10000 });
  const dt = Date.now() - t0;
  console.log('bt24 承認を押してから知らせが出るまで ' + dt + 'ms');
  expect(dt).toBeLessThan(500);
});

test('bt25 名前を空にして「フォントを作る」を押すと、上の帯に理由が出る', async ({ page }) => {
  await page.goto(PAGE);
  await page.setInputFiles('#srcFiles', FONTS[2]);
  await expect(page.locator('#slotTable .ok')).toHaveCount(1, { timeout: 120000 });
  await page.click('nav button[data-tab=adj]');
  await page.click('#approveCurrent');
  await page.click('nav button[data-tab=out]');
  await page.fill('#nameJa', '');
  await page.click('#buildBtn');
  await expect(page.locator('#statusBanner')).toContainText('名前に問題があるため作れません');
  await expect(page.locator('#statusBanner')).toContainText('日本語の名前を入れてください');
});

test('bt26 書き出したあとに調整を変えて承認し直すと、2つ目が書き出され結果が入れ替わる', async ({ page }) => {
  test.setTimeout(600000);
  await page.goto(PAGE);
  await page.setInputFiles('#srcFiles', FONTS[2]);
  await expect(page.locator('#slotTable .ok')).toHaveCount(1, { timeout: 120000 });
  const buildOnce = async () => {
    await page.click('nav button[data-tab=adj]');
    await page.click('#approveCurrent');
    await page.click('nav button[data-tab=out]');
    await page.click('#buildBtn');
    await expect(page.locator('#progMsg')).toHaveText(/^完了/, { timeout: 280000 });
    await expect(page.locator('#statusBanner')).toContainText('フォントができました');
    return page.evaluate(() => Object.values(window.__kobo.state.results).map(r => r.r.ttf.length));
  };
  const first = await buildOnce();
  await page.click('nav button[data-tab=adj]');
  await setParam(page, 'round', 15);
  await expect(page.locator('#approveBanner')).toContainText('まだ承認された案はありません');
  const second = await buildOnce();
  expect(first.length).toBe(1); expect(second.length).toBe(1);
  expect(second[0]).not.toBe(first[0]);
  await expect(page.locator('#outApproval')).toContainText('角の丸み 15');
});

// ---------- いまの元書体の表示（どのタブでも見える） ----------
test('bt27 元書体の表示が、読み込み前は「まだ選んでいません」、読み込み後は書体名と段階になり、②③④のどのタブでも見える', async ({ page }) => {
  await page.goto(PAGE);
  for (const t of ['adj', 'cmp', 'out']) {
    await page.click('nav button[data-tab=' + t + ']');
    await expect(page.locator('#curSrc')).toBeVisible();
    await expect(page.locator('#curSrc')).toContainText('まだ選んでいません');
  }
  await page.click('nav button[data-tab=src]');
  await page.setInputFiles('#srcFiles', FONTS);
  await expect(page.locator('#slotTable .ok')).toHaveCount(5, { timeout: 120000 });
  for (const t of ['adj', 'cmp', 'out']) {
    await page.click('nav button[data-tab=' + t + ']');
    await expect(page.locator('#curSrc')).toBeVisible();
    await expect(page.locator('#curSrc')).toContainText('明朝（源ノ明朝／Noto Serif JP）');
    await expect(page.locator('#curSrc')).toContainText('段階：極細・細・標準・太・極太');
  }
});

test('bt28 インターネットの一覧から Klee One を取り寄せると、元書体の表示が「Klee One（その他）」と「標準・太」に変わる', async ({ page }) => {
  await fakeGoogleFonts(page);
  await page.goto(PAGE);
  await gfRow(page, 'Klee One').locator('button').click();
  await expect(page.locator('#gfMsg')).toContainText('「Klee One」の 2 件を取り寄せて読み込みました', { timeout: 120000 });
  await page.click('nav button[data-tab=out]');
  await expect(page.locator('#curSrc')).toContainText('Klee One（その他）');
  await expect(page.locator('#curSrc')).toContainText('段階：標準・太');
});
