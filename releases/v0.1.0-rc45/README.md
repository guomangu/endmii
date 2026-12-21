# Endmii · GUUU RC45 — Médiathèque, films et arcs d’animation

La RC45 reprend les corrections de synchronisation et de navigation de la RC44. Les sélections autorisées sont réexaminées à la connexion quand l’analyse automatique est active. Vous pouvez aussi utiliser **Analyser** dans Fichiers.

- **Rangées complètes** — Tous les titres d’un pays, d’un studio ou d’un réalisateur sont accessibles horizontalement, même si les mêmes œuvres figurent ailleurs. « Voir tout » ouvre toujours la grille.
- **Films** — Les dimensions comme 1920x1036 sont retirées des recherches. Les titres contenant « Movie », les intégrales numérotées sur trois chiffres et les suffixes DVDRip sont mieux reconnus. Une affiche ou un fichier NFO seul ne crée pas de film.
- **One Piece Kai** — Les fichiers One Pace reconnus dans leur dossier sont regroupés par arc. Le numéro local est distinct de la plage de chapitres. Le classement reste local pour éviter une association erronée avec la diffusion TV.
- **Métadonnées** — Les essais entre les trois moteurs vérifient aussi les pays d’une coproduction après synchronisation et correction.

## Installation

- **Fedora 44 x86-64** — RPM révision 50 non signé. Lancez `sudo dnf install ./guuu-0.1.0-50.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — Installez `guuu-android.apk` (code 45) par-dessus la RC44. Le certificat de signature est conservé.

Téléchargez `SHA256SUMS` avec les paquets et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Conservez vos originaux et votre kit de récupération avant la mise à jour.

Les tests utilisent des noms de fichiers représentatifs et des réponses de fournisseurs simulées. Les 95 animations de test sont synthétiques. La qualification sur téléphone physique, sur Fedora installé et sur une bibliothèque réelle reste ouverte.
