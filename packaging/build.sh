#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C TZ=UTC
umask 022
fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ $# == 1 && -n $1 && ! -e $1 && ! -L $1 ]] || fail 'Usage : bash packaging/build.sh DOSSIER_NEUF'
out=$(realpath -m -- "$1")
parent=$(dirname -- "$out")
[[ -d $parent ]] || fail 'Le répertoire parent doit exister.'
if git -C "$parent" rev-parse --git-dir >/dev/null 2>&1; then
    fail 'Choisir une destination hors dépôt Git.'
fi
cd "$(dirname -- "$(realpath -- "$0")")/.."
version=$(awk -F '"' '/^version = /{print $2;exit}' Cargo.toml)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $version == "$(awk -F '"' '/^version = /{print $2;exit}' desktop/Cargo.toml)" ]] || fail 'Versions différentes.'
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(git log -1 --format=%ct)}
[[ $SOURCE_DATE_EPOCH =~ ^[0-9]+$ ]] || fail 'Date invalide.'
work=$(mktemp -d /tmp/guuu-package.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
output="$work/out"
stage="$work/guuu-$version"
mkdir "$output"
for bin in target/release/guuu target/desktop/release/guuu-desktop; do
    [[ -f $bin && -x $bin && ! -L $bin ]] || fail 'Binaire release absent ou indirect.'
    readelf -h "$bin" | grep -q 'Machine:.*X86-64' || fail 'Architecture incompatible.'
    install -Dm755 "$bin" "$stage/usr/bin/${bin##*/}"
done
python3 packaging/check-drive.py "$stage/usr/bin/guuu-desktop"
desktop-file-validate packaging/guuu.desktop packaging/guuu-portable.desktop
install -Dm644 packaging/guuu-portable.desktop "$stage/usr/share/applications/guuu.desktop"
install -Dm644 desktop/icon.png "$stage/usr/share/icons/hicolor/256x256/apps/guuu.png"
install -Dm644 packaging/USAGE-portable.md "$stage/usr/share/doc/guuu/README.md"
install -Dm644 ui/transfer/LICENSE.xmldom "$stage/usr/share/doc/guuu/LICENSE.xmldom"
find "$stage" -exec touch -h -d "@$SOURCE_DATE_EPOCH" -- {} +
tar --sort=name --format=gnu --owner=0 --group=0 --numeric-owner --mtime="@$SOURCE_DATE_EPOCH" -C "$work" -cf - "guuu-$version" | gzip -n > "$output/guuu-$version-linux-x86_64.tar.gz"
bash packaging/web.sh "$output" "$version"
# Refuser la publication d’un ancien bureau avec un client web différent.
python3 - "$stage/usr/bin/guuu-desktop" "$output/guuu-web-$version.tar.gz" <<'CHECK'
import mmap, sys, tarfile
with open(sys.argv[1], "rb") as binary, mmap.mmap(binary.fileno(), 0, access=mmap.ACCESS_READ) as app, tarfile.open(sys.argv[2]) as archive:
    with open("target/transfer/runner.cjs", "rb") as source:
        runner = source.read()
    if not runner or app.find(runner) < 0:
        sys.exit("Moteur de transfert absent ou périmé, reconstruire le bureau après npm run build.")
    for asset in archive:
        # Only web origins expose OS installation. verify.sh compares their
        # exact manifest and icon bytes with the packaged Web archive.
        if asset.name in {"guuu-web/portable/"+name for name in
                          ("manifest.webmanifest","guuu-192.png","guuu-512.png")}:
            continue
        if asset.isfile() and not asset.name.endswith("LICENSE.hash-wasm") and asset.name.startswith(("guuu-web/ui/", "guuu-web/companion/", "guuu-web/portable/")):
            if not asset.size or app.find(archive.extractfile(asset).read()) < 0:
                sys.exit("Ressource web absente du bureau, reconstruire le binaire après Vue.")
CHECK
# Seuls les paquets système peuvent imposer un exécutable sous /usr/bin.
install -Dm644 packaging/guuu.desktop "$stage/usr/share/applications/guuu.desktop"
install -Dm644 packaging/USAGE.md "$stage/usr/share/doc/guuu/README.md"
find "$stage" -exec touch -h -d "@$SOURCE_DATE_EPOCH" -- {} +
bash packaging/rpm.sh "$stage" "$output" "$version"
bash packaging/deb.sh "$stage" "$output" "$version"
(cd "$output" && sha256sum -- *.rpm *.deb *.tar.gz > SHA256SUMS)
mv -nT -- "$output" "$out"
[[ ! -e $output ]] || fail 'Destination déjà occupée.'
