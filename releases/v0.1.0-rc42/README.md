# Endmii · GUUU RC42 — Médiathèque et métadonnées

Avec votre autorisation, la recherche automatique à la connexion utilise le même traitement que **Analyser**. Une vérification locale détermine si des fiches nécessitent une recherche.

- **Reprise** — Une reconnexion conserve les crédits déjà dépensés. Après un blocage par œuvre ou par analyse, **Nouvelle analyse de cette sélection** ouvre une nouvelle recherche dans les limites de l’appareil.
- **Collections** — Le classement reconnaît davantage de dossiers d’intégrales et de titres numérotés. Un numéro seul reste à vérifier. Les dates d’une collection ne sont pas attribuées à ses films.
- **Wikidata** — Le bilan distingue les erreurs de recherche, de fiche et de libellés. Un rejet laisse les associations déjà vérifiées disponibles.
- **Transferts** — Le bilan sépare les erreurs de l’inventaire local et celles des services en ligne. Une publication confirmée peut accompagner une analyse partielle.

Pour actualiser vos collections existantes, installez la RC42 puis utilisez **Analyser** sur les dossiers concernés. Conservez votre catalogue et vos sauvegardes.

## Installation

- **Fedora 44 x86-64** — RPM révision 47, non signé. Utilisez `sudo dnf install ./guuu-0.1.0-47.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — `guuu-android.apk`, code 42, signé avec le certificat utilisé depuis la RC17. Si Android refuse la mise à jour, conservez vos données et votre installation.

Téléchargez `SHA256SUMS` dans le même dossier que les fichiers et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Gardez une copie indépendante de vos originaux et votre kit de récupération avant la mise à jour.

Cette préversion a été contrôlée sur des données synthétiques. La qualification sur téléphone physique, sur Fedora installé et sur une copie représentative de bibliothèque avec les fournisseurs réels reste à effectuer.
