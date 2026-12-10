#!/bin/sh
# テストに使う元書体（Noto Serif JP と Noto Sans JP の各5ウェイト）を tests/fonts/ にダウンロードする
set -e
mkdir -p "$(dirname "$0")/fonts"
for w in ExtraLight Light Regular Bold Black; do
  curl -sSfL -o "$(dirname "$0")/fonts/NotoSerifJP-$w.otf" "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Serif/SubsetOTF/JP/NotoSerifJP-$w.otf"
done
for w in Thin Light Regular Bold Black; do
  curl -sSfL -o "$(dirname "$0")/fonts/NotoSansJP-$w.otf" "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/SubsetOTF/JP/NotoSansJP-$w.otf"
done
echo "tests/fonts/ に10ファイル（明朝5・ゴシック5）を入れました"
