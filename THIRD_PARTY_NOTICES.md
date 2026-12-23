# GUUU — droits des tiers et notices RC57 et référence RC56

Les versions verrouillées et les modules multimédias de la RC57 sont ceux de la RC56. La RC57 embarque les notices de ce dossier. Revue documentaire du 22 décembre 2026, tag [v0.1.0-rc56](https://github.com/guomangu/endmii/tree/v0.1.0-rc56), commit 6654cff. Les conditions commerciales Endmii 1.0 excluent les éléments tiers. La franchise et la redevance ne limitent pas les permissions accordées séparément par leurs auteurs. Cette page accompagne le dépôt et ne modifie pas les archives historiques.

## Lecture multimédia

[Kit de sources FFmpeg 7.1.6 pour GUUU RC56](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc56/guuu-rc56-ffmpeg-7.1.6-sources.tar.gz) · [SHA-256 du kit](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc56/guuu-rc56-ffmpeg-7.1.6-sources.tar.gz.sha256)

**FFmpeg 7.1.6** est utilisé sous LGPL 2.1 ou ultérieure selon le [module livré](portable/decoders.js). Il contient le texte intégral de COPYING.LGPLv2.1, identique à celui de [l’archive source officielle](https://ffmpeg.org/releases/ffmpeg-7.1.6.tar.xz) dont le SHA-256 vérifié est `d1406dea139dba8b99409d78222272fe25fe30cc5dad7e11c70874f45e4ed17f`.

La [configuration](ui/codecs/build.sh) désactive la détection automatique et sélectionne mpeg4, msmpeg4v3, dca, ac3, eac3, mp3, pgssub et dvdsub. Aucune activation explicite de GPL, version3 ou nonfree. Le [script de liaison](ui/codecs/link.sh) lie statiquement avcodec, swresample, swscale et avutil avec le [pont C](ui/codecs/decoder.c) pour wasm32-wasi. Le [générateur](ui/codecs/embed.py) fixe la limite mémoire du module puis incorpore le résultat avec le [pont JavaScript](ui/codecs/decoder.js). Voir les [instructions existantes](ui/codecs/README.md). La [reconstruction isolée](legal/AUDIT.md) reproduit le module distribué.

Les [articles 4 et 6 de la LGPL 2.1](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html) demandent notamment de préserver les avis, signaler l’usage de la bibliothèque et permettre la modification pour usage propre et l’ingénierie inverse nécessaire au débogage de ces modifications. Pour une distribution par téléchargement avec liaison statique, la voie proposée est de fournir au même endroit les sources correspondantes, scripts et fichiers objets ou sources nécessaires à une nouvelle liaison avec une bibliothèque modifiée. Vérifier aussi les droits sur le pont et les notices du runtime Zig/WASI. Un lien amont seul ne démontre pas que cette voie est satisfaite. Aucune modification du codec n’est requise pour constituer ce dossier.

La [documentation FFmpeg](https://ffmpeg.org/legal.html) distingue les licences du code des éventuels brevets. L’analyse de ces derniers dépend des territoires, des usages et des revendications en vigueur. Aucune autorisation mondiale de brevet n’est déduite de la LGPL.

**Mediabunny 1.66.8**, bibliothèque de traitement des conteneurs, est sous [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/). Le [module](portable/bunny.js) contient la licence complète et indique les [sources amont](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz). Conserver les avis, indiquer comment obtenir les sources des fichiers couverts, modifications comprises, et préserver leurs droits MPL. Le [générateur](ui/build-bunny.mjs) assemble le module. Confirmer la correspondance des sources pour toute modification distribuée.

## Autres composants

| Élément | Preuve et obligations à conserver |
|---|---|
| hash-wasm 4.13.0 | [MIT](portable/LICENSE.hash-wasm), [compléments Blake2b et Go](legal/ARGON2-NOTICES.txt). La révision Go initiale reste inconnue. |
| qrcode 1.5.4 et dijkstrajs 1.0.3 | Les deux textes MIT figurent dans [qr.js](portable/qr.js). Conserver droits d’auteur et permissions. |
| xmldom 0.9.12 | Conserver la [notice MIT](ui/transfer/LICENSE.xmldom) avec les copies concernées. |
| Manrope 5.3.2 | Paquet Fontsource sous OFL 1.1. Conserver crédit et licence avec la police, respecter les restrictions de vente isolée et de nom réservé le cas échéant. |
| windows-sys 0.61.2 et windows-link 0.2.1 | [Notice Microsoft MIT](windows/LICENSE.windows-mit) présente dans le ZIP Windows. |

Les [notices JavaScript et polices](legal/JS-NOTICES.txt) complètent les [115 entrées npm](legal/npm.csv). Les [notices Rust](legal/RUST-NOTICES.txt) couvrent 485 des 529 archives tierces contrôlées dans [Cargo](legal/cargo.csv). Les [44 compléments](legal/RUST-SOURCES.md) comprennent 15 textes amont, 19 paquets objc2, neuf options Apache 2.0 et selectors sous MPL 2.0. Les trois paquets locaux sont exclus. Outils de développement, bibliothèques système et dépendances pour d’autres cibles ne sont pas nécessairement livrés.

Voir le [contrôle par distribution](legal/AUDIT.md). Avant de revendiquer une couverture complète, établir par cible les bibliothèques effectivement liées et les avis accessibles aux destinataires. Les [trois icônes GUUU](legal/VISUELS.md) ont été générées pendant le développement sans image tierce en entrée. Documenter séparément les droits sur les illustrations et contributions reprises. Un commit Git ne prouve pas la titularité. Les données et images obtenues auprès de services externes restent soumises à leurs propres conditions, indépendamment des licences du logiciel.

Voir également les [notices Zig et WASI](legal/WASI.md), la [provenance des images](legal/VISUELS.md) et les [conditions des fournisseurs](legal/SERVICES.md).
