#!/usr/bin/env bash
# The root-level ZIP is shared by Linux packaging and standalone web builds.
set -euo pipefail
[[ $# == 1 && -d $1 ]] || { echo 'Usage: bash packaging/web.sh OUT' >&2; exit 2; }
exec python3 "$(dirname -- "$0")/static-zip.py" "$1/guuu-web.zip"
