# Distributions GUUU

## Préversion disponible

La [RC58](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc58) réunit les paquets Fedora et Debian, les archives Linux et Windows x64, le ZIP Web, l’APK signé et le manifeste SHA-256 commun. Le partage autonome reste facultatif et réservé aux essais isolés.

## Préparer un lot complet avec Android

Depuis un même commit propre, suivre les guides [Linux et Web](../packaging/README.md), [Windows](../windows/README.md) et [Android](../android/README.md). Copier les six distributions dans un dossier neuf hors Git. Garder les exécutables Windows de référence, clés de signature et rapports hors de ce lot. Les deux anciennes archives statiques sont remplacées par un seul ZIP Web.

Avant de préparer le manifeste final, lancer `bash packaging/validate-upgrade.sh` sur le commit candidat. Le [contrôle de compatibilité RC17](../packaging/README.md#compatibilité-rc17-avant-publication) couvre les profils et partages existants sur données synthétiques. Le guide précise comment obtenir uniquement la référence manquante dans un clone superficiel. L’option `--check-only` vérifie les objets sans exécuter les bancs et ne suffit pas pour T22.

Depuis la racine du projet, définir `lot` et `bin_win` comme chemins absolus du lot et du répertoire de compilation contenant `guuu.exe` et `guuu-windows.exe`. Comparer les exécutables aux originaux de compilation indépendants du ZIP. Générer le manifeste une seule fois après assemblage.

```bash
(
  set -eu
  python3 -B windows/verify.py "$lot/guuu-windows-x86_64.zip" --binaries "$bin_win"
  (cd "$lot" && sha256sum guuu-0.1.0-58.fc44.x86_64.rpm guuu_0.1.0-58_amd64.deb \
    guuu-0.1.0-linux-x86_64.tar.gz guuu-web.zip guuu-windows-x86_64.zip guuu-android.apk > SHA256SUMS)
  python3 -B packaging/release.py "$lot" --windows-binaries "$bin_win"
)
```

Le contrôle exige exactement ces six fichiers et `SHA256SUMS`. Réaliser aussi [T19 sur le ZIP extrait](../DEVELOPPEMENT.md#distribution-web) et les essais de mise à niveau sur profils de test sans désinstallation. Conserver les preuves avec le commit et les versions des outils. Après qualification, joindre les sept fichiers à la préversion GitHub, télécharger les pièces dans un autre dossier neuf et comparer au manifeste local conservé. Ne jamais régénérer les sommes à partir du téléchargement. Les empreintes ne certifient pas l’identité de l’éditeur.
