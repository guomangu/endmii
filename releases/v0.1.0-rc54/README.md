# Endmii · GUUU RC54 — Médiathèque et métadonnées

**Les analyses se complètent.** Une nouvelle recherche garde les champs déjà enregistrés pour la même œuvre lorsqu’ils sont absents de la réponse. **Arrêter l’analyse** conserve les résultats enregistrés. La commande de restauration globale du catalogue a été retirée. Les corrections individuelles restent disponibles.

**Retrouvez la série depuis un épisode.** Choisissez **Voir la fiche**. La série apparaît sous la fiche avec l’épisode sélectionné mis en évidence. **Lire** démarre à cet épisode et suit l’ordre de la série, même au changement de saison. **Retour** retrouve les pages déjà ouvertes dans les longues listes.

Les pistes donnent aussi accès à leur album. Pour les œuvres appartenant à une saga identifiée, les autres titres accessibles sont proposés sous la fiche.

## Installation

- **Fedora 44 x86-64** — RPM révision 54 non signé. Lancez `sudo dnf install ./guuu-0.1.0-54.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — Installez `guuu-android.apk` (code 54) par-dessus la RC53. Le certificat de distribution est conservé.

Téléchargez `SHA256SUMS` avec les paquets et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Conservez vos originaux et votre kit de récupération avant la mise à jour.

Les tests utilisent des catalogues synthétiques. La vérification Android porte sur un émulateur. Le RPM a été contrôlé sans installation sur un poste Fedora.
