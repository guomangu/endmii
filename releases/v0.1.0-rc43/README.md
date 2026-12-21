# Endmii · GUUU RC43 — Reconnaissance des collections et synchronisation

La RC43 réexamine les fichiers des sélections autorisées après la mise à jour. Pour lancer immédiatement le classement, utilisez **Analyser** sur le dossier de votre médiathèque. Conservez les données existantes.

- **Films et intégrales** — Le parseur sépare les années, les numéros de volet, les sous-titres et davantage de mentions de langue, de format vidéo et de son. Un titre local sans année peut rejoindre une collection. Le client ne déduit pas la date d’un film de la période couverte par le dossier.
- **Séries, animation et musique** — Meilleure prise en charge des épisodes multiples, des révisions et des pistes numérotées. Les résolutions isolées et les indications contradictoires restent à vérifier.
- **Métadonnées** — Les variantes accentuées exigent une confirmation par le type et l’année. Les rééditions, les champs verrouillés et les corrections concurrentes sont mieux pris en compte.
- **Bilan** — La progression des recherches et le nombre de nouveaux fichiers apparaissent séparément.

## Installation

- **Fedora 44 x86-64** — RPM révision 48, non signé. Utilisez `sudo dnf install ./guuu-0.1.0-48.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — `guuu-android.apk`, code 43, signé avec le certificat utilisé depuis la RC17. Si Android refuse la mise à jour, conservez vos données et votre installation.

Téléchargez `SHA256SUMS` dans le même dossier que les fichiers et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Gardez une copie indépendante de vos originaux et votre kit de récupération avant la mise à jour.

Cette préversion a été contrôlée sur des données synthétiques. La qualification sur téléphone physique, sur Fedora installé et sur une copie représentative de bibliothèque avec les fournisseurs réels reste à effectuer.
