# Endmii · GUUU RC44 — Collections, métadonnées et navigation vidéo

La RC44 améliore la reconnaissance des films, la synchronisation des fiches et la consultation des sagas. Après la mise à jour, les sélections autorisées sont réexaminées à la connexion si l’analyse automatique est active. Vous pouvez aussi utiliser **Analyser** dans Fichiers.

- **Collections** — Le parseur reconnaît davantage de noms commençant par une année et sépare les mentions techniques du titre. Il évite de choisir entre deux dates contradictoires. Les affiches et fichiers NFO restent des annexes.
- **Métadonnées** — Un titre anglais peut correspondre à une fiche en français après confirmation du titre, du type et de l’année. Les descriptions de sagas disponibles sont conservées lors de la synchronisation.
- **Sagas** — Ouvrez une collection pour lire sa présentation et explorer les films associés à un réalisateur, un studio ou un genre. En l’absence de description, le catalogue indique le nombre d’œuvres et les années connues.
- **Navigation** — Les rangées de genres affichent toutes leurs œuvres avec défilement horizontal. Les groupes les plus fournis passent en tête après les raccourcis de reprise et les épingles. Les volets gardent leur ordre.

## Installation

- **Fedora 44 x86-64** — RPM révision 49 non signé. Lancez `sudo dnf install ./guuu-0.1.0-49.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — Installez `guuu-android.apk` (code 44) par-dessus la RC43. Le certificat de signature est conservé.

Téléchargez `SHA256SUMS` avec les paquets et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Conservez vos originaux et votre kit de récupération avant la mise à jour.

Les tests utilisent une bibliothèque de démonstration et des réponses de fournisseurs simulées. La qualification sur téléphone physique, sur Fedora installé et sur une bibliothèque réelle reste ouverte.
