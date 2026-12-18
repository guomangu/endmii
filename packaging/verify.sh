#!/usr/bin/env bash
# Contrôle des paquets locaux sans installation ni lancement de leur contenu.
set -euo pipefail
export LC_ALL=C
umask 077
die() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# == 1 && -d $1 ]] || die 'Usage : bash packaging/verify.sh OUT'
out=$(realpath -e -- "$1")
cd "$(dirname "$0")/.."
rpm=guuu-0.1.0-10.fc44.x86_64.rpm
deb=guuu_0.1.0-10_amd64.deb
linux=guuu-0.1.0-linux-x86_64.tar.gz
web=guuu-web-0.1.0.tar.gz
packages=("$rpm" "$deb" "$linux" "$web")
for file in SHA256SUMS "${packages[@]}"; do
    [[ -s $out/$file && -f $out/$file && ! -L $out/$file ]] || die "Fichier absent ou indirect : $file"
done
# Contrôler les noms avant de permettre à sha256sum de lire le manifeste.
(
    cd "$out"
    awk 'substr($0,1,64) !~ /^[0-9a-f]+$/ || substr($0,65) !~ /^ [ *][a-zA-Z0-9._-]+$/ {exit 1} {print substr($0,67)}' SHA256SUMS |
        sort | diff -u <(printf '%s\n' "${packages[@]}" | sort) -
    sha256sum --strict --check SHA256SUMS
)

mkdir -p target
work=$(mktemp -d "$PWD/target/verify.XXXXXXXX")
trap 'find "$work" -depth -delete' EXIT
mkdir "$work"/{rpm,deb,linux,web}
rpm -qp --requires "$out/$rpm" > "$work/requires"
for dep in /usr/bin/secret-tool gnome-keyring dbus; do
    grep -Fxq "$dep" "$work/requires" || die "Dépendance RPM absente : $dep"
done
[[ ", $(dpkg-deb -f "$out/$deb" Depends), " == *", libsecret-tools,"* ]] || die 'libsecret-tools absent du DEB'
[[ ", $(dpkg-deb -f "$out/$deb" Recommends), " == *", gnome-keyring,"* ]] || die 'gnome-keyring non recommandé par le DEB'
rpm2cpio "$out/$rpm" | (cd "$work/rpm" && cpio -idm --quiet --no-absolute-filenames)
[[ $(dpkg-deb -f "$out/$deb" Suggests) == "python3-venv, nodejs (>= 22)" ]]
dpkg-deb -x "$out/$deb" "$work/deb"
tar --no-same-owner -xzf "$out/$linux" -C "$work/linux"
tar --no-same-owner -xzf "$out/$web" -C "$work/web"

# Les comparaisons incluent les noms cachés et refusent les liens et fichiers spéciaux.
check_inventory() {
    local root=$1
    shift
    [[ -d $root && ! -L $root ]] || die "Racine invalide : $root"
    [[ -z $(find "$root" ! -type d ! -type f -print -quit) ]] || die "Entrée non régulière : $root"
    find "$root" -type f -printf '%P\0' | sort -z | cmp - <(printf '%s\0' "$@" | sort -z)
}

files=(usr/bin/guuu-desktop usr/bin/guuu usr/share/icons/hicolor/256x256/apps/guuu.png
       usr/share/applications/guuu.desktop usr/share/doc/guuu/README.md usr/share/doc/guuu/LICENSE.xmldom)
sources=(target/desktop/release/guuu-desktop target/release/guuu desktop/icon.png
         packaging/guuu.desktop packaging/USAGE.md ui/transfer/LICENSE.xmldom)
for format in rpm deb linux; do
    root=$work/$format
    prefix=''
    if [[ $format == linux ]]; then prefix=guuu-0.1.0/; fi
    launcher="$root/${prefix}usr/share/applications/guuu.desktop"
    desktop-file-validate "$launcher"
    grep -Fxq 'Actions=Desktop;' "$launcher"
    grep -Fxq '[Desktop Action Desktop]' "$launcher"
    if [[ $format == linux ]]; then
        sources[3]=packaging/guuu-portable.desktop
        sources[4]=packaging/USAGE-portable.md
        [[ $(grep '^Exec=' "$launcher") == $'Exec=guuu-desktop --drive %u\nExec=guuu-desktop' ]]
    else
        [[ $(grep '^Exec=' "$launcher") == $'Exec=/usr/bin/guuu-desktop --drive %u\nExec=/usr/bin/guuu-desktop' ]]
    fi
    check_inventory "$root" "${files[@]/#/$prefix}"
    for i in "${!files[@]}"; do
        item=$root/$prefix${files[i]}
        cmp -- "${sources[i]}" "$item"
        if [[ ${files[i]} == usr/bin/* ]]; then
            [[ -x $item ]] || die "Exécutable sans permission : $item"
        fi
    done
    printf '%s validé, six fichiers identiques aux sources.\n' "$format"
done

python3 packaging/check-drive.py "$work/deb/usr/bin/guuu-desktop"
python3 - "$work/deb/usr/bin/guuu-desktop" <<'CHECK'
import mmap, pathlib, sys
runner = pathlib.Path("target/transfer/runner.cjs").read_bytes()
with open(sys.argv[1], "rb") as binary, mmap.mmap(binary.fileno(), 0, access=mmap.ACCESS_READ) as app:
    if not runner or app.find(runner) < 0:
        sys.exit("Moteur de transfert absent ou périmé dans le bureau empaqueté.")
CHECK

client=$work/web/guuu-web
assets=(guuu-web/README.md guuu-web/ui/index.html)
[[ -s $client/README.md ]] || die 'Notice web absente'
cmp -- ui/dist/index.html "$client/ui/index.html"
for asset in ui/dist/assets/index-*.js ui/dist/assets/index-*.css ui/dist/assets/manrope-*.woff2; do
    cmp -- "$asset" "$client/ui/assets/${asset##*/}"
    assets+=("guuu-web/ui/assets/${asset##*/}")
done
for file in portable/index.html portable/manifest.webmanifest portable/guuu-{192,512}.png portable/*.js portable/*.css portable/LICENSE.hash-wasm; do
    cmp -- "$file" "$client/$file"
    assets+=("guuu-web/$file")
done
for file in index.html style.css app.js windows.js; do
    cmp -- "web/companion/$file" "$client/companion/$file"
    assets+=("guuu-web/companion/$file")
done
check_inventory "$work/web" "${assets[@]}"
echo 'Archive web validée, interface et compagnon identiques aux ressources locales.'
