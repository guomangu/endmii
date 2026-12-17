# Client Android direct

MainActivity ouvre immédiatement le client embarqué. Portable.java sert les ressources de l’APK sous une origine HTTPS interne et gère le sélecteur système. Les échanges S3 partent du WebView vers le fournisseur choisi. Tester le verrouillage, les formulaires et les fichiers après chaque modification.

BackupDirectory.java utilise un port transmis à la page intégrée et ACTION_OPEN_DOCUMENT_TREE pour le format V2. Les fichiers chiffrés sont publiés par renommage après fermeture. Vérifier la création, le refus de remplacement et la reprise sur un support qui accepte les renommages.

La vidéo plein écran reste dans la fenêtre sécurisée de MainActivity. Retour retire d’abord la vue vidéo, puis déclenche le bouton Fermer du lecteur portable (`dialog.guuu-viewer[open] #viewer-close`), puis quitte le coffre. Vérifier ce contrat lors d’un changement de l’en-tête du lecteur. Tester au bouton système sous Android 9 à 12 et au geste validé ou annulé sous Android 13 à 16, avec rotation et reprise de lecture.

Background.java transmet le port guuu-background uniquement à la page intégrée, indépendamment de guuu-directory. Le message JSON contient media (playing, paused ou off) et transfer (booléen). Aucune donnée de compte ni aucun nom de fichier ne passe dans les notifications. Le port répond par ready, detached, denied, notifications-denied, play, pause, previous, next, stop ou timeout.

WorkService.java sépare mediaPlayback avec MediaSession et dataSync avec arrêt sur onTimeout. Un signal toutes les 30 secondes renouvelle le verrou CPU de quatre minutes pendant le travail actif. La pause libère immédiatement ce verrou. Tester l’expiration de la session média en pause pendant un transfert et l’expiration du transfert pendant une lecture. Les deux opérations doivent rester indépendantes, sauf pour la commande globale Tout arrêter.

## Export de dossiers Android

`ExportDirectory.java` fournit le port `guuu-files` à la page intégrée, uniquement pour l’export. Le sélecteur système fournit une autorisation temporaire de dossier. Le protocole JSON accepte pick, mkdir, touch, stat, authorize, read, begin, write, close, abort, remove et release. Les chemins sont des tableaux de segments. Aucune commande ne liste le contenu ni ne supprime un document SAF. Seuls les préfixes des fichiers réservés par cette installation peuvent être relus après validation du marqueur par le client.

Les fragments de 128 Kio passent par un fichier privé retiré du répertoire dès son ouverture, avec 64 Mio maximum par transaction. Seul close publie les données en mode ajout. Les fournisseurs doivent offrir des fichiers locaux avec taille et date fiables, accès aléatoire, ajout et synchronisation. Les marqueurs chiffrés sont virtuels, conservés dans le stockage privé de cette installation sous des empreintes. Pour reprendre, choisir le même compte et le même dossier. Un changement de taille, date ou identité, notamment un arrêt pendant la publication physique, entraîne un refus prudent. Réessayer dans un dossier vide en conservant la copie partielle.

Valider sur un dossier jetable la création imbriquée, les collisions, les fichiers vides, la reprise après 64 Mio et le refus après modification externe. Vérifier également l’annulation du sélecteur et la libération du dossier après transfert et la fermeture du port à la sortie.

[TransferJob.java](TransferJob.java) gère les transferts lancés par l’utilisateur (UIDT 703) à partir de l’API 34. Les API 28 à 33 utilisent dataSync. Voir les [conditions et limites Android](../README.md).

Portable.java installe le client ServiceWorkerController avant la première WebView. Il ne conserve que les ressources de l’APK. Seul GET /portable/media-sw.js est servi au worker sur l’origine HTTPS interne. Les accès fichier, contenu et toute autre requête du worker sont refusés. Les échanges S3 restent dans la page. Les URL /portable/__media/ sont virtuelles et ne correspondent à aucun fichier. Vérifier sur l’appareil cible la prise de contrôle du service worker, les requêtes Range, la recherche temporelle et la révocation. Ces fonctions dépendent de la version de WebView.

AppLink.java valide les trois formes de lien GUUU, anciennes ou liées au domaine. Dans une enveloppe v1, les quatre premiers bits aléatoires du vecteur d’initialisation complètent le deuxième caractère base64url. Il peut donc prendre les 16 valeurs de Q à Z et de a à f. À froid et sur nouvelle intention, MainActivity remplace son Intent et remet le lien à Portable. La page locale reste à son URL interne exacte. Une seule remise à la fois passe par `window.guuuReceiveLink` après chargement, sans recharger la WebView. Tester accueil, deuxième lien simultané, coffre actif, transfert en cours, domaine incorrect et fragment incomplet avec des données synthétiques.
