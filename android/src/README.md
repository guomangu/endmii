# Client Android direct

MainActivity ouvre immédiatement le client embarqué. Portable.java sert les ressources de l’APK sous une origine HTTPS interne et gère le sélecteur système. Les échanges S3 partent du WebView vers le fournisseur choisi. Tester le verrouillage, les formulaires et les fichiers après chaque modification.

BackupDirectory.java utilise un port transmis à la page intégrée et ACTION_OPEN_DOCUMENT_TREE pour le format V2. Les fichiers chiffrés sont publiés par renommage après fermeture. Vérifier la création, le refus de remplacement et la reprise sur un support qui accepte les renommages.

La vidéo plein écran reste dans la fenêtre sécurisée de MainActivity. Retour retire d’abord la vue vidéo, puis déclenche le bouton Fermer du lecteur portable (`dialog.guuu-viewer[open] #viewer-close`), puis quitte le coffre. Vérifier ce contrat lors d’un changement de l’en-tête du lecteur. Tester au bouton système sous Android 9 à 12 et au geste validé ou annulé sous Android 13 à 16, avec rotation et reprise de lecture.

Background.java transmet le port guuu-background uniquement à la page intégrée, indépendamment de guuu-directory. Le message JSON contient media (playing, paused ou off) et transfer (booléen). Aucune donnée de compte ni aucun nom de fichier ne passe dans les notifications. Le port répond par ready, detached, denied, notifications-denied, play, pause, previous, next, stop ou timeout.

WorkService.java sépare mediaPlayback avec MediaSession et dataSync avec arrêt sur onTimeout. Un signal toutes les 30 secondes renouvelle le verrou CPU de quatre minutes pendant le travail actif. La pause libère immédiatement ce verrou. Tester l’expiration de la session média en pause pendant un transfert et l’expiration du transfert pendant une lecture. Les deux opérations doivent rester indépendantes, sauf pour la commande globale Tout arrêter.
