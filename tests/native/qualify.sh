#!/usr/bin/env bash
set -euo pipefail
here=$(dirname -- "$(realpath -- "$0")")
exec bash "$here/isolated.sh" local "${1:-$here/../../target/desktop/debug/guuu-desktop}"
