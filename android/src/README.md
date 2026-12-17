# Client Android direct

MainActivity ouvre immédiatement le client embarqué. Portable.java sert les ressources de l’APK sous une origine HTTPS interne et gère le sélecteur système. Les échanges S3 partent du WebView vers le fournisseur choisi. Tester le verrouillage, les formulaires et les fichiers après chaque modification.

BackupDirectory.java utilise un port transmis à la page intégrée et ACTION_OPEN_DOCUMENT_TREE pour le format V2. Les fichiers chiffrés sont publiés par renommage après fermeture. Vérifier la création, le refus de remplacement et la reprise sur un support qui accepte les renommages.

La vidéo plein écran reste dans la fenêtre sécurisée de MainActivity. Retour retire d’abord la vue vidéo, puis déclenche le bouton Fermer du lecteur portable (`dialog.guuu-viewer[open] > header > button`), puis quitte le coffre. Vérifier ce contrat lors d’un changement de l’en-tête du lecteur. Tester au bouton système sous Android 9 à 12 et au geste validé ou annulé sous Android 13 à 16, avec rotation et reprise de lecture.
