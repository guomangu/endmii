#!/usr/bin/env bash
set -euo pipefail
umask 077
ulimit -c 0
binary=$(realpath -e -- "$2")
cd "$(dirname "$0")"
[[ -x "$binary" && -f "$binary" ]]
[[ $(stat -f -c %T /dev/shm) == tmpfs ]]
xvfb=$(command -v Xvfb)
driver=$(command -v tauri-driver)
native=$(command -v WebKitWebDriver)
case "$1" in
    web)
        [[ -d ../browser/node_modules/playwright ]]
        command=("$(command -v node)" "$PWD/../browser/full.mjs" "$driver" "$native" "$binary")
        ;;
    local|drive)
        xdo=$(command -v xdotool)
        python=$(command -v python3)
        "$python" -I -c 'import cairo'
        command=("$python" -B -s "$PWD/qualify.py" "$driver" "$native" "$binary" "$xdo")
        if [[ $1 == drive ]]; then command+=(--drive); fi
        ;;
    *) exit 2 ;;
esac
browsers=${PLAYWRIGHT_BROWSERS_PATH:-"$HOME/.cache/ms-playwright"}
home=$(mktemp -d /dev/shm/guuu-full.XXXXXXXX)
trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$home"' EXIT
mkdir "$home/run"
cat > "$home/bus.conf" <<'BUS'
<busconfig>
  <type>session</type><listen>unix:tmpdir=/dev/shm</listen><auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*"/><allow receive_sender="*"/><allow own="*"/>
  </policy>
</busconfig>
BUS
# Un seul cookie par affichage jetable, généré avant l’allocation du numéro.
python3 - "$home/authority" <<'PY'
import os, sys
with open(sys.argv[1], 'xb') as f:
    f.write(b'\xff\xff')
    for field in [b'', b'', b'MIT-MAGIC-COOKIE-1', os.urandom(16)]:
        f.write(len(field).to_bytes(2, 'big') + field)
PY
env -i HOME="$home" TMPDIR="$home" PATH=/usr/bin:/bin LANG=C.UTF-8 \
    XDG_RUNTIME_DIR="$home/run" XDG_CONFIG_HOME="$home/config" XDG_DATA_HOME="$home/data" \
    XDG_CACHE_HOME="$home/cache" XDG_DATA_DIRS="${XDG_DATA_DIRS:-/usr/local/share:/usr/share}" \
    XAUTHORITY="$home/authority" GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 \
    GTK_USE_PORTAL=0 GIO_USE_VFS=local NO_AT_BRIDGE=1 GUUU_ISOLATED=1 \
    GUUU_TEST_XDO_LIBDIR="${GUUU_TEST_XDO_LIBDIR:-}" PLAYWRIGHT_BROWSERS_PATH="$browsers" \
    dbus-run-session --config-file="$home/bus.conf" -- bash -euo pipefail -c '
    cd "$HOME"
    "$1" -displayfd 3 -screen 0 1440x960x24 -nolisten tcp -auth "$XAUTHORITY" 3>display >/dev/null 2>&1 &
    xvfb=$!
    trap "kill $xvfb 2>/dev/null || true" EXIT
    for _ in {1..100}; do
        [[ -s display ]] && break
        kill -0 "$xvfb"
        sleep 0.1
    done
    read -r number < display
    export DISPLAY=":$number"
    openssl rand -hex 32 | tr -d "\n" |
        gnome-keyring-daemon --unlock --components=secrets >/dev/null
    shift
    "$@"
' guuu-full "$xvfb" "${command[@]}"
