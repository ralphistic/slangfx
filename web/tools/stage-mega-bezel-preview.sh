#!/usr/bin/env bash
set -euo pipefail
# An isolated preview under /mega-bezel-preview/, never replacing v5 or docs.
cd "$(dirname "$0")/../.."
revision=1f5c085282c2e61fb229cec50a542cfba04f76e8
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/src"
git fetch --depth=1 origin "$revision"
git archive FETCH_HEAD | tar -x -C "$tmp/src"
bash "$tmp/src/web/tools/import-mega-bezel.sh"
# Compile exact original shaders on a desktop GitHub runner, not the iPhone.
npm ci --prefix "$tmp/src/web" --no-audit --no-fund


destination="_site/mega-bezel-preview"
sudo mkdir -p "$destination/web" "$destination/shaders"
sudo cp -r "$tmp/src/web/demo" "$tmp/src/web/src" "$tmp/src/web/vendor" "$destination/web/"
sudo cp -r "$tmp/src/shaders/upstream" "$destination/shaders/upstream"
node "$tmp/src/web/tools/precompile-mega-bezel.mjs" "$destination/web/demo/precompiled"
sudo chmod -R a+rX "$destination/web/demo/precompiled"

sudo tee "$destination/index.html" >/dev/null <<'HTML'
<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mega Bezel preview</title>
<meta http-equiv="refresh" content="0;url=web/demo/offline-mega-bezel.html">
<a href="web/demo/offline-mega-bezel.html">Open experimental Mega Bezel exporter</a>
</html>
HTML
echo "Experimental Mega Bezel preview staged:"
sudo du -sh "$destination" || true
test -f "$destination/web/demo/offline-mega-bezel.html"
test -f "$destination/web/demo/mega-bezel-audio-passthrough.js"
test -f "$destination/web/demo/precompiled/manifest.json"
test -f "$destination/web/demo/mega-bezel-precompiled-loader.js"
test -f "$destination/shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__3__STD.slangp"
