# Endmii RC56 · Partage permanent autonome

Un proche peut lire et télécharger la dernière sélection publiée, même quand le propriétaire est hors ligne. L’adresse reste la même après actualisation. Le propriétaire peut suspendre un envoi, reprendre les fichiers terminés, exporter un kit de gestion chiffré et révoquer le lien.

**Option expérimentale désactivée par défaut.** Le partage direct reste le choix initial. Aucune migration automatique. La copie chiffrée requiert un bucket privé distinct et un relais HTTPS disponible. Comptez environ 100 Go supplémentaires pour 100 Go publiés, hors anciennes versions. Supprimer l’original ne retire pas sa copie. Les téléchargements déjà réalisés restent accessibles.

Les essais isolés ont confirmé la lecture vidéo à J+365 simulé, la révocation et le retour au client RC55 sans mutation observée de la source. Les permissions réelles IDrive e2 et la réplication indépendante du témoin de révocation restent à qualifier. N’activez pas la création sur des données personnelles.

[Guide et retour arrière](https://github.com/guomangu/endmii/blob/v0.1.0-rc56/PARTAGE_AUTONOME.md) · [Résultats et limites](https://github.com/guomangu/endmii/blob/v0.1.0-rc56/PARTAGE_RECETTE.md) · [Configuration du relais](https://github.com/guomangu/endmii/blob/v0.1.0-rc56/gateway/README.md)

## Installation

- **Android 9 et plus** — `guuu-android.apk`, code 56, même certificat de distribution que la RC55.
- **Fedora 44 x86-64** — `guuu-0.1.0-56.fc44.x86_64.rpm`, non signé.
- **Debian 13 amd64** — `guuu_0.1.0-56_amd64.deb`.
- **Linux x86-64** — `guuu-0.1.0-linux-x86_64.tar.gz`.
- **Windows x64** — Extrayez `guuu-windows-x86_64.zip` et lancez `guuu-windows.exe`. Compilation croisée, sans exécution sur Windows.
- **Web** — Servez le contenu de `guuu-web.zip` sous HTTPS. Cette préversion ne déploie aucun site.

Conservez une sauvegarde indépendante avant mise à jour. Téléchargez `SHA256SUMS` avec les fichiers choisis et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Sous PowerShell, comparez le résultat de `Get-FileHash .\guuu-windows-x86_64.zip -Algorithm SHA256` au manifeste.

## Contrôles de la RC56

Mise à jour et démarrage vérifiés depuis la RC55 sur Android 15 émulé. Paquets Linux contrôlés sans installation. Tests de compatibilité RC17, PWA HTTPS sur quatre chemins, publication et lecture depuis le ZIP avec deux profils Chromium, révocation et restauration sur données synthétiques réussis. Aucun site ni relais de production n’est mis à jour par cette publication.

## Sources du décodeur

[Kit de sources FFmpeg 7.1.6 pour GUUU RC56](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc56/guuu-rc56-ffmpeg-7.1.6-sources.tar.gz) · [SHA-256 du kit](https://github.com/guomangu/endmii/releases/download/v0.1.0-rc56/guuu-rc56-ffmpeg-7.1.6-sources.tar.gz.sha256)

Téléchargement séparé pour la reconstruction. Le manifeste des six distributions reste inchangé.
