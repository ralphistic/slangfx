#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
revision=02bf134555c4595bd6b69be89feaff923da83754
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git init -q "$tmp/upstream"
git -C "$tmp/upstream" remote add origin https://github.com/libretro/slang-shaders.git
git -C "$tmp/upstream" fetch --depth=1 origin "$revision"
git -C "$tmp/upstream" checkout --detach FETCH_HEAD
mkdir -p shaders/upstream
# Preserve the complete upstream layout for cross-directory includes and textures.
git -C "$tmp/upstream" archive HEAD | tar -x -C shaders/upstream
printf '%s\n' "$revision" > shaders/upstream/UPSTREAM_REVISION
test -f shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__5__POTATO.slangp
test -f shaders/upstream/bezel/Mega_Bezel/Presets/MBZ__3__STD.slangp
