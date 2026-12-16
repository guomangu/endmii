# Accueil Windows

Le lien de connexion directe charge /portable/ depuis le serveur intégré. Vérifier son ouverture sans accès au bureau distant.

Le lanceur sert localement `index.html`, `app.js` et `style.css` sur la même origine. Le thème suit Windows. L’écran ne crée aucun coffre et n’effectue aucune requête externe avant validation.

Vérifier avec `node --check windows/ui/app.js` depuis la racine. Contrôler le refus des espaces, des retours à la ligne, des majuscules dans le jeton et des autres domaines. Chaque tentative efface le champ. Après cinq minutes ou à la sortie, relancer le client.

Avec consentement, le navigateur remplace la page par la racine HTTPS de guuu.fr et transmet les 64 chiffres hexadécimaux minuscules dans le fragment. La passerelle retire ensuite ce fragment. Ne jamais journaliser, partager ni capturer l’adresse privée. Les opérations sur les fichiers et les dialogues natifs restent sur Linux.
