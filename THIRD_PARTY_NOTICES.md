# Notices de composants tiers — inventaire de travail

> État documentaire au commit `6654cfff0f140ad75f197c6573d2f83311f79118fc00451e552cbd83d2cc6bac` (tag `v0.1.0-rc56`, 2026-12-21). Cet inventaire est partiel et ne constitue ni un avis juridique ni une preuve de conformité ou de titularité. Il ne remplace pas les notices et licences livrées par composant.

## Notices présentes dans le dépôt

| Composant / preuve dans le dépôt | Version / usage établi | Notice conservée | Limite de l’inventaire |
|---|---|---|---|
| `hash-wasm`, `portable/argon2.js` et `portable/LICENSE.hash-wasm` | L’en-tête d’`argon2.js` indique `hash-wasm 4.13.0`; des scripts de packaging incluent la notice dans certaines distributions Web et Android. | Licence MIT conservée dans `portable/LICENSE.hash-wasm`. | Le fichier de notice avertit que des implémentations C embarquées peuvent avoir d’autres licences et demande de contrôler les sources. Vérifier le code embarqué et chaque artefact. |
| Microsoft `windows-sys` / `windows-link` | `windows/README.md` cite `windows-sys 0.61.2` et `windows-link 0.2.1`; `windows/LICENSE.windows-mit` contient la notice MIT Microsoft. | `windows/LICENSE.windows-mit`. | Confirmer les versions du lockfile de la révision livrée et que cette notice est effectivement incluse dans chaque archive Windows concernée. |
| `@xmldom/xmldom` | `ui/package.json` fixe `0.9.12`; `ui/transfer/runner.mjs` l’importe. La notice est copiée par le script `ui/transfer/build.mjs`. | `ui/transfer/LICENSE.xmldom` (texte MIT avec notices/copyright des projets amont). | Vérifier les artefacts construits et la correspondance entre la notice et la distribution verrouillée. |
| `mediabunny` | `ui/package.json` fixe `1.66.8`; `ui/build-bunny.mjs` lit sa notice et `web/cast/prepare.py` copie le bundle et la licence. | Le script assemble `portable/bunny.js`; le chemin `web/cast/LICENSE.mediabunny` est généré par préparation. | La notice générée et le contenu de l’archive finale doivent être vérifiés depuis les dépendances effectivement installées. |
| `qrcode` et `dijkstrajs` | `ui/package.json` fixe `qrcode 1.5.4`; `ui/build-qr.mjs` assemble des fichiers ciblés et lit `qrcode/license`. | Le script génère `portable/qr.js` avec la notice incorporée. | Vérifier aussi les notices de chaque sous-module embarqué et les artefacts de toutes les plateformes. |
| Microsoft Windows | Le fichier `windows/LICENSE.windows-mit` contient un texte MIT au nom de Microsoft Corporation; `windows/README.md` décrit son usage avec les crates Windows. | `windows/LICENSE.windows-mit`. | Ne pas étendre cette licence à d’autres composants ni déduire qu’elle couvre l’ensemble du client Windows. |

## Autres dépendances et composants à qualifier

- Les manifestes Cargo racine, `desktop/` et `windows/` et les manifestes npm identifient de nombreuses dépendances. Les versions directes ne suffisent pas à établir la licence de toutes les dépendances transitives. Produire un inventaire par version verrouillée et cible à partir de `Cargo.lock`, `windows/Cargo.lock`, `ui/package-lock.json` et des archives effectivement construites.
- `portable/decoders.js` annonce FFmpeg 7.1.6 et `LGPL-2.1-or-later` dans son en-tête. Le script `ui/codecs/build.sh` télécharge l’archive source FFmpeg 7.1.6. Confirmer les options de configuration, composants effectivement compilés/embarqués, obligations de redistribution, sources correspondantes et présence des notices dans les distributions finales.
- Les pages de packaging documentent FFmpeg, GStreamer, WebKitGTK et des bibliothèques système. Les dépendances installées par l’OS, celles utilisées uniquement pour construire ou tester et celles intégrées aux binaires sont des périmètres distincts; leurs obligations et versions doivent être recensées séparément pour chaque cible.
- `@fontsource-variable/manrope` figure dans `ui/package.json` et est importé dans `ui/main.ts`. Vérifier le fichier de licence du paquet verrouillé et son inclusion dans les sorties Web, Windows, Linux et Android.
- Des outils de test et de génération utilisent également des logiciels externes (dont Playwright, FFmpeg, Pycairo et libvpx selon `tests/` et `packaging/README.md`). Les usages de test ne prouvent pas leur inclusion dans les distributions.

## Travail requis avant toute déclaration exhaustive

1. Capturer `cargo metadata --locked` et l’inventaire npm de production et de développement, avec versions et licences déclarées, puis examiner les dépendances sans licence déclarée ou avec des métadonnées ambiguës.
2. Pour chaque cible RC réellement distribuée (APK, ZIP Windows, RPM, DEB, archive Linux et ZIP Web), extraire les artefacts et comparer notices, fichiers intégrés et sources correspondantes. Les noms de fichiers seuls ne prouvent pas leur présence dans un artefact publié.
3. Rechercher l’origine et la licence des fichiers copiés ou modifiés, du code généré/embarqué, des codecs, polices, icônes et binaires; conserver les preuves et notices exigées. Vérifier les versions exactes des tags et archives précédents avant de définir une frontière de droits.
4. Faire relire les obligations de redistribution et l’interaction avec tout projet de licence Endmii par un juriste compétent avant publication ou mise en vigueur.

Ne pas attribuer une licence à Endmii/GUUU à partir de cet inventaire, d’un historique Git, d’un manifeste ou du nom d’un contributeur. Ne pas supprimer ni remplacer une notice tierce existante.
