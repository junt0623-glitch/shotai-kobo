#!/bin/sh
# テストに使う元書体（Noto Serif JP と Noto Sans JP の各5ウェイト、Googleフォント3ファイル）を tests/fonts/ にダウンロードする
set -e
mkdir -p "$(dirname "$0")/fonts"
for w in ExtraLight Light Regular Bold Black; do
  curl -sSfL -o "$(dirname "$0")/fonts/NotoSerifJP-$w.otf" "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Serif/SubsetOTF/JP/NotoSerifJP-$w.otf"
done
for w in Thin Light Regular Bold Black; do
  curl -sSfL -o "$(dirname "$0")/fonts/NotoSansJP-$w.otf" "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/SubsetOTF/JP/NotoSansJP-$w.otf"
done
# インターネットの一覧（Noto Serif JP 7太さ）のテスト用に、残りの2太さ
for w in Medium SemiBold; do
  curl -sSfL -o "$(dirname "$0")/fonts/NotoSerifJP-$w.otf" "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Serif/SubsetOTF/JP/NotoSerifJP-$w.otf"
done
# Googleフォントのテスト用（Klee One 2ファイル、さわらび明朝 1ファイル）
mkdir -p "$(dirname "$0")/fonts/gf"
for f in kleeone/KleeOne-Regular kleeone/KleeOne-SemiBold sawarabimincho/SawarabiMincho-Regular; do
  curl -sSfL -o "$(dirname "$0")/fonts/gf/$(basename $f).ttf" "https://raw.githubusercontent.com/google/fonts/main/ofl/$f.ttf"
done
echo "tests/fonts/ に15ファイル（明朝7・ゴシック5・Googleフォント3）を入れました"
