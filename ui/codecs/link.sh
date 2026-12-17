set -eu
zig cc -target wasm32-wasi -Oz -mexec-model=reactor -I. "$1/decoder.c" \
 libavcodec/libavcodec.a libswresample/libswresample.a libswscale/libswscale.a libavutil/libavutil.a \
 -lwasi-emulated-signal -lwasi-emulated-process-clocks -Wl,-z,stack-size=2097152 \
 -Wl,--strip-all $(printf ' -Wl,--export=%s' malloc free setup submit receive result width height rate count_channels timestamp) -o decoder.wasm
