#!/usr/bin/env bash
# Build the isolated lab only. No signing material or production source is copied.
set -euo pipefail
umask 077
unset GUUU_STORE_PASS GUUU_ANDROID_KEYSTORE
[[ $# == 1 && -n $1 && ! -e $1 && ! -L $1 ]] || {
    echo 'Usage : bash android/media3-lab/build.sh DOSSIER_NEUF' >&2
    exit 2
}
out=$(realpath -m -- "$1")
parent=$(dirname -- "$out")
if [[ ! -d $parent ]] || git -C "$parent" rev-parse --git-dir >/dev/null 2>&1; then
    echo 'Choisir un dossier parent existant hors Git.' >&2
    exit 2
fi
cd "$(dirname -- "$(realpath -- "$0")")"
export ANDROID_HOME=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-"$HOME/Android/Sdk"}}
complete_jdk() {
    local tool
    [[ -n $1 && -r $1/release ]] || return 1
    for tool in java javac jlink keytool; do
        [[ -x $1/bin/$tool ]] || return 1
    done
}
if ! complete_jdk "${JAVA_HOME:-}"; then
    JAVA_HOME=''
    for candidate in "$HOME"/.local/opt/jdk-17* "$HOME"/.gradle/jdks/*; do
        if complete_jdk "$candidate" && grep -Eq '^JAVA_VERSION="17([."]|$)' "$candidate/release"; then
            JAVA_HOME=$candidate
            break
        fi
    done
fi
[[ -n $JAVA_HOME ]] || {
    echo 'Définir JAVA_HOME vers un JDK complet (Java 17 recommandé) avec java, javac, jlink et keytool.' >&2
    exit 2
}
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"
gradle=${GRADLE_BIN:-}
if [[ -z $gradle ]]; then
    for candidate in "${GRADLE_USER_HOME:-$HOME/.gradle}"/wrapper/dists/gradle-9.3.1-bin/*/gradle-9.3.1/bin/gradle; do
        if [[ -x $candidate ]]; then gradle=$candidate; break; fi
    done
fi
[[ -x $gradle ]] || { echo 'Indiquer Gradle 9.3.1 avec GRADLE_BIN.' >&2; exit 2; }
work=$(mktemp -d "$parent/.media3-lab.XXXXXXXX")
trap 'find "$work" -depth -delete' EXIT
export ANDROID_USER_HOME="$work/.android"
mkdir "$work"/{.android,.temporary,java,output}
# The conventional debug-only password is public. The key is unique per run.
keytool -J-Xmx64m -genkeypair -keystore "$work/.temporary/debug.keystore" \
    -storetype JKS -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 30 -dname 'CN=GUUU Media3 Lab Debug' -noprompt
cp AndroidManifest.xml build.gradle settings.gradle "$work/"
for src in *.java; do
    [[ $src == *Test.java ]] && continue
    [[ -f $src && ! -L $src ]] || { echo 'Sources Java manquantes ou indirectes.' >&2; exit 2; }
    cp "$src" "$work/java/"
done
if [[ -d assets ]]; then cp -R assets "$work/"; fi
flags=("-Dorg.gradle.java.home=$JAVA_HOME" -Porg.gradle.java.installations.auto-download=false --no-daemon --no-parallel --max-workers=1 --console=plain
       '-Dorg.gradle.jvmargs=-Xmx512m -XX:MaxMetaspaceSize=320m -XX:ActiveProcessorCount=2 -XX:+UseSerialGC'
       -Pandroid.useAndroidX=true)
if [[ ${GUUU_LAB_OFFLINE:-0} == 1 ]]; then flags+=(--offline); fi
"$gradle" -p "$work" "${flags[@]}" assembleDebug
apks=("$work"/build/outputs/apk/debug/*.apk)
[[ ${#apks[@]} == 1 && -s ${apks[0]} ]] || { echo 'APK de test absent ou ambigu.' >&2; exit 1; }
file=guuu-media3-lab-debug.apk
cp "${apks[0]}" "$work/output/$file"
bash verify.sh "$work/output/$file"
(cd "$work/output" && sha256sum "$file" > SHA256SUMS)
mv -nT "$work/output" "$out"
[[ ! -d $work/output ]]
printf 'APK isolé : %s/%s\n' "$out" "$file"
