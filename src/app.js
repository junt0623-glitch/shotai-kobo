(function () {
  'use strict';
  const E = window.ShotaiEngine;
  let W = E.WEIGHTS;          // いまの元書体の種類（明朝・ゴシック）の5段階。setBase で切り替える
  const $ = (id) => document.getElementById(id);
  const charset = E.buildCharset(window.SHOTAI_JIS);
  const charsetSet = new Set(charset.all);

  const state = {
    base: 'mincho',            // 元書体の種類（E.BASES のキー）
    family: '',                // その他のときの元書体の書体名
    reserved: [],              // 元書体の「Reserved Font Name」（名前に使えない）
    files: [],                 // {name, buf, wc, fvar, src}
    slot: { xl: null, l: null, r: null, b: null, h: null },
    params: E.normParams({}),
    approved: null,
    cases: [],
    results: {},
    building: false, cancel: false
  };

  // ---------- 共通 ----------
  function banner(msg, kind) {
    const b = $('statusBanner');
    if (!msg) { b.classList.add('hidden'); return; }
    b.className = 'banner ' + (kind || 'info'); b.textContent = msg;
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const tick = () => new Promise(r => setTimeout(r, 0));
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  function fmtBytes(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; }
  function wByKey(k) { return W.find(w => w.key === k); }
  function loadedKeys() { return W.filter(w => state.slot[w.key] !== null).map(w => w.key); }

  // ---------- タブ ----------
  document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('nav button').forEach(x => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
    document.querySelectorAll('section.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-' + b.dataset.tab));
    if (b.dataset.tab === 'adj') schedulePreview();
    if (b.dataset.tab === 'cmp') renderCases();
  }));

  // ---------- 元書体 ----------
  function keyOf(info) { return info.base === 'other' ? 'other:' + info.family : info.base; }
  function curKey() { return state.base === 'other' ? 'other:' + state.family : state.base; }
  function baseLabel(b, fam) { return b === 'other' ? 'その他（' + fam + '）' : E.BASES[b].ja; }
  // 元書体の出どころの表示名（ZIPの説明書きなど）
  function srcLabel() { return state.base === 'other' ? state.family : E.BASES[state.base].srcName; }
  // 元書体の種類を切り替える（読み込み済みの元書体と書き出し結果は捨てる）
  function setBase(b, family) {
    if (!E.BASES[b]) return;
    const nb = E.BASES[b], fam = b === 'other' ? (family || '') : '';
    if (b !== state.base || fam !== state.family) {
      state.files = []; for (const k in state.slot) state.slot[k] = null;
      state.results = {}; state.reserved = []; $('zipBtn').disabled = true;
      const defs = Object.values(E.BASES);
      if (defs.some(x => x.defJa === $('nameJa').value.trim())) $('nameJa').value = nb.defJa;
      if (defs.some(x => x.defEn === $('nameEn').value.trim())) $('nameEn').value = nb.defEn;
    }
    state.base = b; state.family = fam; W = nb.weights;
    $('baseInfo').textContent = '元書体の種類：' + (b === 'other' ? 'その他（' + fam + '、SIL Open Font License）' : nb.ja + '（' + nb.srcName + '）');
    $('nameHint').textContent = '標準は「' + nb.defJa + '」、ほかは「' + nb.defJa + ' 極細」「' + nb.defJa + ' 細」「' + nb.defJa + ' 太」「' + nb.defJa + ' 極太」のように、別々の書体として一覧に出ます（元書体にない段階は作りません）。';
    checkNames(); renderCurSrc();
  }
  // 元書体を読み込む共通の処理。items: [{name, buf, err?}]。ライセンスを確かめ、1つの書体にそろっているかを見る
  async function loadItems(items, save) {
    const msgs = [], ok = [];
    for (const it of items) {
      if (!it.buf) { msgs.push(it.name + '：' + (it.err || '読めませんでした')); continue; }
      let info = null;
      try { info = E.sfntInfo(it.buf); } catch (e) { msgs.push(it.name + '：フォントとして読めませんでした（' + e.message + '）'); continue; }
      if (!info.ofl) { msgs.push(it.name + '：ライセンスが SIL Open Font License と確かめられないため使えません'); continue; }
      ok.push(Object.assign({}, it, { info }));
    }
    if (!ok.length) return { msgs, n: 0 };
    const keys = [...new Set(ok.map(x => keyOf(x.info)))];
    if (keys.length > 1) {
      const labels = [...new Set(ok.map(x => x.info.family))];
      msgs.unshift('別々の書体のファイルが混ざっています（' + labels.join('／') + '）。1つの書体のファイルだけを選んでください（明朝とゴシックも混ぜられません）。');
      return { msgs, n: 0 };
    }
    const inf = ok[0].info;
    if (keys[0] !== curKey()) {
      const had = state.files.length > 0;
      setBase(inf.base, inf.family);
      if (had) msgs.push('元書体の種類を' + baseLabel(inf.base, inf.family) + 'に切り替えました（それまでの元書体は外しました）');
      if (save) await idbClear().catch(() => { });
    }
    state.reserved = [...new Set(state.reserved.concat(...ok.map(x => x.info.reserved)))];
    for (const it of ok) {
      const m = addFile(it.name, it.buf, it.info); if (m) msgs.push(m);
      if (save) await idbPut(it.name, it.buf).catch(() => msgs.push('この端末への保存はできませんでした（ブラウザの設定によります）'));
    }
    assignSlots();
    afterSourcesChanged(); checkNames();
    return { msgs, n: ok.length };
  }
  // 太さの割り当て：標準に 400（W の標準の値）に一番近いファイル、細い段階には細いファイル、太い段階には太いファイルを、
  // 太さの順を崩さずに割り当てる（できるだけ多くの段階を埋め、そのうえで太さの値の差の合計が小さいもの）
  function assignSlots() {
    for (const k in state.slot) state.slot[k] = null;
    const fs = state.files.map((f, i) => ({ i, wc: f.wc })).filter(x => !state.files[x.i].fvar).sort((a, b) => a.wc - b.wc);
    if (!fs.length) return;
    const tR = wByKey('r').srcWc;
    let r = fs[0]; for (const x of fs) if (Math.abs(x.wc - tR) < Math.abs(r.wc - tR)) r = x;
    state.slot.r = r.i;
    placeSlots(['xl', 'l'], fs.filter(x => x.wc < r.wc));
    placeSlots(['b', 'h'], fs.filter(x => x.wc > r.wc));
  }
  function placeSlots(keys, cands) {
    let best = null; const cur = [];
    const rec = (ki, from, cnt, cost) => {
      if (ki === keys.length) { if (!best || cnt > best.cnt || (cnt === best.cnt && cost < best.cost)) best = { cnt, cost, a: cur.slice() }; return; }
      cur[ki] = -1; rec(ki + 1, from, cnt, cost);
      for (let j = from; j < cands.length; j++) { cur[ki] = j; rec(ki + 1, j + 1, cnt + 1, cost + Math.abs(cands[j].wc - wByKey(keys[ki]).srcWc)); }
    };
    rec(0, 0, 0, 0);
    keys.forEach((k, ki) => { if (best.a[ki] >= 0) state.slot[k] = cands[best.a[ki]].i; });
  }
  // 元書体の収録数（JIS第1・第2水準など）。「≒」は「＝」があれば合成できるので数に入れる
  function srcCoverage(src) {
    if (!src.cov) {
      const m = src.font.tables.cmap.glyphIndexMap, set = new Set();
      for (const k in m) if (m[k]) set.add(Number(k));
      if (m[0xff1d]) set.add(0x2252);
      src.cov = E.coverage(charset, set);
    }
    return src.cov;
  }
  function renderCoverage() {
    const lk = loadedKeys();
    if (!lk.length) { $('covInfo').innerHTML = ''; return; }
    const k = lk.includes('r') ? 'r' : lk[0];
    let c; try { c = srcCoverage(getSrc(k)); } catch (e) { $('covInfo').innerHTML = ''; return; }
    const n = (a, b) => a.toLocaleString() + '／' + b.toLocaleString();
    const lack = c.jisTotal - c.jis;
    $('covInfo').innerHTML = (lack ? '<span class="warn">' : '<span class="ok">') + '収録（' + wByKey(k).ja + '）：JIS第1・第2水準 ' + n(c.jis, c.jisTotal) +
      (lack ? '（足りない' + lack.toLocaleString() + '字）' : '（すべてそろっています）') + '、英数字・記号 ' + n(c.ascii, c.asciiTotal) + '、追加分 ' + n(c.extra, c.extraTotal) + '</span>' +
      (lack ? '<br><span class="muted">足りない字は、書き出したフォントに入りません（例：' + esc(c.jisMissing.slice(0, 20).join('')) + (lack > 20 ? '…' : '') + '）。</span>' : '');
  }
  function loadMsgHtml(r, head) {
    return (r.n ? esc(head || (r.n + '件を読み込みました。')) : '<span class="ng">何も読み込んでいません。</span>') +
      (r.msgs.length ? ' <span class="' + (r.n ? '' : 'ng') + '">' + esc(r.msgs.join(' ／ ')) + '</span>' : '');
  }
  function getSrc(key) {
    const fi = state.slot[key]; if (fi === null) return null;
    const f = state.files[fi];
    if (!f.src) f.src = E.loadSource(f.buf, f.name);
    return f.src;
  }
  function addFile(name, buf, info) {
    if (!info) return name + '：フォントとして読めませんでした';
    const ex = state.files.findIndex(f => f.name === name);
    const rec = { name, buf, wc: info.wc, fvar: info.fvar, src: null };
    let idx;
    if (ex >= 0) { state.files[ex] = rec; idx = ex; } else { state.files.push(rec); idx = state.files.length - 1; }
    return info.fvar ? name + '：可変フォントです。太さごとに分かれたファイルを使ってください' : null;
  }
  async function handleFiles(fileList) {
    const items = [];
    for (const file of fileList) items.push({ name: file.name, buf: await file.arrayBuffer() });
    const r = await loadItems(items, $('keepSrc').checked);
    $('srcMsg').innerHTML = loadMsgHtml(r);
  }
  $('srcFiles').addEventListener('change', e => { handleFiles(Array.from(e.target.files)); e.target.value = ''; });

  // 「愛」1字の見本（96×96の画像）。フォントに「愛」が無ければ空文字
  let thumbN = 0;
  async function drawThumb(buf) {
    try {
      if (!E.cmapHas(buf, 0x611B)) return '';
      const name = 'kobothumb' + (++thumbN);
      const ff = new FontFace(name, buf); await ff.load(); document.fonts.add(ff);
      const c = document.createElement('canvas'); c.width = c.height = 96; const x = c.getContext('2d');
      x.font = '80px "' + name + '"'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#1d1d1f'; x.fillText('愛', 48, 50);
      document.fonts.delete(ff);
      return c.toDataURL('image/png');
    } catch (e) { return ''; }
  }
  function thumbHtml(src, name) { return src ? `<img class="thumb" src="${src}" alt="${esc(name)}の「愛」">` : '<span class="nothumb">—</span>'; }

  // ---------- このPCのフォント（Local Font Access。パソコンの Chrome など） ----------
  const local = { groups: [] };
  const usable = g => !!(g.info && g.info.ofl && !g.info.fvar);
  function initLocal() {
    if (typeof window.queryLocalFonts !== 'function') {
      $('localBtn').classList.add('hidden');
      $('localMsg').innerHTML = '<span class="warn">このブラウザでは、PCのフォントを一覧にできません（パソコンの Chrome で使えます）。上の「元書体ファイルを選ぶ」でファイルを選んでください。</span>';
    }
  }
  async function listLocal() {
    let fonts;
    try { fonts = await window.queryLocalFonts(); }
    catch (e) { $('localMsg').innerHTML = '<span class="ng">PCのフォントを読めませんでした（ブラウザの許可がない可能性があります）：' + esc(e.message) + '</span>'; return; }
    if (!fonts.length) { $('localMsg').innerHTML = '<span class="warn">0件でした。アドレス欄の左のアイコンから「フォント」を「許可」にして、もう一度押してください。</span>'; return; }
    const map = new Map();
    for (const f of fonts) { const k = E.stripWeightWord(f.family) || f.family; if (!map.has(k)) map.set(k, []); map.get(k).push(f); }
    const groups = []; let i = 0;
    for (const [family, faces] of map) {
      if (++i % 5 === 0) { $('localMsg').textContent = '調べています… ' + i + '／' + map.size; await tick(); }
      const rep = faces.find(f => /regular|normal|book/i.test(f.style)) || faces[0];
      let info = null, err = '';
      let thumb = '';
      try { const buf = E.sfntFromCollection(await (await rep.blob()).arrayBuffer(), rep.postscriptName); info = E.sfntInfo(buf); thumb = await drawThumb(buf); } catch (e) { err = e.message; }
      groups.push({ family, faces, info, err, thumb });
    }
    groups.sort((a, b) => (usable(b) - usable(a)) || a.family.localeCompare(b.family));
    local.groups = groups;
    $('localMsg').textContent = map.size + '書体（' + fonts.length + 'ファイル）が見つかりました。使えるのは ' + groups.filter(usable).length + '書体です。';
    $('localFilters').classList.remove('hidden');
    renderLocal();
  }
  function renderLocal() {
    const jaOnly = $('localJaOnly').checked, usableOnly = $('localUsableOnly').checked, q = $('localFilter').value.trim().toLowerCase();
    const tb = $('localTable').querySelector('tbody'); tb.innerHTML = ''; let shown = 0;
    local.groups.forEach((g, gi) => {
      if (usableOnly && !usable(g)) return;
      if (jaOnly && !(g.info && g.info.ja)) return;
      if (q && !g.family.toLowerCase().includes(q)) return;
      shown++;
      const styles = [...new Set(g.faces.map(f => f.style))].join('・');
      let lic = '—', st;
      if (!g.info) st = '<span class="ng">読めません：' + esc(g.err) + '</span>';
      else {
        lic = g.info.ofl ? 'SIL Open Font License' : esc((g.info.names[13] || g.info.names[14] || '記載なし').slice(0, 80));
        if (!g.info.ofl) st = '<span class="ng">使えません（ライセンスが SIL Open Font License と確かめられないため）</span>';
        else if (g.info.fvar) st = '<span class="ng">使えません（可変フォントのため）</span>';
        else st = '<span class="ok">使えます</span>';
      }
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${thumbHtml(g.thumb, g.family)}</td><td>${esc(g.family)}</td><td>${esc(styles)}</td><td>${g.info && g.info.ja ? '○' : '—'}</td><td class="lic">${lic}</td><td>${st}</td><td><button class="btn sec" data-lg="${gi}" ${usable(g) ? '' : 'disabled'}>元書体にする</button></td>`;
      tb.appendChild(tr);
    });
    $('localCount').textContent = shown + '書体を表示しています。' + (!shown && usableOnly ? '（使えるフォントがありません。「使えるフォントだけ表示」を外すと、使えないものも理由つきで見られます）' : '');
    tb.querySelectorAll('[data-lg]').forEach(b => b.addEventListener('click', () => useLocal(local.groups[+b.dataset.lg])));
  }
  async function useLocal(g) {
    $('srcMsg').textContent = '「' + g.family + '」を読み込んでいます…';
    const items = [];
    for (const f of g.faces) {
      try { items.push({ name: f.fullName || f.postscriptName, buf: E.sfntFromCollection(await (await f.blob()).arrayBuffer(), f.postscriptName) }); }
      catch (e) { items.push({ name: f.fullName || f.postscriptName, buf: null, err: e.message }); }
    }
    const r = await loadItems(items, $('keepSrc').checked);
    $('srcMsg').innerHTML = loadMsgHtml(r, '「' + g.family + '」の ' + r.n + ' 件を読み込みました。');
  }
  $('localBtn').addEventListener('click', listLocal);

  // ---------- インターネットのフォント（Googleフォントほか。GitHub から取り寄せる。インターネット接続が必要） ----------
  const GF = window.SHOTAI_GFONTS || { families: [] };
  let gfBusy = false;
  function renderGF() {
    $('gfChecked').textContent = GF.checked || '';
    const q = $('gfFilter').value.trim().toLowerCase();
    const tb = $('gfTable').querySelector('tbody'); tb.innerHTML = ''; let shown = 0;
    GF.families.forEach((g, gi) => {
      if (q && !(g.n + ' ' + (g.ja || '')).toLowerCase().includes(q)) return;
      shown++;
      const full = g.j === charset.entries.length;
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${thumbHtml(g.t, g.n)}</td><td>${esc(g.n)}${g.ja ? '<br><span class="muted">' + esc(g.ja) + '</span>' : ''}</td><td>${esc(g.s)}</td><td>${g.f.map(x => x[1]).join('・')}</td><td class="num"><span class="${full ? 'ok' : 'warn'}">${g.j.toLocaleString()}／${charset.entries.length.toLocaleString()}</span></td><td><button class="btn sec" data-gf="${gi}">取り寄せて元書体にする</button></td>`;
      tb.appendChild(tr);
    });
    $('gfCount').textContent = shown + '書体を表示しています（全' + GF.families.length + '書体）。';
    tb.querySelectorAll('[data-gf]').forEach(b => b.addEventListener('click', () => useGF(GF.families[+b.dataset.gf])));
  }
  async function useGF(g) {
    if (gfBusy) return; gfBusy = true;
    document.querySelectorAll('[data-gf]').forEach(b => { b.disabled = true; });
    const items = [];
    try {
      for (let i = 0; i < g.f.length; i++) {
        const file = g.f[i][0];
        $('gfMsg').textContent = '「' + g.n + '」を取り寄せています… ' + (i + 1) + '／' + g.f.length + '（' + file + '）';
        let r;
        try { r = await fetch(g.u + encodeURIComponent(file)); if (!r.ok) throw new Error('HTTP ' + r.status); items.push({ name: file, buf: await r.arrayBuffer() }); }
        catch (e) {
          $('gfMsg').innerHTML = '<span class="ng">取り寄せられませんでした（' + esc(e.message) + '）。インターネットにつながっていないか、職場のネットワークの設定で止められている可能性があります。</span><br>' +
            '代わりに、ブラウザで <span class="mono">' + esc(g.p) + '</span> を開き、フォントファイル（.ttf・.otf）を1つずつ開いて右上の「Download raw file」（下向き矢印）でダウンロードし、上の「元書体ファイルを選ぶ」でまとめて選んでください。';
          return;
        }
      }
      const r = await loadItems(items, $('keepSrc').checked);
      const html = loadMsgHtml(r, '「' + g.n + '」の ' + r.n + ' 件を取り寄せて読み込みました。');
      $('gfMsg').innerHTML = html; $('srcMsg').innerHTML = html;
    } finally {
      gfBusy = false; document.querySelectorAll('[data-gf]').forEach(b => { b.disabled = false; });
    }
  }
  $('gfFilter').addEventListener('input', renderGF);
  $('localJaOnly').addEventListener('change', renderLocal);
  $('localUsableOnly').addEventListener('change', renderLocal);
  $('localFilter').addEventListener('input', renderLocal);

  function renderSlots() {
    const tb = $('slotTable').querySelector('tbody'); tb.innerHTML = '';
    for (const w of W) {
      const tr = document.createElement('tr');
      const fi = state.slot[w.key];
      const opts = ['<option value="">（なし）</option>'].concat(state.files.map((f, i) => `<option value="${i}" ${i === fi ? 'selected' : ''}>${esc(f.name)}</option>`)).join('');
      let hair = '—', st = '<span class="warn">未読み込み</span>', cov = '—';
      if (fi !== null) {
        const f = state.files[fi];
        try {
          const s = getSrc(w.key); hair = Math.round(s.hair); st = f.fvar ? '<span class="ng">可変フォントは使えません</span>' : '<span class="ok">使えます</span>';
          const c = srcCoverage(s); cov = (c.jis === c.jisTotal ? '' : '<span class="warn">') + c.jis.toLocaleString() + '／' + c.jisTotal.toLocaleString() + (c.jis === c.jisTotal ? '' : '</span>'); // 状態欄の「使えます」（.ok）と数が混ざらないよう、そろっているときは色を付けない
        }
        catch (e) { st = '<span class="ng">読み込みに失敗：' + esc(e.message) + '</span>'; }
      }
      tr.innerHTML = `<td><b>${w.ja}</b></td><td><select data-slot="${w.key}">${opts}</select></td><td class="num">${fi !== null ? state.files[fi].wc : '—'}</td><td class="num">${hair}</td><td>${st}</td><td class="num">${cov}</td>`;
      tb.appendChild(tr);
    }
    tb.querySelectorAll('select').forEach(s => s.addEventListener('change', () => { state.slot[s.dataset.slot] = s.value === '' ? null : Number(s.value); afterSourcesChanged(); }));
    // 権利表記
    const lk = loadedKeys();
    if (lk.length) {
      const s = getSrc(lk[0]);
      $('licenseInfo').innerHTML = `書体名：${esc(s.family)}<br>著作権表記：${esc(s.copyright)}<br>ライセンス：${esc(s.license)} ${esc(s.licenseURL)}`;
    }
  }
  // どのタブでも見える「いまの元書体」の表示
  function renderCurSrc() {
    const lk = loadedKeys(), el = $('curSrc');
    if (!lk.length) { el.innerHTML = '元書体：<b>まだ選んでいません</b>（① 元書体で選んでください）'; return; }
    const name = state.base === 'other' ? state.family + '（その他）' : E.BASES[state.base].ja + '（' + E.BASES[state.base].srcName + '）';
    el.innerHTML = '元書体：<b>' + esc(name) + '</b><span class="muted">段階：' + lk.map(k => wByKey(k).ja).join('・') + '</span>';
  }
  function afterSourcesChanged() {
    renderCurSrc(); renderSlots(); renderCoverage(); fillWeightSelects(); renderOutWeights(); updateApprovalUI(); schedulePreview();
  }
  function fillWeightSelects() {
    const lk = loadedKeys();
    const pv = $('pvWeight'), cur = pv.value;
    pv.innerHTML = '<option value="all">5段階を並べる</option>' + lk.map(k => `<option value="${k}">${wByKey(k).ja}</option>`).join('');
    if ([...pv.options].some(o => o.value === cur)) pv.value = cur;
    const cw = $('cmpWeight'), cc = cw.value;
    cw.innerHTML = lk.map(k => `<option value="${k}">${wByKey(k).ja}</option>`).join('');
    if ([...cw.options].some(o => o.value === cc)) cw.value = cc; else if (lk.includes('r')) cw.value = 'r';
  }

  // IndexedDB
  function idb() {
    return new Promise((res, rej) => {
      try {
        const r = indexedDB.open('shotai-kobo', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('fonts');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
  }
  async function idbPut(name, buf) { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction('fonts', 'readwrite'); t.objectStore('fonts').put(buf, name); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  async function idbAll() {
    const db = await idb();
    return new Promise((res, rej) => {
      const out = []; const t = db.transaction('fonts', 'readonly'); const st = t.objectStore('fonts');
      const rq = st.openCursor(); rq.onsuccess = () => { const c = rq.result; if (c) { out.push({ name: c.key, buf: c.value }); c.continue(); } else res(out); }; rq.onerror = () => rej(rq.error);
    });
  }
  async function idbClear() { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction('fonts', 'readwrite'); t.objectStore('fonts').clear(); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  $('clearSrc').addEventListener('click', async () => {
    try { await idbClear(); $('srcMsg').textContent = 'この端末に保存した元書体を消しました（いま読み込んでいる分は、ページを閉じるまで使えます）。'; }
    catch (e) { $('srcMsg').textContent = '消せませんでした：' + e.message; }
  });

  // ---------- 調整 ----------
  function buildParamsUI() {
    const box = $('params'); box.innerHTML = '';
    for (const s of E.PARAM_SPEC) {
      const d = document.createElement('div'); d.className = 'param';
      if (s.type === 'select') {
        d.innerHTML = `<label for="p_${s.key}">${s.label}</label><select id="p_${s.key}">${s.options.map(o => `<option value="${o[0]}">${o[1]}</option>`).join('')}</select>`;
      } else {
        d.innerHTML = `<label for="p_${s.key}"><span>${s.label}</span><span class="muted">${s.min}〜${s.max}${s.unit}</span></label>
          <div class="row"><input type="range" id="p_${s.key}" min="${s.min}" max="${s.max}" step="${s.step}"><input type="number" id="n_${s.key}" min="${s.min}" max="${s.max}" step="${s.step}" aria-label="${s.label}の値"></div>`;
      }
      if (s.note) d.innerHTML += `<div class="note">${s.note}</div>`;
      box.appendChild(d);
      const inp = d.querySelector('#p_' + s.key), num = d.querySelector('#n_' + s.key);
      const set = (v) => { state.params = E.normParams(Object.assign({}, state.params, { [s.key]: s.type === 'select' ? v : Number(v) })); syncParamsUI(); paramsChanged(); };
      inp.addEventListener('input', () => set(inp.value));
      if (num) num.addEventListener('change', () => set(num.value));
    }
    syncParamsUI();
  }
  function syncParamsUI() {
    for (const s of E.PARAM_SPEC) {
      const v = state.params[s.key];
      $('p_' + s.key).value = v;
      if ($('n_' + s.key)) $('n_' + s.key).value = v;
    }
  }
  function paramsChanged() {
    if (state.approved && state.approved.key !== E.paramsKey(state.params)) {
      state.approved = null;
      banner('調整が変わったため、承認を外しました。決まったらもう一度「この設定で作成（承認）」を押してください。', 'warn');
    }
    updateApprovalUI(); schedulePreview();
  }
  function setEditor(d) {
    $('dName').value = d.name || '案'; $('dNote').value = d.note || '';
    state.params = E.normParams(d.params || {}); syncParamsUI();
  }
  function currentDesign() { return { name: $('dName').value.trim() || '案', note: $('dNote').value.trim(), params: E.normParams(state.params) }; }
  function approve(d, from) {
    state.approved = { name: d.name, note: d.note || '', params: E.normParams(d.params), key: E.paramsKey(d.params), at: new Date().toISOString() };
    pvToken.dead = true; cmpToken.dead = true; // 描きかけの見本を止める
    banner('「' + d.name + '」を承認しました' + (from ? '（' + from + '）' : '') + '。④書き出し で作成できます。', 'ok');
    updateApprovalUI();
    setTimeout(() => { setEditor(state.approved); renderCases(); schedulePreview(); }, 0); // 帯を先に表示してから見本を描き直す
  }
  $('approveCurrent').addEventListener('click', () => approve(currentDesign(), '調整画面'));
  $('dName').addEventListener('change', () => { if (state.approved) { state.approved.name = $('dName').value.trim() || '案'; updateApprovalUI(); } });
  $('resetDesign').addEventListener('click', () => { setEditor({ name: '案（名前未設定）', note: '', params: {} }); paramsChanged(); });
  $('saveDesign').addEventListener('click', () => {
    const d = currentDesign();
    const obj = { kind: 'shotai-kobo-design', version: 1, name: d.name, note: d.note, params: d.params };
    download(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }), '設計書_' + d.name.replace(/[\\/:*?"<>|\s]/g, '_') + '.json');
  });
  function parseDesigns(text, fname) {
    const j = JSON.parse(text);
    let list = Array.isArray(j) ? j : (j.designs ? j.designs : [j]);
    const out = [], warns = [];
    list.forEach((d, i) => {
      if (!d || typeof d !== 'object' || !d.params) { warns.push(fname + ' の' + (i + 1) + '件目：params がありません'); return; }
      const n = E.normParams(d.params);
      for (const s of E.PARAM_SPEC) if (d.params[s.key] !== undefined && s.type !== 'select' && Number(d.params[s.key]) !== n[s.key]) warns.push((d.name || '案') + '：' + s.label + 'を範囲内（' + n[s.key] + '）に直しました');
      for (const k of Object.keys(d.params)) if (!(k in E.DEFAULT_PARAMS)) warns.push((d.name || '案') + '：知らない項目「' + k + '」は無視しました');
      out.push({ name: String(d.name || fname.replace(/\.json$/i, '') + (list.length > 1 ? '-' + (i + 1) : '')), note: String(d.note || ''), params: n });
    });
    return { out, warns };
  }
  $('loadDesign').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const { out, warns } = parseDesigns(await f.text(), f.name);
      if (!out.length) throw new Error('案が見つかりません');
      setEditor(out[0]); paramsChanged();
      banner('「' + out[0].name + '」を調整画面に読み込みました（まだ承認していません）。' + (out.length > 1 ? ' このファイルには' + out.length + '案あります。比べるには③案の比較で読み込んでください。' : '') + (warns.length ? ' ／ ' + warns.join(' ／ ') : ''), 'info');
    } catch (err) { banner('設計書を読めませんでした：' + err.message, 'warn'); }
  });

  function updateApprovalUI() {
    const a = state.approved;
    const ab = $('approveBanner'), ob = $('outApproval');
    if (a) {
      ab.className = 'banner ok'; ab.textContent = '承認済み：「' + a.name + '」。この設定で書き出せます。';
      ob.className = 'banner ok'; ob.innerHTML = '承認済みの案：<b>' + esc(a.name) + '</b>' + (a.note ? '（' + esc(a.note) + '）' : '') + '<br><span class="mono">' + esc(summary(a.params)) + '</span>';
    } else {
      ab.className = 'banner warn'; ab.textContent = 'まだ承認された案はありません。調整が決まったら「この設定で作成（承認）」を押してください。';
      ob.className = 'banner warn'; ob.textContent = '承認された案がありません。②調整 または ③案の比較 で「この案で作成」を押してください。';
    }
    $('buildBtn').disabled = !a || !loadedKeys().length || state.building;
  }
  function summary(p) {
    const parts = [];
    for (const s of E.PARAM_SPEC) {
      if (p[s.key] === E.DEFAULT_PARAMS[s.key]) continue;
      if (s.key === 'seed') continue;
      if (s.type === 'select') parts.push(s.label + '：' + s.options.find(o => o[0] === p[s.key])[1]);
      else parts.push(s.label + ' ' + p[s.key] + (s.unit === '%' || s.unit === '度' ? s.unit : ''));
    }
    return parts.length ? parts.join('、') : '元書体のまま（変更なし）';
  }

  // ---------- 見本の描画 ----------
  function ttPath(ctx, contours, ox, oy, s) {
    ctx.beginPath();
    for (const c of contours) {
      const n = c.length; if (n < 2) continue;
      let st = c.findIndex(p => p.on);
      let pts;
      if (st < 0) { const m = { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2, on: true }; pts = [m].concat(c.slice(1), [c[0]]); }
      else pts = c.slice(st).concat(c.slice(0, st));
      const N = pts.length;
      const X = p => ox + p.x * s, Y = p => oy - p.y * s;
      ctx.moveTo(X(pts[0]), Y(pts[0]));
      let off = null;
      for (let i = 1; i <= N; i++) {
        const p = pts[i % N];
        if (p.on) { if (off) { ctx.quadraticCurveTo(X(off), Y(off), X(p), Y(p)); off = null; } else ctx.lineTo(X(p), Y(p)); }
        else { if (off) { const m = { x: (off.x + p.x) / 2, y: (off.y + p.y) / 2 }; ctx.quadraticCurveTo(X(off), Y(off), X(m), Y(m)); } off = p; }
      }
      ctx.closePath();
    }
    ctx.fill('nonzero');
  }

  // 1つのキャンバスに、指定の太さ（複数可）で見本を描く
  async function drawSample(canvas, params, keys, text, size, vertical, token, noteEl) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 800;
    const W0 = cssW * dpr, s = size * dpr / 1000;
    const lines = text.split('\n');
    const blocks = [];
    const outside = new Set(), absent = new Set();
    for (const k of keys) {
      const src = getSrc(k); if (!src) continue;
      const glyphs = [];
      let cnt = 0;
      for (const line of lines) {
        const row = [];
        for (const ch of Array.from(line)) {
          const cp = ch.codePointAt(0);
          if (!charsetSet.has(cp)) outside.add(ch);
          const g = E.glyphForChar(src, cp, params);
          if (!g) absent.add(ch);
          row.push({ ch, g });
          await tick(); if (token.dead || state.building) return; // 1字ごとに手を離す（押したボタンにすぐ反応させるため）
        }
        glyphs.push(row);
      }
      blocks.push({ k, glyphs });
    }
    if (token.dead) return;
    const label = keys.length > 1 ? 56 * dpr : 0;
    const pad = 12 * dpr;
    // 配置
    const items = []; let H = pad;
    for (const b of blocks) {
      const top = H;
      if (!vertical) {
        let y = top + size * dpr * 1.1;
        for (const row of b.glyphs) {
          let x = pad + label;
          for (const it of row) {
            const adv = (it.g ? it.g.adv : 1000) * s;
            if (x + adv > W0 - pad && x > pad + label) { x = pad + label; y += size * dpr * 1.45; }
            items.push({ it, x, y, vert: false }); x += adv;
          }
          y += size * dpr * 1.45;
        }
        H = y - size * dpr * 0.75 + pad;
      } else {
        const colW = size * dpr * 1.45; const maxRows = Math.max(...b.glyphs.map(r => r.length), 1);
        let colX = W0 - pad - colW / 2;
        for (const row of b.glyphs) {
          let y = top;
          for (const it of row) { items.push({ it, x: colX, y, vert: true }); y += size * dpr; }
          colX -= colW;
        }
        H = top + maxRows * size * dpr + pad;
      }
      b.top = top; b.bottom = H;
      H += pad;
    }
    canvas.width = W0; canvas.height = Math.max(H, 40 * dpr);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (label) {
      ctx.font = (13 * dpr) + 'px system-ui, sans-serif'; ctx.fillStyle = '#5b5b63';
      blocks.forEach((b, i) => { ctx.fillText(wByKey(b.k).ja, pad, b.top + 18 * dpr); if (i) { ctx.fillStyle = '#e4e1da'; ctx.fillRect(pad, b.top - pad / 2 - dpr, W0 - 2 * pad, dpr); ctx.fillStyle = '#5b5b63'; } });
    }
    ctx.fillStyle = '#1d1d1f';
    for (const p of items) {
      const g = p.it.g;
      if (!g) { ctx.strokeStyle = '#b3261e'; ctx.strokeRect(p.x + 100 * s, (p.vert ? p.y + 120 * s : p.y - 760 * s), 800 * s, 800 * s); continue; }
      if (p.vert) { const gg = g.vert || g; ttPath(ctx, gg.contours, p.x - gg.adv * s / 2, p.y + 880 * s, s); }
      else ttPath(ctx, g.contours, p.x, p.y, s);
    }
    if (noteEl) {
      const msgs = [];
      if (outside.size) msgs.push('書き出すフォントに入らない文字（収録範囲外）：' + Array.from(outside).filter(c => c.trim()).join(''));
      if (absent.size) msgs.push('元書体にない文字（赤い枠）：' + Array.from(absent).join(''));
      noteEl.textContent = msgs.join(' ／ ');
    }
  }

  let pvTimer = null, pvToken = { dead: true };
  function schedulePreview() { clearTimeout(pvTimer); pvTimer = setTimeout(renderPreview, 180); }
  async function renderPreview() {
    if (!$('tab-adj').classList.contains('on') || state.building) return;
    pvToken.dead = true; const token = { dead: false }; pvToken = token;
    const lk = loadedKeys();
    if (!lk.length) { $('pvNote').textContent = '① 元書体を読み込むと見本が表示されます。'; return; }
    const sel = $('pvWeight').value; const keys = sel === 'all' ? lk : [sel];
    $('pvSizeV').textContent = $('pvSize').value;
    try {
      await drawSample($('pvCanvas'), state.params, keys, $('sampleText').value, Number($('pvSize').value), $('pvVert').checked, token, $('pvNote'));
      if (!token.dead) await renderStroke(token);
    } catch (e) { $('pvNote').textContent = '表示に失敗しました：' + e.message; }
  }
  async function renderStroke(token) {
    const tb = $('strokeTable').querySelector('tbody'); tb.innerHTML = '';
    const vals = [];
    for (const w of W) {
      if (state.slot[w.key] === null) continue;
      await tick(); if (token.dead || state.building) return;
      const v = E.averageStrokeWidth(getSrc(w.key), state.params);
      const m = E.measureStrokes(getSrc(w.key), state.params);
      vals.push(v);
      const f = (x) => x == null ? '—' : x.toFixed(1);
      const tr = document.createElement('tr'); tr.innerHTML = `<td>${w.ja}</td><td class="num">${v.toFixed(1)}</td><td class="num">${f(m.v)}</td><td class="num">${f(m.h)}</td>`; tb.appendChild(tr);
    }
    $('strokeVerdict').innerHTML = verdictMono(vals);
  }
  function verdictMono(vals) {
    if (vals.length < 2) return '<span class="muted">比べるには2つ以上の太さが必要です。</span>';
    const ok = vals.every((v, i) => i === 0 || v > vals[i - 1]);
    return ok ? '<span class="ok">細い順に大きくなっています（' + vals.length + '段階）。</span>' : '<span class="ng">順番どおりに大きくなっていない段階があります。太さの微調整などを見直してください。</span>';
  }
  ['sampleText', 'pvWeight', 'pvSize', 'pvVert'].forEach(id => $(id).addEventListener('input', schedulePreview));
  $('pvVert').addEventListener('change', schedulePreview);
  window.addEventListener('resize', () => { schedulePreview(); });

  // ---------- 案の比較 ----------
  $('loadCases').addEventListener('change', async e => {
    const files = Array.from(e.target.files); e.target.value = '';
    const warns = []; let n = 0;
    for (const f of files) {
      try { const r = parseDesigns(await f.text(), f.name); state.cases.push(...r.out); n += r.out.length; warns.push(...r.warns); }
      catch (err) { warns.push(f.name + '：読めませんでした（' + err.message + '）'); }
    }
    banner(n + '案を読み込みました。' + (warns.length ? ' ／ ' + warns.join(' ／ ') : ''), warns.length ? 'warn' : 'info');
    renderCases();
  });
  // 参考画像（このページの中だけで表示し、保存はしない）
  const refs = [];
  $('loadRef').addEventListener('change', e => {
    for (const f of Array.from(e.target.files)) refs.push({ name: f.name, url: URL.createObjectURL(f) });
    e.target.value = ''; renderRefs();
  });
  function renderRefs() {
    const box = $('refImages');
    box.innerHTML = refs.map((r, i) => `<figure class="ref"><img src="${r.url}" alt="参考画像 ${esc(r.name)}"><figcaption>${esc(r.name)} <button class="btn sec" data-rr="${i}">外す</button></figcaption></figure>`).join('');
    box.querySelectorAll('[data-rr]').forEach(b => b.addEventListener('click', () => { URL.revokeObjectURL(refs[+b.dataset.rr].url); refs.splice(+b.dataset.rr, 1); renderRefs(); }));
  }
  $('cmpWeight').addEventListener('change', () => renderCases());
  $('cmpSize').addEventListener('input', () => renderCases());
  let cmpToken = { dead: true };
  async function renderCases() {
    const box = $('cases'); box.innerHTML = '';
    cmpToken.dead = true; const token = { dead: false }; cmpToken = token;
    if (!state.cases.length) { box.innerHTML = '<div class="card muted">まだ案がありません。設計書を読み込むか、②調整で「設計書を保存」したものを読み込んでください。</div>'; return; }
    const letters = 'ABCDEFGHIJ';
    const canvases = [];
    state.cases.forEach((c, i) => {
      const isAp = state.approved && state.approved.key === E.paramsKey(c.params) && state.approved.name === c.name;
      const d = document.createElement('div'); d.className = 'card case';
      d.innerHTML = `<h3>${letters[i] || i + 1}．${esc(c.name)} ${isAp ? '<span class="ok">（承認済み）</span>' : ''}</h3>
        <div class="muted">${esc(c.note)}</div><div class="sum">${esc(summary(c.params))}</div>
        <canvas class="pv" height="200"></canvas>
        <div class="inline" style="margin-top:6px"><button class="btn" data-ap="${i}">この案で作成</button><button class="btn sec" data-ed="${i}">調整画面で開く</button><button class="btn sec" data-rm="${i}">外す</button></div>`;
      box.appendChild(d); canvases.push(d.querySelector('canvas'));
    });
    box.querySelectorAll('[data-ap]').forEach(b => b.addEventListener('click', () => approve(state.cases[+b.dataset.ap], '案の比較')));
    box.querySelectorAll('[data-ed]').forEach(b => b.addEventListener('click', () => { setEditor(state.cases[+b.dataset.ed]); paramsChanged(); document.querySelector('nav button[data-tab="adj"]').click(); }));
    box.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => { state.cases.splice(+b.dataset.rm, 1); renderCases(); }));
    const k = $('cmpWeight').value;
    if (!k) return;
    for (let i = 0; i < canvases.length; i++) {
      if (token.dead) return;
      await drawSample(canvases[i], state.cases[i].params, [k], $('sampleText').value, Number($('cmpSize').value), false, token, null);
    }
  }

  // ---------- 書き出し ----------
  function renderOutWeights() {
    const box = $('outWeights');
    box.innerHTML = W.map(w => `<label><input type="checkbox" data-ow="${w.key}" ${state.slot[w.key] !== null ? 'checked' : 'disabled'}> ${w.ja}${state.slot[w.key] === null ? '（元書体なし）' : ''}</label>`).join('');
  }
  function checkNames() {
    const ja = $('nameJa').value.trim(), en = $('nameEn').value.trim();
    const errs = [];
    if (!ja) errs.push('日本語の名前を入れてください。');
    if (!/^[A-Za-z][A-Za-z0-9 ]{0,27}$/.test(en)) errs.push('英字の名前は、半角英字で始まる28字以内（英数字と空白）にしてください。');
    const bad = ['noto', 'source', 'adobe', 'google'];
    for (const b of bad) if ((ja + ' ' + en).toLowerCase().includes(b)) errs.push('名前に「' + b + '」は使えません（元書体の名前・著作権者の名前のため）。');
    if (/源ノ/.test(ja)) errs.push('名前に「源ノ」は使えません（元書体の名前のため）。');
    const norm = x => String(x).toLowerCase().replace(/[\s_-]/g, '');
    const banned = state.reserved.slice();
    if (state.base === 'other' && state.family) banned.push(state.family, state.family.replace(/\s*(JP|J|Japanese|CJK)$/i, ''));
    for (const b of [...new Set(banned)]) if (norm(b) && (norm(ja).includes(norm(b)) || norm(en).includes(norm(b)))) errs.push('名前に元書体の名前「' + b + '」は使えません（OFLの条件のため）。');
    $('nameMsg').innerHTML = errs.length ? '<span class="ng">' + errs.join(' ') + '</span>' : '';
    return errs.length ? null : { ja, en, designer: $('designer').value.trim() };
  }
  ['nameJa', 'nameEn'].forEach(id => $(id).addEventListener('input', checkNames));

  $('cancelBtn').addEventListener('click', () => { state.cancel = true; });
  $('buildBtn').addEventListener('click', async () => {
    if (state.building) return;
    if (!state.approved) { banner('承認された案がありません。②調整 または ③案の比較 で承認してから「フォントを作る」を押してください。', 'warn'); return; }
    const names = checkNames();
    if (!names) { banner('名前に問題があるため作れません：' + $('nameMsg').textContent, 'warn'); return; }
    const keys = Array.from(document.querySelectorAll('[data-ow]')).filter(c => c.checked && !c.disabled).map(c => c.dataset.ow);
    if (!keys.length) { banner('作る太さを選んでください。', 'warn'); return; }
    state.building = true; state.cancel = false; state.results = {};
    pvToken.dead = true; cmpToken.dead = true; // 見本の描画を止める
    banner('「' + state.approved.name + '」でフォントを作り始めました（' + keys.length + '段階）。にじみ・かすれ・装飾を使うと、1段階に数分かかることがあります。', 'info');
    const tStart = Date.now();
    const elapsed = () => { const t = Math.round((Date.now() - tStart) / 1000); return '経過 ' + (t >= 60 ? Math.floor(t / 60) + '分' : '') + (t % 60) + '秒'; };
    $('progBar').style.width = '0%'; $('progMsg').textContent = '準備しています…';
    $('buildBtn').disabled = true; $('cancelBtn').disabled = false; $('zipBtn').disabled = true;
    $('resTable').querySelector('tbody').innerHTML = ''; $('liveTest').innerHTML = ''; $('resVerdict').innerHTML = '';
    const ap = state.approved;
    try {
      for (let i = 0; i < keys.length; i++) {
        const w = wByKey(keys[i]);
        const src = getSrc(w.key);
        const t0 = Date.now();
        const r = await E.buildFont(src, ap.params, charset, Object.assign({}, names, { weight: w, designName: ap.name }),
          (f) => { $('progBar').style.width = ((i + f) / keys.length * 100).toFixed(1) + '%'; $('progMsg').textContent = w.ja + ' を作っています… ' + Math.round(f * 100) + '%（' + (i + 1) + '／' + keys.length + '、' + elapsed() + '）'; },
          () => state.cancel);
        // 書き出したファイルを読み直して数える
        const cov = E.coverage(charset, E.readCmapCodepoints(r.ttf));
        const stroke = E.averageStrokeWidth(src, ap.params);
        src.cache.clear();
        const res = { w, r, cov, stroke, sec: (Date.now() - t0) / 1000, load: '確認中' };
        state.results[w.key] = res;
        addResultRow(res);
        await liveTest(res);
      }
      $('progMsg').textContent = '完了しました（' + keys.length + '段階、' + elapsed() + '）。';
      banner('「' + ap.name + '」のフォントができました（' + keys.length + '段階）。下の表で確かめて、ダウンロードしてください。', 'ok');
      $('zipBtn').disabled = false;
      renderVerdict();
    } catch (e) {
      $('progMsg').textContent = '止まりました：' + e.message;
      banner('フォントを作れませんでした：' + e.message, 'warn');
    } finally {
      state.building = false; $('cancelBtn').disabled = true; updateApprovalUI(); schedulePreview();
    }
  });
  function addResultRow(res) {
    const tb = $('resTable').querySelector('tbody');
    const tr = document.createElement('tr'); tr.id = 'res-' + res.w.key;
    const c = res.cov;
    const full = (a, b) => `<span class="${a === b ? 'ok' : 'ng'}">${a.toLocaleString()}／${b.toLocaleString()}</span>`;
    tr.innerHTML = `<td>${res.w.ja}</td><td class="mono">${esc(res.r.fileName)}</td><td class="num">${fmtBytes(res.r.ttf.length)}</td><td class="num">${res.r.numGlyphs.toLocaleString()}</td>
      <td class="num">${full(c.jis, c.jisTotal)}</td><td class="num">${full(c.ascii, c.asciiTotal)}</td><td class="num">${full(c.extra, c.extraTotal)}</td><td class="num">${res.r.vertPairs}</td><td class="num">${res.stroke.toFixed(1)}</td>
      <td class="lt">確認中</td><td><button class="btn sec">ダウンロード</button></td>`;
    tr.querySelector('button').addEventListener('click', () => download(new Blob([res.r.ttf], { type: 'font/ttf' }), res.r.fileName));
    tb.appendChild(tr);
  }
  async function liveTest(res) {
    const fam = 'kobotest-' + res.w.key + '-' + Date.now();
    const cell = $('res-' + res.w.key).querySelector('.lt');
    try {
      const face = new FontFace(fam, res.r.ttf.buffer.slice(res.r.ttf.byteOffset, res.r.ttf.byteOffset + res.r.ttf.byteLength));
      await face.load(); document.fonts.add(face);
      res.load = 'OK'; cell.innerHTML = '<span class="ok">OK</span>';
      const d = document.createElement('div'); d.className = 'testline';
      d.innerHTML = `<span class="muted" style="font-size:13px">${res.w.ja}（${esc(res.r.fileName)}）</span><br><span style="font-family:'${fam}'">${esc($('sampleText').value).replace(/\n/g, '<br>')}</span>`;
      $('liveTest').appendChild(d);
    } catch (e) { res.load = 'NG'; cell.innerHTML = '<span class="ng">読み込めません</span>'; }
  }
  function renderVerdict() {
    const rs = W.map(w => state.results[w.key]).filter(Boolean);
    const allCov = rs.every(r => r.cov.jis === r.cov.jisTotal && r.cov.ascii === r.cov.asciiTotal && r.cov.extra === r.cov.extraTotal);
    const allLoad = rs.every(r => r.load === 'OK');
    const synth = rs.length ? rs[0].r.synth.map(c => String.fromCodePoint(c)).join('') : '';
    $('resVerdict').innerHTML = [
      allCov ? '<span class="ok">収録：すべての段階でJIS第1・第2水準 6,879字、英数字・記号 95字、追加分（¥・半角カナ・丸数字）114字がそろっています。</span>' : '<span class="ng">収録：足りない文字がある段階があります。</span>',
      'ファイル数：' + rs.length + '（太さの値：' + rs.map(r => r.w.wc).join('・') + '）',
      '線の平均の太さ：' + verdictMono(rs.map(r => r.stroke)),
      allLoad ? '<span class="ok">読込テスト：すべてこのブラウザで読み込めました。</span>' : '<span class="ng">読込テスト：読み込めないファイルがあります。</span>',
      synth ? '<span class="muted">元書体にないため合成した文字：' + esc(synth) + '</span>' : ''
    ].filter(Boolean).join('<br>');
  }
  $('zipBtn').addEventListener('click', () => {
    const rs = W.map(w => state.results[w.key]).filter(Boolean); if (!rs.length) return;
    const te = new TextEncoder(); const ap = state.approved || {};
    const ja = $('nameJa').value.trim(), en = $('nameEn').value.trim();
    const design = { kind: 'shotai-kobo-design', version: 1, name: ap.name, note: ap.note, params: ap.params };
    const lines = [
      ja + '（' + en + '）', '',
      '作成日：' + new Date().toLocaleString('ja-JP'), '設計書：' + ap.name + (ap.note ? '（' + ap.note + '）' : ''), '調整：' + summary(ap.params || {}), '',
      '■ ファイル', ...rs.map(r => '・' + r.r.fileName + '　' + r.w.ja + '（太さの値 ' + r.w.wc + '）　JIS ' + r.cov.jis + '/' + r.cov.jisTotal + '、英数字・記号 ' + r.cov.ascii + '/' + r.cov.asciiTotal + '、追加分 ' + r.cov.extra + '/' + r.cov.extraTotal), '',
      '■ Windowsへの入れ方', '.ttf ファイルを右クリック →「インストール」。Wordを開き直すと一覧に出ます。', '',
      '■ ライセンス', 'このフォントは、' + srcLabel() + '（SIL Open Font License 1.1）をもとにした改変版です。', '同梱の OFL.txt の条件のもとで使用・配布できます。フォント単体の販売はできません。',
      '元書体の著作権表記：' + (rs[0].r && getSrc(rs[0].w.key) ? getSrc(rs[0].w.key).copyright : ''), ''
    ];
    const files = rs.map(r => ({ name: r.r.fileName, data: r.r.ttf }));
    files.push({ name: 'OFL.txt', data: te.encode($('oflText').textContent.trim()) });
    files.push({ name: '設計書.json', data: te.encode(JSON.stringify(design, null, 2)) });
    files.push({ name: 'お読みください.txt', data: te.encode('﻿' + lines.join('\r\n')) });
    download(E.makeZip(files), (en.replace(/[^A-Za-z0-9]/g, '') || 'font') + '.zip');
  });

  // ---------- 起動 ----------
  buildParamsUI(); initLocal(); renderGF(); setBase(state.base); renderSlots(); fillWeightSelects(); renderOutWeights(); updateApprovalUI(); checkNames(); renderCases();
  idbAll().then(async list => {
    if (!list.length) return;
    const r = await loadItems(list.map(it => ({ name: it.name, buf: it.buf })), false);
    $('srcMsg').innerHTML = loadMsgHtml(r, 'この端末に保存してあった元書体を ' + r.n + ' 件読み込みました。') + (r.n ? '' : ' 「保存した元書体を消す」を押してから読み込み直してください。');
  }).catch(() => { });
  window.__kobo = { state, E };
})();
