# Assemblage Linux et clients web

Le lot inclut portable/ dans le client web et contrôle son identité avec les ressources intégrées au bureau. La révision 12 de la RC16.1 produit `guuu-0.1.0-12.fc44.x86_64.rpm` et `guuu_0.1.0-12_amd64.deb`. La RC16 initiale conserve sa révision 11. Le Drive intégré utilise WebKitGTK 4.1. Vérifier l’ouverture et la fermeture de sa fenêtre depuis l’accueil du bureau installé. Les archives tar conservent la version 0.1.0. Le répertoire de fiches ne doit jamais entrer dans un paquet.

Depuis la racine du dépôt, partir du build Vue dans `ui/dist` et des binaires Linux x86_64 optimisés dans `target/release/guuu` et `target/desktop/release/guuu-desktop`. Lancer `npm run build` dans `ui/` avant de compiler le bureau. Le moteur `target/transfer/runner.cjs` est intégré au binaire et contrôlé à l’assemblage puis à la vérification des paquets. Seuls les transferts autonomes exigent Node.js 22 ou supérieur dans `/usr/bin/node`. Les métadonnées RPM et DEB proposent `nodejs` via `Suggests`. Le contrôle du DEB vérifie aussi la présence de `python3-venv` dans le même champ. L’assembleur vérifie que le binaire contient les ressources exactes des deux clients. Il ne compile rien et n’installe aucun paquet.

Prévoir Bash, Git, GNU tar et coreutils, gzip, binutils, Python 3, desktop-file-utils, rpm, rpmbuild, rpm2cpio, cpio et dpkg-deb. Pour un outillage RPM extrait localement, définir RPM_CONFIGDIR sur ses macros et auxiliaires. Choisir deux répertoires neufs hors Git, sous un parent existant.

```bash
export SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
bash packaging/build.sh ../guuu-lot-a
bash packaging/verify.sh ../guuu-lot-a
bash packaging/build.sh ../guuu-lot-b
cmp ../guuu-lot-{a,b}/SHA256SUMS
```

La reproductibilité concerne l’emballage à versions des outils, ressources, binaires et date identiques. Les sommes SHA-256 ne sont pas signées. Ne contrôler avec `verify.sh` que ses propres paquets locaux. Ce contrôle extrait les fichiers sous `target/`, vérifie l’inventaire et compare les octets aux entrées sans les exécuter. Il ne valide pas les dépendances sur les systèmes cibles.

- `build.sh` prépare les six fichiers communs, dont la licence `ui/transfer/LICENSE.xmldom` installée sous `/usr/share/doc/guuu/`. L’archive Linux se décompresse sans installation. Elle dépend des bibliothèques système et des programmes indiqués dans [USAGE.md](USAGE.md).
- `rpm.sh` et `deb.sh` ciblent Fedora 44 x86_64 et Debian 13 amd64. Les deux installent la CLI, le bureau, [le lanceur](guuu.desktop), son icône et la notice. La diffusion dépend d’un environnement Python optionnel. Le RPM signale une licence indéterminée et le DEB utilise une adresse de maintenance réservée en .invalid. Aucune autorisation de diffusion publique n’est présumée.
- `web.sh` assemble le client autonome `portable/` et deux racines liées au bureau, `ui/` et `companion/`. Elles nécessitent les serveurs locaux authentifiés du bureau. Le [site statique de téléchargement](../web/README.md) et son mécanisme de signature suivent une procédure distincte.

## Installation contrôlée le 16 décembre 2026

Paquets locaux de test x86_64 construits avec [rpmbuild 6.0.2](https://rpm.org/docs/6.0.x/man/rpmbuild.1) et [dpkg-deb 1.23.11](https://manpages.debian.org/trixie/dpkg/dpkg-deb.1.en.html). Installation par RPM sur Fedora 44 et dpkg sur Debian 13 dans deux conteneurs distincts. Aucune bibliothèque directe manquante. Les deux binaires installés ont les mêmes empreintes que les exécutables optimisés. CLI validée sur 100 plages synthétiques par système. Lancement graphique comme utilisateur ordinaire sous Xvfb avec D-Bus et GNOME Keyring, déverrouillage, réglages, activation du thème sombre et création de dossier confirmée dans la liste et la barre latérale sur les deux distributions.

Sous Debian minimal, installer aussi `at-spi2-core` pour activer le bus d’accessibilité GTK. L’ajout de ce paquet a supprimé l’avertissement de service indisponible. Les lecteurs d’écran n’ont pas été qualifiés. Les autres parcours sont détaillés dans la [matrice des actions](../tests/browser/ACTIONS.md).

## Qualification multimédia

Exécuter le [parcours natif](../tests/native/README.md) sur chaque système cible. Le générateur de corpus utilise Pycairo et l’encodeur libvpx, réservés aux essais. Le bureau fait appel au [protocole fd de FFmpeg](https://ffmpeg.org/ffmpeg-protocols.html#fd) et aux décodeurs GStreamer de WebKitGTK.

Dépendances examinées le 16 décembre 2026 pour Fedora 44 ([base](https://packages.fedoraproject.org/pkgs/gstreamer1-plugins-base/gstreamer1-plugins-base/fedora-44.html), [bad-free](https://packages.fedoraproject.org/pkgs/gstreamer1-plugins-bad-free/gstreamer1-plugins-bad-free/fedora-44.html)) et Debian 13 ([FFmpeg 7.1](https://packages.debian.org/trixie/ffmpeg), [WebKitGTK](https://packages.debian.org/trixie/libwebkit2gtk-4.1-0)). Les paquets requièrent les greffons base et good. Les greffons complémentaires recommandés dépendent de la distribution. Une réussite avec VP8 et WAV ne garantit pas la prise en charge de H.264 ou AAC.

Les paquets utilisent [guuu.desktop](guuu.desktop) et [USAGE.md](USAGE.md). Le chemin absolu `/usr/bin/guuu-desktop --drive %u` évite de lancer une version personnelle trouvée dans le PATH. L’action **Bureau complet** ouvre le même exécutable sans argument. L’archive conserve [son lanceur relatif](guuu-portable.desktop) et [sa notice](USAGE-portable.md).

Le contrôle [check-drive.py](check-drive.py), appelé par les deux scripts, compare le pont Linux et les ressources de connexion intégrées aux sources et vérifie la présence du chemin absolu de secret-tool. `verify.sh` contrôle également les dépendances RPM et DEB du trousseau. Ces contrôles statiques ne vérifient ni le déverrouillage du service de session ni les autorisations du trousseau.

Pour diagnostiquer un ancien menu, comparer les lignes `Exec=` dans `${XDG_DATA_HOME:-$HOME/.local/share}/applications/guuu.desktop` et `/usr/share/applications/guuu.desktop`. Un fichier personnel de même identifiant peut masquer le lanceur système. Le lanceur de l’archive RC16 demande également `--drive`, avec résolution par PATH. Depuis le répertoire extrait, préférer `./usr/bin/guuu-desktop --drive` pour cibler cette copie. L’archive RC14 existante conserve le lancement du bureau complet par défaut.

Le fichier guuu.desktop déclare `x-scheme-handler/guuu` et un seul argument URL facultatif. Contrôler avec `desktop-file-validate packaging/*.desktop`, puis tester `/usr/bin/guuu-desktop --drive guuu://open` dans une session de qualification. Cette commande démarre la fenêtre GTK indépendante. Ne jamais transmettre de lien de partage comme argument.

`web.sh` inclut les deux icônes PNG et le manifeste dans le client Web. Ces trois ressources d’installation sont spécifiques au Web. `verify.sh` les compare aux sources, tandis que `build.sh` vérifie les ressources partagées dans le binaire.

## ZIP statique pour une racine HTTPS dédiée

Une fois les changements du client commités, lancer depuis la racine du dépôt avec Python 3 et zlib. Le dossier de sortie doit exister. Le script refuse de remplacer un fichier.

```bash
python3 packaging/test_static_zip.py
python3 packaging/static-zip.py /chemin/de/sortie/guuu-static.zip
python3 packaging/static-zip.py --verify /chemin/de/sortie/guuu-static.zip
```

[static-zip.py](static-zip.py) suit les références relatives depuis l’index, le manifeste et le service worker. Seules les ressources d’exécution au premier niveau de `portable/`, suivies dans Git et identiques à HEAD, sont admissibles. Les tests, notices, fichiers de configuration et répertoires locaux restent hors archive. Les mentions de licence des bibliothèques restent intégrées aux modules. [test_static_zip.py](test_static_zip.py) compare cet inventaire à celui du client courant et vérifie le refus d’un fichier ajouté. Deux constructions sur la même version Python et zlib donnent les mêmes octets. Les résultats temporaires du test sous `target/` sont exclus de Git.

Extraire dans un dossier de prévisualisation vide. L’index, le manifeste, les deux icônes et les modules doivent être directement à la racine, sans dossier `portable/`. Servir les modules JavaScript et le manifeste avec leurs types MIME corrects sur HTTPS. Vérifier depuis un profil vierge l’ouverture de `/`, l’installation PWA et la portée du service worker. Ce ZIP ne fournit aucune API de liens. Les associations et partages directs utilisent S3. Les kits et invitations peuvent être transmis comme fichiers. Le mode avancé par relais nécessite un service distinct. Conserver une copie du site précédent pour pouvoir rétablir l’ensemble de ses ressources en cas d’échec.
