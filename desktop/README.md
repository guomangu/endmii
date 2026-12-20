# Bureau GUUU pour Linux

Le bouton **Se connecter à S3** ouvre le client [portable](../portable/README.md) dans une fenêtre privée « GUUU · Mon Drive ». Un second clic la ramène au premier plan. La réduire laisse la session ouverte. Ctrl+W ferme cette fenêtre et son serveur local. La fermeture de l’application termine également cette session. Pour migrer le profil historique, utiliser uniquement le lien de copie du serveur web local après déverrouillage.

Si le lecteur indique que la lecture automatique est bloquée, choisir **Lire** dans le même lecteur. Le [banc WebKitGTK](../tests/native/README.md) compare le témoin local et le lecteur sur quatre formats. Confirmer séparément le son sur la sortie audio réelle.

La fenêtre privée dispose d’un [canal de lecture du journal IDrive](src/README.md) limité aux requêtes signées. Vérifier son injection avec le test WebKitGTK isolé et son absence sur les pages ordinaires.

Les téléchargements en clair demandent une destination locale disponible. L’écriture finale exige un système de fichiers compatible avec les liens physiques. Un nom déjà pris ou un dossier atteint par lien symbolique est refusé. Un arrêt brutal pendant la sauvegarde peut laisser un dossier temporaire privé `.guuu-*` dans le dossier choisi.

`build.rs` prépare Tauri 2. `tauri.conf.json` embarque le build local de [Vue](../ui/README.md), interdit les scripts distants et désactive le dépôt de fichiers par glisser-déposer. `icon.png` est le visuel local. Le [code Rust](src/README.md) relie les commandes à la bibliothèque du projet.

Compiler d’abord l’interface dans `../ui`. Avec les dépendances natives GTK et WebKitGTK installées, exécuter ici `cargo test --locked` puis `cargo build --locked`. Cargo et Tauri génèrent les répertoires exclus `target/` et `gen/`. Tester le binaire dans une session de bureau jetable avec Secret Service, secret-tool et Zenity. Les données locales sous le répertoire applicatif de l’utilisateur restent hors dépôt. La compilation seule ne signe aucun paquet. Voir la [distribution Linux](../web/README.md) pour signer une archive locale.

La [copie S3 et la lecture distante](src/README.md#copie-et-lecture-s3) dépendent du coffre et de l’index locaux. Conserver ces deux éléments pour rouvrir les objets. Les copies persistent sur le bucket après fermeture. Les tests unitaires ne nécessitent aucun accès S3.

## Interface web complète

Après déverrouillage, accepter l’accès complet et activer le web. Coller le lien dans un navigateur de confiance sur ce poste puis effacer le presse-papiers. Les sélecteurs de fichiers et la saisie des clés S3 s’ouvrent dans des fenêtres natives sur le poste. La session ne peut ni déverrouiller le coffre ni générer d’autres liens. Le compagnon en lecture seule reste indépendant.

Utiliser **Quitter** ou **Arrêter le web**. Fermer l’onglet seul laisse le lien valide jusqu’à révocation, verrouillage ou expiration après trois heures. Le navigateur vérifie la session toutes les quinze secondes. Une opération déjà engagée peut se terminer, y compris si un dialogue attend une réponse. La révocation interdit les nouvelles lectures sans effacer les octets déjà reçus ou exportés.

## Compagnon navigateur

Après déverrouillage, activer le [compagnon](../web/companion/README.md) et ouvrir le lien temporaire dans un navigateur de confiance sur le même poste. Toute personne disposant du lien sur cette machine peut lire les copies S3 pendant dix minutes. Ne pas le transmettre ni le synchroniser. Choisir **Quitter** dans le compagnon, arrêter le compagnon depuis le bureau ou verrouiller le coffre coupe les futures lectures. Ces actions ne peuvent pas effacer les données déjà reçues par le navigateur.

## Destinations S3

Dans **Réglages**, après déverrouillage, choisir **Connecter S3**. Indiquer un alias public facultatif, un hôte sans schéma, la région, le bucket et les deux clés masquées. Vérifier l’hôte avant validation. **Depuis un fichier** accepte les mêmes champs que la configuration du lanceur dans un fichier local privé (0600 ou 0400). Le test HEAD exige une autorisation de lecture du bucket. Il ne garantit pas les droits de transfert.

Les clés temporaires restent dans le processus natif jusqu’à déconnexion ou verrouillage. Le poste conserve le thème et l’identifiant opaque de la destination choisie. Une déconnexion interrompt aussi la lecture et le compagnon. Les objets et reçus restent inchangés. Pour les destinations du lanceur, modifier sa configuration et relancer l’application.

Pour charger les destinations au démarrage, configurer une seule variable. `GUUU_S3_CONFIG` contient un chemin absolu. Pour plusieurs fichiers privés, `GUUU_S3_CONFIGS` utilise le séparateur de la plateforme via `std::env::split_paths`, par exemple `/chemin/a.conf:/chemin/b.conf` sous Linux. Chaque chemin doit être absolu et distinct. Les noms de buckets et les libellés doivent être uniques, les libellés étant comparés sans tenir compte de la casse.

Le champ facultatif `S3_LABEL` est visible dans l’interface. Utiliser un nom public de 1 à 40 caractères, dont au moins une lettre ou un chiffre. Espaces intérieurs, tirets et traits de soulignement sont acceptés. Sans libellé, la numérotation « Destination 1 », « Destination 2 » suit l’ordre des fichiers.

Avant l’import, contrôler la destination affichée. La première configuration est sélectionnée par défaut. Valider le sélecteur GTK déclenche une copie chiffrée immédiate de chaque fichier et des métadonnées de chaque dossier importé, même vide, sans nouvelle confirmation. Sans configuration, les imports restent locaux. Une configuration invalide bloque l’import. Pour les fichiers déjà locaux sans envoi en attente, la copie manuelle conserve son étape de confirmation.

En cas d’échec, consulter le bilan. Les éléments déjà importés restent disponibles. **Réessayer** conserve la destination initiale même si l’ordre des configurations change. Le bureau conserve un reçu par fichier ou dossier. Le filtre S3 et les étiquettes distinguent les destinations. Les reçus identifient la destination par empreinte, indépendamment de l’ordre des fichiers et des libellés. Si une configuration manque, rétablir la destination correspondante pour lire ou exporter la copie distante. Aucun autre bucket ni fichier local ne sert de repli.

## Vérifier la sélection mixte

Sur un profil de test sans configuration S3, ouvrir **Importer** puis naviguer par double clic. Sélectionner des fichiers et dossiers ensemble avec Ctrl ou Maj. Vérifier également Ctrl+L, chemin du dossier, Entrée puis Ctrl+A et Entrée. Contrôler les sous-dossiers, le renommage en cas de doublon et le bilan des entrées cachées refusées lors du parcours. Pour le profil historique, Zenity intervient uniquement pour l’export.

Dans **S3**, choisir une destination puis ouvrir un dossier. Le fil d’Ariane permet de remonter à la racine. Une copie sans parent sur la même destination apparaît à la racine, y compris si l’envoi du parent a échoué. Une fois le parent transféré, l’index replace les enfants dans ce dossier. Le compagnon affiche toujours uniquement les fichiers. Les dossiers créés localement hors import ne sont pas envoyés automatiquement.

## Vérifier les catégories et les aperçus

Installer les outils Poppler `/usr/bin/pdfinfo` et `/usr/bin/pdftoppm` ainsi que `/usr/bin/prlimit` (util-linux). Prévoir aussi `/usr/bin/python3` pour les documents Office et OpenDocument. Vérifier les [formats acceptés](src/README.md#aperçus-et-lecture) dans WebKitGTK avec les données synthétiques de [corpus.py](../tests/native/corpus.py). La disponibilité des codecs audio et vidéo dépend du poste.

Ouvrir la photo PNG, écouter le WAV, lire le WebM et consulter les deux fichiers texte homonymes. Le balisage doit rester du texte. Dans le PDF de deux pages, tester **Suivante** puis **Précédente**. Contrôler la source affichée dans chaque catégorie, dans Mes fichiers et dans S3. Pour une entrée copiée, une panne distante doit interrompre la lecture sans utiliser le fichier local.

Avec des fichiers de test DOCX, PPTX, XLSX, ODT, ODS et ODP, vérifier l’aperçu en texte seul, sans mise en forme ni exécution de macros. Contrôler le refus d’un fichier protégé ou d’une archive trop complexe. Les fichiers HEIC, TIFF, AVI, MOV et WMA doivent apparaître dans la catégorie appropriée même sans aperçu.

## Dépendances du bureau

Tauri résout ses dépendances dans `desktop/Cargo.lock`, même pour le cœur partagé. Dans ce dossier, lancer `cargo audit --no-fetch` après actualisation de la base suivant le [contrôle des deux verrous](../README.md#contrôler-les-dépendances-rust). Examiner ici aussi `cargo tree --locked -i basic-toml` pour identifier la chaîne de traduction de `age`. Après mise à jour des bibliothèques cryptographiques, vérifier la lecture et la restauration de profils antérieurs sur des copies isolées.

## Interruption d’une copie S3

Après réouverture du profil, choisir **Réessayer** pour la copie en attente. L’import et la copie manuelle conservent la destination initiale. Au-delà de 16 Mio de données chiffrées, le [transfert multipart](../src/README.md#envoi-multipart) enregistre sa progression dans l’index chiffré. La reprise dépend de la disponibilité du même objet local et du transfert chez le fournisseur. Les petits fichiers sont renvoyés intégralement.

Une sauvegarde capture la progression connue à sa création. Après restauration, reprendre sur un seul profil à la fois. Ne pas lancer deux reprises concurrentes depuis des copies du même profil.

Une interruption peut laisser des parties facturées ou un objet finalisé sans reçu local. Inventorier séparément les transferts incomplets et les objets publiés. Pour un transfert incomplet, confirmer la clé et l’identifiant exacts avant tout abandon. Pour un objet finalisé, vérifier les références des profils et sauvegardes avant d’envisager son retrait. En cas de doute, conserver l’objet. Ne jamais purger le préfixe partagé.

## Sauvegarde hors ligne

Fermer GUUU après verrouillage et garder le trousseau système accessible dans la session de bureau. Le profil de départ doit exister sous `$XDG_DATA_HOME/app.guuu.desktop` ou, par défaut, `$HOME/.local/share/app.guuu.desktop`. Utiliser un terminal interactif et des chemins absolus. Le dossier parent de chaque destination doit exister et être accessible en écriture. Choisir une destination neuve hors du profil, sur un support indépendant.

```sh
guuu-desktop backup /chemin/absolu/dossier-neuf
```

Choisir une phrase unique et imprévisible d’au moins 20 caractères non blancs et de 1 024 octets au maximum. La saisir deux fois au terminal sans écho. La conserver séparément de la sauvegarde. Ne jamais la fournir en argument, par redirection ou dans un journal.

Sur un poste de récupération avec un profil absent et un trousseau disponible, avant la première ouverture de GUUU, lancer la commande suivante avec le chemin du dossier sauvegardé.

```sh
guuu-desktop restore /chemin/absolu/sauvegarde
```

Saisir la phrase d’origine puis ouvrir GUUU pour contrôler les fichiers. Ne jamais supprimer un profil existant pour forcer une restauration. Ces commandes travaillent hors ligne et ne modifient aucun objet distant. Elles ne récupèrent pas un objet local manquant depuis S3.

## Export unitaire

Après confirmation, seul Zenity choisit le chemin de sortie. L’export concerne un fichier à la fois et demande un dossier existant sans lien symbolique, hors du profil, avec assez d’espace pour la totalité du clair. Le mode Linux `0600` réserve la lecture et l’écriture au propriétaire. Il ne chiffre pas la copie. Si le système de fichiers ne prend pas en charge les fichiers temporaires anonymes, un arrêt brutal peut laisser un fichier temporaire privé en clair.

Pour vérifier le parcours sur un profil jetable, importer un fichier synthétique, annuler dans Zenity puis exporter sous un nom neuf. Comparer les octets avec `cmp`, vérifier les droits avec `stat -c %a` et répéter vers la même cible pour constater le refus. Voir les [tests Rust](src/README.md#export-en-clair).

## Espaces partagés

Créer un espace sur la destination prévue. Chaque participant doit déjà disposer des accès S3 adaptés sur cette destination. Échanger les cartes publiques, vérifier les empreintes par un canal indépendant puis choisir le rôle de lecteur ou de contributeur. Avant de rejoindre un espace, vérifier aussi l’empreinte du propriétaire. Ne jamais transmettre de clé privée ni d’identifiants S3 avec une invitation.

Un contributeur peut soumettre un texte et communiquer le code de dépôt au propriétaire pour acceptation. Les fichiers importés dans le bureau restent séparés de ces dépôts. La révocation logique ne retire ni les copies déjà obtenues ni les droits physiques S3. Conserver une sauvegarde récente du profil pour préserver les [ancres de confiance](src/README.md#espaces-partagés). Restaurer une sauvegarde ancienne replace les contrôles de continuité au dernier état connu de cette sauvegarde.

### Partager un fichier

Choisir un fichier déjà importé dans le profil et l’espace de destination. Pour un fichier déjà copié, la source est la copie S3. Transmettre le code de dépôt au propriétaire pour acceptation. Un dépôt crée une copie distincte pour l’espace. Prévoir la lecture de la source et le transfert vers la destination.

Les [pièces jointes](src/README.md#pièces-jointes-partagées) acceptent les formats audio et vidéo du lecteur jusqu’à 50 Gio, les images prises en charge et les PDF jusqu’à 16 Mio, les fichiers TXT, MD, JSON, CSV et LOG UTF-8 jusqu’à 2 Mio. Ces plafonds ne garantissent pas la lecture de tous les codecs ni le débit du fournisseur. Les documents Office restent réservés aux aperçus individuels.

## Diffusion locale

Fonction facultative du bureau. Installer dans un environnement Python de confiance les versions vérifiées dans [DECISION.md](../DECISION.md). Définir `GUUU_CAST_PYTHON` avec le chemin absolu de son exécutable avant de lancer le bureau.

```sh
python3 -m venv "$HOME/.local/share/guuu-cast"
export GUUU_CAST_PYTHON="$HOME/.local/share/guuu-cast/bin/python"
"$GUUU_CAST_PYTHON" -m pip install PyChromecast==14.1.1 async-upnp-client==0.49.2 pyatv==0.18.0
```

Ouvrir **Diffuser**, puis **Rechercher sur le réseau local**. Les résultats restent valides trois minutes. Choisir un récepteur identifié sans ambiguïté et un contenu du coffre. Une copie S3 est lue à distance. Les images et médias sont servis dans leur format original. Pour PDF, texte et extraction Office, seule la page demandée est rendue en PNG. Le contenu déchiffré circule en HTTP sur le réseau privé. Le filtrage IP et le jeton ne protègent pas contre l’écoute du trafic. Ne pas utiliser sur un réseau partagé non fiable.

Fermer le dialogue laisse la diffusion active. Rouvrir **Diffusion active** pour régler le volume, avancer, suspendre ou arrêter. Le pont se coupe au bout de 30 minutes par défaut, de 3 heures sur choix explicite ou de 12 heures sur choix explicite dans l’application Fedora. Verrouiller le coffre ou déconnecter S3 coupe également le pont. La durée continue de s’écouler en pause.

Réduire la fenêtre permet de continuer à diffuser. Si le bureau prend en charge MPRIS, les commandes système proposent la lecture, la pause et l’arrêt sans afficher le nom du fichier. Sans bus de session, utiliser les commandes GUUU. Pendant la lecture, GUUU demande à systemd-inhibit de retarder la veille automatique si le système l’autorise. Cette demande prend fin à la pause ou au retrait du flux. Une veille forcée ou une perte du réseau peut interrompre la diffusion.

Un récepteur peut conserver ce qu’il a déjà reçu. Les commandes et codecs disponibles varient selon le modèle. Cibles prévues : Google Cast, DLNA MediaRenderer et anciens récepteurs AirPlay HTTP sans appairage. Le volume AirPlay est indisponible. Les appareils qui exigent un appairage, un transcodage ou des autorisations supplémentaires peuvent refuser la lecture.

## Métadonnées et recherches

Installer `/usr/bin/ffprobe` avec prise en charge du protocole `fd` et `/usr/bin/prlimit`. FFprobe examine jusqu’à 24 Mio du contenu déchiffré en mémoire. Sur un grand fichier, les champs situés entre les 16 premiers et les 8 derniers Mio peuvent manquer. Une analyse incomplète ou indisponible ne doit pas empêcher l’import. Une nouvelle analyse remplace le groupe FFprobe et utilise S3 si le fichier y a été copié.

Les recherches externes restent facultatives. MusicBrainz et iTunes recherchent des enregistrements ou des œuvres, Open Opus des compositeurs, TVmaze des séries, Kitsu de l’animation et Wikidata des entités. Le fournisseur reçoit la recherche saisie, l’adresse IP et les paramètres de la requête. Aucun média n’est envoyé. Ne pas saisir de texte confidentiel. Les résultats restent du texte sans chargement de liens, d’images ou d’extraits. Les fiches TVmaze conservent leur attribution et la licence [CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/). Voir les [sources évaluées](../DECISION.md).

Une recherche accepte 160 caractères et présente jusqu’à huit candidats. Le bureau limite à une requête toutes les deux secondes par fournisseur, quatre secondes pour iTunes. Chaque service peut appliquer ses propres quotas. Le dernier résultat de chaque source est réutilisable en mémoire pendant cinq minutes. Un choix doit intervenir dans les dix minutes après la dernière recherche. Le verrouillage efface le cache et les choix en attente.

Les fiches externes distinctes sont numérotées par source. Un résultat identique n’est pas ajouté deux fois. Une fiche est limitée à 512 Kio et l’index entier à 16 Mio avant chiffrement. Ces données restent dans le profil et sa sauvegarde. Le compagnon local permet la consultation et le filtrage des fiches des fichiers copiés.

## Pistes du lecteur

Sur Linux, utiliser le bouton de plein écran du lecteur GUUU puis **Échap** pour revenir. Dans le Drive privé et le lecteur du bureau complet, le changement de taille concerne la fenêtre native. La vidéo et ses sous-titres restent dans la même page WebKitGTK. Aucun changement de pilote ou de réglage global d’accélération n’est nécessaire. Dans un navigateur externe, le lecteur utilise les fonctions de plein écran du navigateur.

Pour qualifier un paquet, lire un extrait avec une piste de sous-titres active et utiliser l’icône dans l’image. Vérifier la progression, les couleurs de la vidéo, la disparition des sous-titres quand on les désactive et le retour à la taille initiale. Compléter les [tests natifs isolés](../tests/native/README.md) par un essai du paquet sur la session graphique cible.

Installer FFmpeg et FFprobe avec le protocole `fd` et les encodeurs AAC, Opus et WebVTT. Les deux programmes doivent être dans `/usr/bin`. Les sélecteurs utilisent les indices globaux, les langues et les titres de FFprobe. Les pistes audio proviennent du fichier. Les sous-titres peuvent être intégrés au média ou provenir d’un fichier SRT ou WebVTT UTF-8 du coffre de 2 Mio au maximum. Les sous-titres image et le style avancé ne sont pas pris en charge.

Jusqu’à 256 Mio, chaque changement audio prépare en mémoire un flux contenant la vidéo copiée et la seule piste audio choisie. Un MKV H.264 peut ainsi être ouvert en MP4, un MKV VP8 ou VP9 en WebM. Revenir à **Source originale** rend la main au lecteur natif. La lecture effective dépend de la prise en charge du codec par WebKitGTK ou le navigateur.

Au-delà de 256 Mio, l’image d’origine doit pouvoir être lue directement. Des fenêtres de 120 secondes fournissent l’audio Opus et les sous-titres texte. Une recherche dans le média peut nécessiter un nouveau téléchargement. Le changement de langue n’agit ni sur la diffusion vers un autre appareil ni sur les pièces jointes de l’espace partagé.

## Transfert autonome du coffre portable

Depuis l’accueil Linux, utiliser **Transferts en arrière-plan** avec un compte portable et choisir le dossier dans Zenity. Une seule tâche est autorisée par session Linux. Fermer la fenêtre laisse le traitement actif. Rouvrir GUUU pour suspendre, reprendre ou annuler. La fermeture de session et le redémarrage du système peuvent interrompre le traitement. Relancer alors le même lot avec les mêmes accès. Les fichiers exportés sont en clair.

Installer Node.js 22 ou ultérieur dans `/usr/bin/node` et Zenity dans `/usr/bin/zenity`. La construction de l’interface produit aussi `../target/transfer/runner.cjs` que le binaire Rust incorpore. Les contrôles et ce script sont recréés dans `$XDG_RUNTIME_DIR/guuu-transfer`. Les marqueurs de reprise chiffrés résident dans `$XDG_STATE_HOME/guuu-transfer` ou `~/.local/state/guuu-transfer`. Ces données privées restent hors dépôt.

L’association [Linux](../packaging/README.md) ouvre une fenêtre privée indépendante avec la commande fixe `/usr/bin/guuu-desktop --drive guuu://open`. Le lanceur du paquet ouvre le Drive sans URI. L’action **Bureau complet** ou `/usr/bin/guuu-desktop` sans argument ouvre l’accueil historique. Un site HTTPS validé peut demander ce lancement après confirmation. Vérifier le client proposé, coller le lien privé dans le Drive et effacer le presse-papiers. Les autres fenêtres restent intactes.

## Trousseau Linux facultatif

Pour écarter une confusion de version, lancer le [Drive du paquet système](../packaging/README.md) par `/usr/bin/guuu-desktop --drive` ou celui de l’archive extraite par `./usr/bin/guuu-desktop --drive`. Un raccourci personnel pointant vers `~/.local/bin/guuu-desktop-bin` peut rester prioritaire après une mise à jour système. Aucune suppression de profil n’est nécessaire pour ce contrôle.

La fenêtre privée WebKitGTK reçoit le [pont du trousseau](src/README.md) avant le chargement du document principal local. Visiter le site ou une adresse locale depuis un navigateur externe ne donne pas accès à ce pont. Le client Android requiert le mot de passe à chaque réouverture et le lanceur Windows utilise un fichier de profil chiffré.

Installer `libsecret` sous Fedora ou `libsecret-tools` sous Debian et utiliser un service Secret Service avec une collection par défaut persistante et protégée. Seul `/usr/bin/secret-tool` est appelé. La première case conserve les profils chiffrés sans mot de passe, indépendamment du port de la fenêtre privée. La seconde autorise une entrée distincte par génération du profil. Toute application autorisée à lire ce trousseau peut alors ouvrir le coffre.

Une fermeture normale conserve le choix. Le verrouillage suspend la reprise automatique. L’ancien enregistrement nécessite une conversion manuelle, son mot de passe ne revient jamais dans la page. En cas d’échec de suppression, vérifier les entrées **GUUU Drive** dans le trousseau système.

Pour la diffusion depuis le Drive WebKit, consulter le [contrat du relais temporaire](src/README.md). La recette exige un téléviseur sur réseau privé.
