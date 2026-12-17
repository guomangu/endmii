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
allowed=(INTERNET FOREGROUND_SERVICE FOREGROUND_SERVICE_MEDIA_PLAYBACK FOREGROUND_SERVICE_DATA_SYNC WAKE_LOCK POST_NOTIFICATIONS)
[[ $(grep -Ec '^[[:space:]]*E: uses-permission([[:space:]]|-)' <<<"$manifest") == ${#allowed[@]} ]] ||
    fail 'liste de permissions inattendue'
for name in "${allowed[@]}"; do
    grep -Fxq "uses-permission: name='android.permission.$name'" <<<"$permissions" ||
        fail "permission absente ou restreinte : $name"
done

# Deux services internes, types distincts. Aucune exposition ni relance hors tâche.
[[ $(grep -Ec '^[[:space:]]*E: service ' <<<"$manifest") == 2 ]] || fail 'services inattendus'
for type in 1 2; do
    name='.WorkService'
    if [[ $type == 1 ]]; then name+='$Transfer'; fi
    service=$(awk -v name="\"$name\"" '
        /E: service / {inside=1; next}
        /E: / {inside=0; found=0}
        inside && /A: android:name[(]/ && index($0,name) {found=1}
        inside && found {print}
    ' <<<"$manifest")
    grep -Eq 'android:exported[(][^)]*[)]=[(]type 0x12[)]0x0+$' <<<"$service" || fail "service exposé : $name"
    grep -Eq 'android:stopWithTask[(][^)]*[)]=[(]type 0x12[)]0xffffffff$' <<<"$service" || fail "service persistant : $name"
    grep -Eq "android:foregroundServiceType[(][^)]*[)]=[(]type 0x11[)]0x$type$" <<<"$service" || fail "type inattendu : $name"
done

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
printf 'GUUU Android vérifié : API 28 à cible 36, six permissions autorisées et deux services privés, manifeste, ressources, alignement et signature valides.\n'
