#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
[[ $# == 2 && -n $1 && $2 =~ ^[[:alnum:]][[:alnum:].+_-]*$ && ${SOURCE_DATE_EPOCH:-} =~ ^[0-9]+$ ]] || {
  echo 'Usage: SOURCE_DATE_EPOCH=… bash packaging/web.sh OUT VERSION' >&2
  exit 2
}
mkdir -p -- "$1"
tmp=$(mktemp -d -- "$1/.web.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
root="$tmp/guuu-web"
mkdir -p "$root/portable" "$root/ui/assets" "$root/companion"
copy_asset(){
  [[ -f $1 && ! -L $1 ]] || { echo 'Ressource absente ou lien symbolique' >&2; exit 1; }
  install -m 0644 -- "$1" "$2/"
}
for dir in ui ui/dist ui/dist/assets web web/companion; do
  [[ -d $dir && ! -L $dir ]] || exit 1
done
copy_asset ui/dist/index.html "$root/ui"
for asset in ui/dist/assets/index-*.js ui/dist/assets/index-*.css ui/dist/assets/manrope-*.woff2; do
  [[ ${asset##*/} =~ ^(index-[a-zA-Z0-9_-]+\.(js|css)|manrope-[a-z-]+-[a-zA-Z0-9_-]+\.woff2)$ ]] || exit 1
  copy_asset "$asset" "$root/ui/assets"
done
for asset in portable/index.html portable/manifest.webmanifest portable/guuu-{192,512}.png portable/*.js portable/*.css portable/LICENSE.hash-wasm; do
  copy_asset "$asset" "$root/portable"
done
for asset in index.html style.css app.js windows.js; do
  copy_asset "web/companion/$asset" "$root/companion"
done
cat > "$root/README.md" <<'DOC'
# Clients web GUUU

Le dossier portable/ fonctionne seul sur une origine HTTPS de confiance. Il contacte directement les buckets compatibles CORS. Le kit chiffré de connexion fonctionne sans serveur de comptes. Ne déposez aucun identifiant dans les ressources. Le bouton de migration requiert le lien local du bureau.

Cette archive contient aussi les ressources compilées de l’interface complète dans
`ui/` et celles du lecteur en consultation dans `companion/`. Aucun serveur,
coffre ou identifiant n’est inclus.

Pour utiliser ces clients, installer la version correspondante de GUUU sur le
poste, déverrouiller le coffre et activer le web ou le compagnon. Le bureau sert
ses ressources intégrées sur deux serveurs privés distincts liés à 127.0.0.1.
Ouvrir uniquement le lien temporaire fourni dans un navigateur fiable du même
poste. Ne jamais le publier, le journaliser ou le partager. Quitter la session
puis vérifier son arrêt dans le bureau.

Pour une intégration, chaque dossier correspond à la racine de son serveur
privé avec ses propres routes authentifiées. Un hébergement statique ne donne
aucun accès au coffre. Le site public de téléchargement est séparé et ne doit
recevoir ni les API privées ni les liens temporaires.
DOC
tar --sort=name --format=gnu --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=rX' \
  --mtime="@$SOURCE_DATE_EPOCH" -C "$tmp" -cf - guuu-web | gzip -n > "$tmp/archive"
mv -T -- "$tmp/archive" "$1/guuu-web-$2.tar.gz"
