#!/usr/bin/env bash
# Signature éphémère sauf configuration explicite d’une clé externe.
set +x
set -euo pipefail
umask 077
if [[ -v GUUU_ANDROID_KEYSTORE || -v GUUU_STORE_PASS ]]; then
    [[ ${GUUU_ANDROID_KEYSTORE:-} == /*.p12 && -f $GUUU_ANDROID_KEYSTORE && -n ${GUUU_STORE_PASS:-} ]] || {
        echo 'Signature : chemin absolu .p12 et mot de passe requis.' >&2; exit 2;
    }
    signing_pass=$GUUU_STORE_PASS
    unset GUUU_STORE_PASS
fi
[[ $# == 1 && -n $1 && ! -e $1 && ! -L $1 ]] || { echo 'Usage : bash android/build.sh DOSSIER_NEUF' >&2; exit 2; }
out=$(realpath -m -- "$1")
parent=$(dirname -- "$out")
[[ -d $parent ]] && ! git -C "$parent" rev-parse --git-dir >/dev/null 2>&1 || {
    echo 'Choisir un parent existant hors dépôt Git.' >&2; exit 2;
}
cd "$(dirname -- "$(realpath -- "$0")")"
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-"$HOME/Android/Sdk"}}
tools="$sdk/build-tools/36.0.0"
platform="$sdk/platforms/android-36/android.jar"
work=$(mktemp -d "$parent/.guuu-apk.XXXXXXXX")
trap 'find "$work" -depth -delete' EXIT
mkdir -p "$work"/{classes,checks,dex,output,res/drawable-nodpi}
mkdir "$work/assets"
python3 -B ../packaging/legal_files.py "$work/assets"
cp ../portable/*.{html,js,css} ../portable/LICENSE.hash-wasm "$work/assets/"
cp ../desktop/icon.png "$work/res/drawable-nodpi/guuu.png"
javac=(java -Xmx160m -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8)
"${javac[@]}" -source 8 -target 8 -Xlint:-options -bootclasspath "$tools/core-lambda-stubs.jar:$platform" -d "$work/classes" src/*.java
"$tools/aapt2" compile --dir "$work/res" -o "$work/res.zip"
manifest=AndroidManifest.xml
if [[ ${GUUU_ISOLATED_TEST:-0} == 1 ]]; then
    [[ -z ${signing_pass:-} ]] || { echo 'Signature de distribution interdite pour le test isolé.' >&2; exit 2; }
    manifest="$work/AndroidManifest.xml"
    sed -e 's/package="app.guuu.android"/package="app.guuu.android.qualification"/' \
        -e 's/android:label="GUUU"/android:label="GUUU Test"/' \
        -e 's/android:name="\./android:name="app.guuu.android./g' \
        -e '/<intent-filter android:autoVerify=/,/<\/intent-filter>/d' AndroidManifest.xml > "$manifest"
fi
"$tools/aapt2" link -A "$work/assets" -I "$platform" --manifest "$manifest" -o "$work/base.apk" "$work/res.zip"
"$tools/d8" -JXmx256M --release --min-api 28 --lib "$platform" --output "$work/dex" "$work"/classes/app/guuu/android/*.class
(cd "$work/dex" && zip -q -0 ../base.apk classes.dex)
"$tools/zipalign" -f -p 4 "$work/base.apk" "$work/aligned.apk"
if [[ -v GUUU_ANDROID_KEYSTORE ]]; then
    apk=guuu-android.apk
    GUUU_STORE_PASS=$signing_pass "$tools/apksigner" -JXmx128M sign --ks "$GUUU_ANDROID_KEYSTORE" \
      --ks-type PKCS12 --ks-pass env:GUUU_STORE_PASS --ks-key-alias guuu \
      --out "$work/output/$apk" "$work/aligned.apk"
    unset signing_pass
else
    # Le mot de passe de cette clé à usage unique ne figure pas dans les arguments.
    GUUU_SIGN_ONCE=$(openssl rand -hex 32)
    export GUUU_SIGN_ONCE
    keytool -J-Xmx96m -genkeypair -keystore "$work/test.p12" -storetype PKCS12 \
      -alias qualification -keyalg RSA -keysize 2048 -validity 365 -dname 'CN=GUUU Local Test' \
      -storepass:env GUUU_SIGN_ONCE -keypass:env GUUU_SIGN_ONCE -noprompt
    apk=guuu-android-test.apk
    "$tools/apksigner" -JXmx128M sign --ks "$work/test.p12" --ks-pass env:GUUU_SIGN_ONCE \
      --ks-key-alias qualification --out "$work/output/$apk" "$work/aligned.apk"
    unset GUUU_SIGN_ONCE
fi
"$tools/apksigner" -JXmx128M verify --verbose "$work/output/$apk"
(cd "$work/output" && sha256sum "$apk" > SHA256SUMS)
mv -nT "$work/output" "$out"
[[ ! -d $work/output ]]
printf 'APK : %s/%s\n' "$out" "$apk"
