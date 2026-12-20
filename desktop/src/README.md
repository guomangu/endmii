# Adaptateur natif

`local_state.rs` et `local_state.js` réservent au Drive GTK principal les adresses publiques d’émission, les historiques chiffrés et les curseurs chiffrés des imports des profils enregistrés. Le registre privé `~/.local/state/guuu-drive/state.json` (8 Mio maximum, hors dépôt) est remplacé atomiquement sous verrou. Le profil de 64 zéros porte les adresses par défaut de cet appareil. La fin de l’import efface son curseur. L’oubli du profil supprime ses entrées. Sans profil enregistré, la reprise GTK reste limitée à la session. Vérifier depuis la racine avec `node --test desktop/src/local_state.test.mjs portable/tests/transfers.mjs` et `cargo test --manifest-path desktop/Cargo.toml local_state`.

La commande `open_portable` rejoint le thread GTK. `portable_window.rs` conserve une fenêtre unique et son [serveur de ressources](../../windows/src/README.md) en boucle locale jusqu’à sa destruction. Le contexte WebKitGTK éphémère ne reçoit aucun script Tauri. La fenêtre Linux conserve son propre serveur jusqu’à sa fermeture. La route de renouvellement et le marqueur HTML du lanceur Windows en sont exclus. Les deux variantes autorisent les workers Blob locaux du moteur média. La navigation est limitée à la page d’entrée et aux PDF locaux en sous-cadre. Les téléchargements exigent un blob de même origine et un sélecteur natif. La publication par lien physique échoue si le nom a été pris entre-temps. Vérifier sous Linux avec `dbus-run-session -- xvfb-run -a cargo test private_webkit_login -- --ignored` depuis desktop après préparation des ressources.

`directory.rs` et `directory.js` réservent la sélection GTK 3 d’une racine au bouton « Importer un dossier » du document principal local. Le moteur reçoit des chemins relatifs par pages de 64 entrées, y compris les dossiers vides, puis lit par tranches de 512 Kio dans des blocs de 4 Mio. Linux exige `openat2` et `/proc/self/fd`. Les liens symboliques, montages imbriqués et fichiers spéciaux sont refusés. Les limites sont de 10 000 fichiers, 10 000 dossiers, 16 Mio de chemins, 64 niveaux et 2 Tio par fichier. La sélection est révoquée à la fermeture, à l’annulation ou après 15 minutes sans activité. Le contrat `verify()` revalide les métadonnées avant transfert. Lancer `cargo test --locked portable_window::directory::tests` dans `desktop/` puis le [banc GTK isolé](../../tests/native/README.md) pour le sélecteur réel.

`fullscreen.rs` injecte `fullscreen.js` dans le document principal du Drive local. La commande `window.guuuFullscreen(bool)` est limitée à la fenêtre GTK associée. Une capacité aléatoire et l’URL exacte sont vérifiées côté Rust. Après enregistrement du pont, le plein écran DOM de WebKit est désactivé. L’état publié par `window.guuuFullscreenActive` et l’événement `guuu-fullscreen` (detail booléen) suit le gestionnaire de fenêtres. Échap, le rechargement et l’arrêt du processus Web quittent le plein écran.

Tester séparément `cargo test --locked private_webkit_fullscreen -- --ignored` et `cargo test --locked private_webkit_login -- --ignored` dans une session D-Bus et un profil temporaires avec KWin virtuel (`kwin_wayland --virtual --no-lockscreen --socket wayland-private`, `GDK_BACKEND=wayland`, `WAYLAND_DISPLAY=wayland-private`). Le premier test exige un gestionnaire de fenêtres qui confirme les changements d’état. Il couvre deux entrées, la sortie demandée depuis JavaScript et celle demandée directement à GTK. Le second contrôle la disponibilité du trousseau, le maintien du consentement au mot de passe désactivé avant validation de la connexion et le retrait du choix de mémorisation.

`web.rs` et `web_session.rs` réservent portable_index et portable_part au mode local autorisé, par blocs de 4 Mio maximum. Vérifier que le mode distant les refuse et que verrouiller coupe la copie.

`main.rs` démarre verrouillé. Les commandes asynchrones unlock, list, mkdir, import_file et lock accèdent à une seule instance de `Drive` protégée par mutex. Zenity choisit les destinations d’export et les dossiers des transferts autonomes. `drive.rs` gère les dossiers, les objets chiffrés et l’index sous le répertoire local de l’application.

Les deux chemins d’ouverture de `Drive` prennent le verrou exclusif via `DirectoryLock`. La garde libère explicitement le verrou à sa destruction, y compris si la lecture du profil ou de l’index échoue. Un descripteur hérité par un processus entre fork et exec ne prolonge ainsi pas l’exclusion. Vérifier depuis `desktop/` avec `cargo test --locked drive::tests`, en particulier `directory_lock_releases_with_inherited_descriptor` et `pending_recovery_and_lock`.

## Import mixte

`picker.rs` ouvre le sélecteur GTK sur le fil principal. Les chemins restent côté Rust. `import.rs` parcourt la sélection de manière itérative, recrée les dossiers et ajoute un suffixe en cas de collision. Les liens symboliques, les fichiers spéciaux et le profil du coffre sont refusés. Les entrées cachées rencontrées pendant la descente sont comptées comme échecs.

Un lot examine jusqu’à 10 000 entrées. Le parcours limite la pile à 1 024 éléments, la profondeur à 64 niveaux et les chemins absolus à 4 095 octets. Un dossier dont le parcours est interrompu par un plafond compte pour un échec. Le bilan ne dénombre donc pas tous les fichiers non visités.

Chaque entrée, y compris un dossier vide, est ajoutée au coffre avant son éventuel envoi chiffré vers la destination affichée. Pour un dossier, `drive.rs` chiffre avec age PQ la version, l’identifiant, le parent et le nom. L’index conserve cette enveloppe à l’identique jusqu’à l’enregistrement du reçu. Elle reste hors IPC. Les reçus des dossiers et des fichiers sont validés séparément. La sauvegarde du profil inclut les reprises dans l’index. Vérifier la réouverture et le refus d’une substitution avec `cargo test --locked encrypted_folder_resume`. Le bilan distingue les échecs et les copies en attente. La reprise utilise la destination inscrite lors de l’import. Vérifier le traitement local avec `cargo test --locked mixed_selection` depuis `desktop/`. La navigation GTK demande une validation séparée.

## Aperçus et lecture

`main.rs` sélectionne le lecteur selon l’extension et la taille claire. Les limites sont inclusives. Seuls les textes acceptent une taille nulle.

| Contenu | Extensions | Lecture |
|---|---|---|
| Images | PNG, JPG, JPEG, GIF, WebP | Jusqu’à 16 Mio |
| Texte UTF-8 | TXT, MD, CSV, LOG, JSON | Jusqu’à 2 Mio, sans interpréter le balisage |
| Office et OpenDocument | DOCX, PPTX, XLSX, ODT, ODS, ODP | Entrée jusqu’à 16 Mio, texte UTF-8 extrait jusqu’à 2 Mio |
| Documents PDF | PDF | Jusqu’à 16 Mio, rendu page par page |
| Audio | WAV, MP3, OGG, OGA, Opus, FLAC, M4A, AAC | Selon les codecs disponibles |
| Vidéo | WebM, MP4, M4V, OGV | Selon les codecs disponibles |

Les catégories de l’interface incluent aussi des formats sans aperçu, par exemple HEIC, TIFF, AVI, MOV ou WMA. Pour les documents bureautiques, le script intégré `office.py` est exécuté par `/usr/bin/python3 -I -S -B` sous `prlimit`. Il extrait le texte en mémoire, sans conserver la mise en forme ni exécuter de macros. Les fichiers protégés et les archives trop complexes sont refusés.

La commande `pdf_page` délègue le rendu à `pdf.rs` avec les outils Poppler `/usr/bin/pdfinfo` et `/usr/bin/pdftoppm`. Les entrées et sorties utilisent des fichiers anonymes en mémoire (`memfd`). Le rendu PNG vise 1 600 pixels sur le grand côté, avec un plafond de 12 Mio. Chaque processus est limité à 6 secondes CPU et 512 Mio d’espace virtuel par `/usr/bin/prlimit`. Le client impose aussi 8 secondes de temps écoulé par processus. Vérifier les limites avec `cargo test --locked preview_limits_and_separation`.

Pour un fichier audio ou vidéo de 8 Mio ou moins, `preview_video` transmet le contenu déchiffré par IPC binaire. [L’interface](../../ui/README.md) révoque l’URL Blob temporaire à la fermeture, en cas d’erreur ou au verrouillage.

Au-delà de 8 Mio, les commandes `open_video` et `close_video` pilotent le pont HTTP de `bridge.rs` sur 127.0.0.1 avec port éphémère. Le chemin contient un jeton de session à garder hors des journaux. Chaque GET complet ou partiel lit le fichier chiffré par blocs de 512 Kio maximum. Fermer le pont révoque l’accès futur sans effacer les octets déjà livrés.

`protocol.rs` contrôle la requête, le chemin, Host et l’origine. HEAD annonce la longueur. GET accepte une plage simple fermée, ouverte ou suffixe. Les plages multiples ou impossibles entraînent un refus 416.

Depuis `desktop/`, lancer `cargo test --locked encrypted_http_stream` pour contrôler sur TCP le contenu d’un import synthétique après suppression du fichier source, les plages et le refus d’un mauvais jeton. Lancer aussi `cargo test --locked` pour le protocole et la fermeture. Ce corpus ne contient aucune piste vidéo. Mesurer séparément la lecture, les sauts et le verrouillage avec un média décodable dans WebKitGTK.

## Copie et lecture S3

Après déverrouillage, `s3_destinations` fournit les identifiants opaques et libellés de `destinations.rs`. Définir côté Rust `GUUU_S3_CONFIG` pour un chemin absolu ou `GUUU_S3_CONFIGS` pour plusieurs chemins absolus séparés par `:` sous Linux. Les deux variables sont exclusives. Les doublons de chemin, de bucket ou de libellé sans distinction de casse ni d’espaces répétés sont refusés. Sans libellé, la position détermine le numéro affiché. L’identité de la destination dépend de son hôte, de sa région et de son bucket. Les connexions temporaires ajoutées après déverrouillage vivent dans le registre mémoire du processus. La vue reçoit seulement `id`, `label` et `temporary`. `config(id)` relit les fichiers puis refuse tout conflit avec une connexion temporaire. Une déconnexion ne retire que la connexion temporaire concernée. Le verrouillage vide le registre et efface les clés qu’il détenait. Les copies déjà transmises aux clients de transfert ont leur propre durée de vie. Tester sans configuration réelle avec `cargo test --locked destinations::tests`.

`copy_s3` reçoit un identifiant local et un identifiant de destination obligatoire. La vue IPC expose la destination enregistrée dans le reçu même en l’absence de configuration. Toute lecture distante doit retrouver cette destination exacte. Une copie existante ne peut pas être redirigée. La commande renvoie la liste actualisée après copie. La commande garde le verrou de session pendant le transfert. Une copie S3 ne remplace ni l’index chiffré local contenant les reçus ni les clés du coffre. Aucune commande ne supprime la copie distante.

Pour un import avec envoi, `import.rs` inscrit la destination en attente avec l’entrée locale. Pour une copie manuelle, `drive.rs` l’enregistre avant l’envoi. Chaque rappel de `backup_resumable` remplace atomiquement `index.age` puis synchronise le dossier, à l’initialisation multipart et après chaque partie confirmée. L’écriture finale retire la reprise et inscrit le reçu ensemble. Les points de reprise restent privés, y compris après restauration. Les anciens index sans ce champ restent lisibles. Vérifier avec `cargo test --locked migrate_legacy_index` et `cargo test --locked verify_offline_restore`. Ces tests locaux ne qualifient pas les interruptions chez un fournisseur.

Les aperçus et le lecteur utilisent S3 pour toute entrée copiée, quelle que soit la vue. Une demande distante sur une entrée locale seule est refusée. Pour le pont, une ouverture crée un seul lecteur distant dont le cache de pages vérifiées reste partagé sous mutex entre les requêtes. Les positions claires excluent les 64 octets du préfixe authentifié. En cas d’échec, aucun repli sur le fichier local. La fermeture attend la fin des lectures en cours puis libère le lecteur et son cache.

`cargo test --locked remote_offsets` contrôle les sauts et les lectures tronquées en mémoire. Ce test ne qualifie ni le réseau ni la lecture WebKitGTK.

## Récupération du profil

Avant l’initialisation de Tauri, `main.rs` délègue les commandes à `cli.rs`. Le terminal fournit la phrase masquée via rpassword. Les chaînes de saisie sont effacées à leur libération avec Zeroizing. Les erreurs affichées excluent les données de l’archive et les secrets.

`recovery.rs` sauvegarde le manifeste `manifest.age` protégé par phrase, l’index `index.age` et les objets locaux déjà chiffrés. Le manifeste lie l’identité de récupération aux empreintes SHA-256 des fichiers. La restauration vérifie les fichiers et l’index avant de publier le profil sans écraser un dossier existant. Les données intermédiaires sont préparées dans un dossier temporaire privé voisin de la destination.

Depuis la racine du projet, lancer `bash tests/recovery.sh` pour valider la récupération isolée. Voir le [mode opératoire](../README.md#sauvegarde-hors-ligne).

## Export en clair

`main.rs` reçoit via `export_file` un identifiant et le choix de source. Zenity fournit le seul chemin de sortie. `Drive::export` refuse les dossiers, les destinations dans le profil et les cibles existantes. Il ouvre le lecteur local ou le lecteur S3 vérifié, sans basculer entre sources en cas d’erreur.

`export.rs` ouvre chaque dossier sans suivre les liens symboliques. Il écrit le clair en mode `0600` dans un fichier temporaire, contrôle la longueur et la fin du flux avant publication sans écrasement. Le mécanisme Linux utilise `/proc/self/fd` et privilégie `O_TMPFILE`. Depuis `desktop/`, utiliser `cargo test --locked export` pour contrôler la restitution, les permissions et les refus sur données temporaires. La sélection Zenity et le téléchargement distant nécessitent une validation distincte.

## Espaces partagés

La commande Tauri `share` dans `main.rs` exige une session déverrouillée. `share.rs` traite localement la liste et l’inspection des cartes et invitations. La commande refuse `invite` et tout champ de rôle renseigné avant de rechercher l’espace ou d’ouvrir le stockage, même avec une empreinte valide. La création initialise un espace privé sans invité. Les opérations sur les anciennes invitations et les membres existants utilisent la destination liée à l’espace. L’IPC expose les identifiants, les empreintes publiques, la vue et le résultat demandé. Les ancres de confiance du module `exchange` restent dans l’index chiffré.

Après synchronisation ou mutation, le bureau remplace l’index et synchronise son dossier. Une invitation pour un espace déjà connu est refusée avant connexion. Si la relecture échoue après création d’un dépôt, la réponse conserve le code et omet la vue. Une erreur de persistance locale peut suivre une publication distante réussie. Actualiser avant toute nouvelle tentative. Depuis `desktop/`, lancer `cargo test --locked invite_denied_before_storage`, `cargo test --locked offline_card_and_inspect` et `cargo test --locked migrate_legacy_index`. Ces contrôles ne qualifient pas les politiques S3.

### Pièces jointes partagées

`share` accepte pour `attach` un espace et un identifiant de fichier du profil. `drive.rs` détermine le nom et ouvre le flux chiffré local ou, si un reçu existe, exclusivement sa copie S3. Après dépôt, le propriétaire doit accepter le code. `share.rs` enregistre l’ancre avant de rendre la vue.

`open_shared` utilise le pont de `bridge.rs` pour tous les médias audio et vidéo, y compris les petits fichiers. Le lecteur authentifié commence après le préfixe de 64 octets. `close_video` et le verrouillage ferment le pont. `preview_shared` lit exactement la taille attendue et vérifie la fin de flux avant de rendre le texte UTF-8 ou l’image (page zéro), ou une page PDF rasterisée (page positive). Tester les refus locaux avec `cargo test --locked shared_formats_and_eof`.

## Interface web complète

Construire d’abord `ui/dist` avec `npm run build` dans `ui`. Le script `desktop/build.rs` embarque cette même interface Vue. `web.rs` écoute sur 127.0.0.1 et un port éphémère pendant trois heures au maximum. Les POST JSON vers `/api/<commande>` exigent Host et Origin exacts et un jeton Bearer de 256 bits transmis initialement en fragment. Limite de 1 Mio par requête, CSP, no-store et aucun accès CORS. `dispatch.rs` valide les arguments et limite les commandes par liste explicite.

`web_session.rs` sérialise les commandes privilégiées et révoque la session sans attendre la jonction des threads HTTP. `bridge.rs` associe un ticket opaque au lecteur de même origine. Tester avec `cargo test --locked web`, puis contrôler le refus des anciens liens et des plages de lecture après arrêt et verrouillage.

## Compagnon de lecture

`companion.rs` sert les ressources intégrées de `web/companion` sur un port éphémère de la boucle locale. `start_companion` remplace toute session précédente. Le secret dans le fragment autorise la liste des fichiers copiés et les aperçus S3 pendant dix minutes. Le ticket de lecture désigne un seul média et remplace le précédent. Le lecteur partage avec le pont natif le contrôle des plages et les lectures S3 vérifiées. Le GET authentifié `/ping` rend les secondes restantes. Le POST authentifié `/end` exige la même origine et révoque la session. Le bureau vérifie `companion_active` sans bloquer le fil graphique. La seule écriture autorisée concerne le [thème du compagnon](../../web/companion/README.md). Aucun chemin local ni identifiant fournisseur n’est exposé.

Le verrouillage, la fermeture ou `stop_companion` interrompent le service. Les octets déjà transmis au navigateur ne peuvent pas être repris. Garder l’adresse privée. Tester les refus et l’arrêt via `cargo test --locked companion_`.

## Connexion S3 temporaire

`settings.rs` collecte l’alias public facultatif, l’hôte sans schéma, la région, le bucket et les deux clés masquées dans une boîte GTK. Tab passe au champ suivant et Entrée valide. Le sélecteur alternatif accepte un fichier local régulier privé (0600 ou 0400). Les chemins et clés ne transitent pas par JavaScript. Le bureau vérifie le bucket par HEAD avant l’ajout. La déconnexion ferme les lectures et le compagnon. Le verrouillage retire les connexions temporaires.

Vérifier sur un profil isolé l’annulation des deux dialogues, le refus d’un fichier partagé, le refus de doublon après connexion et la purge au verrouillage.

## Diffusion locale contrôlée

`Bridge::cast` ouvre un port temporaire sur l’adresse IPv4 privée choisie par le routage local et filtre les connexions par adresse du récepteur. Le lien aléatoire expire après 30 minutes par défaut, 3 heures sur choix explicite, ou 12 heures exclusivement depuis Tauri. Le pont et le contrôleur vérifient la même échéance sur horloge monotone et civile, y compris pendant une réponse en cours. Le flux HTTP reste en clair sur le réseau. Utiliser uniquement un réseau de confiance et conserver le lien privé. Le retrait du pont interrompt la lecture sans rappeler les données déjà reçues.

La page 0 sert les médias et images. Les PDF et extraits de texte utilisent des pages PNG à partir de 1. Le texte extrait est réparti en 30 lignes de 90 caractères au maximum, sans conservation de la mise en page bureautique. Les polices disponibles peuvent limiter le rendu. Tester sans récepteur physique avec `cargo test --locked cast_` sur la boucle locale.

`cast.rs` lance le code intégré de `cast.py` via Python isolé, sans environnement hérité. Deux descripteurs anonymes transportent la demande et le résultat. Vue reçoit un choix opaque, le nom et le protocole. Les adresses de contrôle restent dans le processus natif et son assistant temporaire. Chaque commande ouvre une nouvelle session. Tester sans découverte via `cargo test --locked cast_`. Le [guide du bureau](../README.md#diffusion-locale) précise les dépendances et limites.

Le pont accepte les noms d’en-tête DLNA pointés et annonce les plages d’octets. Pour le protocole Cast uniquement, il autorise l’origine exacte `https://www.gstatic.com` retenue dans [Chromium](https://chromium.googlesource.com/chromium/src/%2B/6af465608b6ef27cda484ef482addd0bf9fea4be/chrome/android/java/src/org/chromium/chrome/browser/media/remote/MediaUrlResolver.java). Voir aussi les [contraintes CORS des récepteurs Web](https://developers.google.com/cast/docs/web_receiver/basic) consultées le 16 décembre 2026. Vérifier la compatibilité effective sur chaque récepteur. Les autres origines distantes et les récepteurs personnalisés ne sont pas pris en charge.

## Métadonnées locales

`probe.rs` lance FFprobe sur un descripteur mémoire anonyme. Seul le protocole fd est autorisé. L’analyse conserve les pistes, codecs, langues, tags, chapitres et durées disponibles, sans le champ de chemin du conteneur. La qualité utilise le petit côté de la piste vidéo la plus définie hors illustrations. Au-delà de 24 Mio, seuls les 16 premiers et 8 derniers Mio sont alimentés. Les métadonnées intermédiaires peuvent manquer. Le processus dispose de 8 secondes et sa sortie doit rester sous 256 Kio.

`drive.rs` tente cette extraction à l’import audio et vidéo sans bloquer la conservation du fichier en cas d’échec. La relance manuelle utilise exclusivement S3 pour les fichiers copiés. Les métadonnées par fournisseur restent dans l’index chiffré, rattachées à l’identifiant du fichier et visibles via la vue publique des entrées. Tester avec `cargo test --locked keep_all_tracks` et `cargo test --locked encrypted_metadata`.

`providers.rs` limite les recherches aux six origines prévues par HTTPS, sans proxy ni redirection. Délai de connexion de 8 s, délai global de 16 s et réponse limitée à 1 Mio. Les clés répétées d’un enregistrement deviennent des listes. Les champs inconnus, les tableaux et la provenance sont conservés. `metadata.rs` associe des jetons opaques aux seuls résultats de la dernière requête. Le choix manuel transmet le jeton et l’identifiant du fichier, sans accepter de fiche construite dans Vue. Les groupes distincts utilisent des suffixes numérotés. Tester hors ligne avec `cargo test --locked providers`, `cargo test --locked candidate_binding` et `cargo test --locked encrypted_metadata`.

## Sous-titres

`Drive::track_reader` ouvre la copie S3 pour toute entrée copiée. Le compagnon exige une copie distante. Le curseur initial suit les 64 octets du préfixe authentifié. Les positions absolues incluent ce préfixe.

`subtitles.rs` accepte les fichiers SRT et WebVTT UTF-8 du coffre, y compris avec BOM et fins de ligne CRLF. Le normaliseur reconstruit uniquement les horaires et le texte des répliques, sans balises, réglages de placement, styles ni ressources externes. Il refuse les horaires incohérents, les fichiers sans réplique et les entrées ou sorties de plus de 2 Mio. Depuis `desktop/`, lancer `cargo test --locked subtitles::tests` et `cargo test --locked encrypted_roundtrip`.

## Sélection de pistes

`tracks.rs` valide les indices FFprobe et remet à FFmpeg des descripteurs anonymes limités à 256 Mio par entrée et sortie. Un seul remux intégral peut s’exécuter à la fois. `subtitles.rs` transforme les entrées UTF-8 en WebVTT passif. `window.rs` fournit à FFmpeg une liste ffconcat construite en mémoire avec l’adresse interne du pont authentifié. Le pont lit le fichier déchiffré par plages et conserve le contrôle de l’intégrité S3. Le protocole est limité à fd, HTTP et TCP pour les fenêtres et à fd pour les fichiers complets. La liste ne provient jamais du média. Le processus s’arrête après 60 secondes. Pour couvrir les sous-titres déjà actifs, chaque fenêtre de 120 secondes reprend jusqu’à 30 secondes avant la position demandée et extrait 150 secondes. Un sous-titre commencé plus tôt peut manquer. La fenêtre audio conserve son point de départ. Les fenêtres sont limitées à 4 Mio pour l’audio et 2 Mio pour les sous-titres.

Tester avec `cargo test --locked tracks`, `cargo test --locked subtitles` et `cargo test --locked window_over_authenticated_ranges`. Le dernier essai extrait trois secondes d’un WAV synthétique à partir d’un pont temporaire de boucle locale. Ces essais n’exigent aucun bucket.

web.rs sert uniquement la boucle locale. Le bureau ne publie aucune route de relais.

## Transfert portable autonome Linux

`background.rs` expose uniquement par Tauri les commandes background_start, background_status et background_control. Le lanceur détache Node avec setsid et transmet le compte par une entrée standard privée. Le descripteur verrouillé suit la vie du moteur. La disparition du moteur rend le lot relançable sans utiliser de PID. Le statut ne contient que le type de transfert, les octets et des libellés autorisés. Le choix du dossier reste natif.

Après construction de l’interface et du moteur, exécuter `cargo test --locked background` avec Node installé. Vérifier les liens refusés, le contrôle d’annulation prioritaire, le verrou détenu par le processus Node factice et l’état interrompu après sa sortie. Sur un profil isolé, vérifier aussi l’annulation du sélecteur et la réouverture de la fenêtre.

Pendant la diffusion, `cast.rs` reçoit les commandes système de `mpris.rs` sur une file bornée propre au flux. Le retrait du pont libère les commandes et la demande temporaire à systemd-inhibit. Les commandes de l’ancienne diffusion sont ignorées. Seul Tauri interroge `cast_status`. Le dispatch HTTP reste limité aux durées de 30 et 180 minutes. Vérifier `cargo test --locked cast` et les tests de `dispatch` sans récepteur réel.

Le module [launch.rs](launch.rs) accepte exactement `--drive`, `--drive guuu://open` ou `guuu://open` pour lancer `portable_window::standalone` avant Tauri. La boucle GTK se termine avec la fenêtre et n’accède à aucun profil historique. Vérifier le refus des variantes avec chemin, fragment ou argument supplémentaire ainsi que la conservation des commandes backup et restore.

`keyring.rs` injecte `keyring.js` dans le document principal du Drive uniquement. Le script exige l’URL complète de la fenêtre privée et remet une seule fois la fonction de requête à `portable/app.js`. Le code natif vérifie la capacité et l’URL, puis contrôle de nouveau l’URL au retour. Le secret passe sur l’entrée standard du processus à chemin fixe, sans argument confidentiel ni repli dans le profil. Chaque processus dispose de 30 secondes. Le pont sérialise les demandes, compare le catalogue avant remplacement et réserve la lecture du mot de passe à la génération active, consentie et non suspendue. La collection par défaut doit être distincte de celle de session pour l’ouverture automatique. Cette vérification ne garantit pas la qualité du verrouillage choisi par l’utilisateur.

Depuis desktop, exécuter `node --test src/keyring.test.mjs` et `cargo test --locked keyring::tests`. Les tests emploient un script temporaire simulant le trousseau. Le pont compilé en mode test ne contacte jamais le trousseau de l’utilisateur. Le test `private_webkit_login` injecte le pont réel mais simule un catalogue vide et la disponibilité. Il vérifie que le consentement au mot de passe reste désactivé avant validation du coffre, même si la mémorisation des identifiants est cochée et que le trousseau est disponible. Il vérifie ensuite le retrait de ce choix.

`available` vérifie le verrou local, l’exécutable système, la collection par défaut, le répertoire privé des autorisations et la lecture du catalogue. En cas d’échec, `status` refait ces contrôles et renvoie seulement un code parmi `ready`, `missing-tool`, `storage`, `service`, `collection`, `busy` et `catalogue`. Une nouvelle tentative permet de reprendre après déverrouillage ou installation. L’activation exige encore une sauvegarde et une relecture réussies. Ni le nom du trousseau ni les diagnostics bruts ne transitent vers la page.

Le pont Linux `journal.rs` et `journal.js` réserve à la page privée un port consommable une fois pour les GET SigV4 du journal IDrive e2. Le client HTTP partage ses connexions, sans proxy ni redirection. Limites de 48 requêtes et 16 Kio par événement. L’annulation et la navigation suppriment la livraison du résultat. Une requête déjà envoyée conserve sa place jusqu’à son terme ou au délai de 15 secondes. Vérifier hors ligne dans desktop avec `node --test src/journal.test.mjs` et `cargo test --locked journal::tests`.

Les instances du même utilisateur utilisent un verrou privé dans `$XDG_RUNTIME_DIR/guuu-profiles.lock` et comparent la dernière lecture avec le catalogue avant chaque remplacement. Le retrait relit le trousseau pour confirmer l’absence. L’autorisation locale dans `~/.local/state/guuu-auto/` ne contient aucun secret. Sans ce témoin par génération, le pont refuse la reprise même si le trousseau contient encore le mot de passe. Seule une nouvelle sauvegarde vérifiée peut rétablir le témoin. Ces données d’exécution restent hors du dépôt.

Le test `python3 -B desktop/src/cast_test.py` simule les délais, modules absents et pannes partielles de découverte. Le pont filtre les états et les choix publics avant transmission à Vue. Une recherche de 2, 3 ou 5 secondes laisse au plus 5 secondes supplémentaires aux descriptions, dans la limite globale Python de 12 secondes.

`portable_window.rs` présente la fenêtre active via GApplication sur le bus de session. L’action paste ne transporte aucun paramètre. `local_state.rs` conserve les préférences publiques, les curseurs chiffrés et les historiques chiffrés par profil. Limite globale de 8 Mio, verrou exclusif et contrôle de l’empreinte précédente pour les historiques. Tester avec `cargo test --locked --manifest-path desktop/Cargo.toml local_state` et les [parcours isolés](../../tests/native/README.md).

Le Drive Fedora ne transmet que les messages d’association et les paquets chiffrés du lecteur au contrôleur `cast_secure.py`. Configurer l’identifiant du récepteur personnalisé via `GUUU_CAST_APP_ID` ou `/etc/guuu/cast-app-id`. Le pont WebKit réserve ce canal au document principal, à une route Cast privée découverte et à une session. Fermer le lecteur coupe le processus. Les commandes historiques de lancement HTTP sont désactivées. Vérifier `cargo test --locked cast` et les tests Python avec un récepteur simulé, puis la lecture sur TV réelle.
