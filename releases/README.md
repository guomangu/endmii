# Distributions GUUU

## Préversion disponible

La [RC55](v0.1.0-rc55/) contient le RPM Fedora 44 x86-64, le ZIP Web, l’APK Android signé et leur manifeste SHA-256. Retrouvez Debian et l’archive Linux dans la [RC38](v0.1.0-rc38/) et Windows dans la [RC22](v0.1.0-rc22/). Le contrôle de lot complet ci-dessous concerne les six plateformes.

## Préparer un lot complet avec Android

Depuis un même commit propre, suivre les guides [Linux et Web](../packaging/README.md), [Windows](../windows/README.md) et [Android](../android/README.md). Copier les six distributions dans un dossier neuf hors Git. Garder les exécutables Windows de référence, clés de signature et rapports hors de ce lot. Les deux anciennes archives statiques sont remplacées par un seul ZIP Web.

Avant de préparer le manifeste final, lancer `bash packaging/validate-upgrade.sh` sur le commit candidat. Le [contrôle de compatibilité RC17](../packaging/README.md#compatibilité-rc17-avant-publication) couvre les profils et partages existants sur données synthétiques. Le guide précise comment obtenir uniquement la référence manquante dans un clone superficiel. L’option `--check-only` vérifie les objets sans exécuter les bancs et ne suffit pas pour T22.

Depuis la racine du projet, définir `lot` et `bin_win` comme chemins absolus du lot et du répertoire de compilation contenant `guuu.exe` et `guuu-windows.exe`. Comparer les exécutables aux originaux de compilation indépendants du ZIP. Générer le manifeste une seule fois après assemblage.

```bash
(
  set -eu
  python3 -B windows/verify.py "$lot/guuu-windows-x86_64.zip" --binaries "$bin_win"
  (cd "$lot" && sha256sum guuu-0.1.0-56.fc44.x86_64.rpm guuu_0.1.0-56_amd64.deb \
    guuu-0.1.0-linux-x86_64.tar.gz guuu-web.zip guuu-windows-x86_64.zip guuu-android.apk > SHA256SUMS)
  python3 -B packaging/release.py "$lot" --windows-binaries "$bin_win"
)
```

Le contrôle exige exactement ces six fichiers et `SHA256SUMS`. Réaliser aussi [T19 sur le ZIP extrait](../DEVELOPPEMENT.md#distribution-web) et les essais de mise à niveau sur profils de test sans désinstallation. Conserver les preuves avec le commit et les versions des outils. Après qualification, joindre les sept fichiers à la préversion GitHub, télécharger les pièces dans un autre dossier neuf et comparer au manifeste local conservé. Ne jamais régénérer les sommes à partir du téléchargement. Les empreintes ne certifient pas l’identité de l’éditeur.

## Archives historiques

La [RC17](v0.1.0-rc17/) apporte la corbeille du Drive, la suppression groupée et le correctif du lecteur vidéo Linux. Les huit distributions et leurs empreintes sont regroupées dans ce dossier. Android passe au code 17 et Linux à la révision 12. La [RC16](v0.1.0-rc16/) introduisait les échanges directs sur S3 et le site de secours indépendant. La [RC15](v0.1.0-rc15/) est une étape intermédiaire. Les anciens paquets [RC14](v0.1.0-rc14/) et [RC13 intermédiaire](v0.1.0-rc13/) sont figés. Les versions [RC12](v0.1.0-rc12/), [RC11](v0.1.0-rc11/), [RC10](v0.1.0-rc10/), [RC9](v0.1.0-rc9/), [RC8](v0.1.0-rc8/) et [RC7](v0.1.0-rc7/) restent disponibles. Voir le [guide utilisateur](../README.md) pour l’installation. Chaque sous-dossier est une distribution figée. Les archives empaquetées sont générées et ne se modifient pas à la main.
