# Endmii · GUUU RC46 — Médiathèque et métadonnées

- **Accueil plus léger** — Les grandes bibliothèques montent les rangées proches de l’écran. Les affiches sont préchargées à l’approche et mises en cache pour le retour. Le bilan et les réglages passent en bas de page.
- **Illustrations** — Les sagas peuvent afficher une couverture tirée de leurs membres. Une image locale unique `Titre-poster.jpg` peut accompagner `Titre.mkv` dans le même dossier. Les nouvelles autorisations automatiques incluent Wikimedia Commons. Les choix déjà enregistrés restent en vigueur.
- **Sagas** — Les sous-ensembles automatiques comme ceux de James Bond sont regroupés sous la saga du dossier lorsque leur appartenance est confirmée. Les épingles et les ordres personnalisés restent prioritaires.
- **Fiches** — Les recherches autorisées privilégient les nouvelles œuvres puis les fiches les moins complètes parmi celles à actualiser.
- **Pistes** — Dans Fichiers, utilisez **Analyser** pour mesurer les dimensions et lire les langues déclarées des pistes audio et des sous-titres intégrés. L’analyse peut lire jusqu’à trois blocs de 4 Mio par vidéo sur le Drive. Les autres appareils autorisés peuvent recevoir ces mesures via le catalogue synchronisé. Les AVI ne fournissent ici que les dimensions.

## Installation

- **Fedora 44 x86-64** — RPM révision 51 non signé. Lancez `sudo dnf install ./guuu-0.1.0-51.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — Installez `guuu-android.apk` (code 46) par-dessus la RC45. Le certificat de distribution est conservé.

Téléchargez `SHA256SUMS` avec les paquets et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Conservez vos originaux et votre kit de récupération avant la mise à jour.

Les tests utilisent des catalogues synthétiques, des clips générés et des fournisseurs simulés. La qualification sur téléphone physique, sur Fedora installé et sur une bibliothèque personnelle reste ouverte.
