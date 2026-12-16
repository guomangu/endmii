# Activité et client distant

Portable.java fournit les ressources de l’APK sous une origine HTTPS interne. Les requêtes S3 sortent directement de WebView. Le stockage DOM est activé uniquement sur cette origine intégrée pour les adresses retenues sur demande. Le sélecteur système fournit des URI content et la copie sortante passe par ACTION_CREATE_DOCUMENT. Vérifier le formulaire direct, le verrouillage, l’import et la copie. Le reste de ce dossier gère le mode avec lien.

`MainActivity.java` présente le formulaire et le bouton de révocation. Les insets sont appliqués après attachement de la vue. La fenêtre empêche les captures et exclut le remplissage automatique. `Login.java` masque le lien, efface le champ à chaque tentative et place les erreurs avant le formulaire.

`SecureClient.java` ouvre uniquement la racine HTTPS de guuu.fr. Le jeton est transféré en mémoire à Vue par le même événement que dans `gateway/gate.js`, sans passage dans l’adresse. JavaScript est nécessaire. Le client désactive les permissions, les accès aux fichiers, les téléchargements, les cookies, le stockage DOM et le débogage. Il n’expose aucun pont Java à JavaScript. Le filtrage des sous-ressources dépend également de la CSP de la passerelle, car WebView ne transmet pas toutes les redirections au filtre.

`Policy.java` contrôle les URL et les méthodes admises. Garder la liste synchronisée avec la passerelle et les RPC du bureau. Lancer les [tests de navigation](../tests/README.md) et la [vérification de l’APK](../README.md#apk-de-qualification).

Le module Vue est chargé par un élément script de type module après validation de son chemin. Dans la WebView Android 15, l’import dynamique depuis evaluateJavascript s’arrêtait après le chargement du CSS. Pour tester une nouvelle version, ouvrir une session de qualification sur guuu.fr, vérifier que la bibliothèque est visible puis toucher Révoquer. Le bureau doit retirer le lien sous quelques secondes.

BackupDirectory.java utilise un port transmis à la page principale intégrée et le sélecteur ACTION_OPEN_DOCUMENT_TREE pour le format V2. Le port transporte les blocs chiffrés sous GUUU-<empreinte> uniquement. Les fichiers sont publiés par renommage après fermeture. Vérifier la création, le refus de remplacement et la reprise sur un support qui accepte les renommages.
