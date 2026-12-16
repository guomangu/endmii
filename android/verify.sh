#!/usr/bin/env bash
# Contrôles statiques du paquet final signé, sans installation sur appareil.
set -euo pipefail
export LC_ALL=C.UTF-8

fail() { printf 'APK GUUU : %s\n' "$*" >&2; exit 1; }
[[ $# == 1 ]] || fail 'usage : bash android/verify.sh fichier.apk'
[[ -f $1 && -r $1 && -s $1 ]] || fail 'fichier absent, vide ou illisible'
apk=$(realpath -e -- "$1")
tools="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}/build-tools/36.0.0"
for tool in aapt zipalign apksigner; do
    [[ -x "$tools/$tool" ]] || fail "outil manquant : $tools/$tool"
done

"$tools/zipalign" -c -P 16 4 "$apk" || fail 'alignement incorrect'
"$tools/apksigner" verify --verbose --print-certs "$apk" || fail 'signature invalide'

badging=$("$tools/aapt" dump badging "$apk")
permissions=$("$tools/aapt" dump permissions "$apk")
manifest=$("$tools/aapt" dump xmltree "$apk" AndroidManifest.xml)
files=$("$tools/aapt" list "$apk")
grep -Eq "^package: name='app[.]guuu[.]android'( |$)" <<<"$badging" || fail 'identifiant inattendu'
grep -Fxq "sdkVersion:'28'" <<<"$badging" || fail 'API minimale différente de 28'
grep -Fxq "targetSdkVersion:'36'" <<<"$badging" || fail 'API cible différente de 36'
grep -Eq "^application(-icon-[0-9]+:|: .*icon=)'res/drawable(-[^/]+)?/guuu[.](png|webp|xml)'" <<<"$badging" ||
    fail 'icône guuu non référencée'
grep -Eq '^res/drawable(-[^/]+)?/guuu[.](png|webp|xml)$' <<<"$files" || fail 'ressource guuu absente'
grep -Fxq 'classes.dex' <<<"$files" || fail 'classes.dex absent'

# Vérifier aussi les variantes uses-permission-sdk-* dans le manifeste compilé.
[[ $(grep -Ec '^[[:space:]]*E: uses-permission([[:space:]]|-)' <<<"$manifest") == 1 ]] ||
    fail 'une seule permission autorisée'
grep -Eq "^uses-permission: (name='android[.]permission[.]INTERNET'|android[.]permission[.]INTERNET)$" <<<"$permissions" ||
    fail 'permission INTERNET absente ou restreinte'

# Seuls les attributs de l’application comptent, jamais ceux de ses enfants.
application=$(awk '
    /^[[:space:]]*E: application / {found=1; next}
    found && /^[[:space:]]*E:/ {exit}
    found {print}
' <<<"$manifest")
for flag in allowBackup usesCleartextTraffic debuggable; do
    grep -Eq "^[[:space:]]*A: android:$flag[(]0x[[:xdigit:]]+[)]=[(]type 0x12[)]0x0+$" <<<"$application" ||
        fail "android:$flag doit être explicitement désactivé"
done
printf 'GUUU Android vérifié : API 28 à cible 36, INTERNET uniquement, manifeste, ressources, alignement et signature valides.\n'
