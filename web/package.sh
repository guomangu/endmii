#!/usr/bin/env bash
# Produire une distribution locale sans contacter de serveur.
set -euo pipefail
export LC_ALL=C
umask 077
fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ $# == 3 ]] || fail 'Usage : bash web/package.sh BINAIRE CLE_PRIVEE_ED25519 DOSSIER_NEUF'
site=$(dirname -- "$(realpath -- "$0")")
binary=$(realpath -e -- "$1")
key=$(realpath -e -- "$2")
[[ -f $binary && -x $binary && -f $key ]] || fail 'Binaire ou clé invalide.'
[[ ! -e $3 && ! -L $3 ]] || fail 'La destination existe déjà.'
out=$(realpath -m -- "$3")
parent=$(dirname -- "$out")
[[ -d $parent ]] || fail 'Le répertoire parent doit exister.'
if git -C "$parent" rev-parse --git-dir >/dev/null 2>&1; then
    fail 'Choisir une destination hors dépôt Git.'
fi
stage=$(mktemp -d -- "$parent/.guuu.XXXXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cd "$stage"
install -m 644 -- "$site/index.html" "$site/style.css" .
openssl pkey -in "$key" -pubout -out guuu-ed25519.pem
# SubjectPublicKeyInfo Ed25519, OID 1.3.101.112 puis BIT STRING de 32 octets.
prefix=$(openssl pkey -pubin -in guuu-ed25519.pem -outform DER | od -An -tx1 -N12 | tr -d ' \n')
[[ $prefix == 302a300506032b6570032100 ]] || fail 'Clé Ed25519 requise.'
install -m 755 -- "$binary" guuu-desktop
tar --format=ustar --owner=0 --group=0 --numeric-owner --mtime=@0 -cf - guuu-desktop | gzip -n > guuu-linux-x86_64.tar.gz
rm guuu-desktop
sha256sum guuu-linux-x86_64.tar.gz > SHA256SUMS
openssl pkeyutl -sign -inkey "$key" -rawin -in SHA256SUMS -out SHA256SUMS.sig
openssl pkeyutl -verify -pubin -inkey guuu-ed25519.pem -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
sha256sum -c SHA256SUMS
sha256sum guuu-ed25519.pem
chmod 644 -- guuu-* SHA256SUMS*
mv -nT -- "$stage" "$out"
[[ ! -d $stage ]] || fail 'La destination a changé.'
trap - EXIT
