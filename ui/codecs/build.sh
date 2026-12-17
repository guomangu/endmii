#!/usr/bin/env bash
set -eu
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
test "$(zig version)" = 0.13.0
curl -fsSL https://ffmpeg.org/releases/ffmpeg-7.1.6.tar.xz -o src.tar.xz
echo "d1406dea139dba8b99409d78222272fe25fe30cc5dad7e11c70874f45e4ed17f  src.tar.xz" | sha256sum -c
tar xf src.tar.xz
cd ffmpeg-7.1.6
./configure --cc='zig cc -target wasm32-wasi' --ar='zig ar' --ranlib='zig ranlib' --nm=nm --target-os=none --arch=wasm32 --enable-cross-compile --disable-autodetect --disable-asm --disable-all --disable-network --disable-pthreads --disable-w32threads --disable-os2threads --disable-doc --disable-programs --disable-debug --enable-avcodec --enable-avutil --enable-swscale --enable-swresample --enable-decoder=mpeg4,msmpeg4v3,dca,ac3,eac3,mp3,pgssub,dvdsub --extra-cflags='-Oz -ffunction-sections -fdata-sections -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_PROCESS_CLOCKS' --extra-ldflags='-lwasi-emulated-signal -lwasi-emulated-process-clocks'
make -j4
bash "$here/link.sh" "$here"
python3 "$here/embed.py"
