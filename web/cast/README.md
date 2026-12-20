# Prototype Chromecast isolé

Héberger sender.html et sender.js sur une origine HTTPS dédiée et de confiance, receiver.html et receiver.js sur une autre origine HTTPS réservée au récepteur. Enregistrer ce dernier comme récepteur Web personnalisé dans la console Cast. Dans sender.js, remplacer REPLACE_ME par son ID et vault.invalid par le domaine exact du coffre. Restreindre frame-ancestors au coffre sur l’émetteur. Ajouter au head du coffre uniquement en qualification une balise `<meta name="guuu-cast-origin" content="https://emetteur.example">`. Ne jamais charger le SDK dans le coffre.

Essai avec Chrome Android puis PWA, appareil de test enregistré et court MP4 H.264/AAC. Vérifier la disponibilité du SDK dans le cadre tiers, le consentement, le geste dans ce cadre, la progression réelle, la pause, la recherche, la déconnexion et l’expiration. Le prototype envoie le fichier entier chiffré par messages, sans origine S3 ni requête de plage. Le récepteur déchiffre en mémoire avant lecture. L’émetteur relaie la clé publique et doit être de confiance. Aucun appairage cryptographique indépendant. Garder désactivé en production.

Références Google consultées le 20 décembre 2026, [Sender v1 + CAF](https://developers.google.com/cast/docs/web_sender/integrate) et [Receiver v3](https://developers.google.com/cast/docs/web_receiver/core_features).
