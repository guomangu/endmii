# Démarrage Windows

La page ouvre le client local /portable/ automatiquement, avec un lien direct de secours. Aucun lien distant ni clé dans l’URL. Tester le lancement via tests/browser/windows.mjs.

Pour vérifier le lien de secours et les couleurs système, désactiver JavaScript dans une page de test puis contrôler le focus sur **Se connecter à S3**.

Le script `lease.js` est chargé dans le client portable du lanceur Windows. Il renouvelle le bail à l’affichage puis chaque minute avec HEAD sur son propre chemin sans données utilisateur. Vérifier la réponse 200 dans le navigateur, puis suspendre la page plus de dix minutes et contrôler l’avertissement de relance au retour.

`lease.js` interroge le serveur local par HEAD toutes les 2,5 secondes. L’en-tête fixe de demande de collage appelle le formulaire vide. Vérifier la réutilisation de la fenêtre et l’absence de lecture du presse-papiers.
