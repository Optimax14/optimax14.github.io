#!/bin/bash
# The cat's model as it is shipped, from the full one (the file Blender and the scripts here write):
#   scripts/cat/pack/pack.sh [source.glb]      (default: scripts/cat/model/cat.glb)
# writes client/public/cat/cat.glb (mesh, skeleton, 256 px coat; meshopt-compressed, no clips) and
# client/public/cat/anim.bin (the clips). Needs the network once, for @gltf-transform/cli.
set -e
cd "$(dirname "$0")/../../.."
SRC=${1:-scripts/cat/model/cat.glb}
T=$(mktemp -d)
G="npx --yes @gltf-transform/cli@4"
$G --version >/dev/null
M=$(ls -d ~/.npm/_npx/*/node_modules/meshoptimizer | head -1)
node scripts/cat/pack/pack.mjs "$SRC" $T/stripped.glb client/public/cat/anim.bin "$M"
$G prune $T/stripped.glb $T/a.glb | tail -1
$G resize $T/a.glb $T/b.glb --width 256 --height 256 | tail -1
$G meshopt $T/b.glb client/public/cat/cat.glb --level medium | tail -1
rm -r $T
ls -la client/public/cat/
