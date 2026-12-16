#!/usr/bin/env bash
set -euo pipefail
umask 077
ulimit -c 0
cd "$(dirname "$0")/.."
suite=$(cargo test --manifest-path desktop/Cargo.toml --locked -j2 --no-run --message-format=json | python3 -c '
import json, sys
paths = [m["executable"] for m in map(json.loads, sys.stdin)
         if m.get("executable") and m["profile"]["test"]]
if len(paths) != 1:
    sys.exit("Binaire de test ambigu ou absent")
import os
print(os.path.abspath(paths[0]))
')
[[ -x "$suite" ]]
[[ $(stat -f -c %T /dev/shm) == tmpfs ]] || exit 1
home=$(mktemp -d /dev/shm/guuu.XXXXXXXX)
trap 'python3 -c "import shutil, sys; shutil.rmtree(sys.argv[1])" "$home"' EXIT
mkdir "$home/run"
env -i HOME="$home" TMPDIR="$home" XDG_RUNTIME_DIR="$home/run" PATH=/usr/bin:/bin \
    dbus-run-session -- bash -euo pipefail -c '
    cd "$HOME"
    [[ -n "$DBUS_SESSION_BUS_ADDRESS" ]]
    export GUUU_ISOLATED=1
    openssl rand -hex 32 | tr -d "\n" |
        gnome-keyring-daemon --unlock --components=secrets >/dev/null
    "$1" --ignored isolated_recovery 2>&1 | grep -E "^test result: ok\. [1-9][0-9]* passed;" >/dev/null
' guuu-recovery "$suite" || {
    echo "Échec de la validation de la restauration isolée" >&2
    exit 1
}
echo "Restauration isolée validée"
