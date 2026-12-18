# Interface de bureau

Le lecteur de `App.vue` partage `../portable/screen-wake.js` avec le client portable. Sur les moteurs compatibles, vérifier le maintien de l’écran en lecture vidéo visible et sa libération à la pause. Valider avec `npm run build`.
Dans le bureau complet Linux, le bouton en haut à gauche de la vidéo passe la fenêtre principale en plein écran. La commande Tauri `player_fullscreen` exige le document local de cette fenêtre. WebKitGTK conserve la vidéo intégrée et les sous-titres sur le même élément. **Options** affiche la sélection des pistes, la vitesse, la réduction et la fermeture. Échap revient au lecteur normal. Depuis un navigateur, le lecteur conserve le plein écran du navigateur.

Pour vérifier le rendu, lire un fichier coloré avec sous-titres dans les deux thèmes. Contrôler que l’image reste visible et la position progresse après deux bascules, puis passer par **Options** et réduire, fermer ou verrouiller. Le retour doit quitter le plein écran système. Depuis `desktop/`, exécuter `cargo test --locked fullscreen_is_local_only` pour le filtrage de la commande.

Voir les [décodeurs WebAssembly](codecs/README.md) pour la compilation locale de FFmpeg.
À l’ouverture du bureau, App.vue propose « Se connecter à S3 » dans une fenêtre WebKitGTK dédiée sous Linux, conserve « Déverrouiller » pour le coffre local et affiche le lien de migration uniquement pendant une session web locale. La vue « Mon Drive » représente le coffre local. En session web locale, Réglages ouvre aussi /portable/ dans un nouvel onglet sans transmettre le jeton. Le client autonome est construit séparément dans [portable](../portable/README.md).

Sur Linux, la commande Tauri `open_portable` ouvre ou réactive **GUUU · Mon Drive**. Le client portable utilise un contexte privé distinct de l’interface historique. Vérifier depuis l’accueil et les réglages la réactivation, puis la fermeture et la réouverture de la fenêtre sans identifiants. Le parcours du client web local conserve son lien vers un nouvel onglet.

Depuis ce dossier, utiliser Node.js 22.12+ et npm. Exécuter `npm ci`, puis `npm run build` pour contrôler TypeScript et produire les ressources locales de Tauri. Les dossiers `node_modules/` généré par npm et `dist/` généré par Vite sont exclus de Git. La police Manrope et les icônes sont intégrées à la compilation.

`npm run dev` ouvre le service Vite sur http://127.0.0.1:1420 uniquement. Dans un navigateur, vérifier la recherche, les filtres, le dialogue de création et la navigation S3. Cet aperçu ne charge ni ne simule les fichiers. Arrêter Vite après la revue.

`main.ts` initialise Vue. `App.vue` appelle les commandes Tauri et filtre les entrées en mémoire. `style.css` adapte le bureau aux petites fenêtres. Dans Tauri, vérifier le déverrouillage, la création de dossiers, l’import, l’actualisation, la lecture vidéo puis le verrouillage sur un profil de test.

Les vues Images, Musique, Vidéos et Documents regroupent les fichiers de tous les dossiers par extension, sans les déplacer. Le classement et les types MIME sont définis dans `formats.ts`. Les formats classés sans lecteur, dont HEIC, TIFF, AVIF, MOV, AVI, WMA, DOC et XLS, portent la mention « Sans aperçu ». Les fichiers non reconnus restent dans leur dossier, avec un message si l’aperçu est indisponible.

- Images PNG, JPEG, GIF et WebP jusqu’à 16 Mio.
- Documents TXT, MD, CSV, LOG et JSON jusqu’à 2 Mio, décodés en UTF-8 strict et affichés comme texte. Aucun rendu HTML ou SVG.
- DOCX, PPTX, XLSX, ODT, ODS et ODP jusqu’à 16 Mio. Le lecteur montre uniquement le texte extrait sans reproduire la mise en forme.
- PDF jusqu’à 16 Mio. `pdf_page` renvoie une seule page PNG précédée du nombre de pages sur quatre octets en ordre petit-boutiste. La première page porte le numéro 1.
- Audio WAV, MP3, OGG, OGA, OPUS, FLAC, M4A et AAC. Vidéo MP4, M4V, WebM, OGV et MKV selon les codecs. Pour un MKV H.264 de 256 Mio maximum refusé en lecture native, sélectionner une piste audio pour essayer le remux MP4.

Dans **Musique**, ouvrir le WAV de cinq secondes du corpus natif. Vérifier l’absence de lecture automatique, puis utiliser Tab et Espace sur **Lecture** et **Pause**. Les flèches du curseur modifient la position. Contrôler le temps écoulé et la durée, fermer puis rouvrir le lecteur pour confirmer la remise à zéro. Le moteur reste l’élément audio de la WebView.

Pour un fichier audio ou vidéo de 8 Mio ou moins, `preview_video` renvoie les octets déchiffrés en mémoire à la WebView. Le lecteur utilise une URL Blob temporaire. Au-delà, `open_video` reçoit un identifiant opaque et renvoie une URL temporaire de lecture par plages. L’interface vérifie l’adresse HTTP de boucle locale 127.0.0.1, le port et le chemin. Ne jamais journaliser cette URL contenant le jeton de session. La lecture dépend des codecs de la WebView. Vérifier les deux tailles puis fermer avec Échap ou le bouton Fermer pendant le chargement. La fermeture, les erreurs de lecture et le verrouillage détachent la source et révoquent l’URL Blob ou appellent `close_video`. Les commandes d’ouverture et de fermeture du serveur local sont sérialisées. Vérifier qu’une réponse tardive ne remplace ni ne coupe la vidéo suivante.

Dans **Mes fichiers**, vérifier la destination avant **Importer**. Sans préférence, la première destination est présélectionnée. Un seul sélecteur natif permet de combiner fichiers et dossiers. Dès validation de la sélection, chaque fichier, y compris dans les sous-dossiers, est importé puis envoyé chiffré sans autre confirmation. Sans destination configurée, le mode local est affiché. Une erreur de configuration bloque l’import jusqu’à une actualisation réussie.

Sur un profil de test, vérifier l’annulation, les doublons, les fichiers inaccessibles et le bilan des échecs. Une copie en attente propose **Réessayer** uniquement sur sa destination d’origine. Si elle manque, rétablir sa configuration et actualiser. La copie manuelle reste disponible pour les fichiers locaux sans envoi en attente. Après un échec manuel, choisir **Actualiser** puis **Réessayer** si une copie en attente est enregistrée.

Avec les fonctions pures de `tree.ts`, l’onglet S3 reconstruit les dossiers et fichiers marqués `copied` à partir du catalogue local sans parcourir le bucket. Un élément dont le parent n’a pas été copié sur la même destination apparaît à la racine S3, y compris les anciennes copies. Ouvrir un sous-dossier vide puis revenir par le fil d’Ariane. Le filtre de destination revient à la racine. La recherche couvre tous les dossiers des destinations sélectionnées. Un dossier n’offre ni lecture ni export. Dans Mes fichiers, **Réessayer** relance aussi les envois de dossiers en attente sur leur destination initiale.

Dans l’application native, « Copier vers S3 » ouvre une confirmation pour un seul fichier local. Après déverrouillage ou actualisation, `s3_destinations` fournit les identifiants opaques et les libellés des destinations. Une seule destination est présélectionnée si elle est la seule disponible. Si plusieurs existent, choisir explicitement celle de la copie. Seule la confirmation déclenche `copy_s3` avec les identifiants du fichier et de la destination. L’interface ne reçoit aucun identifiant de connexion, chemin ni nom de bucket. Le navigateur ne propose aucun envoi.

Dans S3, vérifier le libellé de chaque copie et le filtre par destination. Si la configuration associée manque, la ligne reste visible sous « Destinations indisponibles ». La lecture et l’export distants sont désactivés jusqu’au rétablissement de cette configuration et à l’actualisation. Le verrouillage efface la liste et les filtres de session.

Dans toutes les vues, le lecteur transmet `remote=true` pour chaque fichier marqué copié sur S3. Vérifier le libellé de source du lecteur, les deux pages PDF et les balises affichées littéralement dans le texte du corpus de `tests/native/corpus.py`. Une erreur de lecture distante ne déclenche aucun repli sur la copie locale. Depuis la racine du projet, suivre les instructions de `tests/browser` pour vérifier la navigation et les filtres dans l’aperçu vide.

Dans Tauri, **Exporter** affiche la source, le nom et la taille avant toute sortie en clair. **Choisir la destination** appelle `export_file` avec l’identifiant et le booléen `remote`. Le sélecteur natif garde le chemin hors de Vue. Un export S3 exige la copie distante. Le verrouillage ultérieur du coffre ne protège pas le fichier exporté.

Sur un profil de test, vérifier l’annulation du dialogue puis du sélecteur natif, le refus d’écraser une cible existante et le succès vers une nouvelle cible. Comparer les octets au fichier d’origine. Pour S3, vérifier séparément que la lecture distante indisponible provoque une erreur même si la copie locale existe.

## Partage

`Share.vue` utilise la commande Tauri `share` après déverrouillage. La liste des espaces et la carte publique sont locales. Ouvrir un espace charge sa révision depuis S3. La vue est détruite à la sortie de l’onglet ou au verrouillage. Copier les codes utiles avant une autre opération. Le navigateur affiche uniquement les limites de l’aperçu.

1. Contrôler l’absence du formulaire d’invitation, même pour le propriétaire. L’isolation des espaces chez le fournisseur reste à établir. Sur le bureau Linux, **Ouvrir Mon Drive** lance le client portable. Y sélectionner les fichiers déjà disponibles dans le Drive et choisir **Partager** pour créer un lien temporaire en lecture seule. Cette action ne transfère aucun contenu depuis le coffre historique.
2. Pour une ancienne invitation de test, choisir la destination correspondante et afficher l’empreinte annoncée. Comparer puis saisir l’empreinte du propriétaire obtenue par un canal indépendant. Une autre empreinte doit empêcher de rejoindre l’espace. La carte et l’invitation ne contiennent aucun identifiant de connexion S3.
3. Avec le rôle Contribution, déposer du texte brut dans la limite de 64 Kio UTF-8. Transmettre le code au propriétaire pour acceptation. Actualiser l’espace et vérifier que les balises apparaissent littéralement à la lecture. Le rôle Lecture ne permet aucun dépôt.
4. Confirmer la révocation d’un appareil de test et vérifier le refus de lecture des nouvelles publications. Les anciennes copies restent accessibles. Le retrait des droits S3 se fait séparément.

### Pièces jointes

Le propriétaire ou un contributeur choisit **Fichier du coffre** dans l’espace ouvert. Vérifier le chemin interne et la taille avant de déposer, en particulier si plusieurs sous-dossiers contiennent des fichiers homonymes. Le code de dépôt suit le même circuit d’acceptation que le texte. Après publication, sélectionner le fichier dans **Fichiers partagés** pour l’ouvrir depuis S3.

Le lecteur partagé utilise le pont local `open_shared` pour tous les audios et vidéos jusqu’à 50 Gio inclus. Cette limite applicative ne constitue pas une mesure de performance. `preview_shared` fournit les images et PDF de 16 Mio maximum ou les textes UTF-8 de 2 Mio maximum. Les fichiers vides, les formats non pris en charge et les fichiers dépassant le plafond de leur format restent visibles mais désactivés dans le sélecteur. Tester la fermeture pendant le chargement, l’ouverture suivante et le verrouillage sur un profil isolé.

## Compagnon web temporaire

Après déverrouillage dans le bureau, **Activer le compagnon** lance explicitement `start_companion`. Copier l’URL privée dans un navigateur de confiance sur le même poste. Son fragment contient un jeton temporaire. Ne jamais le partager, le journaliser ni le laisser dans une capture. L’interface efface le lien au bout de dix minutes ou au verrouillage. **Arrêter** appelle `stop_companion`. Sur profil jetable, vérifier la coupure de la session lors de l’arrêt, du verrouillage et de l’expiration. Le site de distribution reste indépendant du compagnon.

## Réglages

Choisir **Clair** ou **Sombre** dans **Réglages**, puis recharger pour vérifier la persistance dans le bureau ou l’aperçu. Le stockage local conserve le thème et, pour les imports, uniquement l’identifiant opaque de la destination choisie. Aucun secret ni chemin de connexion ne transite par ce formulaire Vue.

Sur un profil de bureau de test déverrouillé, **Connecter S3** ouvre le dialogue natif et **Depuis un fichier** ouvre le sélecteur. Une annulation laisse la destination intacte. Une connexion réussie la sélectionne immédiatement pour les prochains imports. Vérifier également le choix manuel depuis **Réglages** et **Mes fichiers**.

Seules les connexions temporaires offrent **Déconnecter**. Leur retrait interrompt le compagnon et la lecture. Le verrouillage retire toutes les connexions temporaires. Si la destination mémorisée manque, les imports restent suspendus jusqu’au rétablissement ou au choix explicite d’une autre destination. Sans connexion disponible, sélectionner **Import local uniquement** pour abandonner la préférence manquante.

## Diffusion locale

Dans le bureau déverrouillé, **Diffuser** ouvre `CastPanel.vue`. Choisir un fichier du coffre et, pour les documents, une page à partir de 1. Seule la commande **Rechercher sur le réseau local** déclenche `cast_discover`. Vérifier le récepteur et le protocole. Sur un réseau de confiance, consentir explicitement à la diffusion en clair vers l’adresse IP du récepteur. Toute modification de la durée, du fichier, de la page ou de la destination invalide le consentement.

Une fois la diffusion lancée, rouvrir **Diffusion active** pour régler le volume de 0 à 100, demander une position en secondes, lire, suspendre ou arrêter. Le récepteur peut refuser une commande. Fermer le dialogue laisse la session active. Les commandes Pause, Reprendre et Arrêter restent dans la barre du Drive. Sur le bureau, `cast_status` vérifie la diffusion active toutes les 1,5 s. Lorsque le système expose les contrôles MPRIS, réduire GUUU et tester aussi ces commandes depuis le système. Garder GUUU ouvert. Sans bus de session, les commandes internes restent disponibles. La suspension de la machine ou la perte du réseau peut interrompre la diffusion.

La durée par défaut est de 30 minutes. Choisir 3 heures ou, sur le bureau, 12 heures impose un nouvel accord. Vérifier la réinitialisation à 30 minutes après arrêt ou expiration, puis la coupure au verrouillage et à la déconnexion S3. En aperçu web, contrôler le dialogue clair et sombre et l’inactivité de la découverte, sans lancer de recherche réseau.

## Métadonnées

Dans la fiche **Métadonnées** de chaque fichier, `MetadataPanel.vue` regroupe les champs enregistrés par source. Pour la musique et la vidéo, lancer l’analyse locale FFprobe. Une recherche externe exige une saisie manuelle et un clic sur **Rechercher**. Choisir ensuite **Associer ce résultat**. Le nom du fichier ne préremplit aucune requête. Les URL et balises reçues restent du texte sans chargement automatique.

`metadata.ts` conserve les chemins des champs imbriqués et les indices des listes. Dans **Filtrer les métadonnées**, ajouter des fragments de clé et de valeur, sans distinction de casse. Chaque paire doit correspondre à un même champ. Toutes les paires doivent être satisfaites pour garder le fichier visible. Retirer un critère ou réinitialiser sans changer l’ordre ni les dossiers. Tester sur un profil jetable les champs répétés et inconnus, les valeurs nulles et la remise à zéro après verrouillage.

## Pistes du lecteur

Dans un média du coffre, vérifier les pistes détectées par FFprobe dans **Audio** et **Sous-titres**. Les options indiquent l’index global, la langue et le titre disponibles. **Source originale** revient au média initial. Pour une vidéo, choisir un flux intégré ou un fichier SRT/VTT du coffre puis **Désactivés** pour arrêter l’affichage. Les pièces jointes partagées ne proposent pas ces commandes.

`tracks.ts` interprète les flux et les types MIME. `useTracks.ts` pilote les sources temporaires, la position et les pistes WebVTT. L’adaptateur Tauri dans `App.vue` fournit les octets via `audio_track` et `subtitle_track`. Au-delà de 256 Mio, le lecteur garde la source vidéo originale et utilise des fenêtres audio synchronisées avec `windows.ts`. Les sous-titres intégrés sont demandés par fenêtres de 120 secondes via `track_window`. Rust extrait 150 secondes en remontant jusqu’à 30 secondes pour retrouver les sous-titres déjà actifs. Une réplique commencée plus tôt peut manquer. Tester le changement en pause et en lecture, le retour à l’original, le maintien des sous-titres et la fermeture pendant un changement. Vérifier qu’aucune réponse tardive ne s’applique au fichier suivant.

## Interface web complète

Sur le bureau déverrouillé, cocher l’autorisation puis activer le web pour trois heures au maximum. Coller le lien privé dans un navigateur fiable sur le même poste. Il donne accès au coffre et aux exports en clair. Les dialogues natifs restent sur le bureau. Le compagnon en lecture seule reste indépendant.

`ipc.ts` retire le fragment du lien local puis transmet le jeton en mémoire uniquement aux requêtes POST de même origine. Le navigateur conserve les préférences en mémoire et demande la persistance du thème au bureau. Quitter ferme la session. Le bureau vérifie son état toutes les cinq secondes et actualise la liste après arrêt. Le navigateur vérifie la session toutes les quinze secondes et démonte l’interface en cas de refus. Le verrouillage et la création de liens restent réservés au bureau.

Vérifier après `npm run build` le consentement, le retrait du fragment, les lectures binaires et en flux, les deux thèmes, Quitter et la révocation depuis le bureau. Sans lien privé, Vite affiche l’aperçu vide.

## Contrôles de régression

- À 320, 390 et 1024 px, dans chaque thème, vérifier les noms longs, les tailles sur plusieurs lignes, les actions de ligne, le tri et les boutons de dialogue.
- Vérifier les retours après actualisation, copie S3 et création de dossier. Un nom refusé doit laisser le dialogue ouvert avec une alerte.
- Déconnecter une destination sélectionnée. L’import attend un nouveau choix explicite et le partage oublie la sélection devenue indisponible. Les liens du compagnon et de l’interface complète sont contrôlés toutes les cinq secondes sur le bureau.
- Révoquer la session web avec un lecteur ouvert puis revenir sur l’onglet. La vérification à la reprise complète le contrôle périodique. Une session expirée affiche une consigne de reconnexion après retrait du contenu.

Pour une piste déportée sur vidéo longue, utiliser **Couper le son de la piste** et **Volume de la piste audio**. Le lecteur vidéo natif doit rester muet pour éviter deux pistes simultanées. La fermeture libère les fenêtres préparées. Après un saut, une extraction déjà en cours peut retarder la suivante.

La session de migration est limitée à la boucle locale. Le client portable contacte directement le S3.

## Lecteur immersif

Dans une vue filtrée, ouvrir un fichier puis parcourir les éléments prévisualisables de tous les formats de la vue avec la file et les boutons **Fichier précédent** et **Fichier suivant**. La navigation est manuelle et exclut les pièces jointes partagées. Vérifier aussi la fermeture pendant le chargement, le retour au dossier et le verrouillage.

Pour la musique et la vidéo, tester J et L (±10 secondes), K (lecture ou pause) hors des champs de saisie, le changement de vitesse et les pistes. La vidéo conserve ses commandes natives et propose le plein écran si le navigateur l’autorise. Sur image, PDF et texte, vérifier le zoom de 50 à 300 %, le défilement et **Ajuster**. Le PDF garde ses propres commandes de page.

**Réduire le lecteur** conserve le média actif pendant la navigation. Vérifier la recherche, la restauration, le changement de fichier et le verrouillage à 320 px et sur bureau. Les commandes système utilisent le [module partagé](../web/companion/README.md) et un titre générique. **Diffuser** appelle le sélecteur natif uniquement sur les moteurs compatibles. Le panneau de diffusion du bureau reste distinct. La réduction ne garantit pas la lecture après suspension du processus.

## Transferts autonomes sous Linux

Depuis l’accueil verrouillé de Tauri, ouvrir **Transferts en arrière-plan**. `BackgroundTransfers.vue` consulte alors la tâche, puis son état toutes les 1,5 s tant que le panneau reste ouvert et que la tâche est active. Utiliser un compte portable existant. Le sélecteur natif choisit le dossier source ou la destination en clair. Fermer puis rouvrir GUUU dans la même session Linux pour retrouver le transfert et vérifier Pause, Reprendre et Annuler. Annuler le sélecteur de dossier ou corriger une erreur de connexion conserve les champs dans le formulaire ouvert. Vérifier leur effacement après connexion, fermeture ou **Tout effacer**. Les secrets ne sont pas enregistrés. Cette commande est absente du client HTTP.

Le moteur [transfer](transfer/README.md) requiert Node.js 22 ou supérieur dans `/usr/bin/node` à l’exécution. Avant de compiler le bureau, lancer `npm run build` dans `ui/` pour préparer également `../target/transfer/runner.cjs`. Ce fichier généré est exclu de Git et de la distribution web.

## QR locaux du client portable

`qr.mjs` dessine le lien sur un canvas en noir et blanc, avec quatre modules de marge et correction M. La saisie accepte les URL ASCII visibles jusqu’à 2 000 caractères. Vider le canvas à la fermeture du dialogue. Aucun appel réseau, stockage local ou CDN ne participe à la génération.

Pour reproduire [portable/qr.js](../portable/qr.js), exécuter `npm ci`, `npm run build:qr` puis `git diff --exit-code -- ../portable/qr.js`. Le script `build-qr.mjs` utilise le cœur de qrcode 1.5.4 et dijkstrajs 1.0.3. Les licences MIT sont intégrées au module généré. La construction refuse les imports externes et les modules tiers inattendus. Vérifier le décodage avec un lien fictif avant toute mise à jour des dépendances.

## Lecteur portable

Pour reproduire [portable/bunny.js](../portable/bunny.js), exécuter `npm ci`, `npm run build:bunny` puis `git diff --exit-code -- ../portable/bunny.js`. Le point d’entrée `bunny.mjs` sélectionne les exports de [Mediabunny 1.66.8](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz). `build-bunny.mjs` génère un module ES autonome depuis le paquet non modifié. La licence MPL-2.0 et le lien vers les sources sont inclus dans le fichier distribué. Le lecteur ne contacte aucun CDN. Conserver ces notices et l’accès aux sources lors des mises à jour.

Dans `CastPanel.vue`, la recherche manuelle de 2, 3 ou 5 secondes distingue chaque protocole, ses erreurs et ses appareils détectés. Un résultat de découverte ne garantit pas la lecture. Vérifier avec `npm run build` et le scénario navigateur cast.
