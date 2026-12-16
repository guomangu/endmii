# Activité et client distant

`MainActivity.java` présente le formulaire et le bouton de révocation. Les insets sont appliqués après attachement de la vue. La fenêtre empêche les captures et exclut le remplissage automatique. `Login.java` masque le lien, efface le champ à chaque tentative et place les erreurs avant le formulaire.

`SecureClient.java` ouvre uniquement la racine HTTPS de guuu.fr. Le jeton est transféré en mémoire à Vue par le même événement que dans `gateway/gate.js`, sans passage dans l’adresse. JavaScript est nécessaire. Le client désactive les permissions, les accès aux fichiers, les téléchargements, les cookies, le stockage DOM et le débogage. Il n’expose aucun pont Java à JavaScript. Le filtrage des sous-ressources dépend également de la CSP de la passerelle, car WebView ne transmet pas toutes les redirections au filtre.

`Policy.java` contrôle les URL et les méthodes admises. Garder la liste synchronisée avec la passerelle et les RPC du bureau. Lancer les [tests de navigation](../tests/README.md) et la [vérification de l’APK](../README.md#apk-de-qualification).
