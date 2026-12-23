# Décodeur RC56 — Zig et WASI

Revue documentaire du 22 décembre 2026. Le [script de construction](../ui/codecs/build.sh) fixe Zig 0.13.0. La [liaison](../ui/codecs/link.sh) cible wasm32-wasi et demande les bibliothèques d’émulation des signaux et des horloges de processus. Les notices ci-dessous proviennent du paquet [ziglang 0.13.0](https://pypi.org/project/ziglang/0.13.0/), version vérifiée dans ses métadonnées.

| Périmètre | Avis et textes à conserver pour les éléments repris |
|---|---|
| [Zig](https://github.com/ziglang/zig/blob/0.13.0/LICENSE) | MIT, Zig contributors. L’utilisation du compilateur ne fixe pas la licence du logiciel compilé. |
| [wasi-libc](https://github.com/ziglang/zig/blob/0.13.0/lib/libc/wasi/LICENSE) | Apache 2.0 avec exceptions LLVM, Apache 2.0 et MIT. Voir les fichiers LICENSE-APACHE-LLVM, LICENSE-APACHE et LICENSE-MIT du même dossier. |
| [cloudlibc](https://github.com/ziglang/zig/blob/0.13.0/lib/libc/wasi/libc-bottom-half/cloudlibc/LICENSE) et [musl](https://github.com/ziglang/zig/blob/0.13.0/lib/libc/wasi/libc-top-half/musl/COPYRIGHT) | BSD à deux clauses et MIT respectivement. Conserver les avis spécifiques détaillés dans ces fichiers. |
| [emmalloc](https://github.com/ziglang/zig/blob/0.13.0/lib/libc/wasi/emmalloc/emmalloc.c) | Copyright 2018 The Emscripten Authors, option MIT indiquée par wasi-libc. La notice générale mentionne aussi dlmalloc sous CC0, sans établir sa présence. |

L’édition de liens supprime les symboles. Les scripts seuls ne prouvent ni les objets effectivement retenus dans le module historique ni la provenance exacte de sa chaîne de compilation. Pour le dossier de redistribution, rapprocher les objets liés de leurs sources et joindre les textes applicables, crédits et avis de modification. Cet index ne remplace pas ces textes. Voir le [contrôle RC56](AUDIT.md).
