#!/usr/bin/env bash
# tools/ogp.html を 1200x630 の ogp.png に書き出す（ミニPC / Git Bash で実行）
cd "$(dirname "$0")/.." || exit 1
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1200,630 --screenshot="$(pwd -W 2>/dev/null || pwd)/ogp.png" \
  "file:///$(pwd -W 2>/dev/null || pwd)/tools/ogp.html"
