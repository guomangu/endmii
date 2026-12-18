#!/usr/bin/env bash
# Inspect the merged manifest in the signed artifact. Never invoke adb.
set -euo pipefail
export LC_ALL=C.UTF-8
fail() { printf 'Media3 Lab : %s\n' "$*" >&2; exit 1; }
[[ $# == 1 && -s $1 && -f $1 ]] || fail 'usage : bash verify.sh fichier.apk'
apk=$(realpath -e -- "$1")
tools="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}/build-tools/36.0.0"
"$tools/zipalign" -c -P 16 4 "$apk"
cert=$("$tools/apksigner" verify --verbose --print-certs "$apk")
grep -Fxq 'Number of signers: 1' <<<"$cert" || fail 'signature unique attendue'
grep -Fxq 'Signer #1 certificate DN: CN=GUUU Media3 Lab Debug' <<<"$cert" || fail 'signature de test inattendue'
badging=$("$tools/aapt" dump badging "$apk")
manifest=$("$tools/aapt" dump xmltree "$apk" AndroidManifest.xml)
permissions=$("$tools/aapt" dump permissions "$apk")
grep -Fq "package: name='app.guuu.media3lab' versionCode='1' versionName='0.1.0-lab1'" <<<"$badging" || fail 'identité ou version incorrecte'
grep -Fxq "sdkVersion:'28'" <<<"$badging" || fail 'API minimale incorrecte'
grep -Fxq "targetSdkVersion:'36'" <<<"$badging" || fail 'API cible incorrecte'
grep -Eq "^launchable-activity: name='app[.]guuu[.]media3lab[.]LabActivity'" <<<"$badging" || fail 'activité absente'
grep -Eq 'android:debuggable[(].*0xffffffff' <<<"$manifest" || fail 'APK de débogage attendu'
# AndroidX can add its own signature-scoped permission for internal receivers.
allowed=(android.permission.WAKE_LOCK android.permission.FOREGROUND_SERVICE android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK)
if grep -Fq 'app.guuu.media3lab.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION' <<<"$permissions"; then
    allowed+=(app.guuu.media3lab.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION)
fi
[[ $(grep -Ec '^[[:space:]]*E: uses-permission([[:space:]]|-)' <<<"$manifest") == ${#allowed[@]} ]] || fail 'permission non prévue (réseau, microphone ou stockage interdits)'
for name in "${allowed[@]}"; do
    grep -Fxq "uses-permission: name='$name'" <<<"$permissions" || fail "permission absente : $name"
done
service=$(awk '/E: service /{inservice=1; next} inservice && /E: /{inservice=0}
    inservice && /android:name.*LabService"/{found=1}
    inservice && found{print}' <<<"$manifest")
grep -Eq 'android:exported[(].*0x0+$' <<<"$service" || fail 'service non privé'
grep -Eq 'android:foregroundServiceType[(].*0x2$' <<<"$service" || fail 'type de lecture incorrect'
printf 'Media3 Lab vérifié, API 28 à 36, service privé, permissions limitées et signature de test.\n'
