/* 書体工房 エンジン：元書体の読み込み・字形の変形・TrueTypeフォントの書き出し
 * 依存：opentype.js（MIT）、clipper-lib（Boost Software License）— どちらもHTMLに同梱
 */
(function (root) {
  'use strict';
  const opentype = root.opentype || (typeof require !== 'undefined' ? require('opentype.js') : null);
  const ClipperLib = root.ClipperLib || (typeof require !== 'undefined' ? require('clipper-lib') : null);

  const CY = 380;          // 字面の中心（縦）
  const SC = 16;           // Clipper用の倍率
  const VORG_DEFAULT = 880;

  const DEFAULT_PARAMS = {
    weightDelta: 0, vStroke: 0, hStroke: 0, round: 0, width: 100, faceScale: 100, kanaScale: 100, latinScale: 100,
    slant: 0, deco: 'none', decoWidth: 12, bleed: 0, bleedScale: 40, kasure: 0, seed: 1
  };

  const PARAM_SPEC = [
    { key: 'weightDelta', label: '太さの微調整', min: -30, max: 40, step: 1, unit: '（1/1000em）', note: '5段階それぞれに同じ量を足します。細くしすぎた場合は線が消えないよう自動で制限します。' },
    { key: 'vStroke', label: '縦画の太さ', min: -15, max: 30, step: 1, unit: '（片側・1/1000em）', note: '縦の線を左右に太く（負の値で細く）します。横の線の太さは変わりません。+10で線幅は約20太くなります。' },
    { key: 'hStroke', label: '横画の太さ', min: -12, max: 30, step: 1, unit: '（片側・1/1000em）', note: '横の線を上下に太く（負の値で細く）します。' },
    { key: 'round', label: '角の丸み', min: 0, max: 40, step: 1, unit: '（半径）', note: '線の幅より大きくはできないため、細いウェイトでは自動で小さくなります。' },
    { key: 'width', label: '字幅（長体・平体）', min: 80, max: 120, step: 1, unit: '%', note: '100未満で長体、100超で平体。全角の送り幅は変えません。' },
    { key: 'faceScale', label: '字面の大きさ（漢字・記号）', min: 85, max: 105, step: 1, unit: '%' },
    { key: 'kanaScale', label: 'かなの大きさ', min: 80, max: 105, step: 1, unit: '%', note: '字面の大きさに掛け合わせます。' },
    { key: 'latinScale', label: '英数字の大きさ', min: 80, max: 120, step: 1, unit: '%', note: '英数字（半角）は送り幅も一緒に変わります。' },
    { key: 'slant', label: '傾き', min: -15, max: 15, step: 0.5, unit: '度', note: '正の値で右に傾きます。' },
    { key: 'deco', label: '装飾', type: 'select', options: [['none', 'なし'], ['hollow', '中抜き（輪郭線だけ）'], ['inline', '白線入り（内側に細い白線）']] },
    { key: 'decoWidth', label: '装飾の線の太さ', min: 4, max: 40, step: 1, unit: '（1/1000em）' },
    { key: 'bleed', label: 'にじみ（輪郭のゆらぎ）', min: 0, max: 8, step: 0.5, unit: '' },
    { key: 'bleedScale', label: 'にじみの細かさ', min: 10, max: 120, step: 1, unit: '（大きいほどゆるやか）' },
    { key: 'kasure', label: 'かすれ（筋状の欠け）', min: 0, max: 1, step: 0.05, unit: '' },
    { key: 'seed', label: '乱数の種', min: 1, max: 999, step: 1, unit: '', note: 'にじみ・かすれの出方を変えます。同じ値なら毎回同じ結果です。' }
  ];

  const WEIGHTS = [
    { key: 'xl', ja: '極細', en: 'ExtraLight', wc: 250, srcWc: 200 },
    { key: 'l', ja: '細', en: 'Light', wc: 300, srcWc: 300 },
    { key: 'r', ja: '標準', en: 'Regular', wc: 400, srcWc: 400 },
    { key: 'b', ja: '太', en: 'Bold', wc: 700, srcWc: 700 },
    { key: 'h', ja: '極太', en: 'Black', wc: 900, srcWc: 900 }
  ];
  // ゴシック体（源ノ角ゴシック／Noto Sans JP）の5段階。極細は元が Thin（100）、書き出しは明朝と同じく 250
  const WEIGHTS_GOTHIC = [
    { key: 'xl', ja: '極細', en: 'Thin', wc: 250, srcWc: 100 },
    { key: 'l', ja: '細', en: 'Light', wc: 300, srcWc: 300 },
    { key: 'r', ja: '標準', en: 'Regular', wc: 400, srcWc: 400 },
    { key: 'b', ja: '太', en: 'Bold', wc: 700, srcWc: 700 },
    { key: 'h', ja: '極太', en: 'Black', wc: 900, srcWc: 900 }
  ];
  // その他の書体（PCのフォントなど、SIL Open Font License のもの）の5段階。ファイルの太さの値に近い段階へ割り当てる
  const WEIGHTS_OTHER = [
    { key: 'xl', ja: '極細', en: 'ExtraLight', wc: 250, srcWc: 200 },
    { key: 'l', ja: '細', en: 'Light', wc: 300, srcWc: 300 },
    { key: 'r', ja: '標準', en: 'Regular', wc: 400, srcWc: 400 },
    { key: 'b', ja: '太', en: 'Bold', wc: 700, srcWc: 700 },
    { key: 'h', ja: '極太', en: 'Black', wc: 900, srcWc: 900 }
  ];
  // 元書体の種類（明朝・ゴシック・その他）ごとの設定。その他の srcName は読み込んだ書体名を使う
  const BASES = {
    mincho: { key: 'mincho', ja: '明朝', srcName: '源ノ明朝／Noto Serif JP', weights: WEIGHTS, defJa: '工房明朝', defEn: 'Kobo Mincho' },
    gothic: { key: 'gothic', ja: 'ゴシック', srcName: '源ノ角ゴシック／Noto Sans JP', weights: WEIGHTS_GOTHIC, defJa: '工房ゴシック', defEn: 'Kobo Gothic' },
    other: { key: 'other', ja: 'その他', srcName: '', weights: WEIGHTS_OTHER, defJa: '工房書体', defEn: 'Kobo Shotai' }
  };
  // 書体名から元書体の種類を判定する（源ノ明朝・源ノ角ゴシックの日本語版でなければ 'other'）
  function baseOfFamily(fam) {
    const s = String(fam || '');
    if (/Noto Serif (CJK )?JP|Source Han Serif|源ノ明朝/i.test(s)) return 'mincho';
    if (/Noto Sans (CJK )?JP|Source Han Sans|源ノ角ゴシック/i.test(s)) return 'gothic';
    return 'other';
  }
  // 書体名の末尾の太さの語を外す（「Foo Light」→「Foo」）
  function stripWeightWord(fam) {
    return String(fam || '').replace(/[\s_-]+(Thin|Hairline|ExtraLight|Extra Light|UltraLight|Ultra Light|Light|Regular|Normal|Book|Medium|SemiBold|Semi Bold|DemiBold|Demi Bold|Bold|ExtraBold|Extra Bold|UltraBold|Heavy|Black|W[0-9])$/i, '').trim();
  }
  // ライセンス欄（name ID 13・14）が SIL Open Font License か
  function isOFL(names) {
    const t = [names[13], names[14]].filter(Boolean).join(' ');
    return /open font license|openfontlicense\.org|sil\.org\/ofl/i.test(t);
  }
  // 著作権表記・ライセンス欄に書かれた「Reserved Font Name」（改変版に使えない名前）
  function reservedNames(names) {
    const t = [names[0], names[13]].filter(Boolean).join(' '), out = [];
    const re = /Reserved Font Names?\s*[:：]?\s*["“'‘]([^"”'’]+)["”'’]/gi; let m;
    while ((m = re.exec(t))) for (const x of m[1].split(/,|\band\b/)) { const v = x.trim(); if (v) out.push(v); }
    return out;
  }
  const tagAt = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  // フォント1つ（sfntOff から始まる表の一覧）の name 表から ID 0・1・6・13・14・16 を取り出す
  function readNames(dv, sfntOff) {
    const n = dv.getUint16(sfntOff + 4); const got = {};
    for (let i = 0; i < n; i++) {
      const o = sfntOff + 12 + i * 16;
      if (tagAt(dv, o) !== 'name') continue;
      const t = dv.getUint32(o + 8), cnt = dv.getUint16(t + 2), so = t + dv.getUint16(t + 4);
      for (let j = 0; j < cnt; j++) {
        const r = t + 6 + j * 12;
        const pid = dv.getUint16(r), lid = dv.getUint16(r + 4), id = dv.getUint16(r + 6), len = dv.getUint16(r + 8), off = dv.getUint16(r + 10);
        if ([0, 1, 6, 13, 14, 16].indexOf(id) < 0 || got[id]) continue;
        let str = '';
        if (pid === 3 && lid === 0x409) { for (let k = 0; k + 1 < len; k += 2) str += String.fromCharCode(dv.getUint16(so + off + k)); }
        else if (pid === 1 && lid === 0) { for (let k = 0; k < len; k++) str += String.fromCharCode(dv.getUint8(so + off + k)); }
        else continue;
        got[id] = str;
      }
    }
    return got;
  }
  // フォントファイルの概要（太さの値・可変か・書体名・ライセンス・日本語用か）
  function sfntInfo(buf) {
    const dv = new DataView(buf);
    if (tagAt(dv, 0) === 'ttcf') throw new Error('複数の書体をまとめたファイル（.ttc）です');
    const n = dv.getUint16(4); let wc = 0, fvar = false, ja = false;
    for (let i = 0; i < n; i++) {
      const o = 12 + i * 16; const tag = tagAt(dv, o);
      if (tag === 'OS/2') {
        const t = dv.getUint32(o + 8); wc = dv.getUint16(t + 4);
        if (dv.getUint16(t) >= 1 && dv.getUint32(o + 12) >= 82) ja = !!(dv.getUint32(t + 78) & (1 << 17));
      }
      if (tag === 'fvar') fvar = true;
    }
    const names = readNames(dv, 0);
    const family = names[16] || stripWeightWord(names[1] || '');
    return { wc, fvar, ja, names, family, base: baseOfFamily(family), ofl: isOFL(names), reserved: reservedNames(names) };
  }
  // cmap（Windows Unicode の形式4・12）にその字があるか
  function cmapHas(buf, cp) {
    const dv = new DataView(buf); const n = dv.getUint16(4); let cmap = -1;
    for (let i = 0; i < n; i++) { const o = 12 + i * 16; if (tagAt(dv, o) === 'cmap') cmap = dv.getUint32(o + 8); }
    if (cmap < 0) return false;
    const cnt = dv.getUint16(cmap + 2);
    for (let i = 0; i < cnt; i++) {
      const pid = dv.getUint16(cmap + 4 + i * 8), eid = dv.getUint16(cmap + 6 + i * 8), t = cmap + dv.getUint32(cmap + 8 + i * 8);
      if (!(pid === 3 && (eid === 1 || eid === 10)) && pid !== 0) continue;
      const fmt = dv.getUint16(t);
      if (fmt === 4 && cp <= 0xFFFF) {
        const segX2 = dv.getUint16(t + 6), endO = t + 14, startO = endO + segX2 + 2, deltaO = startO + segX2, roO = deltaO + segX2;
        for (let s = 0; s < segX2; s += 2) {
          const end = dv.getUint16(endO + s), start = dv.getUint16(startO + s);
          if (cp > end || cp < start) continue;
          const ro = dv.getUint16(roO + s);
          if (!ro) return ((cp + dv.getInt16(deltaO + s)) & 0xFFFF) !== 0;
          const g = dv.getUint16(roO + s + ro + (cp - start) * 2);
          return g !== 0;
        }
      } else if (fmt === 12) {
        const ng = dv.getUint32(t + 12);
        for (let k = 0; k < ng; k++) { const o = t + 16 + k * 12; if (cp >= dv.getUint32(o) && cp <= dv.getUint32(o + 4)) return true; }
      }
    }
    return false;
  }
  // .ttc（複数の書体をまとめたファイル）から、PostScript名が一致する1つを取り出して単独のフォントにする。.ttc でなければそのまま返す
  function sfntFromCollection(buf, psName) {
    const dv = new DataView(buf);
    if (tagAt(dv, 0) !== 'ttcf') return buf;
    const cnt = dv.getUint32(8); let pick = -1;
    for (let i = 0; i < cnt; i++) {
      const off = dv.getUint32(12 + i * 4);
      if (!psName || readNames(dv, off)[6] === psName) { pick = off; break; }
    }
    if (pick < 0) throw new Error('まとめたファイルの中に「' + psName + '」が見つかりません');
    const n = dv.getUint16(pick + 4), head = 12 + n * 16; const recs = [];
    let total = head;
    for (let i = 0; i < n; i++) {
      const o = pick + 12 + i * 16;
      recs.push({ o, off: dv.getUint32(o + 8), len: dv.getUint32(o + 12) });
      total += (dv.getUint32(o + 12) + 3) & ~3;
    }
    const out = new Uint8Array(total), odv = new DataView(out.buffer), src = new Uint8Array(buf);
    out.set(src.subarray(pick, pick + 12), 0);
    let pos = head;
    recs.forEach((r, i) => {
      out.set(src.subarray(r.o, r.o + 16), 12 + i * 16);
      odv.setUint32(12 + i * 16 + 8, pos);
      out.set(src.subarray(r.off, r.off + r.len), pos);
      pos += (r.len + 3) & ~3;
    });
    return out.buffer;
  }

  function normParams(p) {
    const o = Object.assign({}, DEFAULT_PARAMS);
    for (const s of PARAM_SPEC) {
      if (p && p[s.key] !== undefined) {
        if (s.type === 'select') { if (s.options.some(x => x[0] === p[s.key])) o[s.key] = p[s.key]; }
        else { const v = Number(p[s.key]); if (isFinite(v)) o[s.key] = Math.min(s.max, Math.max(s.min, v)); }
      }
    }
    return o;
  }
  function paramsKey(p) { return JSON.stringify(normParams(p)); }

  // ---------------- 文字集合 ----------------
  // root.SHOTAI_JIS = { jis: '6,879字（JIS X 0208の区点順）', alt: {JISの字: CP932側の字} }
  function buildCharset(jisData) {
    const entries = [];
    const extraMap = { '―': ['—'] };
    for (const ch of jisData.jis) {
      const cps = [ch.codePointAt(0)];
      if (jisData.alt[ch]) cps.push(jisData.alt[ch].codePointAt(0));
      if (extraMap[ch]) for (const e of extraMap[ch]) cps.push(e.codePointAt(0));
      entries.push({ ch, cps });
    }
    const ascii = [];
    for (let c = 0x20; c <= 0x7e; c++) ascii.push(c);
    // 追加分：¥（1）、半角カナ（63）、丸数字①〜⑳（20）、㉑〜㉟（15）、㊱〜㊿（15）
    const extra = [0xa5];
    for (let c = 0xff61; c <= 0xff9f; c++) extra.push(c);
    for (let c = 0x2460; c <= 0x2473; c++) extra.push(c);
    for (let c = 0x3251; c <= 0x325f; c++) extra.push(c);
    for (let c = 0x32b1; c <= 0x32bf; c++) extra.push(c);
    const all = new Set(ascii.concat(extra));
    for (const e of entries) for (const c of e.cps) all.add(c);
    return { entries, ascii, extra, all: Array.from(all).sort((a, b) => a - b) };
  }

  // ---------------- 元書体の読み込み ----------------
  function readTableDir(buf) {
    const dv = new DataView(buf);
    const n = dv.getUint16(4);
    const t = {};
    for (let i = 0; i < n; i++) {
      const o = 12 + i * 16;
      const tag = String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
      t[tag] = { offset: dv.getUint32(o + 8), length: dv.getUint32(o + 12) };
    }
    return t;
  }
  function readVORG(buf, dir) {
    if (!dir.VORG) return { def: VORG_DEFAULT, map: new Map() };
    const dv = new DataView(buf, dir.VORG.offset, dir.VORG.length);
    const def = dv.getInt16(4), n = dv.getUint16(6);
    const map = new Map();
    for (let i = 0; i < n; i++) map.set(dv.getUint16(8 + i * 4), dv.getInt16(10 + i * 4));
    return { def, map };
  }
  function coverageGlyphs(cov) {
    if (!cov) return [];
    if (cov.format === 1) return cov.glyphs.slice();
    const out = [];
    for (const r of cov.ranges) for (let g = r.start; g <= r.end; g++) out.push(g);
    return out;
  }
  function readVertPairs(font) {
    const gsub = font.tables.gsub;
    const res = { vrt2: [], vertOnly: [] };
    if (!gsub) return res;
    const vertL = new Set(), vrt2L = new Set();
    for (const f of gsub.features) {
      if (f.tag === 'vert') f.feature.lookupListIndexes.forEach(i => vertL.add(i));
      if (f.tag === 'vrt2') f.feature.lookupListIndexes.forEach(i => vrt2L.add(i));
    }
    const pairsOf = (li) => {
      const out = [];
      let l = gsub.lookups[li];
      if (!l) return out;
      for (let st of l.subtables) {
        let type = l.lookupType;
        if (type === 7 && st.extension) { type = st.lookupType; st = st.extension; }
        if (type !== 1) continue;
        const gl = coverageGlyphs(st.coverage);
        gl.forEach((g, i) => {
          if (st.substFormat === 1) out.push([g, (g + st.deltaGlyphId) & 0xffff]);
          else out.push([g, st.substitute[i]]);
        });
      }
      return out;
    };
    const seen = new Set();
    for (const li of vertL) {
      const ps = pairsOf(li);
      for (const p of ps) {
        if (seen.has(p[0])) continue; seen.add(p[0]);
        (vrt2L.has(li) ? res.vrt2 : res.vertOnly).push(p);
      }
    }
    return res;
  }

  function pathToContours(cmds) {
    const out = []; let cur = null;
    for (const c of cmds) {
      if (c.type === 'M') { if (cur) out.push(cur); cur = { sx: c.x, sy: c.y, segs: [] }; }
      else if (!cur) continue;
      else if (c.type === 'L') cur.segs.push(['L', c.x, c.y]);
      else if (c.type === 'C') cur.segs.push(['C', c.x1, c.y1, c.x2, c.y2, c.x, c.y]);
      else if (c.type === 'Q') cur.segs.push(['Q', c.x1, c.y1, c.x, c.y]);
      else if (c.type === 'Z') { out.push(cur); cur = null; }
    }
    if (cur) out.push(cur);
    for (const k of out) {
      const s = k.segs;
      if (s.length) { const l = s[s.length - 1]; if (l[0] === 'L' && l[1] === k.sx && l[2] === k.sy) s.pop(); }
    }
    return out.filter(k => k.segs.length > 0);
  }

  // 円（反時計回り）を3次曲線4本で
  function circleContour(cx, cy, r) {
    const k = 0.5523 * r;
    return { sx: cx + r, sy: cy, segs: [
      ['C', cx + r, cy + k, cx + k, cy + r, cx, cy + r],
      ['C', cx - k, cy + r, cx - r, cy + k, cx - r, cy],
      ['C', cx - r, cy - k, cx - k, cy - r, cx, cy - r],
      ['C', cx + k, cy - r, cx + r, cy - k, cx + r, cy]] };
  }

  function flattenContour(k, tol) {
    const pts = [[k.sx, k.sy]];
    let x0 = k.sx, y0 = k.sy;
    for (const s of k.segs) {
      if (s[0] === 'L') { pts.push([s[1], s[2]]); x0 = s[1]; y0 = s[2]; }
      else if (s[0] === 'Q') {
        const [, x1, y1, x2, y2] = s;
        const d = Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2);
        const n = Math.min(64, Math.max(1, Math.ceil(Math.sqrt(d / (4 * tol)))));
        for (let i = 1; i <= n; i++) { const t = i / n, u = 1 - t; pts.push([u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2]); }
        x0 = x2; y0 = y2;
      } else {
        const [, x1, y1, x2, y2, x3, y3] = s;
        const d = Math.max(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
        const n = Math.min(64, Math.max(1, Math.ceil(Math.sqrt(0.75 * d / tol))));
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          pts.push([u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
        }
        x0 = x3; y0 = y3;
      }
    }
    const l = pts[pts.length - 1];
    if (pts.length > 1 && Math.abs(l[0] - pts[0][0]) < 1e-6 && Math.abs(l[1] - pts[0][1]) < 1e-6) pts.pop();
    return pts;
  }

  // 縦線 x=X と多角形の交点から、最初の黒い区間の長さ（=横画の太さ）を測る
  function scanThickness(polys, X) {
    const ys = [];
    for (const p of polys) {
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length];
        if ((a[0] <= X && b[0] > X) || (b[0] <= X && a[0] > X)) {
          ys.push(a[1] + (X - a[0]) * (b[1] - a[1]) / (b[0] - a[0]));
        }
      }
    }
    ys.sort((a, b) => a - b);
    let best = Infinity;
    for (let i = 0; i + 1 < ys.length; i += 2) best = Math.min(best, ys[i + 1] - ys[i]);
    return isFinite(best) ? best : 30;
  }

  // 直線（axis='y'なら y=pos の水平線、'x'なら x=pos の垂直線）と字形の交わる黒い区間の長さを、並び順に返す
  function scanSegments(polys, axis, pos) {
    const v = [];
    for (const p of polys) for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const [ac, bc, ao, bo] = axis === 'y' ? [a[1], b[1], a[0], b[0]] : [a[0], b[0], a[1], b[1]];
      if ((ac <= pos && bc > pos) || (bc <= pos && ac > pos)) v.push(ao + (pos - ac) * (bo - ao) / (bc - ac));
    }
    v.sort((x, y) => x - y);
    const out = []; for (let i = 0; i + 1 < v.length; i += 2) out.push(v[i + 1] - v[i]);
    return out;
  }
  function ttToPolys(contours) {
    return contours.map(c => {
      const poly = [];
      for (let i = 0; i < c.length; i++) {
        const p = c[i];
        if (p.on) { poly.push([p.x, p.y]); continue; }
        const prev = c[(i - 1 + c.length) % c.length], next = c[(i + 1) % c.length];
        const a = prev.on ? prev : { x: (prev.x + p.x) / 2, y: (prev.y + p.y) / 2 };
        const b = next.on ? next : { x: (next.x + p.x) / 2, y: (next.y + p.y) / 2 };
        if (!prev.on) poly.push([a.x, a.y]);
        for (let t = 0.125; t < 1; t += 0.125) { const u = 1 - t; poly.push([u * u * a.x + 2 * u * t * p.x + t * t * b.x, u * u * a.y + 2 * u * t * p.y + t * t * b.y]); }
      }
      return poly;
    });
  }
  // 「川」の中の縦画と「三」の中の横画の太さ（変形後）
  function measureStrokes(src, params) {
    const p = normParams(params);
    const out = { v: null, h: null };
    const g1 = glyphForChar(src, 0x5ddd, p);
    if (g1) {
      const yy = CY; // 字面の中心
      const s = scanSegments(ttToPolys(g1.contours), 'y', yy); if (s.length >= 3) out.v = s[1];
    }
    const g2 = glyphForChar(src, 0x4e09, p);
    if (g2) {
      const bb = g2.contours.flat(); const xm = (Math.min(...bb.map(q => q.x)) + Math.max(...bb.map(q => q.x))) / 2;
      const s = scanSegments(ttToPolys(g2.contours), 'x', xm); if (s.length >= 3) out.h = s[1];
    }
    return out;
  }

  function loadSource(arrayBuffer, fileName) {
    const font = opentype.parse(arrayBuffer);
    const dir = readTableDir(arrayBuffer);
    const warnings = [];
    if (dir.fvar) warnings.push('可変フォント（太さが連続的に変わる形式）です。このツールでは標準の太さしか取り出せません。太さごとに分かれたファイル（静的フォント）を使ってください。');
    const os2 = font.tables.os2 || {};
    const nameRec = (id) => {
      const n = font.names; const keys = { 0: 'copyright', 1: 'fontFamily', 2: 'fontSubfamily', 13: 'license', 14: 'licenseURL' };
      const v = n[keys[id]]; if (!v) return '';
      return v.en || v[Object.keys(v)[0]] || '';
    };
    const src = {
      font, fileName: fileName || '', buf: arrayBuffer,
      weightClass: os2.usWeightClass || 400,
      family: nameRec(1), style: nameRec(2), copyright: nameRec(0), license: nameRec(13), licenseURL: nameRec(14),
      os2, hhea: font.tables.hhea, post: font.tables.post,
      vorg: readVORG(arrayBuffer, dir), vert: readVertPairs(font), warnings,
      cache: new Map()
    };
    // 「一」の横画の太さ
    const g = font.charToGlyph('一');
    if (g && g.index) {
      const polys = pathToContours(g.path.commands).map(k => flattenContour(k, 0.5));
      src.hair = scanThickness(polys, g.advanceWidth * 0.3);
    } else src.hair = 30;
    const g2 = font.charToGlyph('\u5ddd');
    src.vstem = 60;
    if (g2 && g2.index) {
      const polys = pathToContours(g2.path.commands).map(k => flattenContour(k, 0.5));
      const seg = scanSegments(polys, 'y', CY);
      if (seg.length >= 3) src.vstem = seg[1];
    }
    return src;
  }

  // 元書体の字形（輪郭）を返す。元書体にない「≒」は「＝」と点から合成する
  function sourceGlyph(src, cp) {
    const f = src.font;
    const gi = f.tables.cmap.glyphIndexMap[cp];
    if (gi) {
      const g = f.glyphs.get(gi);
      return { gid: gi, adv: g.advanceWidth, contours: pathToContours(g.path.commands), synth: false };
    }
    if (cp === 0x2252) {
      const eqi = f.tables.cmap.glyphIndexMap[0xff1d];
      if (!eqi) return null;
      const g = f.glyphs.get(eqi);
      const contours = pathToContours(g.path.commands);
      const polys = contours.map(k => flattenContour(k, 0.5));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of polys) for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const th = scanThickness(polys, (x0 + x1) / 2);
      const d = th * 1.8, gap = th * 1.0, w = x1 - x0;
      contours.push(circleContour(x0 + w * 0.2, y1 + gap + d / 2, d / 2));
      contours.push(circleContour(x1 - w * 0.2, y0 - gap - d / 2, d / 2));
      return { gid: -1, adv: g.advanceWidth, contours, synth: true };
    }
    return null;
  }

  // ---------------- 変形 ----------------
  function isKanaCp(cp) { return (cp >= 0x3041 && cp <= 0x309f) || (cp >= 0x30a0 && cp <= 0x30ff) || (cp >= 0xff66 && cp <= 0xff9f); }
  function categoryOf(adv) { return (adv === 1000 || adv === 500) ? 'fixed' : 'prop'; }

  function makeAffine(p, adv, isKana) {
    const w = p.width / 100, sl = Math.tan(p.slant * Math.PI / 180);
    if (categoryOf(adv) === 'prop') {
      const s = p.latinScale / 100;
      return { fn: (x, y) => [x * w * s + y * s * sl, y * s], adv: Math.round(adv * w * s) };
    }
    const s = p.faceScale / 100 * (isKana ? p.kanaScale / 100 : 1);
    const cx = adv / 2;
    return { fn: (x, y) => { const yy = CY + (y - CY) * s; return [cx + (x - cx) * w * s + (yy - CY) * sl, yy]; }, adv };
  }
  function applyAffine(contours, fn) {
    return contours.map(k => {
      const [sx, sy] = fn(k.sx, k.sy);
      return { sx, sy, segs: k.segs.map(s => {
        if (s[0] === 'L') { const a = fn(s[1], s[2]); return ['L', a[0], a[1]]; }
        if (s[0] === 'Q') { const a = fn(s[1], s[2]), b = fn(s[3], s[4]); return ['Q', a[0], a[1], b[0], b[1]]; }
        const a = fn(s[1], s[2]), b = fn(s[3], s[4]), c = fn(s[5], s[6]); return ['C', a[0], a[1], b[0], b[1], c[0], c[1]];
      }) };
    });
  }
  function needsMorph(p) { return p.weightDelta !== 0 || p.vStroke !== 0 || p.hStroke !== 0 || p.round > 0 || p.deco !== 'none' || p.bleed > 0 || p.kasure > 0; }

  // 乱数・ノイズ
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function hash2(ix, iy, seed) { let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296 * 2 - 1; }
  function noise2(x, y, seed) {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed), c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
  }

  const C = ClipperLib;
  function toClip(polys) { return polys.map(p => p.map(([x, y]) => ({ X: Math.round(x * SC), Y: Math.round(y * SC) }))); }
  function fromClip(paths) { return paths.map(p => p.map(q => [q.X / SC, q.Y / SC])); }
  function cUnion(paths) {
    const c = new C.Clipper(); c.AddPaths(paths, C.PolyType.ptSubject, true);
    const out = new C.Paths(); c.Execute(C.ClipType.ctUnion, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); return out;
  }
  function cOffset(paths, d, round) {
    if (!paths.length || d === 0) return paths;
    const co = new C.ClipperOffset(2, 0.6 * SC);
    co.AddPaths(paths, round ? C.JoinType.jtRound : C.JoinType.jtMiter, C.EndType.etClosedPolygon);
    const out = new C.Paths(); co.Execute(out, d * SC); return out;
  }
  function cDiff(a, b) {
    if (!b.length) return a;
    const c = new C.Clipper(); c.AddPaths(a, C.PolyType.ptSubject, true); c.AddPaths(b, C.PolyType.ptClip, true);
    const out = new C.Paths(); c.Execute(C.ClipType.ctDifference, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); return out;
  }
  // 方向つきの太らせ（dx・dyは片側の量）。負の値は細らせ。
  // 太らせない方向を K 倍に引き伸ばした空間で等方的に太らせることで、ほぼ一方向だけに太らせる
  function cDirectional(P, dx, dy) {
    if (!P.length || (dx === 0 && dy === 0)) return P;
    const K = 40;
    const horiz = dx !== 0; const d = horiz ? dx : dy;
    const st = P.map(q => q.map(pt => horiz ? { X: pt.X, Y: pt.Y * K } : { X: pt.X * K, Y: pt.Y }));
    const co = new C.ClipperOffset(2, 0.6 * SC);
    co.AddPaths(st, C.JoinType.jtRound, C.EndType.etClosedPolygon);
    const out = new C.Paths(); co.Execute(out, d * SC);
    return out.map(q => q.map(pt => horiz ? { X: pt.X, Y: Math.round(pt.Y / K) } : { X: Math.round(pt.X / K), Y: pt.Y }));
  }
  function resample(p, step) {
    const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]); const n = Math.max(1, Math.ceil(L / step));
      for (let j = 0; j < n; j++) out.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
    }
    return out;
  }
  function rdp(pts, tol) {
    if (pts.length < 4) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
    const st = [[0, pts.length - 1]];
    while (st.length) {
      const [s, e] = st.pop();
      const [x1, y1] = pts[s], [x2, y2] = pts[e];
      const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1e-9;
      let md = -1, mi = -1;
      for (let i = s + 1; i < e; i++) { const d = Math.abs(dy * (pts[i][0] - x1) - dx * (pts[i][1] - y1)) / L; if (d > md) { md = d; mi = i; } }
      if (md > tol) { keep[mi] = 1; st.push([s, mi], [mi, e]); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  function simplifyClosed(p, tol) {
    if (p.length < 5) return p;
    // 始点から一番遠い点で2つに分けてから間引く
    let far = 0, fd = -1;
    for (let i = 1; i < p.length; i++) { const d = Math.hypot(p[i][0] - p[0][0], p[i][1] - p[0][1]); if (d > fd) { fd = d; far = i; } }
    const a = rdp(p.slice(0, far + 1), tol), b = rdp(p.slice(far).concat([p[0]]), tol);
    return a.slice(0, -1).concat(b.slice(0, -1));
  }
  function signedArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; } return a / 2; }

  function morph(contours, p, hair, cp, src_vstem) {
    let P = cUnion(toClip(contours.map(k => simplifyClosed(flattenContour(k, 0.25), 0.12))));
    const info = {};
    let hairEff = hair;
    if (p.weightDelta !== 0) {
      const d = Math.max(p.weightDelta, -0.4 * hair);
      info.weightDelta = d; hairEff = hair + 2 * d;
      P = cOffset(P, d, p.round > 0);
    }
    if (p.vStroke !== 0 || p.hStroke !== 0) {
      const vs = Math.max(p.vStroke, -0.4 * (src_vstem || 60)), hs = Math.max(p.hStroke, -0.4 * hairEff);
      info.vStroke = vs; info.hStroke = hs;
      if (vs !== 0) P = cDirectional(P, vs, 0);
      if (hs !== 0) { P = cDirectional(P, 0, hs); hairEff += 2 * hs; }
    }
    if (p.round > 0) {
      const r = Math.min(p.round, 0.45 * hairEff);
      info.round = r;
      if (r > 0.5) P = cOffset(cOffset(P, -r, false), r, true);
    }
    if (p.bleed > 0) {
      const polys = fromClip(P).map(q => resample(simplifyClosed(q, 0.3), 5));
      const sc = p.bleedScale, amp = p.bleed, seed = p.seed;
      const moved = polys.map(q => q.map((pt, i) => {
        const a = q[(i - 1 + q.length) % q.length], b = q[(i + 1) % q.length];
        let nx = b[1] - a[1], ny = a[0] - b[0]; const L = Math.hypot(nx, ny) || 1; nx /= L; ny /= L;
        const v = noise2(pt[0] / sc, pt[1] / sc, seed) * 0.7 + noise2(pt[0] / (sc * 0.37), pt[1] / (sc * 0.37), seed + 7) * 0.3;
        return [pt[0] + nx * v * amp, pt[1] + ny * v * amp];
      }));
      P = cUnion(toClip(moved));
    }
    if (p.kasure > 0 && P.length) {
      const rnd = mulberry32((p.seed * 100003 + cp) | 0);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const q of P) for (const pt of q) { x0 = Math.min(x0, pt.X); x1 = Math.max(x1, pt.X); y0 = Math.min(y0, pt.Y); y1 = Math.max(y1, pt.Y); }
      x0 /= SC; x1 /= SC; y0 /= SC; y1 /= SC;
      const n = Math.round(p.kasure * 36);
      const streaks = [];
      for (let i = 0; i < n; i++) {
        const cx = x0 + rnd() * (x1 - x0), cy = y0 + rnd() * (y1 - y0);
        const L = 30 + rnd() * 170 * p.kasure, W = (1.2 + rnd() * 3) * (0.6 + p.kasure);
        const ang = (-8 + (rnd() - 0.5) * 8) * Math.PI / 180;
        const ux = Math.cos(ang), uy = Math.sin(ang), vx = -uy, vy = ux;
        streaks.push([[cx - ux * L / 2, cy - uy * L / 2], [cx - ux * L * 0.3 + vx * W / 2, cy - uy * L * 0.3 + vy * W / 2],
          [cx + ux * L / 2, cy + uy * L / 2], [cx - ux * L * 0.3 - vx * W / 2, cy - uy * L * 0.3 - vy * W / 2]]);
      }
      P = cDiff(P, toClip(streaks));
    }
    if (p.deco === 'hollow') {
      P = cDiff(P, cOffset(P, -p.decoWidth, false));
    } else if (p.deco === 'inline') {
      const lw = Math.max(3, p.decoWidth * 0.5);
      const inner = cOffset(P, -p.decoWidth, false);
      P = cDiff(P, cDiff(inner, cOffset(inner, -lw, false)));
    }
    P = C.Clipper.CleanPolygons(P, 0.1 * SC);
    let polys = fromClip(P).map(q => simplifyClosed(q, 0.35)).filter(q => q.length >= 3 && Math.abs(signedArea(q)) > 4);
    return { polys, info };
  }

  // 3次曲線→2次曲線
  function cubicToQuads(p0, p1, p2, p3, tol, depth, out) {
    const ex = p3[0] - 3 * p2[0] + 3 * p1[0] - p0[0], ey = p3[1] - 3 * p2[1] + 3 * p1[1] - p0[1];
    const err = Math.sqrt(3) / 36 * Math.hypot(ex, ey);
    if (err <= tol || depth >= 6) {
      out.push([[(3 * (p1[0] + p2[0]) - p0[0] - p3[0]) / 4, (3 * (p1[1] + p2[1]) - p0[1] - p3[1]) / 4], p3]);
      return;
    }
    const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const p01 = m(p0, p1), p12 = m(p1, p2), p23 = m(p2, p3), p012 = m(p01, p12), p123 = m(p12, p23), mid = m(p012, p123);
    cubicToQuads(p0, p01, p012, mid, tol, depth + 1, out);
    cubicToQuads(mid, p123, p23, p3, tol, depth + 1, out);
  }

  // TrueType用の点列 [{x,y,on}] の配列に
  function contoursToTT(contours) {
    const res = [];
    for (const k of contours) {
      const pts = [{ x: k.sx, y: k.sy, on: true }];
      let cur = [k.sx, k.sy];
      for (const s of k.segs) {
        if (s[0] === 'L') { pts.push({ x: s[1], y: s[2], on: true }); cur = [s[1], s[2]]; }
        else if (s[0] === 'Q') { pts.push({ x: s[1], y: s[2], on: false }, { x: s[3], y: s[4], on: true }); cur = [s[3], s[4]]; }
        else {
          const q = []; cubicToQuads(cur, [s[1], s[2]], [s[3], s[4]], [s[5], s[6]], 0.35, 0, q);
          for (const [c, e] of q) pts.push({ x: c[0], y: c[1], on: false }, { x: e[0], y: e[1], on: true });
          cur = [s[5], s[6]];
        }
      }
      res.push(pts);
    }
    return res;
  }
  function polysToTT(polys) { return polys.map(p => p.map(([x, y]) => ({ x, y, on: true }))); }

  function finalizeTT(contours) {
    const out = [];
    for (const c of contours) {
      let pts = c.map(p => ({ x: Math.round(p.x), y: Math.round(p.y), on: p.on }));
      // 連続する重複点を除く
      pts = pts.filter((p, i) => { if (i === 0) return true; const q = pts[i - 1]; return !(q.x === p.x && q.y === p.y && q.on === p.on); });
      const l = pts[pts.length - 1];
      if (pts.length > 1 && l.on && l.x === pts[0].x && l.y === pts[0].y) pts.pop();
      if (pts.length >= 3) out.push(pts);
    }
    // 一番大きい輪郭が反時計回りなら全体を反転（TrueTypeは外側が時計回り）
    let big = null, ba = 0;
    for (const c of out) { const a = signedArea(c.map(p => [p.x, p.y])); if (Math.abs(a) > Math.abs(ba)) { ba = a; big = c; } }
    if (ba > 0) out.forEach(c => c.reverse());
    return out;
  }

  // 1字分を変形して返す（プレビューと書き出しで共通）
  function transformGlyph(src, base, p, cp, kanaFlag) {
    const aff = makeAffine(p, base.adv, kanaFlag);
    const cont = applyAffine(base.contours, aff.fn);
    let tt, info = {};
    if (needsMorph(p) && cont.length) {
      const m = morph(cont, p, src.hair * (p.faceScale / 100), cp, (src.vstem || 60) * (p.faceScale / 100) * (p.width / 100));
      tt = polysToTT(m.polys); info = m.info;
    } else tt = contoursToTT(cont);
    return { contours: finalizeTT(tt), adv: aff.adv, info };
  }

  function glyphForChar(src, cp, params) {
    const p = normParams(params);
    const key = cp + '|' + paramsKey(p);
    if (src.cache.has(key)) return src.cache.get(key);
    const base = sourceGlyph(src, cp);
    if (!base) return null;
    const g = transformGlyph(src, base, p, cp, isKanaCp(cp));
    g.synth = base.synth;
    // 縦書き用の代替字形
    const alt = vertAltGid(src, base.gid);
    if (alt != null) {
      const ag = src.font.glyphs.get(alt);
      const ab = { adv: ag.advanceWidth, contours: pathToContours(ag.path.commands) };
      g.vert = transformGlyph(src, ab, p, cp, isKanaCp(cp));
    }
    if (src.cache.size > 4000) src.cache.clear();
    src.cache.set(key, g);
    return g;
  }
  function vertAltGid(src, gid) {
    if (gid < 0) return null;
    if (!src._vertMap) { src._vertMap = new Map(); for (const [a, b] of src.vert.vrt2.concat(src.vert.vertOnly)) src._vertMap.set(a, b); }
    const v = src._vertMap.get(gid); return v === undefined ? null : v;
  }

  // 線の平均の太さ（2×面積÷周長）
  function strokeStats(contours) {
    let area = 0, per = 0;
    for (const c of contours) {
      const poly = [];
      for (let i = 0; i < c.length; i++) {
        const p = c[i];
        if (p.on) poly.push([p.x, p.y]);
        else {
          const prev = c[(i - 1 + c.length) % c.length], next = c[(i + 1) % c.length];
          const a = prev.on ? prev : { x: (prev.x + p.x) / 2, y: (prev.y + p.y) / 2 };
          const b = next.on ? next : { x: (next.x + p.x) / 2, y: (next.y + p.y) / 2 };
          for (let t = 0.25; t < 1; t += 0.25) { const u = 1 - t; poly.push([u * u * a.x + 2 * u * t * p.x + t * t * b.x, u * u * a.y + 2 * u * t * p.y + t * t * b.y]); }
          if (!next.on) poly.push([b.x, b.y]);
        }
      }
      area += signedArea(poly);
      for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; per += Math.hypot(b[0] - a[0], b[1] - a[1]); }
    }
    return { area: Math.abs(area), perimeter: per, width: per ? 2 * Math.abs(area) / per : 0 };
  }
  const STROKE_SAMPLE = '永国書東三川';
  function averageStrokeWidth(src, params) {
    let s = 0, n = 0;
    for (const ch of STROKE_SAMPLE) { const g = glyphForChar(src, ch.codePointAt(0), params); if (g) { s += strokeStats(g.contours).width; n++; } }
    return n ? s / n : 0;
  }

  // ---------------- バイナリ書き出し ----------------
  class W {
    constructor(n) { this.b = new Uint8Array(n || 1024); this.dv = new DataView(this.b.buffer); this.p = 0; }
    need(n) { if (this.p + n > this.b.length) { let L = this.b.length * 2; while (L < this.p + n) L *= 2; const nb = new Uint8Array(L); nb.set(this.b); this.b = nb; this.dv = new DataView(nb.buffer); } }
    u8(v) { this.need(1); this.dv.setUint8(this.p, v); this.p += 1; }
    i8(v) { this.need(1); this.dv.setInt8(this.p, v); this.p += 1; }
    u16(v) { this.need(2); this.dv.setUint16(this.p, v); this.p += 2; }
    i16(v) { this.need(2); this.dv.setInt16(this.p, v); this.p += 2; }
    u32(v) { this.need(4); this.dv.setUint32(this.p, v >>> 0); this.p += 4; }
    i32(v) { this.need(4); this.dv.setInt32(this.p, v); this.p += 4; }
    tag(s) { for (let i = 0; i < 4; i++) this.u8(s.charCodeAt(i)); }
    bytes(a) { this.need(a.length); this.b.set(a, this.p); this.p += a.length; }
    fixed(v) { this.i32(Math.round(v * 65536)); }
    pad4() { while (this.p % 4) this.u8(0); }
    out() { return this.b.slice(0, this.p); }
  }

  function encodeGlyph(contours) {
    const w = new W(256);
    if (!contours.length) return { data: new Uint8Array(0), xMin: 0, yMin: 0, xMax: 0, yMax: 0, pts: 0, cts: 0 };
    let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity, n = 0;
    for (const c of contours) for (const p of c) { xMin = Math.min(xMin, p.x); xMax = Math.max(xMax, p.x); yMin = Math.min(yMin, p.y); yMax = Math.max(yMax, p.y); n++; }
    w.i16(contours.length); w.i16(xMin); w.i16(yMin); w.i16(xMax); w.i16(yMax);
    let e = -1; for (const c of contours) { e += c.length; w.u16(e); }
    w.u16(0); // 命令なし
    const flags = [], xs = [], ys = [];
    let px = 0, py = 0;
    for (const c of contours) for (const p of c) {
      let f = p.on ? 1 : 0; const dx = p.x - px, dy = p.y - py; px = p.x; py = p.y;
      if (dx === 0) f |= 0x10; else if (Math.abs(dx) < 256) { f |= 0x02; if (dx > 0) f |= 0x10; xs.push(['u8', Math.abs(dx)]); } else xs.push(['i16', dx]);
      if (dy === 0) f |= 0x20; else if (Math.abs(dy) < 256) { f |= 0x04; if (dy > 0) f |= 0x20; ys.push(['u8', Math.abs(dy)]); } else ys.push(['i16', dy]);
      flags.push(f);
    }
    for (let i = 0; i < flags.length;) {
      let r = 0; while (i + r + 1 < flags.length && flags[i + r + 1] === flags[i] && r < 255) r++;
      if (r > 0) { w.u8(flags[i] | 0x08); w.u8(r); i += r + 1; } else { w.u8(flags[i]); i++; }
    }
    for (const [t, v] of xs) t === 'u8' ? w.u8(v) : w.i16(v);
    for (const [t, v] of ys) t === 'u8' ? w.u8(v) : w.i16(v);
    return { data: w.out(), xMin, yMin, xMax, yMax, pts: n, cts: contours.length };
  }

  function utf16be(s) { const a = []; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a.push(c >> 8, c & 255); } return a; }

  function buildName(recs) {
    recs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
    const w = new W(), store = [];
    w.u16(0); w.u16(recs.length); w.u16(6 + recs.length * 12);
    let off = 0;
    for (const [pid, eid, lid, nid, str] of recs) {
      const b = utf16be(str); w.u16(pid); w.u16(eid); w.u16(lid); w.u16(nid); w.u16(b.length); w.u16(off); off += b.length; store.push(...b);
    }
    w.bytes(store); return w.out();
  }

  function buildCmap(map) { // map: [[cp,gid]] sorted
    const segs = [];
    for (const [cp, gid] of map) {
      const s = segs[segs.length - 1];
      if (s && cp === s.end + 1) { s.end = cp; s.gids.push(gid); } else segs.push({ start: cp, end: cp, gids: [gid] });
    }
    segs.push({ start: 0xffff, end: 0xffff, gids: [0], last: true });
    const n = segs.length;
    const w = new W();
    w.u16(0); w.u16(2);
    w.u16(0); w.u16(3); w.u32(20);
    w.u16(3); w.u16(1); w.u32(20);
    const st = w.p;
    w.u16(4); w.u16(0); w.u16(0);
    let es = 0; while ((1 << (es + 1)) <= n) es++;
    const sr = 2 * (1 << es);
    w.u16(n * 2); w.u16(sr); w.u16(es); w.u16(n * 2 - sr);
    for (const s of segs) w.u16(s.end);
    w.u16(0);
    for (const s of segs) w.u16(s.start);
    const deltas = [], ros = []; const arr = [];
    segs.forEach((s, i) => {
      if (s.last) { deltas.push(1); ros.push(0); return; }
      const d = (s.gids[0] - s.start) & 0xffff;
      const consecutive = s.gids.every((g, k) => g === s.gids[0] + k);
      if (consecutive) { deltas.push(d); ros.push(0); }
      else { deltas.push(0); ros.push({ idx: arr.length, seg: i }); arr.push(...s.gids); }
    });
    for (const d of deltas) w.u16(d);
    ros.forEach((r, i) => { if (r === 0) w.u16(0); else w.u16(2 * (n - i) + 2 * r.idx); });
    for (const g of arr) w.u16(g);
    const len = w.p - st;
    w.dv.setUint16(st + 2, len);
    return w.out();
  }

  function buildGSUB(lookups) { // lookups: [[ [src,alt],... ], ...], features: vert -> all, vrt2 -> [0]
    const ls = lookups.map(l => l.slice().sort((a, b) => a[0] - b[0])).filter(l => l.length);
    if (!ls.length) return null;
    const vertIdx = ls.map((_, i) => i), vrt2Idx = lookups[0].length ? [0] : [];
    const feats = [['vert', vertIdx]]; if (vrt2Idx.length) feats.push(['vrt2', vrt2Idx]);
    const scripts = ['DFLT', 'hani', 'kana', 'latn'];
    const w = new W();
    w.u16(1); w.u16(0); const hdr = w.p; w.u16(0); w.u16(0); w.u16(0);
    // ScriptList
    const slOff = w.p; w.u16(scripts.length);
    const srPos = []; for (const s of scripts) { w.tag(s); srPos.push(w.p); w.u16(0); }
    scripts.forEach((s, i) => {
      const so = w.p; w.dv.setUint16(srPos[i], so - slOff);
      w.u16(4); w.u16(0); // defaultLangSys offset=4, langSysCount=0
      w.u16(0); w.u16(0xffff); w.u16(feats.length); feats.forEach((_, k) => w.u16(k));
    });
    // FeatureList
    const flOff = w.p; w.u16(feats.length);
    const frPos = []; for (const [t] of feats) { w.tag(t); frPos.push(w.p); w.u16(0); }
    feats.forEach(([, idx], i) => { w.dv.setUint16(frPos[i], w.p - flOff); w.u16(0); w.u16(idx.length); idx.forEach(x => w.u16(x)); });
    // LookupList
    const llOff = w.p; w.u16(ls.length); const lPos = []; ls.forEach(() => { lPos.push(w.p); w.u16(0); });
    ls.forEach((pairs, i) => {
      const lo = w.p; w.dv.setUint16(lPos[i], lo - llOff);
      w.u16(1); w.u16(0); w.u16(1); w.u16(8);
      const so = w.p; w.u16(2); const covPos = w.p; w.u16(0); w.u16(pairs.length); pairs.forEach(p => w.u16(p[1]));
      w.dv.setUint16(covPos, w.p - so); w.u16(1); w.u16(pairs.length); pairs.forEach(p => w.u16(p[0]));
    });
    w.dv.setUint16(hdr, slOff); w.dv.setUint16(hdr + 2, flOff); w.dv.setUint16(hdr + 4, llOff);
    return w.out();
  }

  function checksum(b) { const n = Math.ceil(b.length / 4) * 4; const c = new Uint8Array(n); c.set(b); const dv = new DataView(c.buffer); let s = 0; for (let i = 0; i < n; i += 4) s = (s + dv.getUint32(i)) >>> 0; return s; }

  function assemble(tables) {
    const tags = Object.keys(tables).sort();
    const n = tags.length; let es = 0; while ((1 << (es + 1)) <= n) es++;
    const w = new W(1 << 20);
    w.u32(0x00010000); w.u16(n); w.u16(16 * (1 << es)); w.u16(es); w.u16(n * 16 - 16 * (1 << es));
    let off = 12 + 16 * n; const dirPos = [];
    for (const t of tags) { w.tag(t); dirPos.push(w.p); w.u32(0); w.u32(0); w.u32(0); }
    let headOff = 0;
    tags.forEach((t, i) => {
      const d = tables[t]; const o = w.p; if (t === 'head') headOff = o;
      w.bytes(d); w.pad4();
      w.dv.setUint32(dirPos[i], checksum(d)); w.dv.setUint32(dirPos[i] + 4, o); w.dv.setUint32(dirPos[i] + 8, d.length);
    });
    const all = w.out();
    const adj = (0xB1B0AFBA - checksum(all)) >>> 0;
    new DataView(all.buffer).setUint32(headOff + 8, adj);
    return all;
  }

  function longDateTime(w, d) { const s = Math.floor(d.getTime() / 1000) + 2082844800; w.u32(Math.floor(s / 4294967296)); w.u32(s % 4294967296); }

  const tick = () => new Promise(r => (typeof setImmediate !== 'undefined' ? setImmediate(r) : setTimeout(r, 0)));

  /**
   * フォントを作る
   * names: { ja: '和名', en: 'English Name', designer?: '', designName?: '', weight: WEIGHTSの1つ }
   */
  async function buildFont(src, params, charset, names, onProgress, isCancelled) {
    const p = normParams(params);
    const f = src.font;
    // 1) 字の割り当て
    const cpToKey = new Map(); const glyphs = []; const gidToIdx = new Map();
    const missing = [];
    const add = (cp) => {
      const gi = f.tables.cmap.glyphIndexMap[cp];
      const key = gi ? 'g' + gi : (cp === 0x2252 && f.tables.cmap.glyphIndexMap[0xff1d] ? 's2252' : null); // 「＝」が無ければ「≒」は合成できない
      if (!key) { missing.push(cp); return; }
      if (!gidToIdx.has(key)) { gidToIdx.set(key, glyphs.length + 1); glyphs.push({ key, cp, gid: gi || -1, kana: isKanaCp(cp) }); }
      cpToKey.set(cp, gidToIdx.get(key));
    };
    for (const cp of charset.all) add(cp);
    // 縦書きの代替字形
    const lookups = [[], []];
    [src.vert.vrt2, src.vert.vertOnly].forEach((pairs, li) => {
      for (const [a, b] of pairs) {
        const ka = 'g' + a; if (!gidToIdx.has(ka)) continue;
        const kb = 'g' + b; const srcInfo = glyphs[gidToIdx.get(ka) - 1];
        if (!gidToIdx.has(kb)) { gidToIdx.set(kb, glyphs.length + 1); glyphs.push({ key: kb, cp: srcInfo.cp, gid: b, kana: srcInfo.kana, alt: true }); }
        lookups[li].push([gidToIdx.get(ka), gidToIdx.get(kb)]);
      }
    });
    // 2) 変形
    const total = glyphs.length + 1;
    const enc = [];
    const g0 = f.glyphs.get(0);
    enc.push(Object.assign(encodeGlyph(finalizeTT(contoursToTT(pathToContours(g0.path.commands)))), { adv: g0.advanceWidth, gid: 0 }));
    const synthList = [];
    for (let i = 0; i < glyphs.length; i++) {
      const gl = glyphs[i];
      let base;
      if (gl.gid >= 0) { const g = f.glyphs.get(gl.gid); base = { adv: g.advanceWidth, contours: pathToContours(g.path.commands) }; }
      else { base = sourceGlyph(src, gl.cp); synthList.push(gl.cp); }
      const t = transformGlyph(src, base, p, gl.cp, gl.kana);
      const e = encodeGlyph(t.contours); e.adv = t.adv; e.gid = gl.gid; e.alt = !!gl.alt;
      enc.push(e);
      if (i % 120 === 119) {
        if (onProgress) onProgress((i + 1) / glyphs.length);
        await tick();
        if (isCancelled && isCancelled()) throw new Error('中止しました');
      }
    }
    if (onProgress) onProgress(1);
    // 3) 表
    const numGlyphs = enc.length;
    let xMin = 0, yMin = 0, xMax = 0, yMax = 0, maxP = 0, maxC = 0, advMax = 0, minL = 0, minR = 0, xExt = 0, advSum = 0, advN = 0;
    let minTop = 32767, minBot = 32767, yExt = 0;
    const glyf = new W(1 << 22), loca = new W();
    for (const e of enc) {
      loca.u32(glyf.p); glyf.bytes(e.data); glyf.pad4();
      if (e.cts) {
        xMin = Math.min(xMin, e.xMin); yMin = Math.min(yMin, e.yMin); xMax = Math.max(xMax, e.xMax); yMax = Math.max(yMax, e.yMax);
        minL = Math.min(minL, e.xMin); minR = Math.min(minR, e.adv - e.xMax); xExt = Math.max(xExt, e.xMax);
      }
      maxP = Math.max(maxP, e.pts); maxC = Math.max(maxC, e.cts); advMax = Math.max(advMax, e.adv);
      if (e.adv) { advSum += e.adv; advN++; }
    }
    loca.u32(glyf.p);
    const vorgOf = (gid) => gid >= 0 && src.vorg.map.has(gid) ? src.vorg.map.get(gid) : src.vorg.def;
    const vm = new W();
    for (const e of enc) {
      const vo = vorgOf(e.gid); const tsb = e.cts ? vo - e.yMax : 0; vm.u16(1000); vm.i16(tsb);
      if (e.cts) { minTop = Math.min(minTop, tsb); minBot = Math.min(minBot, 1000 - tsb - (e.yMax - e.yMin)); yExt = Math.max(yExt, tsb + (e.yMax - e.yMin)); }
    }
    const now = new Date();
    const head = new W(); head.u16(1); head.u16(0); head.fixed(1.0); head.u32(0); head.u32(0x5F0F3CF5); head.u16(0x000B); head.u16(1000);
    longDateTime(head, now); longDateTime(head, now); head.i16(xMin); head.i16(yMin); head.i16(xMax); head.i16(yMax);
    head.u16(0); head.u16(8); head.i16(2); head.i16(1); head.i16(0);
    const hh = src.hhea;
    const hhea = new W(); hhea.u16(1); hhea.u16(0); hhea.i16(hh.ascender); hhea.i16(hh.descender); hhea.i16(hh.lineGap || 0);
    hhea.u16(advMax); hhea.i16(minL); hhea.i16(minR); hhea.i16(xExt);
    if (p.slant) { hhea.i16(1000); hhea.i16(Math.round(1000 * Math.tan(p.slant * Math.PI / 180))); } else { hhea.i16(1); hhea.i16(0); }
    hhea.i16(0); for (let i = 0; i < 4; i++) hhea.i16(0); hhea.i16(0); hhea.u16(numGlyphs);
    const hmtx = new W(); for (const e of enc) { hmtx.u16(e.adv); hmtx.i16(e.cts ? e.xMin : 0); }
    const maxp = new W(); maxp.u32(0x00010000); maxp.u16(numGlyphs); maxp.u16(maxP); maxp.u16(maxC); maxp.u16(0); maxp.u16(0);
    maxp.u16(2); maxp.u16(0); maxp.u16(0); maxp.u16(0); maxp.u16(0); maxp.u16(0); maxp.u16(0); maxp.u16(0); maxp.u16(0);
    const so = src.os2;
    const cps = Array.from(cpToKey.keys()).sort((a, b) => a - b);
    const os2 = new W(); os2.u16(4); os2.i16(Math.round(advSum / Math.max(1, advN))); os2.u16(names.weight.wc); os2.u16(5); os2.u16(0);
    os2.i16(so.ySubscriptXSize || 650); os2.i16(so.ySubscriptYSize || 600); os2.i16(so.ySubscriptXOffset || 0); os2.i16(so.ySubscriptYOffset || 75);
    os2.i16(so.ySuperscriptXSize || 650); os2.i16(so.ySuperscriptYSize || 600); os2.i16(so.ySuperscriptXOffset || 0); os2.i16(so.ySuperscriptYOffset || 350);
    os2.i16(so.yStrikeoutSize || 50); os2.i16(so.yStrikeoutPosition || 300); os2.i16(0);
    for (let i = 0; i < 10; i++) os2.u8(0);
    os2.u32(so.ulUnicodeRange1 || 0); os2.u32(so.ulUnicodeRange2 || 0); os2.u32(so.ulUnicodeRange3 || 0); os2.u32(so.ulUnicodeRange4 || 0);
    os2.tag('NONE'); os2.u16(0x40 | ((so.fsSelection || 0) & 0x80)); os2.u16(cps[0]); os2.u16(Math.min(0xffff, cps[cps.length - 1]));
    os2.i16(so.sTypoAscender); os2.i16(so.sTypoDescender); os2.i16(so.sTypoLineGap || 0); os2.u16(so.usWinAscent); os2.u16(so.usWinDescent);
    os2.u32(((so.ulCodePageRange1 || 0) | (1 << 17)) >>> 0); os2.u32(so.ulCodePageRange2 || 0);
    os2.i16(so.sxHeight || 0); os2.i16(so.sCapHeight || 0); os2.u16(0); os2.u16(32); os2.u16(1);
    const post = new W(); post.u32(0x00030000); post.fixed(-p.slant); post.i16(src.post.underlinePosition || -125); post.i16(src.post.underlineThickness || 50);
    post.u32(0); post.u32(0); post.u32(0); post.u32(0); post.u32(0);
    const vhea = new W(); vhea.u32(0x00011000); vhea.i16(500); vhea.i16(-500); vhea.i16(0); vhea.u16(1000); vhea.i16(minTop === 32767 ? 0 : minTop); vhea.i16(minBot === 32767 ? 0 : minBot); vhea.i16(yExt);
    vhea.i16(0); vhea.i16(1); vhea.i16(0); for (let i = 0; i < 4; i++) vhea.i16(0); vhea.i16(0); vhea.u16(numGlyphs);
    const gasp = new W(); gasp.u16(1); gasp.u16(1); gasp.u16(0xffff); gasp.u16(0x000f);
    // 名前
    const wt = names.weight;
    const enFam = names.en.trim(), jaFam = names.ja.trim();
    const isR = wt.key === 'r';
    const fam1en = isR ? enFam : enFam + ' ' + wt.en, fam1ja = isR ? jaFam : jaFam + ' ' + wt.ja;
    const ps = (enFam.replace(/[^A-Za-z0-9]/g, '') || 'ShotaiKobo') + '-' + wt.en;
    const ver = 'Version 1.000';
    const copyright = (src.copyright || '') + ' Modified Version made with Shotai Kobo (SIL Open Font License 1.1).';
    const desc = 'Design: ' + (names.designName || '') + ' / params ' + JSON.stringify(p);
    const rec = [];
    const addN = (lid, id, s) => { if (s) rec.push([3, 1, lid, id, s]); };
    addN(0x409, 0, copyright); addN(0x409, 1, fam1en); addN(0x409, 2, 'Regular'); addN(0x409, 3, '1.000;NONE;' + ps + ';' + now.toISOString().slice(0, 10));
    addN(0x409, 4, enFam + ' ' + wt.en); addN(0x409, 5, ver); addN(0x409, 6, ps); addN(0x409, 9, names.designer || '');
    addN(0x409, 10, desc); addN(0x409, 13, src.license || 'This Font Software is licensed under the SIL Open Font License, Version 1.1.');
    addN(0x409, 14, src.licenseURL || 'https://openfontlicense.org'); addN(0x409, 16, enFam); addN(0x409, 17, wt.en);
    addN(0x411, 1, fam1ja); addN(0x411, 2, 'Regular'); addN(0x411, 4, jaFam + ' ' + wt.ja); addN(0x411, 16, jaFam); addN(0x411, 17, wt.ja);
    const cmapPairs = cps.map(cp => [cp, cpToKey.get(cp)]);
    const tables = {
      head: head.out(), hhea: hhea.out(), maxp: maxp.out(), 'OS/2': os2.out(), hmtx: hmtx.out(), cmap: buildCmap(cmapPairs),
      loca: loca.out(), glyf: glyf.out(), name: buildName(rec), post: post.out(), vhea: vhea.out(), vmtx: vm.out(), gasp: gasp.out()
    };
    const gsub = buildGSUB(lookups); if (gsub) tables.GSUB = gsub;
    const ttf = assemble(tables);
    // 収録数
    const cov = coverage(charset, new Set(cps));
    return { ttf, numGlyphs, cmapSize: cps.length, vertPairs: lookups[0].length + lookups[1].length, missing, synth: synthList, coverage: cov, fileName: ps + '.ttf' };
  }

  function coverage(charset, cpSet) {
    let jis = 0; const jisMissing = [];
    for (const e of charset.entries) { if (e.cps.every(c => cpSet.has(c))) jis++; else jisMissing.push(e.ch); }
    let ascii = 0; for (const c of charset.ascii) if (cpSet.has(c)) ascii++;
    let extra = 0; const extraMissing = [];
    for (const c of (charset.extra || [])) { if (cpSet.has(c)) extra++; else extraMissing.push(String.fromCodePoint(c)); }
    return { jis, jisTotal: charset.entries.length, ascii, asciiTotal: charset.ascii.length, extra, extraTotal: (charset.extra || []).length, jisMissing, extraMissing };
  }

  // cmapを読み出して収録数を数える（書き出したファイルの検査用）
  function readCmapCodepoints(ttf) {
    const buf = ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.byteLength);
    const dir = readTableDir(buf); const dv = new DataView(buf, dir.cmap.offset);
    const n = dv.getUint16(2); let off = 0;
    for (let i = 0; i < n; i++) { if (dv.getUint16(4 + i * 8) === 3 && dv.getUint16(6 + i * 8) === 1) off = dv.getUint32(8 + i * 8); }
    const segX2 = dv.getUint16(off + 6); const segN = segX2 / 2;
    const endO = off + 14, startO = endO + segX2 + 2, deltaO = startO + segX2, roO = deltaO + segX2;
    const set = new Set();
    for (let i = 0; i < segN; i++) {
      const e = dv.getUint16(endO + i * 2), s = dv.getUint16(startO + i * 2), d = dv.getUint16(deltaO + i * 2), ro = dv.getUint16(roO + i * 2);
      if (s === 0xffff) continue;
      for (let c = s; c <= e; c++) {
        let g;
        if (ro === 0) g = (c + d) & 0xffff; else g = dv.getUint16(roO + i * 2 + ro + 2 * (c - s));
        if (g) set.add(c);
      }
    }
    return set;
  }

  // ---------------- ZIP（無圧縮） ----------------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function makeZip(files) { // [{name, data:Uint8Array}]
    const te = new TextEncoder();
    const parts = [], central = []; let off = 0;
    const nd = new Date();
    const dosT = (nd.getHours() << 11) | (nd.getMinutes() << 5) | (nd.getSeconds() >> 1);
    const dosD = ((nd.getFullYear() - 1980) << 9) | ((nd.getMonth() + 1) << 5) | nd.getDate();
    for (const f of files) {
      const nm = te.encode(f.name), crc = crc32(f.data);
      const lh = new Uint8Array(30 + nm.length); const dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, 0, true);
      dv.setUint16(10, dosT, true); dv.setUint16(12, dosD, true); dv.setUint32(14, crc, true); dv.setUint32(18, f.data.length, true); dv.setUint32(22, f.data.length, true);
      dv.setUint16(26, nm.length, true); dv.setUint16(28, 0, true); lh.set(nm, 30);
      parts.push(lh, f.data);
      const ch = new Uint8Array(46 + nm.length); const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true);
      cv.setUint16(12, dosT, true); cv.setUint16(14, dosD, true); cv.setUint32(16, crc, true); cv.setUint32(20, f.data.length, true); cv.setUint32(24, f.data.length, true);
      cv.setUint16(28, nm.length, true); cv.setUint32(42, off, true); ch.set(nm, 46);
      central.push(ch); off += lh.length + f.data.length;
    }
    const cdSize = central.reduce((a, b) => a + b.length, 0);
    const end = new Uint8Array(22); const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
    return new Blob(parts.concat(central, [end]), { type: 'application/zip' });
  }

  const api = { DEFAULT_PARAMS, PARAM_SPEC, WEIGHTS, WEIGHTS_GOTHIC, WEIGHTS_OTHER, BASES, baseOfFamily, stripWeightWord, isOFL, reservedNames, sfntInfo, sfntFromCollection, cmapHas, normParams, paramsKey, buildCharset, loadSource, glyphForChar, averageStrokeWidth, strokeStats,
    buildFont, coverage, readCmapCodepoints, makeZip, isKanaCp, STROKE_SAMPLE, measureStrokes };
  root.ShotaiEngine = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
