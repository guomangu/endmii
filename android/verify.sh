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
certificates=$("$tools/apksigner" verify --verbose --print-certs "$apk") || fail 'signature invalide'

printf '%s\n' "$certificates"
release=${GUUU_VERIFY_RELEASE:-0}
if [[ ${GUUU_ISOLATED_TEST:-0} != 1 && ${apk##*/} == guuu-android.apk ]]; then release=1; fi
if [[ $release == 1 ]]; then
    expected=dbfdbe46072f7bc48530c2e1d1d7b8128e8eab5bc0b20352ba8aa29f7b43bd7b
    grep -Fxq "Signer #1 certificate SHA-256 digest: $expected" <<<"$certificates" || fail 'certificat de distribution différent de RC17'
    grep -Fxq 'Number of signers: 1' <<<"$certificates" || fail 'nombre de signataires inattendu'
fi

badging=$("$tools/aapt" dump badging "$apk")
permissions=$("$tools/aapt" dump permissions "$apk")
manifest=$("$tools/aapt" dump xmltree "$apk" AndroidManifest.xml)
files=$("$tools/aapt" list "$apk")
grep -Fq "versionCode='57' versionName='0.1.0-rc57'" <<<"$badging" || fail 'version inattendue'
component_prefix=''
if [[ ${GUUU_ISOLATED_TEST:-0} == 1 ]]; then
    component_prefix=app.guuu.android
    grep -Eq "^package: name='app[.]guuu[.]android[.]qualification'( |$)" <<<"$badging" || fail 'paquet de test non isolé'
    grep -Fq "launchable-activity: name='app.guuu.android.MainActivity'" <<<"$badging" || fail 'lanceur de test absent'
    if grep -Eq 'E: data |android.intent.action.VIEW|android:autoVerify' <<<"$manifest"; then fail 'association externe du test'; fi
else
    grep -Eq "^package: name='app[.]guuu[.]android'( |$)" <<<"$badging" || fail 'identifiant inattendu'
    [[ $(grep -Ec 'E: data ' <<<"$manifest") == 2 ]] || fail 'association ambiguë'
    [[ $(grep -Ec 'android:autoVerify[(]' <<<"$manifest") == 2 ]] || fail 'filtres non séparés'
    grep -Eq 'android:autoVerify[(][^)]*[)]=[(]type 0x12[)]0x0$' <<<"$manifest" || fail 'lancement vide absent'
    grep -Eq 'android:autoVerify[(][^)]*[)]=[(]type 0x12[)]0xffffffff' <<<"$manifest" || fail 'autoVerify absent'
    for name in android.intent.action.VIEW android.intent.category.DEFAULT android.intent.category.BROWSABLE; do
        grep -Fq "=\"$name\"" <<<"$manifest" || fail "intention absente : $name"
    done
    for pair in scheme=https host=guuu.fr path=/s/ scheme=guuu host=open; do
        grep -E "android:${pair%%=*}[(]" <<<"$manifest" | grep -Fq "=\"${pair#*=}\"" || fail "association invalide : $pair"
    done
fi
grep -Fxq "sdkVersion:'28'" <<<"$badging" || fail 'API minimale différente de 28'
grep -Fxq "targetSdkVersion:'36'" <<<"$badging" || fail 'API cible différente de 36'
grep -Eq "^application(-icon-[0-9]+:|: .*icon=)'res/drawable(-[^/]+)?/guuu[.](png|webp|xml)'" <<<"$badging" ||
    fail 'icône guuu non référencée'
grep -Eq '^res/drawable(-[^/]+)?/guuu[.](png|webp|xml)$' <<<"$files" || fail 'ressource guuu absente'
grep -Fxq 'classes.dex' <<<"$files" || fail 'classes.dex absent'

if grep -Fq 'android.permission.RECORD_AUDIO' <<<"$permissions"$'\n'"$manifest"; then
    fail 'accès au microphone interdit (RECORD_AUDIO)'
fi
# Vérifier aussi les variantes uses-permission-sdk-* dans le manifeste compilé.
allowed=(INTERNET FOREGROUND_SERVICE FOREGROUND_SERVICE_MEDIA_PLAYBACK FOREGROUND_SERVICE_DATA_SYNC WAKE_LOCK POST_NOTIFICATIONS ACCESS_NETWORK_STATE RUN_USER_INITIATED_JOBS)
[[ $(grep -Ec '^[[:space:]]*E: uses-permission([[:space:]]|-)' <<<"$manifest") == ${#allowed[@]} ]] ||
    fail 'liste de permissions inattendue'
for name in "${allowed[@]}"; do
    grep -Fxq "uses-permission: name='android.permission.$name'" <<<"$permissions" ||
        fail "permission absente ou restreinte : $name"
done

# Deux services au premier plan, un JobService et son récepteur interne.
[[ $(grep -Ec '^[[:space:]]*E: service ' <<<"$manifest") == 3 ]] || fail 'services inattendus'
[[ $(grep -Ec '^[[:space:]]*E: receiver ' <<<"$manifest") == 1 ]] || fail 'récepteurs inattendus'
private_component() {
    local component
    component=$(awk -v element="$1" -v name="\"${component_prefix}$2\"" '
        $1=="E:" {inside=($2==element); found=0}
        inside && /A: android:name[(]/ && index($0,name) {found=1}
        inside && found {print}
    ' <<<"$manifest")
    grep -Eq 'android:exported[(][^)]*[)]=[(]type 0x12[)]0x0+$' <<<"$component" || fail "composant absent ou exposé : $2"
    printf '%s\n' "$component"
}
private_component receiver '.TransferJob$Stop' >/dev/null
job=$(private_component service '.TransferJob')
grep -Eq 'android:permission[(][^)]*[)]="android[.]permission[.]BIND_JOB_SERVICE"' <<<"$job" ||
    fail 'permission BIND_JOB_SERVICE absente'
for type in 1 2; do
    name='.WorkService'
    if [[ $type == 1 ]]; then name+='$Transfer'; fi
    service=$(private_component service "$name")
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
python3 -B - "$apk" "$(dirname "$(realpath "$0")")/../portable" <<'PYTHON'
from pathlib import Path
import sys
import zipfile

root = Path(sys.argv[2]).resolve()
sys.path.insert(0, str(root.parent / "packaging"))
from legal_files import files
notices = {"assets/" + name: data for name, data in files().items()}
expected = {'assets/' + p.name: p for p in root.iterdir()
            if p.suffix in {'.html', '.css', '.js'} or p.name == 'LICENSE.hash-wasm'}
with zipfile.ZipFile(sys.argv[1]) as apk:
    assets = [n for n in apk.namelist() if n.startswith('assets/')]
    if sorted(assets) != sorted([*expected, *notices]):
        sys.exit('APK GUUU : liste de ressources différente du client portable')
    for name, data in notices.items():
        if apk.read(name) != data:
            sys.exit("APK GUUU : document de licence différent " + name)
    for name, path in expected.items():
        if path.is_symlink() or apk.read(name) != path.read_bytes():
            sys.exit('APK GUUU : ressource différente du client portable ' + name)
    if b'<meta name="guuu-version" content="0.1.0-rc57"' not in apk.read('assets/index.html'):
        sys.exit('APK GUUU : version du client embarqué incorrecte')
PYTHON
printf 'GUUU Android vérifié : API 28 à cible 36, huit permissions autorisées, trois services et un récepteur privés, manifeste, ressources, alignement et signature valides.\n'
