# GUUU 0.1.0 RC22

## Lecture MKV sur Fedora

Cette préversion corrige un blocage après cinq secondes et une durée affichée qui pouvait atteindre plusieurs heures. Lors de la conversion audio vers Opus, WebKitGTK attribuait à plusieurs paquets la durée du lot entier. Le lecteur recalcule les positions à partir des échantillons audio et conserve le décalage initial de la piste. La vidéo et le fichier d’origine restent inchangés.

Le MKV H.264 avec son AC3 5.1 qui reproduisait le défaut a été lu jusqu’au bout sous WebKitGTK. Sa durée est restée à 90 secondes et la lecture ne s’est plus interrompue après le démarrage. Il s’agit d’un test synthétique. La lecture 4K et Windows natif restent à vérifier.

## Mise à jour

Terminez vos transferts et fermez GUUU avant d’installer la révision Linux 17. Sous Fedora 44, ouvrez le RPM ou lancez `sudo dnf install ./guuu-0.1.0-17.fc44.x86_64.rpm` depuis le dossier de téléchargement. Pour un site autonome, remplacez ensemble les fichiers du ZIP Web. Vérifiez vos téléchargements avec `SHA256SUMS`. Android reste sur la [RC17 signée](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc17).

[Installation](https://github.com/guomangu/endmii/blob/v0.1.0-rc22/README.md#installation) · [Essais et limites](https://github.com/guomangu/endmii/blob/v0.1.0-rc22/QUALIFICATION.md)
