#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
unset GUUU_S3_CONFIG GUUU_S3_CONFIGS GUUU_ISOLATED
export npm_config_fund=false
case "${1:---offline}" in
    --offline)
        export CARGO_NET_OFFLINE=true npm_config_offline=true
        online=0 ;;
    --online) online=1 ;;
    *) echo "Usage: tests/ci.sh [--offline|--online]" >&2; exit 2 ;;
esac

bash tests/app-link.sh
python3 -B packaging/test_preflight.py
python3 -B packaging/test_release.py
python3 -B -m unittest discover -s tests/docx
if git cat-file -e HEAD:portable 2>/dev/null; then
    python3 packaging/test_static_zip.py
fi
for dir in ui tests/browser; do
    (cd "$dir" && npm ci --no-audit)
done
(cd ui && npm run build)
if (( online )); then
    (cd tests/browser && ./node_modules/.bin/playwright install --with-deps chromium --only-shell)
fi

node --check desktop/src/keyring.js
node --test desktop/src/keyring.test.mjs
node --test tests/background.mjs
node --test tests/cloud-{conditions,mixed,storage,documents,text,drive-copy,drive-transfer,rich,rich-media,rich-image,import-once,s3-guard,transfer}.mjs
node tests/browser/cloud-documents.mjs
node tests/browser/cloud-rich.mjs
node tests/browser/cloud-rich-media.mjs
node tests/browser/drive-copy.mjs
node tests/browser/cloud-s3.mjs
node tests/browser/sync.mjs
node tests/browser/sync-offline.mjs
node tests/browser/sync-restart.mjs
node tests/browser/sync-archive.mjs
npm ci --prefix portable/team --ignore-scripts --no-audit
npm ci --prefix tests/studio --ignore-scripts --no-audit
npm run build --prefix tests/studio
# PDF chiffré v1/v2. Le rendu et les gestes sont vérifiés par la suite Studio.
node --test tests/cloud-pdf-notes.mjs
npm test --prefix tests/studio
node --test tests/team/rebuild-resume.test.mjs tests/team/recovery.test.mjs tests/team/history-state.test.mjs tests/team/browser-structured.test.mjs tests/team/project-links.test.mjs tests/team/board.test.mjs tests/team/project-board.test.mjs tests/team/project-advanced.test.mjs tests/team/reminders.test.mjs tests/team/project-calendar.test.mjs tests/team/task-description.test.mjs tests/team/project-description.test.mjs tests/team/project-client.test.mjs tests/team/pdf-client.test.mjs tests/team/rich-y.test.mjs tests/team/rich-client.test.mjs tests/team/portable.test.mjs tests/team/demo.mjs tests/team/permissions.test.mjs tests/team/web-signatures.test.mjs tests/team/snapshot.test.mjs tests/team/initialize.test.mjs tests/team/comments.test.mjs tests/team/presence.test.mjs tests/team/browser-rotate.test.mjs tests/team/browser-backup.test.mjs tests/team/browser-history.test.mjs tests/team/browser-rescue.test.mjs
node tests/browser/team.mjs
node tests/browser/team-clients.mjs
node tests/browser/mixed.mjs
node tests/browser/team-rich.mjs
node tests/browser/team-pdf.mjs
node tests/browser/team-project.mjs
node tests/browser/team-description.mjs
node tests/browser/team-calendar.mjs
node tests/browser/team-links.mjs
node tests/browser/team-board.mjs
node tests/browser/team-advanced.mjs
node tests/browser/team-reminders.mjs
node tests/browser/team-comments.mjs
node tests/browser/team-invite.mjs
node tests/browser/team-rotation.mjs
node tests/browser/team-members.mjs
node tests/browser/team-presence.mjs
node tests/browser/team-restart.mjs
node tests/browser/team-recovery.mjs
node tests/browser/team-rebuild.mjs
node tests/browser/team-structured.mjs
node tests/browser/team-rebuild-media.mjs
node tests/browser/team-rebuild.mjs --rescue
node tests/browser/team-snapshot.mjs
node tests/browser/team-proof.mjs
node tests/browser/team-transfer.mjs
node tests/browser/team-rich-transfer.mjs
node tests/browser/drive-transfer.mjs
node tests/browser/team-portable.mjs
node --test tests/browser/team-persistent.test.mjs
node --test tests/browser/team-attach.test.mjs
node tests/browser/team-attach.mjs
node tests/browser/team-persistent.mjs
node portable/tests/catalog-folders.mjs
node portable/tests/catalog-families.mjs
node --test desktop/src/local_state.test.mjs portable/tests/catalog-{summary,v5,format,grammar,repair,page,job,automatic,integration,art,relations,online,store,engine,corpus,additional,api,batch,resume,resume-integration,shop,cover-metadata,transport,knowledge,scheduler}.mjs
node --test tests/native-boundaries.mjs
node --test portable/tests/{security,avi-quality,remux-flow,viewer-container}.mjs
node --test portable/tests/{range-resume,playback-cycle}.mjs
node portable/tests/endurance.mjs short
node portable/tests/endurance.mjs playlist-short
# Use one private, byte-verified snapshot for all packaged Web scenarios.
(
    stage=$(mktemp -d)
    trap 'rm -rf -- "$stage"' EXIT
    zip="$stage/guuu-web.zip"
    if [[ -v GUUU_WEB_ZIP ]]; then
        [[ -f "$GUUU_WEB_ZIP" && ! -L "$GUUU_WEB_ZIP" ]] || {
            echo "Archive Web absente ou non régulière." >&2
            exit 1
        }
        cp -- "$GUUU_WEB_ZIP" "$zip"
    else
        bash packaging/web.sh "$stage"
    fi
    python3 -B packaging/static-zip.py --verify "$zip"
    if [[ -v GUUU_WEB_ZIP ]]; then python3 -B packaging/preflight.py "$zip"; fi
    web="$stage/extracted"
    python3 -B -m zipfile -e "$zip" "$web"
    node portable/tests/catalog-v5-browser.mjs
    node portable/tests/catalog-anime-browser.mjs
    node portable/tests/catalog-rails-browser.mjs
    for suite in centers-browser idb-browser shop-browser specialists-browser browser drive-browser; do
        CATALOG_WEB_DIR="$web" node "portable/tests/catalog-$suite.mjs"
    done
    node portable/tests/static-pwa.mjs "$web"
    node portable/tests/privacy-browser.mjs "$web"
    GUUU_TEST_WEB_ROOT="$web" node portable/tests/direct-pairing-browser.mjs
    node tests/browser/views.mjs "$web"
)
node tests/browser/capture-test.mjs --stress
node portable/tests/guarded-routes-browser.mjs
node --test portable/tests/{concurrent,refresh-rights,delegation,creation-policy,integrity,reconnect,audio-tags,artwork,appearance,access-code,access-file,share-pages,share-table,playback-log,pure,retry,archive,trust,vault,iam,invitation,account,transfers,sort,pgs,signing,opening,selection,preload,mp4,links,handoff,link-origin}.mjs
node --test --test-concurrency=2 portable/tests/{trash,trash-engine,handoff-desktop,direct-s3,direct-sharing,direct-pairing,guest-selection,browser-password,local-profiles,moved-invitation,descriptor-v2,owner-kit,migration-engine,journal-anchor,journal-index,native-journal,navigation,screen-wake}.mjs
(
    root=$(mktemp -d)
    ln -s "$PWD/portable" "$root/portable"
    python3 -m http.server 1420 --bind 127.0.0.1 --directory "$root" &
    server=$!
    trap 'kill "$server" 2>/dev/null || true; wait "$server" || true; unlink "$root/portable"; rmdir "$root"' EXIT
    for _ in {1..100}; do
        kill -0 "$server"
        if curl --noproxy '*' -fs http://127.0.0.1:1420/portable/ >/dev/null; then
            break
        fi
        sleep 0.1
    done
    kill -0 "$server"
    node portable/tests/direct-sharing-browser.mjs --code-only
    if [[ ${GUUU_TEST_FIREFOX:-0} == 1 ]]; then
        node portable/tests/direct-sharing-browser.mjs --firefox --code-only
        for suite in direct-sharing-browser direct-pairing-browser pairing-browser profile-transfer-browser directory-picker-browser; do
            node "portable/tests/$suite.mjs" --firefox
        done
    fi
    for suite in directory-picker-browser account-browser profile-transfer-browser relaunch entry-window-browser automation-browser form media artwork-browser media-range mp4-browser remux-browser verify trust-browser directory android-files invitation-browser login-mobile s3-drive trash-browser links-browser direct-sharing-browser direct-pairing-browser pairing-browser relay-browser \
        local-browser policies-browser password-browser keyring-browser settings-secrets windows-browser discovery moved-browser v2-browser migration-browser list-etags; do
        node "portable/tests/$suite.mjs"
    done
)

for manifest in Cargo.toml desktop/Cargo.toml; do
    cargo fmt --manifest-path "$manifest" --all -- --check
    cargo build --manifest-path "$manifest" --locked -j2
    cargo clippy --manifest-path "$manifest" --locked --all-targets -j2 -- -D warnings
    cargo test --manifest-path "$manifest" --locked -j2
done

if [[ $(uname -s) == Linux ]] && command -v dbus-run-session >/dev/null; then
    dbus-run-session -- env GUUU_ISOLATED_MPRIS=1 cargo test --manifest-path desktop/Cargo.toml --locked -j2 mpris::tests::isolated_bus -- --ignored --exact
fi

(
    cd ui
    ./node_modules/.bin/vite preview --host 127.0.0.1 --port 1420 --strictPort &
    server=$!
    trap 'kill "$server" 2>/dev/null || true; wait "$server" || true' EXIT
    for _ in {1..100}; do
        kill -0 "$server"
        if curl --noproxy '*' -fs http://127.0.0.1:1420/ >/dev/null; then
            break
        fi
        sleep 0.1
    done
    kill -0 "$server"
    curl --noproxy '*' -fsS http://127.0.0.1:1420/ >/dev/null
    cd ../tests/browser
    npm test
)

if (( online )); then
    cargo audit --file Cargo.lock
    for dir in ui tests/browser; do
        (cd "$dir" && npm audit --audit-level=low)
    done
else
    cargo audit --no-fetch --file Cargo.lock
    echo "Hors ligne, audit npm non exécuté."
fi
cargo audit --no-fetch --file desktop/Cargo.lock
cargo audit --no-fetch --file collaboration/Cargo.lock
