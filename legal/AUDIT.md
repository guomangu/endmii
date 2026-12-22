# Contrôle des distributions RC56

Les six fichiers du [répertoire RC56](../releases/v0.1.0-rc56/) au tag `v0.1.0-rc56` (commit `6654cff`) correspondent au [manifeste SHA-256](../releases/v0.1.0-rc56/SHA256SUMS). Le contrôle local par `sha256sum -c SHA256SUMS` donne six succès. Cette comparaison ne certifie pas la provenance du manifeste.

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

## Avant une nouvelle distribution

Rendre les notices consultables sans extraction des exécutables. Contrôler les sources correspondant aux versions et modifications de Mediabunny et FFmpeg, les conditions de reconstruction et de remplacement des codecs, les mentions des sous-composants et les dépendances effectivement liées. Une chaîne dans un binaire ne garantit ni une notice complète et accessible ni le respect de ces conditions. Voir [l’inventaire tiers](../THIRD_PARTY_NOTICES.md). Ce contrôle porte sur les six archives locales RC56 et ne qualifie ni les versions antérieures ni une reconstruction future.
