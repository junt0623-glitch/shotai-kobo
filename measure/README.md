# 参考の測定（Claudeが作業環境で使う道具）

参考画像や参考フォントから、書体工房の調整値（字幅・傾き・縦画/横画の太さ・かなの大きさ など）を割り出し、
設計書（2〜3案）と比較画像を作ります。ツール本体（index.html）には含まれません。

- 参考は「測るだけ」で、輪郭は写しません。参考の画像・フォントはこのリポジトリに入れないでください。
- 必要なもの：Python 3（numpy, scipy, scikit-image, Pillow）、Node.js、元書体（Noto Serif JP / Noto Sans JP）
- 使う前にリポジトリの一番上で `npm install` を実行（opentype.js と clipper-lib が入ります）。
- エンジンは `src/engine.js`（index.html に組み込まれているものと同じ）を使います。
