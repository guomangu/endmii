# Journal et relais d’équipe

[lib.rs](lib.rs) réserve `append`, `pull` et `revoke` aux appels internes de confiance. Seuls `append_session` et `pull_session` servent les routes HTTP. Dans la transaction, le condensat de session désigne le sujet et le périmètre autorisés. La publication vérifie la signature Ed25519 selon [web-signatures.mjs](../../portable/team/web-signatures.mjs) contre la clé enrôlée avant toute déduplication.

Le verrou de ligne par espace sérialise les requêtes. Les séquences du texte et des commentaires sont indépendantes. Un membre actif peut relire les époques antérieures de la génération courante par lots de 1 à 128 messages et au plus 2 Mio de charges brutes. Une reprise identique retrouve sa séquence après contrôle des droits.

[main.rs](main.rs) accepte uniquement le cluster privé de la [recette PostgreSQL](../README.md). Le processus affiche une seule ligne, son URL HTTP sur `127.0.0.1` avec port dynamique. Le pilote utilise une connexion PostgreSQL par requête et limite HTTP à 16 connexions simultanées, une requête par connexion et dix secondes par échange. Aucun corps, jeton ou détail SQL n’est journalisé par le relais.

- Envoyer en POST avec `Content-Type: application/json` et `Authorization: Bearer <jeton>`. Le jeton jetable contient 64 caractères hexadécimaux minuscules. Le champ Host et l’origine si présente doivent correspondre à l’adresse annoncée.
- `/append` reçoit le message v1 du client et renvoie `seq`. La charge Base64 canonique est limitée à 900 000 caractères pour le texte et 18 000 pour les commentaires.
- `/pull` reçoit le périmètre, le canal, l’appareil, l’époque et le curseur `after`. Tant que `more` est vrai, demander la page suivante après la dernière séquence, même pour une page courte. Une page vide confirme la fin.
- Une session inconnue, expirée ou hors périmètre produit 401. Les droits insuffisants ou une signature incorrecte produisent 403. Une révision incompatible ou un rejeu divergent produit 409. Après une coupure ou une réponse perdue, reprendre exactement la même opération signée.

Ce pilote ne distribue ni sessions ni clés. Il ne doit pas être exposé au réseau. Lancer `bash collaboration/check.sh` depuis la racine du dépôt.
