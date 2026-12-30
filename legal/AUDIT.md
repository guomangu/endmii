# Contrôle des distributions RC56

Les six fichiers du [répertoire RC56](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc56) au tag `v0.1.0-rc56` (commit `6654cff`) correspondent au [manifeste SHA-256](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc56/SHA256SUMS). Le contrôle local par `sha256sum -c SHA256SUMS` donne six succès. Cette comparaison ne certifie pas la provenance du manifeste.

## Contenu observé

La comparaison recherche les octets complets des notices [hash-wasm](../portable/LICENSE.hash-wasm), [Microsoft](../windows/LICENSE.windows-mit) et [xmldom](../ui/transfer/LICENSE.xmldom) dans les fichiers décompressés. La dernière colonne indique seulement la présence des trois chaînes `Mozilla Public License Version 2.0`, `FFmpeg 7.1.6 LGPL` et `qrcode 1.5.4`.

| Distribution | Notices séparées identiques ou contenant le texte intégral | Autres copies des notices | Emplacement des trois chaînes |
|---|---|---|---|
| RPM Fedora | `usr/share/doc/guuu/LICENSE.xmldom` | xmldom et hash-wasm dans `guuu-desktop` | `guuu-desktop` |
| DEB Debian | `usr/share/doc/guuu/LICENSE.xmldom` | xmldom et hash-wasm dans `guuu-desktop` | `guuu-desktop` |
| Linux tar.gz | `usr/share/doc/guuu/LICENSE.xmldom` sous le dossier du paquet | xmldom et hash-wasm dans `guuu-desktop` | `guuu-desktop` |
| Windows ZIP | `LICENCES.txt` contient Microsoft et hash-wasm | hash-wasm dans `guuu-windows.exe` | `guuu-windows.exe` |
| Android APK | `assets/LICENSE.hash-wasm` | `argon2.js` | `bunny.js`, `decoders.js`, `qr.js` |
| Web ZIP | `LICENSE.hash-wasm` | fichier suffixé `-argon2.js` | fichiers suffixés `-bunny.js`, `-decoders.js`, `-qr.js` |

L’inspection a utilisé Python zipfile et tarfile, ar pour data.tar.xz du DEB et rpm2cpio avec cpio pour la liste du RPM, sa notice et son exécutable de bureau. Aucun installateur exécuté. Aucun autre fichier dont le nom contient « licen », « notice » ou « copyright » trouvé dans ces listes.

## Comparaison intégrale des modules

Les fichiers du dépôt ci-dessous ont été recherchés comme séquences complètes, sans normalisation, dans chaque distribution RC56. Les quatre sont présents dans chacune des six cibles. Recherche dans les membres ZIP et APK décompressés, dans le flux CPIO du RPM et dans guuu-desktop extrait du DEB et de l’archive Linux. Les empreintes ci-dessous identifient les fichiers recherchés.

| Module | SHA-256 |
|---|---|
| decoders.js | `54d3e97c71cf8b7ce3ab526fb9669b66ba9e5b1fd00381b80c99d2c7584b6704` |
| bunny.js | `083024511230c50f7a7982dbd2047507ffa12d5cd381e70ec80d866d658badf5` |
| argon2.js | `6def0c7cd53cce61975671b43e4eb87ee9b9c9265134a9795f9ae7961293c904` |
| qr.js | `46dddf31993e29c16950f617e58c3154e135b0557041b4c614bebe9784d4d21a` |

Les textes des licences de Mediabunny, qrcode et dijkstrajs correspondent octet pour octet aux fichiers des paquets installés. Pour FFmpeg, le texte LGPL correspond à celui de l’archive source contrôlée. La reconstruction isolée avec Zig 0.13.0, les sources FFmpeg vérifiées et les scripts RC56 a reproduit exactement le SHA-256 de decoders.js ci-dessus. Le fichier config.h généré indique LGPL 2.1 ou ultérieure, avec CONFIG_GPL, CONFIG_VERSION3 et CONFIG_NONFREE à zéro. Les six applications n’ont pas été reconstruites.

[Kit de sources FFmpeg 7.1.6 pour GUUU RC56](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc56/guuu-rc56-ffmpeg-7.1.6-sources.tar.gz) · [SHA-256 du kit](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc56/guuu-rc56-ffmpeg-7.1.6-sources.tar.gz.sha256)

L’archive extraite contient 1 412 fichiers référencés dans son manifeste interne, vérifiés par SHA-256. Le téléchargement GitHub a été comparé à l’empreinte locale `553da7c9718594535f167d924737b8a5218a56231feec2e39a0d7b9353bc7453`. Le fichier de somme du kit est indépendant du manifeste historique des six applications.

## Avant une nouvelle distribution

Rendre les notices consultables sans extraction des exécutables. Contrôler les sources correspondant aux versions et modifications de Mediabunny et FFmpeg, les conditions de reconstruction et de remplacement des codecs, les mentions des sous-composants et les dépendances effectivement liées. Une chaîne dans un binaire ne garantit ni une notice complète et accessible ni le respect de ces conditions. Voir [l’inventaire tiers](../THIRD_PARTY_NOTICES.md). Ce contrôle porte sur les six archives locales RC56 et ne qualifie ni les versions antérieures ni une reconstruction future.
