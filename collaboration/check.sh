#!/usr/bin/env bash
# Disposable PostgreSQL 18 journal. Never use a caller's server or credentials.
set -euo pipefail
cd -- "$(dirname -- "$0")"
umask 077
unset GUUU_DRIVE_PROVISION GUUU_S3_ENDPOINT GUUU_S3_ACCESS GUUU_S3_SECRET GUUU_OIDC_ISSUER GUUU_OIDC_JWKS GUUU_TEAM_ASSETS
for name in "${!PG@}"; do unset "$name"; done
export TMPDIR=/tmp
[[ $(postgres --version) == *" 18."* ]] || { echo "PostgreSQL 18 requis" >&2; exit 1; }
cargo fmt --check
[[ $# == 0 || ( $# == 1 && ( $1 == --drive-restore || $1 == --drive-restore-test || $1 == --recovery || $1 == --editor || $1 == --drive || $1 == --drive-test || $1 == --load || $1 == --notes || $1 == --notes-long ) ) ]] || exit 2
cargo test --locked --lib
cargo clippy --locked --all-targets -- -D warnings

root=$(mktemp -d /tmp/guuu-pg-XXXXXXXXX)
readonly root
export PGHOST="$root" PGDATA="$root/data" PGUSER=guuu PGDATABASE=guuu PGPORT=5432
cleanup() {
    if [[ -e "$PGDATA/postmaster.pid" ]]; then
        pg_ctl -D "$PGDATA" -m fast -w stop || {
            echo "Arrêt non confirmé, cluster conservé dans $root" >&2
            exit 1
        }
    fi
    rm -rf -- "$root"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

initdb -D "$PGDATA" -U guuu --encoding=UTF8 --no-locale --auth-local=trust --auth-host=reject
cat >> "$PGDATA/postgresql.conf" <<CONF
listen_addresses = ''
unix_socket_directories = '$root'
unix_socket_permissions = 0700
port = 5432
fsync = on
synchronous_commit = on
CONF
sql() { psql -X -w -v ON_ERROR_STOP=1 "$@"; }
start_cluster() {
    pg_ctl -D "$PGDATA" -l "$root/server.log" -w start
    local actual
    actual=$(sql -d postgres -Atc "SELECT current_setting('data_directory'),
      current_setting('unix_socket_directories'), current_setting('listen_addresses'),
      current_setting('fsync'), current_setting('synchronous_commit'),
      current_setting('server_version_num')::int / 10000, inet_server_addr() IS NULL")
    [[ "$actual" == "$PGDATA|$root||on|on|18|t" ]] || {
        echo "Isolation ou durabilité du cluster non confirmée" >&2
        exit 1
    }
}

start_cluster
sql -d postgres -c 'CREATE DATABASE guuu'
sql -f migrations/001.sql
sql -f migrations/002.sql
sql -f migrations/003.sql
sql -f migrations/004.sql
sql -f migrations/005.sql
sql -f migrations/006.sql
sql -f migrations/007.sql
sql -f migrations/008.sql
sql -f migrations/009.sql
sql -f migrations/010.sql
sql -f migrations/011.sql
sql -f migrations/012.sql
target=$(cargo metadata --format-version=1 --locked --no-deps | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).target_directory")
cargo build --profile pilot --locked --bin guuu-collaboration
if [[ ${1:-} == --drive-restore || ${1:-} == --drive-restore-test ]]; then
    node --test tests/recovery-private.test.mjs
    node tests/editor.mjs "$target/pilot/guuu-collaboration" "$1"
    exit 0
fi
if [[ ${1:-} == --drive || ${1:-} == --drive-test ]]; then
    node tests/editor.mjs "$target/pilot/guuu-collaboration" "$1"
    exit 0
fi
if [[ ${1:-} == --recovery ]]; then
    node --test tests/recovery-vault.test.mjs tests/recovery-objects.test.mjs
    GUUU_CHECK_ID=$(node -p "crypto.randomUUID()")
    printf %s "$GUUU_CHECK_ID" > "$root/restart-id"
    GUUU_CHECK_ID="$GUUU_CHECK_ID" node tests/http.mjs "$target/pilot/guuu-collaboration" --recovery
    exit 0
fi
if [[ ${1:-} == --editor ]]; then
    node tests/editor.mjs "$target/pilot/guuu-collaboration" --manual
    exit 0
fi
# The long outage is opt-in. CI exercises the same path with forced expiry.
if [[ ${1:-} != --load ]]; then
    GUUU_CHECK_ID=$(node -p "crypto.randomUUID()")
    printf %s "$GUUU_CHECK_ID" > "$root/restart-id"
    GUUU_CHECK_ID="$GUUU_CHECK_ID" node tests/notes.mjs "$target/pilot/guuu-collaboration" "${1:---notes}"
    rm -- "$root/restart-id"
    if [[ $# == 1 ]]; then exit 0; fi
fi
# Each fault injection consumes its own marker, including in the full CI run.
GUUU_CHECK_ID=$(node -p "crypto.randomUUID()")
printf %s "$GUUU_CHECK_ID" > "$root/restart-id"
GUUU_CHECK_ID="$GUUU_CHECK_ID" node tests/load.mjs "$target/pilot/guuu-collaboration"
if [[ ${1:-} == --load ]]; then exit 0; fi
cargo test --locked --test journal
sql -f tests/snapshots.sql
# An immediate shutdown forces WAL recovery on the next startup.
pg_ctl -D "$PGDATA" -m immediate -w stop
start_cluster
cargo test --locked --test journal -- --ignored --exact restart
# Bind the forced restart to this disposable cluster and this invocation.
GUUU_CHECK_ID=$(node -p "crypto.randomUUID()")
printf %s "$GUUU_CHECK_ID" > "$root/restart-id"
GUUU_CHECK_ID="$GUUU_CHECK_ID" node tests/http.mjs "$target/pilot/guuu-collaboration"
node tests/oidc.mjs "$target/pilot/guuu-collaboration"
node tests/editor.mjs "$target/pilot/guuu-collaboration"
node tests/editor.mjs "$target/pilot/guuu-collaboration" --drive-test
# Disaster recovery owns its source and shuts it down before restoring.
bash check.sh --recovery
bash check.sh --drive-restore-test
