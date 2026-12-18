#!/usr/bin/env bash
# Qualification before publication. No fetch, server, installer or upload.
set -euo pipefail
export GIT_NO_LAZY_FETCH=1 GIT_NO_REPLACE_OBJECTS=1 GIT_ALLOW_PROTOCOL=''
cd "$(dirname -- "$0")/.."
fail() { printf '%s\n' "$*" >&2; exit 1; }
case $#:${1-} in
    0:|1:--check-only) ;;
    *) fail 'Usage : bash packaging/validate-upgrade.sh [--check-only]' ;;
esac
rc=20e72f0a586a8809a9654905afccb25f9df4dc76b4f8a33b20a9310324101c48
[[ $(git rev-parse --show-object-format=storage) == sha256 ]] ||
    fail 'Le dépôt GUUU en format Git SHA-256 est requis.'
candidate=$(git rev-parse --verify 'HEAD^{commit}')
[[ $candidate != "$rc" ]] || fail 'HEAD correspond à RC17. Sélectionnez le commit candidat.'
git cat-file -e "$rc^{commit}" 2>/dev/null || fail "RC17 absente. Depuis un dépôt de confiance, lancer séparément :
git fetch --depth=1 --no-tags origin refs/tags/v0.1.0-rc17
Puis relancer cette vérification sans changer HEAD."
for revision in "$rc" "$candidate"; do
    [[ $(git cat-file commit "$revision" | git hash-object -t commit --stdin) == "$revision" ]] ||
        fail 'Empreinte de commit invalide.'
    # Probe exactly the subtree the two benches consume, even in a shallow clone.
    git archive --format=tar "$revision" portable >/dev/null ||
        fail 'Arbre portable incomplet. Vérifiez la disponibilité locale des deux révisions.'
done
printf 'RC17 %s\nHEAD %s\n' "$rc" "$candidate"
if [[ ${1-} == --check-only ]]; then
    echo 'Objets locaux vérifiés. Bancs non exécutés.'
    exit 0
fi
stable() {
    [[ $(git rev-parse --verify HEAD) == "$candidate" ]] || fail 'HEAD a changé pendant le contrôle.'
    git diff --quiet HEAD -- portable tests/browser ||
        fail 'Le client ou les bancs diffèrent de HEAD. Vérifiez la révision candidate.'
}
for bench in tests/browser/upgrade.mjs tests/browser/backups.mjs; do
    stable
    printf 'Exécution de %s\n' "$bench"
    node "$bench"
done
stable
printf 'Contrôles de compatibilité terminés sur %s\n' "$candidate"
