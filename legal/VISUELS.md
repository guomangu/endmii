# Provenance des visuels suivis dans la RC56

Contrôle documentaire du 22 décembre 2026. Les huit PNG ci-dessous sont identiques dans le tag `v0.1.0-rc56` et dans le commit `aa49b40`. Les identifiants courts permettent de retrouver les ajouts avec `git show --stat`.

| Ensemble | Première entrée dans Git | Usage établi |
|---|---|---|
| [Icône 256 × 256](../desktop/icon.png) | `279b268` | [Linux](../packaging/build.sh) et [Android](../android/build.sh) copient le PNG. Le [script Windows](../windows/build.rs) l’encapsule dans un ICO. |
| Icônes [192 × 192](../portable/guuu-192.png) et [512 × 512](../portable/guuu-512.png) | `6907dc2` | Le [manifeste Web](../portable/manifest.webmanifest) désigne les deux PNG pour l’installation. |
| [Cinq captures de démonstration](../tests/browser/captures/README.md) | `df0d4b7` | Le banc documente un ZIP issu de `874d3eb`, sous Chromium, avec des données fictives. Les [scénarios](../tests/browser/views.mjs) utilisent le [masquage des données sensibles](../tests/browser/capture.mjs). |

Les scripts de conditionnement retracent l’emploi des icônes. Aucun dessin source, générateur graphique ni justificatif de droits propre aux trois PNG n’a été identifié dans les fichiers examinés. Conserver hors dépôt une attestation de création originale ou l’autorisation couvrant les déclinaisons, la distribution et l’usage commercial. En attendant, exclure ces images du périmètre des droits accordés par la licence Endmii proposée. Ne pas étendre aux éléments tiers visibles dans les captures les droits sur le logiciel. Les affiches obtenues en ligne ne font pas partie de cet inventaire.
