# Provenance des visuels suivis dans la RC56

Contrôle documentaire du 22 décembre 2026. Les huit PNG ci-dessous sont identiques dans le tag `v0.1.0-rc56` et dans le commit `aa49b40`. Les identifiants courts permettent de retrouver les ajouts avec `git show --stat`.

| Ensemble | Première entrée dans Git | Usage établi |
|---|---|---|
| [Icône 256 × 256](../desktop/icon.png) | `279b268` | [Linux](../packaging/build.sh) et [Android](../android/build.sh) copient le PNG. Le [script Windows](../windows/build.rs) l’encapsule dans un ICO. |
| Icônes [192 × 192](../portable/guuu-192.png) et [512 × 512](../portable/guuu-512.png) | `6907dc2` | Le [manifeste Web](../portable/manifest.webmanifest) désigne les deux PNG pour l’installation. |
| [Cinq captures de démonstration](../tests/browser/captures/README.md) | `df0d4b7` | Le banc documente un ZIP issu de `874d3eb`, sous Chromium, avec des données fictives. Les [scénarios](../tests/browser/views.mjs) utilisent le [masquage des données sensibles](../tests/browser/capture.mjs). |

## Origine des trois icônes GUUU

Les commandes conservées dans les sessions locales de développement Codex permettent de retracer le dessin et ses déclinaisons. Les liens Git montrent les PNG produits. Les commandes ponctuelles ne figuraient pas dans les scripts du dépôt.

Le 16 décembre 2026 à 14 h 57 UTC, l’agent Codex chargé du bureau a dessiné l’icône 256 px avec ImageMagick sur un canevas transparent. Le dessin associe un rectangle arrondi bleu foncé, un tracé vert et un disque clair. La commande ne lit ni image externe ni police. [Ajout du PNG de bureau](https://github.com/guomangu/endmii/commit/279b268).

Le 17 décembre 2026 à 15 h 24 UTC, Codex a utilisé ce PNG comme seule entrée graphique pour les formats 192 et 512 px, avec les options `-resize` et `-strip`. [Ajout des deux déclinaisons Web](https://github.com/guomangu/endmii/commit/6907dc2).

### Vérification reproductible

Paramètres de dessin retrouvés, avec sortie vers le flux standard pour éviter toute écriture dans le dépôt.

```bash
magick -size 256x256 xc:none -fill '#142b40' -draw 'roundrectangle 4,4 252,252 58,58' -fill none -stroke '#6ee5bb' -strokewidth 24 -draw 'path "M 63,65 L 63,135 C 63,224 193,224 193,135 L 193,109 L 127,109"' -fill '#f9fcff' -stroke none -draw 'circle 128,66 144,66' -depth 8 rgba:- | sha256sum
magick desktop/icon.png -depth 8 rgba:- | sha256sum
for n in 192 512; do
  magick desktop/icon.png -resize "${n}x${n}" -strip -depth 8 rgba:- | sha256sum
  magick "portable/guuu-$n.png" -depth 8 rgba:- | sha256sum
done
```

Avec ImageMagick 7.1.2-38 Q16-HDRI, les trois comparaisons en mémoire donnent des pixels RGBA 8 bits identiques, transparence comprise. Les fichiers suivis sont aussi identiques octet pour octet aux premiers ajouts Git. Les empreintes suivantes portent sur les fichiers PNG complets, métadonnées comprises.

| Taille | SHA-256 du PNG |
|---|---|
| 256 | `c131f1efddc3a35b4a380384aa994142cc590176d8f30665884bc907b5aaa134` |
| 192 | `84df73bc7c4a0ed9cb204c4430228da6a6df5bba5e0fcf75d614c7992e6d40cb` |
| 512 | `d46f4423c58dae8aec8e7f0b338288862544ac5777921376543b636167432d81` |

Cette vérification établit la provenance technique. Elle ne tranche ni la titularité exclusive ni les droits de marque et ne modifie aucune licence. Les éléments tiers des captures et les [visuels obtenus en ligne](SERVICES.md) relèvent d’un examen distinct.
