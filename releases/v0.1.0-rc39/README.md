# Endmii · GUUU RC39 — Réanalyse de la médiathèque

Dans **Fichiers**, utilisez **Analyser ce dossier** pour retrouver les ajouts du Drive et compléter les fiches existantes. Vous pouvez conserver le catalogue et les caches.

- Un nouveau passage réexamine les épisodes manquants et les métadonnées incomplètes. Les corrections personnelles restent prioritaires.
- Le bilan distingue les fichiers, les œuvres et les épisodes. Une analyse partielle peut reprendre après reconnexion.
- En vue fichier, une miniature appartient au fichier. L’affiche de la série reste sur la fiche de l’œuvre.
- Dans **Pourquoi ce classement ?**, vous pouvez refuser les recherches futures pour une œuvre. La synchronisation du catalogue chiffré reste facultative.

## Installation

- **Fedora 44 x86-64** — RPM révision 44, non signé. Utilisez `sudo dnf install ./guuu-0.1.0-44.fc44.x86_64.rpm`.
- **Web** — extrayez `guuu-web.zip` et servez tout le dossier sous HTTPS. La publication sur GitHub ne met pas à jour le site hébergé.
- **Android 9 et plus** — `guuu-android.apk`, code 39, signé avec le certificat de la RC17. Gardez Android System WebView à jour. Conservez votre installation et vos données si Android refuse la mise à niveau.

Téléchargez `SHA256SUMS` dans le même dossier que les fichiers et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Gardez une copie indépendante de vos originaux et votre kit de récupération avant la mise à jour. Après migration du profil local, la RC17 ne peut plus le déverrouiller.

Cette préversion a été contrôlée sur données simulées. Les essais sur téléphone physique, sur un coffre personnel et avec les fournisseurs réels restent à effectuer.
