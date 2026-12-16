# Client Android direct

MainActivity ouvre immédiatement le client embarqué. Portable.java sert les ressources de l’APK sous une origine HTTPS interne et gère le sélecteur système. Les échanges S3 partent du WebView vers le fournisseur choisi. Tester le verrouillage, les formulaires et les fichiers après chaque modification.

BackupDirectory.java utilise un port transmis à la page intégrée et ACTION_OPEN_DOCUMENT_TREE pour le format V2. Les fichiers chiffrés sont publiés par renommage après fermeture. Vérifier la création, le refus de remplacement et la reprise sur un support qui accepte les renommages.
