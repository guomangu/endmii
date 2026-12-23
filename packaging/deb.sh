#!/usr/bin/env bash
# Assemble le contenu déjà préparé sous STAGE/usr sans modifier ce répertoire.
set -euo pipefail
umask 022
export LC_ALL=C

die() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# == 3 ]] || die 'Usage: bash packaging/deb.sh STAGE OUT VERSION'
stage=$1
out=$2
version=$3
[[ $stage == /* && -d $stage/usr && ! -L $stage/usr ]] || die 'STAGE/usr absent ou invalide'
[[ $out == /* && -d $out ]] || die 'OUT doit être un dossier absolu existant'
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'Version attendue au format X.Y.Z'
[[ ${SOURCE_DATE_EPOCH:-} =~ ^[0-9]+$ ]] || die 'SOURCE_DATE_EPOCH requis'
stage=$(realpath -e -- "$stage/usr")
out=$(realpath -e -- "$out")
[[ $out/ != "$stage/"* ]] || die 'OUT doit être hors de STAGE/usr'

work=$(mktemp -d -- "$out/.guuu-deb.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
export TMPDIR="$work"
root=$work/root
install -d -m 0755 "$root/DEBIAN"
for item in bin/guuu bin/guuu-desktop share/applications/guuu.desktop \
    share/icons/hicolor/256x256/apps/guuu.png share/doc/guuu/README.md share/doc/guuu/LICENSE.xmldom; do
    [[ -f $stage/$item && $(realpath -e -- "$stage/$item") == "$stage/$item" ]] ||
        die "Entrée manquante ou indirecte : $item"
    mode=0644
    if [[ $item == bin/* ]]; then mode=0755; fi
    install -D -m "$mode" -- "$stage/$item" "$root/usr/$item"
done
python3 -B "$(dirname "$0")/legal_files.py" "$root/usr/share/doc/guuu"
cat >"$root/DEBIAN/control" <<CONTROL
Package: guuu
Version: $version-58
Architecture: amd64
Section: utils
Priority: optional
Maintainer: GUUU <guuu@localhost.invalid>
Depends: libc6 (>= 2.41), libgcc-s1, libgtk-3-0t64, libwebkit2gtk-4.1-0, libjavascriptcoregtk-4.1-0, libsoup-3.0-0, libglib2.0-0t64, libsecret-tools, zenity, ffmpeg (>= 7:7.1), util-linux, poppler-utils, python3, ca-certificates, gstreamer1.0-plugins-base, gstreamer1.0-plugins-good
Recommends: gnome-keyring, gstreamer1.0-libav, gstreamer1.0-plugins-bad
Suggests: python3-venv, nodejs (>= 22)
Description: GUUU encrypted desktop library for S3 storage
 Browse encrypted files, play media and manage S3 copies from a Linux desktop.
 A Secret Service session is required to unlock the local profile.
CONTROL
chmod 0644 "$root/DEBIAN/control"
find "$root" -exec touch -h -d "@$SOURCE_DATE_EPOCH" -- {} +
name="guuu_${version}-58_amd64.deb"
dpkg-deb --root-owner-group --threads-max=1 -Zxz -z6 --build "$root" "$work/$name"
mv -T -- "$work/$name" "$out/$name"
