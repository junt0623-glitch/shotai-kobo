"""src/ の部品を1つの index.html に組み立てる。使い方：リポジトリの一番上で  npm install  のあと  python3 src/build.py"""
import os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def rd(*p): return open(os.path.join(ROOT, *p), encoding='utf-8').read()
t = rd('src', 'template.html')
parts = {
 '/*OFL_TEXT*/': rd('src', 'OFL.txt'),
 '/*OPENTYPE_LICENSE*/': '/* opentype.js v1.3.4\n' + rd('node_modules', 'opentype.js', 'LICENSE').replace('*/', '* /') + '\n*/',
 '/*OPENTYPE_JS*/': rd('node_modules', 'opentype.js', 'dist', 'opentype.min.js').replace('//# sourceMappingURL=opentype.min.js.map', ''),
 '/*CLIPPER_JS*/': '/* Clipper (clipper-lib 6.4.2)\n' + rd('src', 'boost.txt') + '*/\n' + rd('node_modules', 'clipper-lib', 'clipper.js'),
 '/*JIS_DATA*/': rd('src', 'jisdata.js'),
 '/*GFONTS_DATA*/': rd('src', 'gfonts.js'),
 '/*ENGINE_JS*/': rd('src', 'engine.js'),
 '/*APP_JS*/': rd('src', 'app.js'),
}
for k, v in parts.items():
    assert k in t, k
    assert k == '/*OFL_TEXT*/' or '</script' not in v.lower(), k
    t = t.replace(k, v)
open(os.path.join(ROOT, 'index.html'), 'w', encoding='utf-8').write(t)
print('index.html を作りました：', len(t.encode()), 'バイト')
