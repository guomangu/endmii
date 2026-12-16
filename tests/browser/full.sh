#!/usr/bin/env bash
set -euo pipefail
here=$(dirname -- "$(realpath -- "$0")")
exec bash "$here/../native/isolated.sh" web "${1:-$here/../../target/desktop/debug/guuu-desktop}"
