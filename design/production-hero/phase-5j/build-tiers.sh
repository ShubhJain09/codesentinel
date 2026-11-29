#!/bin/bash
# Run from the repository root. KTX 4.4.2's toktx is an offline build tool.
set -euo pipefail
encoder=${1:?Path to toktx required}
scratch=${2:?Writable scratch directory required}
mkdir -p "$scratch"
master=design/production-hero/phase-5i1/evidence/master-textures
phase=design/production-hero/phase-5j
output=design/artwork/code-detective-3d/production-hero
node design/production-hero/phase-5i1/prepare_master_glb.mjs \
  design/artwork/code-detective-3d/performance-v2/code-detective-performance-v2-experimental.glb \
  "$scratch/master-raw.glb" "$master"

encode() {
  local name=$1 input=$2 transfer=$3 threads=$4
  shift 4
  /usr/bin/time -p "$encoder" --t2 --genmipmap --filter lanczos3 --assign_oetf "$transfer" --threads "$threads" \
    "$@" "$scratch/$name.ktx2" "$master/$input.png" > "$scratch/$name.log" 2>&1
}

encode emblem 0 srgb 5 --encode uastc --uastc_quality 2 --zcmp 9
encode ultra-color 1 srgb 5 --encode uastc --uastc_quality 2 --uastc_rdo_l 0.65 --zcmp 9
encode ultra-data-1536 2 linear 4 --resize 1536x1536 --encode uastc --uastc_quality 2 --uastc_rdo_l 1.35 --zcmp 12
encode balanced-color 1 srgb 5 --resize 1536x1536 --encode uastc --uastc_quality 2 --uastc_rdo_l 1.2 --zcmp 9
encode balanced-data 2 linear 5 --resize 1024x1024 --encode uastc --uastc_quality 2 --uastc_rdo_l 1.2 --zcmp 9
encode efficient-color 1 srgb 5 --resize 1280x1280 --encode etc1s --qlevel 255 --clevel 4
encode efficient-data 2 linear 5 --resize 768x768 --encode uastc --uastc_quality 2 --uastc_rdo_l 1.4 --zcmp 9
node "$phase/pack-tiers.mjs" "$scratch/master-raw.glb" "$scratch" "$output" > "$phase/evidence/asset-inventory.json"

if [[ ${3:-} == comparison ]]; then
  encode ultra-color-etc1s 1 srgb 6 --encode etc1s --qlevel 255 --clevel 5
  encode efficient-color-uastc 1 srgb 5 --resize 1280x1280 --encode uastc --uastc_quality 2 --uastc_rdo_l 1.2 --zcmp 9
  node "$phase/pack-tiers.mjs" "$scratch/master-raw.glb" "$scratch" "$scratch/comparison" > "$scratch/codec-candidates.json"
fi
