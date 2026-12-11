#!/bin/sh
set -eu

if [ "$#" -lt 3 ]; then
  echo "Usage: run_compare.sh BEFORE.fig AFTER.fig OUTPUT_DIR [options]" >&2
  exit 2
fi

command -v node >/dev/null 2>&1 || { echo "node is required" >&2; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "npm is required" >&2; exit 1; }
command -v magick >/dev/null 2>&1 || { echo "ImageMagick (magick) is required" >&2; exit 1; }

before_file=$1
after_file=$2
output_dir=$3
shift 3

skill_script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
task_temp_dir=$(mktemp -d)
trap 'rm -rf "$task_temp_dir"' EXIT HUP INT TERM

npm install --prefix "$task_temp_dir" --silent --no-audit --no-fund @grida/refig@0.0.7
node "$skill_script_dir/patch_refig.mjs" "$task_temp_dir/node_modules/@grida/refig/dist"
REFIG_MODULE_PATH="$task_temp_dir/node_modules/@grida/refig/dist/index.mjs" \
  node "$skill_script_dir/compare_versions.mjs" "$before_file" "$after_file" "$output_dir" "$@"
