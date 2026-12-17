"""Limit each WebAssembly memory to 256 MiB before packaging the offline module."""
from pathlib import Path
import base64

base = Path(__file__).resolve().parent
raw = Path("decoder.wasm").read_bytes()
pos = 8
while pos < len(raw):
    kind = raw[pos]
    pos += 1
    length = shift = 0
    while True:
        byte = raw[pos]
        pos += 1
        length |= (byte & 127) << shift
        if byte < 128:
            break
        shift += 7
    if kind == 5:
        if length >= 100 or raw[pos:pos+2] != bytes([1,0]) or raw[pos-1] != length:
            raise ValueError("Unexpected wasm memory section")
        raw = (raw[:pos-1] + bytes([length+2,1,1]) + raw[pos+2:pos+length] +
               bytes([128,32]) + raw[pos+length:])
        break
    pos += length
else:
    raise ValueError("Missing memory")
banner = "/* FFmpeg 7.1.6 LGPL-2.1-or-later https://ffmpeg.org/releases/ffmpeg-7.1.6.tar.xz\n"
license_text = Path("COPYING.LGPLv2.1").read_text()
(base.parent.parent/"portable/decoders.js").write_text(
    banner + license_text + "\n*/\n" + (base/"decoder.js").read_text() +
    "const binary='" + base64.b64encode(raw).decode() + "'\n")
