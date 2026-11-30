#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# The new preview is isolated. Production v5 and the pinned old preview stay untouched.
revision=8463115ef3aef4dcf7ff29ceff7aef4095219806
shader_revision=6d0e909fa7eb67887405a29f767078f162b6bf80
bundle_run=46334818719
run_status="$(gh api repos/ralphistic/slangfx/actions/runs/$bundle_run)"
test "$(jq -r .head_sha <<<"$run_status")" = "$shader_revision"
test "$(jq -r .conclusion <<<"$run_status")" = success
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/src" "$tmp/bundle"
git fetch --depth=1 origin "$revision"
git archive FETCH_HEAD | tar -xf - -C "$tmp/src"
bash "$tmp/src/web/tools/import-mega-bezel.sh"
gh run download "$bundle_run" --repo ralphistic/slangfx \
  --name mega-bezel-precompiled-bundle-2048 --dir "$tmp/bundle"
bundle="$tmp/bundle/mega-bezel-std.json"
test -s "$bundle"
node -e 'const b=require(process.argv[1]);if(b.version!==1 || !b.preset.endsWith("MBZ__3__STD.slangp") || Object.keys(b.modules).length<30)process.exit(1)' "$bundle"
# No shader compiler, importer or rendering-engine differences between these two
# revisions; the precompiled bundle belongs to the identical upstream STD program.
diff="$(gh api repos/ralphistic/slangfx/compare/$shader_revision...$revision --jq '.files[].filename')"
if grep -Eq '^(web/src/|web/tools/import-mega-bezel.sh|web/tests/mega-bezel-precompile.mjs|shaders/)' <<<"$diff"; then
  echo "Incompatible precompiled bundle: shader or engine changed" >&2; exit 1
fi
version="mega-bezel-next-${revision:0:12}"
destination="_site/$version"
sudo mkdir -p "$destination/web" "$destination/shaders" "$destination/web/generated"
sudo cp -r "$tmp/src/web/demo" "$tmp/src/web/src" "$tmp/src/web/vendor" "$destination/web/"
sudo cp -r "$tmp/src/shaders/upstream" "$destination/shaders/"
sudo cp "$bundle" "$destination/web/generated/mega-bezel-std.json"
sudo tee "$destination/index.html" >/dev/null <<'HTML'
<!doctype html><html lang="en"><meta charset="utf-8">
<title>Mega Bezel exporter — experimental</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=web/demo/offline-mega-bezel.html">
<a href="web/demo/offline-mega-bezel.html">Open Mega Bezel exporter</a>
</html>
HTML
sudo mkdir -p "_site/mega-bezel-next"
sudo tee "_site/mega-bezel-next/index.html" >/dev/null <<HTML
<!doctype html><html lang="en"><meta charset="utf-8">
<title>Mega Bezel next — preview</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=../$version/web/demo/offline-mega-bezel.html">
<a href="../$version/web/demo/offline-mega-bezel.html">Open experimental iPhone exporter</a>
</html>
HTML
test -s "$destination/web/generated/mega-bezel-std.json"
test -f "$destination/shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__3__STD.slangp"
test -f "$destination/web/demo/offline-mega-bezel.js"
echo "ISOLATED_NEXT_PREVIEW_STAGED $version"
