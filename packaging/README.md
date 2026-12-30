# Assemblage Linux et clients web

Voir la [procédure de diffusion](DISTRIBUTIONS.md) pour assembler et vérifier le lot avant publication.

Le lot de test Media Center RC58 utilise la révision 58 pour `guuu-0.1.0-58.fc44.x86_64.rpm` et `guuu_0.1.0-58_amd64.deb`. La RC17 conserve la révision 12. Le lot produit aussi l’archive native `guuu-0.1.0-linux-x86_64.tar.gz` et un seul client Web public `guuu-web.zip`. Les quatre noms et empreintes sont réunis dans `SHA256SUMS`. Le Drive intégré utilise WebKitGTK 4.1. Vérifier l’ouverture et la fermeture de sa fenêtre depuis l’accueil du bureau installé. Le répertoire de fiches ne doit jamais entrer dans un paquet.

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
- `web.sh` produit le ZIP autonome à partir de `portable/`. Le bureau embarque séparément les interfaces privées Vue et compagnon, dont `check-drive.py` contrôle les octets. Le [site statique de téléchargement](../web/README.md) et son mécanisme de signature suivent une procédure distincte.

## Installation contrôlée le 16 décembre 2026

Paquets locaux de test x86_64 construits avec [rpmbuild 6.0.2](https://rpm.org/docs/6.0.x/man/rpmbuild.1) et [dpkg-deb 1.23.11](https://manpages.debian.org/trixie/dpkg/dpkg-deb.1.en.html). Installation par RPM sur Fedora 44 et dpkg sur Debian 13 dans deux conteneurs distincts. Aucune bibliothèque directe manquante. Les deux binaires installés ont les mêmes empreintes que les exécutables optimisés. CLI validée sur 100 plages synthétiques par système. Lancement graphique comme utilisateur ordinaire sous Xvfb avec D-Bus et GNOME Keyring, déverrouillage, réglages, activation du thème sombre et création de dossier confirmée dans la liste et la barre latérale sur les deux distributions.

Sous Debian minimal, installer aussi `at-spi2-core` pour activer le bus d’accessibilité GTK. L’ajout de ce paquet a supprimé l’avertissement de service indisponible. Les lecteurs d’écran n’ont pas été qualifiés. Les autres parcours sont détaillés dans la [matrice des actions](../tests/browser/ACTIONS.md).

## Qualification multimédia

Exécuter le [parcours natif](../tests/native/README.md) sur chaque système cible. Le générateur de corpus utilise Pycairo et l’encodeur libvpx, réservés aux essais. Le bureau fait appel au [protocole fd de FFmpeg](https://ffmpeg.org/ffmpeg-protocols.html#fd) et aux décodeurs GStreamer de WebKitGTK.

Dépendances examinées le 16 décembre 2026 pour Fedora 44 ([base](https://packages.fedoraproject.org/pkgs/gstreamer1-plugins-base/gstreamer1-plugins-base/fedora-44.html), [bad-free](https://packages.fedoraproject.org/pkgs/gstreamer1-plugins-bad-free/gstreamer1-plugins-bad-free/fedora-44.html)) et Debian 13 ([FFmpeg 7.1](https://packages.debian.org/trixie/ffmpeg), [WebKitGTK](https://packages.debian.org/trixie/libwebkit2gtk-4.1-0)). Les paquets requièrent les greffons base et good. La révision 17 du RPM exige aussi gstreamer1-plugins-bad-free pour opusparse, nécessaire au repli WebM avec audio Opus sur une installation minimale. Une réussite avec VP8 et WAV ne garantit pas la prise en charge de H.264 ou AAC.

Les paquets utilisent [guuu.desktop](guuu.desktop) et [USAGE.md](USAGE.md). Le chemin absolu `/usr/bin/guuu-desktop --drive %u` évite de lancer une version personnelle trouvée dans le PATH. L’action **Bureau complet** ouvre le même exécutable sans argument. L’archive conserve [son lanceur relatif](guuu-portable.desktop) et [sa notice](USAGE-portable.md).

Le contrôle [check-drive.py](check-drive.py), appelé par les deux scripts, compare le pont Linux et les ressources de connexion intégrées aux sources et vérifie la présence du chemin absolu de secret-tool. `verify.sh` contrôle également les dépendances RPM et DEB du trousseau. Ces contrôles statiques ne vérifient ni le déverrouillage du service de session ni les autorisations du trousseau.

Pour diagnostiquer un ancien menu, comparer les lignes `Exec=` dans `${XDG_DATA_HOME:-$HOME/.local/share}/applications/guuu.desktop` et `/usr/share/applications/guuu.desktop`. Un fichier personnel de même identifiant peut masquer le lanceur système. Le lanceur de l’archive RC17 demande également `--drive`, avec résolution par PATH. Depuis le répertoire extrait, préférer `./usr/bin/guuu-desktop --drive` pour cibler cette copie. L’archive RC14 existante conserve le lancement du bureau complet par défaut.

Le fichier guuu.desktop déclare `x-scheme-handler/guuu` et un seul argument URL facultatif. Contrôler avec `desktop-file-validate packaging/*.desktop`, puis tester `/usr/bin/guuu-desktop --drive guuu://open` dans une session de qualification. Cette commande démarre la fenêtre GTK indépendante. Ne jamais transmettre de lien de partage comme argument.

`web.sh` inclut les deux icônes PNG et le manifeste dans le client Web. Ces trois ressources d’installation sont spécifiques au Web. `verify.sh` les compare aux sources, tandis que `build.sh` vérifie les ressources partagées dans le binaire.

## ZIP statique pour une racine HTTPS dédiée

Une fois les changements du client commités, lancer depuis la racine du dépôt avec Python 3 et zlib. Le dossier de sortie doit exister. Le script refuse de remplacer un fichier.

```bash
python3 packaging/test_static_zip.py
bash packaging/web.sh /chemin/de/sortie
python3 packaging/static-zip.py --verify /chemin/de/sortie/guuu-web.zip
```

[static-zip.py](static-zip.py) suit les références relatives depuis l’index, le manifeste et le service worker. Seules les ressources d’exécution au premier niveau de `portable/`, suivies dans Git et identiques à HEAD, sont admissibles. Les tests, notices, fichiers de configuration et répertoires locaux restent hors archive. Le ZIP contient également la licence MIT `LICENSE.hash-wasm`. Le contrôle impose une seule balise de version `guuu-version` égale à `0.1.0-rc58`. Le test vérifie les 146 ressources et recalcule le préfixe des modules depuis les sources. Le [pilote Drive](../tests/browser/README.md#drive-fictif) ne fournit ni page d’amorçage ni module optionnel au ZIP. Les deux imports différés dans `app.js` restent inactifs sur les routes distribuées. Actualiser cette référence et les révisions RPM et DEB ensemble à la prochaine version. [test_static_zip.py](test_static_zip.py) compare cet inventaire à celui du client courant et vérifie le refus d’un fichier ajouté. Le rapport affiche l’identifiant Git de l’arbre `HEAD:portable` et le SHA-256 du ZIP. Conserver ce rapport avec le commit de construction. Deux constructions sur la même version Python et zlib donnent les mêmes octets. Les résultats temporaires du test sous `target/` sont exclus de Git.

Le ZIP Web préfixe les modules et feuilles de style par une empreinte commune des sources d’exécution. Les imports dynamiques et statiques suivent cette empreinte. Les URL du document, du manifeste, des icônes et de media-sw.js restent stables. La date ZIP vient du dernier commit touchant portable ou le générateur et nécessite un historique Git complet pour reproduire exactement une archive publiée. Les clients natifs gardent les noms de source internes.

Extraire dans un dossier de prévisualisation vide. L’index, le manifeste, les deux icônes et les modules doivent être directement à la racine, sans dossier `portable/`. Servir les modules JavaScript et le manifeste avec leurs types MIME corrects sur HTTPS. Vérifier depuis un profil vierge l’ouverture de `/`, l’installation PWA et la portée du service worker. Ce ZIP ne fournit aucune API de liens. Les associations et partages directs utilisent S3. Les kits et invitations peuvent être transmis comme fichiers. Le mode avancé par relais nécessite un service distinct. Conserver une copie du site précédent pour pouvoir rétablir l’ensemble de ses ressources en cas d’échec.


### Publication HTTPS

Préparer une génération par empreinte du ZIP dans un répertoire neuf, comparer les fichiers extraits et basculer le répertoire servi en une opération. Garder la génération précédente pour revenir en arrière. Prévenir les utilisateurs avant la bascule et attendre la fin des transferts ou lectures avant de recharger. En cas de lecture prolongée, conserver accessibles les fichiers versionnés de la génération précédente pour ses imports tardifs, sans écraser les nouveaux fichiers. Configurer `Cache-Control: no-store` et `Permissions-Policy: microphone=()`. Ne jamais mettre en cache les réponses S3, flux déchiffrés ou URL privées. Aucun suivi tiers sur cette origine.

Servir le contenu du ZIP à la racine, dans `/portable/` ou dans un préfixe dédié terminé par une barre oblique. Tester l’ouverture, le rechargement, la portée du manifeste, les deux icônes et `media-sw.js` sous chaque chemin. Conserver les routes des liens antérieurs sur leur origine de confiance. Un changement d’origine isole les profils du navigateur. Tester l’ouverture sur la nouvelle origine avant de retirer l’ancienne. La [passerelle Python et SQLite](../gateway/README.md) est facultative pour S3 direct.

Sur le stockage, limiter CORS à l’origine HTTPS exacte du client, sans chemin. Autoriser GET pour la liste et les lectures, PUT pour les écritures et DELETE seulement pour les opérations qui le réclament, notamment le retrait de partages directs. Traiter les prévols OPTIONS. Autoriser selon les fonctions `Authorization`, `x-amz-date`, `x-amz-content-sha256`, `If-None-Match`, `If-Match`, `Content-Type` et `Range`. Exposer `ETag` pour la suppression conditionnelle. En cas de refus navigateur, vérifier l’origine et les en-têtes du prévol avant de tester les droits de la clé avec des données synthétiques. CORS ne remplace jamais les permissions S3.

## Étude P2 des formats complémentaires

Pour la RC22, conserver RPM, DEB, tar Linux, ZIP Windows et APK. Les deux pistes suivantes restent à prototyper et à qualifier. Aucune suppression de paquet existant avant validation d’un remplacement et de la reprise des profils.

- **AppImage Linux.** Une application portable simplifierait l’essai sans installation. Prévoir une base de compilation compatible avec le système le plus ancien ciblé, l’audit des chemins absolus, la maintenance de WebKitGTK et des codecs embarqués. Tester depuis plusieurs chemins sur Fedora et Debian vierges, avec trousseau, vidéo, transferts et mise à niveau sans perte de profil. Voir les [recommandations AppImage](https://docs.appimage.org/reference/best-practices.html).
- **MSIX Windows.** L’installation et les mises à jour nécessiteraient un manifeste stable, une chaîne de signature reconnue et son renouvellement. Budgéter le certificat ou le service de signature et les essais Windows natifs. Vérifier la signature, l’ouverture Edge, le protocole GUUU et la reprise du catalogue DPAPI après passage du ZIP au MSIX puis mise à jour sans désinstallation. Voir le [guide Microsoft de signature MSIX](https://learn.microsoft.com/en-us/windows/msix/package/signing-package-overview).

Sources consultées le 18 décembre 2026.

## Prévol des données synthétiques

Sur les seuls builds locaux maîtrisés, utiliser des chemins neutres et des données fictives. Inclure le préfixe ASCII `GUUU_PRIVATE_CANARY_` suivi d’un identifiant fictif distinct dans chaque valeur privée de test (nom, phrase, contenu, jeton). Ne jamais fournir un secret réel, un profil ou des journaux de production. Désigner les traces synthétiques individuellement avec `--trace`. Aucun parcours de dossier.

```bash
python3 -B packaging/test_preflight.py
python3 -B packaging/preflight.py ../guuu-lot-a/guuu-web.zip
python3 -B packaging/preflight.py ../essai-windows.zip ../essai.apk --trace ../essai.log
```

`web.sh` et `verify.sh` lancent le prévol du ZIP Web. Un échec bloque le lot, même si le fichier a déjà été écrit. Isoler les entrées en relançant la commande sur chacune séparément. Le prévol ne décompresse rien sur disque et ne reproduit aucun contenu trouvé. Limites de 128 Mio par fichier et par archive décompressée, 4 096 entrées par archive. Les tests construisent les archives en mémoire à partir des ressources Web de la révision courante et de substituts natifs.

- Noms et contenus des entrées, commentaires et traces explicites sont examinés pour les canaris en ASCII, UTF-16LE et UTF-16BE. Des motifs ASCII signalent aussi les signatures S3 hexadécimales et les liens privés longs. Certains noms de caches, fichiers de profil, clés et traces sont interdits dans les paquets.
- Pour le Web et les ressources APK, le contrôle vérifie la notice hash-wasm, les scripts HTML locaux, la politique de scripts, des motifs de chargement distant, de capture et de Cache Storage, et les en-têtes `no-store` littéraux du worker média. La recherche de `RECORD_AUDIO` dans le manifeste binaire complète le [contrôle Android obligatoire](../android/verify.sh) des permissions fusionnées et de la signature.
- Le ZIP Windows est contrôlé pour ses exécutables, ses notices et les marqueurs bruts. Vérifier également les ressources intégrées avec [package.py](../windows/package.py). Pour Linux, conserver les vérifications de provenance de `verify.sh` et `check-drive.py`. Le prévol Python ne traite ni RPM, ni DEB, ni tar.

Ces contrôles statiques ne couvrent pas les pixels des captures, les données encodées ou fragmentées, les archives imbriquées, les scripts construits dynamiquement ou les caches réels du navigateur et du CDN. Vérifier séparément les captures synthétiques, les requêtes à l’exécution et les en-têtes du site installé. Les tests ne certifient ni les licences de toutes les dépendances ni les permissions effectives sur appareil.

## Compatibilité RC17 avant publication

Exécuter séparément de la CI superficielle, depuis la racine du dépôt Git SHA-256. Le contrôle utilise le commit RC17 épinglé `20e72f0a586a8809a9654905afccb25f9df4dc76b4f8a33b20a9310324101c48` et le commit candidat de `HEAD`. La présence du tag local et celle des commits intermédiaires sont facultatives. Les deux arbres `portable/` doivent être disponibles localement. Le script désactive la récupération implicite des objets manquants et les remplacements Git.

```bash
bash packaging/validate-upgrade.sh --check-only
```

Cette commande recalcule les empreintes des commits et vérifie que les deux sous-arbres peuvent être archivés, sans lancer de navigateur. Si RC17 manque, vérifier que `origin` désigne la source de confiance du projet. Dans le clone superficiel de qualification, récupérer uniquement cette référence, puis refaire le contrôle.

```bash
git fetch --depth=1 --no-tags origin refs/tags/v0.1.0-rc17
bash packaging/validate-upgrade.sh --check-only
```

Cette récupération manuelle ne change pas la branche active. Si l’objet attendu reste indisponible, suspendre la validation et vérifier la provenance. Ne jamais remplacer la référence épinglée par le dernier commit disponible.

Pour le passage complet, prévoir Node 22, tar, Playwright et Chromium déjà installés selon le [guide des bancs](../tests/browser/README.md#aller-retour-rc17-et-révision-locale). Conserver le client et les bancs conformes à `HEAD`, sans changer de révision pendant le contrôle.

```bash
bash packaging/validate-upgrade.sh
```

Le script lance successivement `upgrade.mjs` puis `backups.mjs`. Un échec arrête la séquence. Le premier banc alterne RC17 et le candidat sur des profils Chromium temporaires avec coffres v1 et v2. Le profil local migré est refusé par RC17, puis rouvert par le candidat. Une copie antérieure doit toujours fonctionner sous RC17. Le second contrôle la restauration, les kits, une invitation historique et un partage direct sur stockage simulé. Les deux utilisent les archives des commits. Aucun serveur à démarrer. Les captures restent sous `target/upgrade/`. Conserver les deux empreintes et le résultat de chaque banc. Ce contrôle ne signe ni ne publie de paquet et ne remplace pas la mise à niveau native sur appareil.

## Contrôle final du lot RC58

Réserver un répertoire neuf hors dépôt aux six fichiers suivants et à `SHA256SUMS`. Copier les fichiers ordinaires sans liens symboliques ni liens physiques multiples. Ne pas y placer les clés, journaux, archives historiques ou exécutables de référence.

- `guuu-0.1.0-58.fc44.x86_64.rpm`
- `guuu_0.1.0-58_amd64.deb`
- `guuu-0.1.0-linux-x86_64.tar.gz`
- `guuu-web.zip`
- `guuu-windows-x86_64.zip`
- `guuu-android.apk`

Préparer le manifeste final depuis les sorties de confiance après assemblage et signature Android. Chaque ligne contient le SHA-256 en 64 chiffres hexadécimaux minuscules, deux espaces, le nom sans chemin puis LF. Les six lignes sont obligatoires, sans doublon et dans un ordre libre. Le manifeste intermédiaire Linux et Web de quatre lignes est insuffisant.

Depuis la racine de la révision candidate, conserver les sorties Linux décrites plus haut, les [outils Android](../android/README.md) et les deux fichiers `guuu-windows.exe` et `guuu.exe` de la [compilation Windows de confiance](../windows/README.md) dans un dossier indépendant du ZIP. Ne pas utiliser les exécutables extraits du lot comme référence.

```bash
python3 -B packaging/test_release.py
python3 -B packaging/release.py ../guuu-rc22 --windows-binaries ../windows-reference
```

Le contrôle copie les paquets dans un répertoire temporaire, compare les empreintes, lance le prévol Web, Windows et APK puis les contrôles de plateforme. Il impose le mode de distribution d’Android même si l’environnement demandait une qualification isolée. `android/verify.sh` utilise `apksigner verify` et impose le signataire unique de la RC17, l’identifiant public, le code 22 et la version 0.1.0-rc22. Un APK de test renommé reste interdit. `windows/verify.py --binaries` compare les exécutables à la compilation fournie. `packaging/verify.sh` reçoit le sous-ensemble Linux et Web avec les quatre empreintes du manifeste final. Les fichiers sources du lot sont contrôlés de nouveau à la fin. Prévoir la place pour les copies et les extractions dans `target/`.

Tout échec bloque le lot. Ce script ne construit, ne signe, n’installe et ne publie rien. Les tests unitaires simulent les vérificateurs externes et leur refus. Ils ne valident aucun certificat réel. Le contrôle final exige les outils et artefacts réels de confiance. Il ne prouve ni l’origine des exécutables de référence ni l’authenticité du manifeste non signé. Tester séparément la mise à niveau sur profil existant et la continuité fonctionnelle sur les systèmes cibles.

Après construction, comparer les ressources servies, octet par octet, avec `python3 packaging/verify-served.py ARCHIVE.zip https://exemple.org/portable/`. Le script affiche le SHA-256 du ZIP et renvoie un échec en cas d’écart, de redirection ou d’erreur réseau. Il ne consulte pas le cache du téléphone.

Le RPM Fedora 44 demande PyChromecast pour le canal Cast local. Vérifier la transaction avec `dnf --assumeno install ./guuu-0.1.0-58.fc44.x86_64.rpm`. Configurer le [récepteur TV](../web/cast/README.md) avant l’essai. L’ancien relais HTTP est désactivé.

Pour le scanner TV, le prévol accepte uniquement le module autonome `cast-camera.js` dont l’empreinte est épinglée. Tout changement exige une revue du clic utilisateur, du refus du microphone, de la durée d’accès et de l’absence de stockage ou d’envoi d’image. Une copie sous un autre nom et une modification des permissions sont rejetées dans `test_preflight.py`.

`python3 -B packaging/test_static_zip.py` compare les trois modules du partage
autonome aux sources Git dans le ZIP. Le service worker média ne traite que ses
plages locales et la navigation hors ligne, sans cache des réponses du relais.

## Documents des six distributions

[legal_files.py](legal_files.py) vérifie chaque document contre HEAD et fournit la liste commune. Le ZIP Web et Windows les exposent à la racine, Android dans assets et Linux dans /usr/share/doc/guuu. Les avis et formulaires sous legal/ ne sont pas des ressources du graphe JavaScript. Vérifier leurs octets avec le lot final.
