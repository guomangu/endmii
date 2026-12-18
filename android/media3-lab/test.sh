#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
classes=$(mktemp -d .classes.XXXXXXXX)
trap 'rm -rf "$classes"' EXIT
java -Xmx128m -m jdk.compiler/com.sun.tools.javac.Main -source 17 -target 17 -Xlint:-options -encoding UTF-8 \
    -d "$classes" LabTrack.java LabLease.java LabTrackTest.java LabLeaseTest.java
java -Xmx48m -ea -cp "$classes" app.guuu.media3lab.LabLeaseTest
node --input-type=module <<'JS' | java -Xmx96m -ea -cp "$classes" app.guuu.media3lab.LabTrackTest
import {seal} from '../../portable/crypto.js'
const raw=Uint8Array.from({length:32},(_,i)=>i)
const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt'])
for (const prefix of ['guuu-portable-v1/','guuu/v2/']){
  const path=prefix+'a'.repeat(64)+'/data/'+'b'.repeat(64)+'/1'
  const box=await seal(key,new Uint8Array([0,1,127,128,255]),path)
  console.log(Buffer.from(box).toString('base64'))
}
JS
