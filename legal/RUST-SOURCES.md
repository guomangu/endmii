# Complément aux notices Rust RC56

Les 44 archives sans fichier de licence identifié ont été revérifiées contre les empreintes de [cargo.csv](cargo.csv). Les liens pointent sur la révision indiquée dans .cargo_vcs_info.json lorsque le dépôt et la révision sont connus. Les numéros renvoient aux textes amont regroupés en fin de page. Un texte à la racine du dépôt doit être lu avec le manifeste du paquet.

Les [298 textes extraits](RUST-NOTICES.txt) couvrent 485 paquets. Les 44 autres se répartissent entre 15 paquets avec texte amont ci-dessous, [19 paquets de la famille objc2](RUST-OBJC.md), [neuf paquets à option Apache 2.0](RUST-APACHE.md) et [selectors sous MPL 2.0](RUST-SELECTORS.md). Le tiret dans la colonne Texte indique que le crédit et la licence sont fournis dans ces compléments. Les fichiers Rust copying.rs de objc2-foundation décrivent des opérations de copie et ont été écartés des textes de licence.

Présence dans les graphes Cargo verrouillés, dépendances normales et options par défaut, via cargo tree --locked --offline -e normal. Périmètre étudié : CLI Linux, Bureau Linux, CLI Windows, Windows. Une absence (—) ne tranche pas le cas des outils de compilation, autres options ou autres cibles. Ces graphes ne prouvent pas la composition des binaires.

Les paquets objc2 suivent la note amont sur les SDK Apple. Ne pas étendre cette analyse aux distributions Apple. Pour selectors, voir la [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/) et conserver les avis de chaque fichier. Pour les choix multiples, conserver les mentions de l’option retenue.

| Paquet | Déclaration | Source | Texte | Graphes |
|---|---|---|---|---|
| age-0.13.0 | MIT OR Apache-2.0 | [be76859e1](https://github.com/str4d/rage/blob/be76859e15521b697a69a22db6dd6253027a9fc0/LICENSE-MIT) | 1 | CLI Linux, Bureau Linux, CLI Windows |
| age-core-0.13.0 | MIT OR Apache-2.0 | [be76859e1](https://github.com/str4d/rage/blob/be76859e15521b697a69a22db6dd6253027a9fc0/LICENSE-MIT) | 1 | CLI Linux, Bureau Linux, CLI Windows |
| alloc-stdlib-0.3.0 | BSD-3-Clause | [0a81fd692](https://github.com/dropbox/rust-alloc-no-stdlib/blob/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE) | 2 | Bureau Linux |
| block2-0.6.2 | MIT | [b4167b582](https://github.com/madsmtm/objc2/blob/b4167b582b2f75f9a1be75495c41b765344fd03c/LICENSE.md) | 3 (note) | — |
| cookie-factory-0.3.3 | MIT | [d36b805db](https://github.com/rust-bakery/cookie-factory/blob/d36b805dbd7dd65f2df947235c5bcc573afe2c76/LICENSES/MIT.txt) | 4 | CLI Linux, Bureau Linux, CLI Windows |
| dispatch2-0.3.1 | Zlib OR Apache-2.0 OR MIT | [8852b4241](https://github.com/madsmtm/objc2/blob/8852b424193ca41602281b3d7540d7c8ed51e49a/LICENSE.md) | 3 (note) | — |
| dlopen2-0.8.2 | MIT | [cc80e4a0a](https://github.com/OpenByteDev/dlopen2/blob/cc80e4a0a90d499b677fdf7743699b4b3a43a989/LICENSE) | 5 | Bureau Linux |
| dlopen2_derive-0.4.3 | MIT | [cc80e4a0a](https://github.com/OpenByteDev/dlopen2/blob/cc80e4a0a90d499b677fdf7743699b4b3a43a989/LICENSE) | 5 | Bureau Linux |
| fluent-langneg-0.13.1 | Apache-2.0 OR MIT | [7fdc59046](https://github.com/projectfluent/fluent-langneg-rs/blob/7fdc590466ea63ca2367ac10fb1b881fe561f1a8/LICENSE-MIT) | 6 | CLI Linux, Bureau Linux, CLI Windows |
| instant-xml-0.7.9 | Apache-2.0 OR MIT | [6e46857f4](https://github.com/djc/instant-xml/tree/6e46857f422a4fbb8edc3b983e7bc18ef3df9248) | — | CLI Linux, Bureau Linux, CLI Windows |
| instant-xml-macros-0.7.4 | Apache-2.0 OR MIT | [327379d48](https://github.com/djc/instant-xml/tree/327379d48015db5a03b429a53872da13ab4167ee) | — | CLI Linux, Bureau Linux, CLI Windows |
| intl_pluralrules-7.0.2 | Apache-2.0/MIT | [d0715d5b7](https://github.com/zbraniecki/pluralrules/tree/d0715d5b7cca72e228d6e6c4de154bd30dfdd06a) | — | CLI Linux, Bureau Linux, CLI Windows |
| io_tee-0.1.1 | MIT OR Apache-2.0 | [8a7adeceb](https://github.com/TheOnlyMrCat/io_tee/tree/8a7adecebf3429cbc58a0368751d1851dfaf58ed) | — | CLI Linux, Bureau Linux, CLI Windows |
| jni-sys-macros-0.4.1 | MIT OR Apache-2.0 | [64d77b7a5](https://github.com/jni-rs/jni-sys/blob/64d77b7a5f119d7b55b4e2c169a4668067ff59e6/LICENSE-MIT) | 7 | — |
| libappindicator-sys-0.10.0 | Apache-2.0 OR MIT | Dépôt absent | — | — |
| ndk-0.9.0 | MIT OR Apache-2.0 | [49bbbba16](https://github.com/rust-mobile/ndk/blob/49bbbba16c58ff63cb8a0ad0eca5a9fb7ecaec25/LICENSE-MIT) | 8 | — |
| ndk-context-0.1.1 | MIT OR Apache-2.0 | [10f2ba388](https://github.com/rust-windowing/android-ndk-rs/blob/10f2ba388fca20f7349996ebae26ccda7a6fda5c/LICENSE-MIT) | 8 | — |
| ndk-sys-0.6.0+11769913 | MIT OR Apache-2.0 | [49bbbba16](https://github.com/rust-mobile/ndk/blob/49bbbba16c58ff63cb8a0ad0eca5a9fb7ecaec25/LICENSE-MIT) | 8 | — |
| objc2-0.6.5 | MIT | [d7d2fa23c](https://github.com/madsmtm/objc2/blob/d7d2fa23ceaa5e6096c923b081040e5d81b3b9df/LICENSE.md) | 3 (note) | — |
| objc2-app-kit-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-cloud-kit-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-core-data-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-core-foundation-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-core-graphics-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-core-image-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-core-location-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-core-text-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-encode-4.1.0 | MIT | [8d214f547](https://github.com/madsmtm/objc2/blob/8d214f5477365ffcbcbb7de058c86ed9a518efb7/LICENSE.md) | 3 (note) | — |
| objc2-exception-helper-0.1.1 | Zlib OR Apache-2.0 OR MIT | [8d214f547](https://github.com/madsmtm/objc2/blob/8d214f5477365ffcbcbb7de058c86ed9a518efb7/LICENSE.md) | 3 (note) | — |
| objc2-foundation-0.3.2 | MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-io-surface-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-quartz-core-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-ui-kit-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-user-notifications-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| objc2-web-kit-0.3.2 | Zlib OR Apache-2.0 OR MIT | [7b1abfd75](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) | 3 (note) | — |
| r-efi-5.3.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later | [97b55bed1](https://github.com/r-efi/r-efi/tree/97b55bed1c2c91dcbf787674849f05337ff80b33) | — | — |
| r-efi-7.2.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later | [c0371abfe](https://github.com/r-efi/r-efi/tree/c0371abfefa6e779867c378f62f750747e320ca9) | — | — |
| rsqlite-vfs-0.2.0 | MIT | [3d8318430](https://github.com/Spxg/sqlite-wasm-rs/blob/3d8318430bacd7d6a1aafdf5b5e54fb0fee8d451/LICENSE) | 9 | — |
| selectors-0.41.0 | MPL-2.0 | [34d25f741](https://github.com/servo/stylo/tree/34d25f741765a0bdb894f8271852e633299352d8) | — | Bureau Linux |
| webview2-com-0.39.1 | MIT | [edc2caf88](https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE) | 10 | — |
| webview2-com-macros-0.8.1 | MIT | [dffa41a8a](https://github.com/wravery/webview2-rs/blob/dffa41a8a46d3f5565eefbff2de57d38d399f158/LICENSE) | 10 | — |
| webview2-com-sys-0.39.1 | MIT | [edc2caf88](https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE) | 10 | — |
| winapi-i686-pc-windows-gnu-0.4.0 | MIT/Apache-2.0 | Révision absente | — | — |
| winapi-x86_64-pc-windows-gnu-0.4.0 | MIT/Apache-2.0 | Révision absente | — | — |

## Texte 1

~~~~text
The MIT License (MIT)

Copyright (c) 2019 Jack Grigg

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
~~~~

## Texte 2

~~~~text
Copyright (c) 2016 Dropbox, Inc.
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
~~~~

## Texte 3

~~~~text
# License

The licensing of these crates is a bit complicated:
- The crates `objc2`, `block2`, `objc2-foundation` and `objc2-encode` are
  [currently][#23] licensed under [the MIT license][MIT].
- All other crates are trio-licensed under the [Zlib], [Apache-2.0] or [MIT]
  license, at your option.

Furthermore, the crates are (usually automatically) derived from Apple SDKs,
and that may have implications for licensing, see below for details.

[#23]: https://github.com/madsmtm/objc2/issues/23
[MIT]: https://opensource.org/license/MIT
[Zlib]: https://zlib.net/zlib_license.html
[Apache-2.0]: https://www.apache.org/licenses/LICENSE-2.0


## Apple SDKs

These crates are derived from Apple SDKs shipped with Xcode. You can obtain a
copy of the Xcode license at:

https://www.apple.com/legal/sla/docs/xcode.pdf

Or by typing `xcodebuild -license` in your terminal.

From reading the license, it is unclear whether distributing derived works
such as these crates are allowed?

But in any case, to practically use these crates, you will have to link, and
that only works when you have the correct Xcode SDK available to provide the
required `.tbd` files, which is why we choose to still use the normal SPDX
identifiers in the crates (Xcode is required to use the crates, and when using
Xcode you have already agreed to the Xcode license).
~~~~

## Texte 4

~~~~text
Copyright (c) 2017-2023 Geoffroy Couprie

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
~~~~

## Texte 5

~~~~text
MIT License

Copyright (c) 2017 Szymon Wieloch
Copyright (C) 2019 Ahmed Masud <ahmed.masud@saf.ai>
Copyright (C) 2022 OpenByte <development.openbyte@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~~

## Texte 6

~~~~text
Copyright Mozilla Foundation

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~~

## Texte 7

~~~~text
Copyright (c) 2015 The rust-jni-sys Developers

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~~

## Texte 8

~~~~text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~~

## Texte 9

~~~~text
MIT License

Copyright (c) 2024 Spxg

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~~

## Texte 10

~~~~text
MIT License

Copyright (c) 2021 Bill Avery

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
~~~~
