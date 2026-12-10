#!/bin/sh
# テストに使う元書体（Noto Serif JP の5ウェイト）を tests/fonts/ にダウンロードする
set -e
mkdir -p "$(dirname "$0")/fonts"
for w in ExtraLight Light Regular Bold Black; do
  curl -sSfL -o "$(dirname "$0")/fonts/NotoSerifJP-$w.otf" "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Serif/SubsetOTF/JP/NotoSerifJP-$w.otf"
done
echo "tests/fonts/ に5ファイルを入れました"
