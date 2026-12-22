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
## Autres dépendances et composants à qualifier

- Les manifestes Cargo racine, `desktop/` et `windows/` et les manifestes npm identifient de nombreuses dépendances. Les versions directes ne suffisent pas à établir la licence de toutes les dépendances transitives. Produire un inventaire par version verrouillée et cible à partir de `Cargo.lock`, `windows/Cargo.lock`, `ui/package-lock.json` et des archives effectivement construites.
- `portable/decoders.js` annonce FFmpeg 7.1.6 et `LGPL-2.1-or-later` dans son en-tête. Le script `ui/codecs/build.sh` télécharge l’archive source FFmpeg 7.1.6. Confirmer les options de configuration, composants effectivement compilés/embarqués, obligations de redistribution, sources correspondantes et présence des notices dans les distributions finales.
- Les pages de packaging documentent FFmpeg, GStreamer, WebKitGTK et des bibliothèques système. Les dépendances installées par l’OS, celles utilisées uniquement pour construire ou tester et celles intégrées aux binaires sont des périmètres distincts; leurs obligations et versions doivent être recensées séparément pour chaque cible.
- `@fontsource-variable/manrope` figure dans `ui/package.json` et est importé dans `ui/main.ts`. Vérifier le fichier de licence du paquet verrouillé et son inclusion dans les sorties Web, Windows, Linux et Android.
- Des outils de test et de génération utilisent également des logiciels externes (dont Playwright, FFmpeg, Pycairo et libvpx selon `tests/` et `packaging/README.md`). Les usages de test ne prouvent pas leur inclusion dans les distributions.

## Contrôle de la RC56

Voir les [archives examinées](legal/AUDIT.md), les versions [Cargo](legal/cargo.csv) et [npm](legal/npm.csv). Les listes de résolution incluent des outils et des cibles alternatives. Elles ne constituent pas une liste des composants réellement liés à chaque binaire.

| Source vérifiée | Action avant une nouvelle distribution |
|---|---|
| [QR](portable/qr.js) et [générateur](ui/build-qr.mjs) | Maintenir les deux avis MIT de qrcode 1.5.4 et dijkstrajs 1.0.3 avec chaque copie. |
| [Mediabunny 1.66.8](portable/bunny.js) sous [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) | Conserver la licence et indiquer où obtenir les sources des fichiers couverts avec leurs éventuelles modifications. |
| [Décodeurs FFmpeg](portable/decoders.js) et [construction](ui/codecs/build.sh) | Conserver la LGPL 2.1 ou ultérieure et documenter la reconstruction, les sources exactes et le remplacement du module. Vérifier les [conditions FFmpeg](https://ffmpeg.org/legal.html) pour la configuration livrée. |
| [Argon2](portable/argon2.js), [XML](ui/transfer/LICENSE.xmldom), [Windows](windows/LICENSE.windows-mit) | Conserver les mentions de copyright et les permissions avec les copies concernées. Examiner séparément les sources C incluses. |

Références consultées le 22 décembre 2026. Pour chaque cible, rapprocher le contenu binaire des sources, des notices et des droits de redistribution. Exclure de la licence Endmii les composants tiers et les fichiers dont la provenance reste incertaine.
