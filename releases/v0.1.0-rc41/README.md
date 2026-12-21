# Endmii · GUUU RC41 — Synchronisation de la médiathèque

La RC41 permet de recevoir et de publier les corrections de la médiathèque pendant que les recherches en ligne attendent une nouvelle tentative.

- **Transferts** — Le bilan précise le fournisseur et la cause d’un blocage. Un quota local épuisé est distingué d’un échec de requête. « Publication confirmée » indique que les fiches ont été envoyées au coffre.
- **Recherches** — Une nouvelle analyse manuelle dispose de son propre budget. Une reprise conserve la dépense initiale et les plafonds de l’appareil restent en vigueur.
- **Reconnexion** — Le nombre de recherches reportées et l’heure de reprise restent visibles après la réception de nouvelles fiches. Un quota fixe épuisé ne provoque plus de relance toutes les minutes.

Pour mettre à jour un catalogue existant, conservez vos données et installez la nouvelle version sur vos appareils. Aucun effacement de la médiathèque n’est nécessaire.

## Installation

- **Fedora 44 x86-64** — RPM révision 46, non signé. Utilisez `sudo dnf install ./guuu-0.1.0-46.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — `guuu-android.apk`, code 41, signé avec le certificat utilisé depuis la RC17. Si Android refuse la mise à jour, conservez vos données et votre installation.

Téléchargez `SHA256SUMS` dans le même dossier que les fichiers et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Gardez une copie indépendante de vos originaux et votre kit de récupération avant la mise à jour.

Cette préversion a été contrôlée sur des données synthétiques. La qualification sur téléphone physique, sur Fedora installé et sur une copie représentative de bibliothèque avec les fournisseurs réels reste à effectuer.
