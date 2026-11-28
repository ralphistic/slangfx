#!/usr/bin/env bash
set -euo pipefail
# An isolated preview under /mega-bezel-preview/, never replacing v5 or docs.
cd "$(dirname "$0")/../.."
revision=c8fbeceb764ec4ea77e9d66f5887bef5c3ae8ab3
validated_run=46194821114
# Only publish a bundle from the exact successful A/V regression run.
run_info=$(gh api repos/ralphistic/slangfx/actions/runs/$validated_run)
test "$(jq -r .head_sha <<<"$run_info")" = "$revision"
test "$(jq -r .conclusion <<<"$run_info")" = success
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/src"
git fetch --depth=1 origin "$revision"
git archive FETCH_HEAD | tar -x -C "$tmp/src"
bash "$tmp/src/web/tools/import-mega-bezel.sh"

destination="_site/mega-bezel-preview"
sudo mkdir -p "$destination/web" "$destination/shaders"
sudo cp -r "$tmp/src/web/demo" "$tmp/src/web/src" "$tmp/src/web/vendor" "$destination/web/"
mkdir -p "$tmp/generated"
if ! gh run download "$validated_run" --repo ralphistic/slangfx --name mega-bezel-precompiled-wgsl --dir "$tmp/generated"; then
  # Artifacts expire; regenerate from the same pinned, validated source.
  (
    cd "$tmp/src"
    npm install --no-save playwright
    npx playwright install --with-deps chromium
    python3 -m http.server 8765 > /tmp/mb-pages-compile.log 2>&1 &
    server=$!
    trap 'kill "$server" 2>/dev/null || true' EXIT
    for i in $(seq 1 40); do curl -fsS http://localhost:8765/web/demo/mega-bezel-precompile.html >/dev/null && break || sleep 0.25; done
    node web/tests/mega-bezel-precompile.mjs
  )
  cp "$tmp/src/web/generated/mega-bezel-std.json" "$tmp/generated/"
fi
test -s "$tmp/generated/mega-bezel-std.json"
sudo mkdir -p "$destination/web/generated"
sudo cp "$tmp/generated/mega-bezel-std.json" "$destination/web/generated/"
sudo cp -r "$tmp/src/shaders/upstream" "$destination/shaders/upstream"
sudo tee "$destination/index.html" >/dev/null <<'HTML'
<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mega Bezel preview</title>
<meta http-equiv="refresh" content="0;url=web/demo/offline-mega-bezel.html">
<a href="web/demo/offline-mega-bezel.html">Open experimental Mega Bezel exporter</a>
</html>
HTML
# Publish a revision-specific directory so Safari cannot mix old and new ES modules.
versioned="_site/mega-bezel-precompiled-${revision:0:12}"
sudo mkdir -p "$versioned"
sudo cp -a "$destination/." "$versioned/"
sudo sed -i 's|<h1>Mega Bezel · experimental video exporter</h1>|<h1>Mega Bezel · precompiled c8fbeceb764e</h1>|' "$versioned/web/demo/offline-mega-bezel.html"
test -s "$versioned/web/generated/mega-bezel-std.json"
grep -q 'precompiled c8fbeceb764e' "$versioned/web/demo/offline-mega-bezel.html"
grep -q 'precompiledModules:bundle.modules' "$versioned/web/demo/offline-mega-bezel.js"
grep -q 'Missing or invalid precompiled shader' "$versioned/web/src/engine.js"

echo "Experimental Mega Bezel preview staged:"
sudo du -sh "$destination" || true
test -f "$destination/web/demo/offline-mega-bezel.html"
test -f "$destination/web/demo/mega-bezel-audio-passthrough.js"
test -f "$destination/shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__3__STD.slangp"
