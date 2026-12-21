# Endmii · GUUU RC55 — Films associés et synchronisation

**Depuis une fiche de film**, faites défiler les cartes de la saga. Si aucune saga ne réunit plusieurs œuvres accessibles, la rangée présente les films du même dossier. La carte sélectionnée porte la mention **Fiche ouverte**.

**Lire** démarre sur le titre choisi et suit l’ordre de la rangée. **Voir la fiche** ouvre une autre œuvre. **Retour** retrouve la position et les cartes déjà chargées. Les affiches se chargent à proximité de l’écran.

**Synchronisation des métadonnées** — Les champs confirmés sont recalculés après la fusion. Deux clients peuvent compléter chacun une partie d’un épisode double. Un résumé laissé vide et verrouillé reste absent du bilan.

## Installation

- **Fedora 44 x86-64** — RPM révision 55 non signé. Lancez `sudo dnf install ./guuu-0.1.0-55.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — Installez `guuu-android.apk` (code 55) par-dessus la RC54. Le certificat de distribution est conservé.

Téléchargez `SHA256SUMS` avec les paquets et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Conservez vos originaux et votre kit de récupération avant la mise à jour.

Les tests utilisent des catalogues synthétiques. La vérification Android porte sur un émulateur. Le RPM a été contrôlé sans installation sur un poste Fedora.
