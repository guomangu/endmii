#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v java >/dev/null || ! java --list-modules 2>/dev/null | grep '^jdk.compiler@' >/dev/null; then
    echo "AppLink ignoré (module jdk.compiler absent)"
    exit 0
fi
mkdir -p target
classes=$(mktemp -d "$PWD/target/app-link.XXXXXXXX")
trap 'rm -rf "$classes"' EXIT
java -Xmx160m -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8 -d "$classes" android/src/AppLink.java tests/AppLinkTest.java
java -Xmx96m -cp "$classes" app.guuu.android.AppLinkTest android/AndroidManifest.xml
