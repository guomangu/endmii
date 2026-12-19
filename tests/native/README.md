# Fenêtre Drive et import mixte sur Linux

## Vidéo en plein écran sous WebKitGTK

Depuis la racine, lancer `python3 tests/native/fullscreen.py` avec Mutter, Xwayland, D-Bus, FFmpeg incluant libvpx, Python 3, PyGObject, Pillow, GTK 3 et WebKit2 4.1. Le script démarre un écran virtuel de 1 440 × 960 pixels avec un répertoire personnel temporaire et un bus de session privé. Il sert le client sur la boucle locale et charge `desktop/src/fullscreen.js`. Python remplace le gestionnaire Rust des messages et appelle GTK sur la fenêtre réelle.

Le lecteur ouvre un WebM bleu et un SRT synthétiques. Le test active l’icône du lecteur, attend la disparition des commandes et mesure les pixels de la vidéo avec puis sans sous-titres, avant de rétablir la taille initiale. Les lignes `normal`, `full`, `off` et `back` indiquent largeur, hauteur, pixels bleus et blancs de la zone mesurée, temps de lecture, état de la piste et nombre de sous-titres actifs. La réussite est signalée par `FULLSCREEN_OK`. Ce test local requiert un compositeur virtuel et complète le test Chromium de la CI.

## Qualification locale isolée

Depuis la racine du dépôt, qualifier un binaire Linux x86_64 compilé ou installé. Sans argument, le script prend `target/desktop/debug/guuu-desktop`.

```bash
bash tests/native/qualify.sh target/desktop/release/guuu-desktop
bash tests/native/qualify.sh /usr/bin/guuu-desktop
```

Utiliser un utilisateur ordinaire avec un tmpfs accessible en écriture sous `/dev/shm`. Prévoir les [dépendances du paquet](../../packaging/README.md), Python 3 avec Pycairo, Xvfb et ses utilitaires XKB, xdotool, tauri-driver, WebKitWebDriver, OpenSSL, D-Bus, GNOME Keyring et secret-tool. Placer leurs exécutables dans le PATH. Si xdotool provient d’un paquet extrait, `GUUU_TEST_XDO_LIBDIR` désigne le répertoire de libxdo pour cet outil uniquement. La génération du corpus exige FFmpeg avec les encodeurs libvpx, pcm_s16le et png. Le test vérifie le protocole fd dans FFmpeg et FFprobe.

`isolated.sh`, partagé avec le [test Chromium](../browser/README.md), crée un profil privé, un affichage Xvfb et un bus de session sans activation extérieure. La configuration S3 ne se transmet pas. Ce parcours local ne lance ni Node ni navigateur externe. Le profil est supprimé à la fin.

`qualify.py` pilote le sélecteur GTK au clavier via xdotool et vérifie le bilan, les six fichiers et quatre dossiers dont un vide. `readers.py` contrôle les fiches FFprobe automatiques, les codecs VP8 et PCM, la durée et le saut à deux secondes du WebM et du WAV, les dimensions vidéo et PNG, les deux pages PDF et les textes homonymes dont le balisage reste visible. Une seconde session WebDriver répète les contrôles après déplacement du corpus source. Le test ne mesure ni la sortie sonore ni la lecture continue. En cas d’échec, relever la phase et la ligne indiquées.

## Fenêtre Mon Drive

Depuis la racine, lancer `bash tests/native/isolated.sh drive target/desktop/debug/guuu-desktop`. Le profil jetable reste verrouillé. `drive_window.py` pilote « Se connecter à S3 » via WebDriver et identifie la fenêtre GTK distincte par titre et processus sous Xvfb. Le contrôle utilise `/proc` pour identifier uniquement le nouveau port de boucle locale appartenant à ce processus. Il vérifie le formulaire et le script, le refus des routes racine et API, la réutilisation de la fenêtre, puis sa fermeture par Ctrl+W et la disparition du serveur. Deux cycles vérifient la réouverture.

Si WebDriver expose le second contexte, le test inspecte les objets IPC depuis la fenêtre. Un contexte privé invisible au pilote est signalé comme non observable. Le refus HTTP seul ne démontre pas l’absence d’IPC JavaScript. Aucun identifiant ni fournisseur S3 requis.

## Corpus et contrôle S3 manuel distinct

`corpus.py` produit six fichiers synthétiques avec Python 3, Pycairo et FFmpeg doté de libvpx. Le dossier cible doit être absent. Le script ne lit aucun fichier utilisateur et ne contacte aucun serveur.

```sh
essai=$(mktemp -d)
python3 tests/native/corpus.py "$essai/corpus"
```

Utiliser le client compilé dans une session de test avec trousseau et profil jetables et une configuration S3 dédiée. L’import crée de vrais objets facturables. Conserver un inventaire préalable et nettoyer uniquement les objets créés pour cet essai après comparaison des empreintes SHA-256 des fichiers avec les chiffrés du profil et identification des dossiers par leurs identifiants opaques.

1. Dans « Coffre de cet ordinateur », cliquer sur « Déverrouiller », ouvrir « Mon Drive », vérifier la destination, cliquer sur **Importer**. Avec Ctrl+L, saisir le chemin absolu de `corpus`, puis Entrée. Sélectionner les quatre éléments avec Ctrl+A et valider avec Entrée.
2. Attendre six fichiers, quatre dossiers et aucune erreur sans autre action. Vérifier `Notes/Vide`, les deux textes homonymes et la présence de dix nouveaux objets distants distincts. Attendre six fichiers `payload.age` et quatre objets `guuu-tests/<identifiant du dossier>/folder.age`. Dans **S3**, ouvrir le dossier vide puis remonter à la racine et retrouver les deux textes par recherche.
3. Verrouiller et rouvrir. Dans le profil jetable uniquement, rendre temporairement inaccessibles les six chiffrés locaux en conservant l’index. Vérifier la lecture depuis S3, puis rétablir les chiffrés avant nettoyage.

Le 16 décembre 2026, le bureau 0.1.0 installé par paquet a passé deux sessions de qualification sur Debian 13 dans Podman et sur le système de fichiers Fedora 44 isolé par Bubblewrap. Les deux tests ont vérifié la hiérarchie et les lecteurs après déplacement des originaux. Dans le conteneur Podman Fedora, GTK a échoué à ouvrir le sélecteur. Le chargement direct de l’icône Adwaita par GdkPixbuf a reproduit la même erreur de montage de devpts dans la sandbox Glycin. La réexécution depuis le système de fichiers Fedora sous Bubblewrap a conservé le bac à sable des chargeurs d’images.

La validation des fichiers statiques est indépendante du bureau. Voir gateway/test_gateway.py.

## Vidéo du Drive sous WebKitGTK

Depuis la racine, lancer `python3 -B tests/native/webkit_media.py --mutter` pour ouvrir un écran virtuel et un bus de session privé. Avec un affichage déjà isolé, omettre `--mutter`. Prévoir PyGObject, WebKit2 4.1, GStreamer H.264/AAC et VP8/Opus, Node, les dépendances des tests navigateur, FFmpeg avec libx264, libxvid et libmp3lame. Le serveur éphémère local présente quatre témoins synthétiques dans des contextes WebKit privés.

Les MKV de 40 s (AAC et AC3 5.1 converti en Opus) utilisent des images clés espacées de 31 s après 5 s et un élément Void de 2 Gio. Les AVI MJPEG/PCM et Xvid/MP3 durent 24 s. Le test surveille la durée pendant la lecture, après la recherche et après le changement de piste. Une dérive de plus de 250 ms fait échouer le scénario, même si la durée revient ensuite à la normale. Le [contrôle partagé avec Chromium](../../portable/tests/README.md) observe la progression jusqu’à 16 s, la couleur, le contraste des barres et les dimensions avant la recherche à 14 s. Le MKV exige aussi le changement de piste et la présence de sous-titres. Deux passages supplémentaires du Xvid exercent la route d’origine par plages, sa fermeture après lecture, puis le repli après refus du codec. Prévoir le démultiplexeur AVI et les décodeurs MPEG-4 Part 2 et MP3 de GStreamer. Six marqueurs `WEBKIT_OK` sont attendus. La sortie audio physique, le débit S3 et la fidélité des films personnels restent hors de ce banc.

## Médias courts

Depuis la racine, lancer `python3 -B tests/native/short_media.py` avec les dépendances du test plein écran, FFmpeg (PCM, libmp3lame, libopus, libvpx, libx264 et AAC) et les décodeurs GStreamer correspondants. Le banc ouvre un contexte WebKitGTK éphémère par format sous Mutter virtuel. Chaque témoin synthétique de cinq secondes est lu localement puis via le lecteur Drive sur les mêmes octets. Cinq lignes `WEBKIT_OK short` confirment progression, pause, saut à deux secondes, reprise et dimensions vidéo. Pour le témoin local et le Drive, le résultat distingue `autoplay` et `gesture`. Le témoin utilise son propre bouton si nécessaire. Pour le Drive, après un refus explicite, le banc exige le message de blocage et le bouton Lire visible. Il le cible au clavier puis envoie Entrée via libXtst.so.6 sur l’écran isolé et vérifie que le clic reçu est fiable (`isTrusted`). Le cinquième passage simule uniquement le premier refus WAV et exige le succès de ce geste. La sortie audio physique, S3 et les paquets distribués restent à contrôler séparément.

## Sélection de dossiers dans le Drive intégré

Depuis la racine, après compilation de l’interface de bureau, construire le binaire de tests Rust et le transmettre au lanceur. Utiliser Linux avec GTK 3, WebKitGTK 4.1, Mutter, Xwayland, D-Bus et libXtst.so.6.

```bash
cargo test --manifest-path desktop/Cargo.toml --locked --no-run --bin guuu-desktop
# Reprendre le chemin de l’exécutable de test affiché par Cargo.
python3 -B tests/native/directory.py "$binaire_de_test"
```

Le lanceur crée un profil temporaire, un bus privé sans activation de services et un écran virtuel. Il sert `directory.html` et les modules JavaScript du Drive sur la boucle locale et simule Entrée via XTest. Le test Rust `native_selection` pilote les dialogues GTK du pont réel dans une vue WebKit éphémère. Le marqueur `DIRECTORY_OK` exige les cinq dialogues attendus et les vérifications JavaScript.

- Une racine « Essai GUUU », quatre sous-dossiers dont un vide et quatre fichiers dont deux homonymes et un fichier vide. Vérification du contenu, d’une lecture partielle, du refus après modification de la source puis après fermeture de la sélection.
- Annulation du sélecteur de dossier, suivie du sélecteur de fichiers en mode ouverture.
- Sélection du dossier vide seul, puis refus d’un lien symbolique vers un fichier hors de la racine.

En mode normal, `roundtrip=True` exige aussi un aller-retour via le moteur portable. Le banc ouvre un coffre jetable, importe la première sélection, vérifie que les clés et objets S3 ne contiennent aucun nom ni contenu témoin en clair, verrouille puis rouvre le coffre. Il compare les cinq chemins de dossiers et les SHA-256 des quatre fichiers relus par `session.read`. Seuls GET et PUT pour l’origine fictive en `.invalid` sont simulés en mémoire. La politique de la page interdit les connexions externes.

Les modules viennent par défaut de `portable/` dans le checkout. Pour vérifier ceux extraits d’un paquet de qualification, préfixer la commande Python par `GUUU_TEST_ASSETS=/chemin/vers/portable` (dossier de confiance contenant `engine.js`). La page de test appelle le pont GTK et le moteur directement, sans le formulaire ni la file de l’application. Le démarrage par l’icône du RPM installé, le portail système, le compte réel, les droits et le transport S3 restent à vérifier séparément.

Pour mesurer la montée en charge, ajouter `--stress` après le chemin du binaire. Le banc ajoute 4 096 petits fichiers et un fichier creux de 16 Gio. Le système de fichiers du dossier temporaire doit gérer les fichiers creux. La page contrôle tous les noms et tailles du lot, échantillonne les contenus et vérifie une lecture de 4 Mio au début du fichier creux, une autre à son extrémité et le refus d’une plage de 4 Mio plus un octet. Les deux modes vérifient la sélection avant et après modification de la source. Sous Linux, `max_child_rss_kib` indique en Kio le pic RSS maximal rapporté pour un processus enfant terminé, sans additionner la mémoire des processus WebKit.

## Activation du Drive par URI

Sur Linux, exécuter `python3 -B tests/native/activation.py /chemin/vers/guuu-desktop` avec un binaire de confiance. Le lanceur utilise Python avec PyGObject, GTK 3 et AT-SPI 2, le registre Fedora `/usr/libexec/at-spi2-registryd`, Mutter, Xwayland, D-Bus et libXtst.so.6. Il crée un profil, un écran et un bus de session privés. Le presse-papiers de cet écran contient uniquement un témoin synthétique.

Le premier lancement `--drive guuu://open` doit présenter le champ masqué « Code ou lien privé », vide et focalisé (`COLD_OK`). Après Échap et retour à la connexion, la même commande doit se terminer et rouvrir le champ dans le processus initial, toujours propriétaire de `app.guuu.Drive` (`WARM_OK`). Le banc contrôle la disponibilité du témoin avant et après le parcours et l’absence de demandes de texte entre ces contrôles (`CLIPBOARD_OK`). Il laisse d’abord Mutter synchroniser le presse-papiers avant de démarrer le Drive.

Cette commande teste le binaire directement. Vérifier séparément l’association du protocole par le bureau, l’invocation depuis un navigateur et les portails sur la distribution installée.
