# Endmii · GUUU RC40 — Catalogue partagé et sagas

- **Plusieurs appareils** — Un propriétaire peut retrouver ses fiches, corrections et vues partagées à l’ouverture du coffre, sans relancer l’analyse. Au premier plan, le client contrôle les changements toutes les 45 secondes.
- **Partage** — La synchronisation chiffrée est active par défaut sur un nouveau coffre. Pour publier un ancien catalogue local, ouvrez **Médias → Gérer la bibliothèque → Identifier mes médias**. Les autorisations de recherche externe restent propres à chaque appareil.
- **Sagas** — Les dossiers numérotés permettent de classer les films même si leurs fichiers s’appellent tous `video.mkv`. Vous pouvez modifier l’ordre, retirer un titre d’une saga et lancer la lecture de la collection.
- **Analyse** — Le bilan distingue recherche, publication et affichage. Les corrections concurrentes compatibles sont réunies et les sources en attente de droits sont isolées.

## Installation

- **Fedora 44 x86-64** — RPM révision 45, non signé. Utilisez `sudo dnf install ./guuu-0.1.0-45.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — `guuu-android.apk`, code 40, signé avec le certificat utilisé depuis la RC17. Si Android refuse la mise à jour, conservez vos données et votre installation.

Téléchargez `SHA256SUMS` dans le même dossier que les fichiers et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Gardez une copie indépendante de vos originaux et votre kit de récupération avant la mise à jour.

Cette préversion a été contrôlée sur des données synthétiques. La qualification sur téléphone physique, sur Fedora installé et sur une copie représentative de bibliothèque avec les fournisseurs réels reste à effectuer.
