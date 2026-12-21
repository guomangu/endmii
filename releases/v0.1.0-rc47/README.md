# Endmii · GUUU RC47 — Coffrets mixtes et lecture en série

Pour actualiser une collection existante, ouvrez **Fichiers**, sélectionnez le dossier qui contient tout le coffret et choisissez **Analyser ce dossier**.

- **Coffrets profonds** — Les dossiers qui indiquent plusieurs catégories d’œuvres peuvent réunir films, séries et OVA dans une même saga. Chaque série conserve sa fiche et ses épisodes. Le classement reconnaît notamment The Laughing Man (2005) dans le coffret Ghost in the Shell.
- **File de lecture** — Depuis une série, **Lire** démarre à l’épisode choisi et conserve les épisodes précédents et suivants. Le lecteur suit l’ordre affiché et tient compte des variantes sélectionnées. **Lire dans l’ordre** commence au premier épisode.
- **Lire la saga** — Le lecteur suit le tri des œuvres et inclut les épisodes de chaque série dans leur ordre par défaut.
- **Fluidité** — L’accueil évite de créer les cartes d’un catalogue encore partiel avant de les remplacer. Les rangées et affiches proches de l’écran restent prioritaires.

## Installation

- **Fedora 44 x86-64** — RPM révision 52 non signé. Lancez `sudo dnf install ./guuu-0.1.0-52.fc44.x86_64.rpm`.
- **Web** — Extrayez `guuu-web.zip` et servez le dossier sous HTTPS. Cette publication ne déploie pas le site hébergé.
- **Android 9 et plus** — Installez `guuu-android.apk` (code 47) par-dessus la RC46. Le certificat de distribution est conservé.

Téléchargez `SHA256SUMS` avec les paquets et lancez `sha256sum --ignore-missing -c SHA256SUMS`. Conservez vos originaux et votre kit de récupération avant la mise à jour.

Les tests couvrent des coffrets synthétiques jusqu’à 48 niveaux, la lecture de vidéos WebM générées et la synchronisation entre Chromium, WebKitGTK et Android émulé. Les essais sur téléphone physique, sur Fedora installé et sur une bibliothèque personnelle restent à faire.
