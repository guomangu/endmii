# Journal et relais d’équipe

[lib.rs](lib.rs) réserve `append`, `pull` et `revoke` aux appels internes de confiance. Les routes de publication et de lecture utilisent exclusivement `append_session` et `pull_session`. Dans la transaction, le condensat de session désigne le sujet et le périmètre autorisés. La publication vérifie la signature Ed25519 selon [web-signatures.mjs](../../portable/team/web-signatures.mjs) contre la clé enrôlée avant toute déduplication.

Le verrou de ligne par espace sérialise les requêtes. Les séquences du texte et des commentaires sont indépendantes. Un membre actif peut relire les époques antérieures de la génération courante par lots de 1 à 128 messages et au plus 2 Mio de charges brutes. Une reprise identique retrouve sa séquence après contrôle des droits.

[main.rs](main.rs) accepte uniquement le cluster privé de la [recette PostgreSQL](../README.md). Le processus affiche une seule ligne, son URL HTTP sur `127.0.0.1` avec port dynamique. Le pilote utilise une connexion PostgreSQL par requête et limite HTTP à 16 connexions simultanées, une requête par connexion et dix secondes par échange. Aucun corps, jeton ou détail SQL n’est journalisé par le relais.

- Envoyer en POST avec `Content-Type: application/json` et `Authorization: Bearer <jeton>`. Le jeton jetable contient 64 caractères hexadécimaux minuscules. Le champ Host et l’origine si présente doivent correspondre à l’adresse annoncée.
- `/append` reçoit le message v1 du client et renvoie `seq`. La charge Base64 canonique est limitée à 900 000 caractères pour le texte et 18 000 pour les commentaires.
- `/pull` reçoit le périmètre, le canal, l’appareil, l’époque et le curseur `after`. Tant que `more` est vrai, demander la page suivante après la dernière séquence, même pour une page courte. Une page vide confirme la fin.
- Une session inconnue, expirée ou hors périmètre produit 401. Les droits insuffisants ou une signature incorrecte produisent 403. Une révision incompatible ou un rejeu divergent produit 409. Après une coupure ou une réponse perdue, reprendre exactement la même opération signée.

## Connexion du navigateur

Le [banc Chromium](../tests/oidc.mjs) fournit au processus de test `GUUU_OIDC_ISSUER` et `GUUU_OIDC_JWKS` (clé publique). Sans ces deux paramètres, les routes de connexion sont absentes. Une configuration partielle est refusée.

1. Depuis `/login/`, le navigateur appelle `POST /login/start`. [login.rs](login.rs) lie la tentative à un cookie HttpOnly SameSite Strict et conserve en mémoire au plus 128 tentatives pendant 120 secondes. Le redémarrage invalide les tentatives en cours.
2. [provider.rs](provider.rs) prépare Authorization Code avec PKCE S256. Le fournisseur renvoie le code par formulaire POST à `/login/callback`. Le relais contrôle l’origine et `state`, échange le code, puis vérifie la signature RS256, l’émetteur, l’audience unique `guuu-pilot`, le nonce et les dates du jeton. L’authentification doit dater de 120 secondes au plus. Le contrat local exige `acr=urn:guuu:mfa` et les deux méthodes `pwd` et `otp` dans `amr`.
3. Le navigateur signe le défi à usage unique et le périmètre demandé avec sa clé Ed25519, puis appelle `POST /login/finish`. [identity.rs](identity.rs) vérifie en transaction la correspondance entre émetteur, sujet et organisation, les droits du membre et la signature avec la clé enrôlée. Le serveur renvoie un jeton opaque de cinq minutes et ne conserve en base que son condensat avec les données de session.

Voir [OpenID Connect Core 1.0, errata 2](https://openid.net/specs/openid-connect-core-1_0-errata2.html#IDTokenValidation) pour la validation du jeton et [RFC 9700, section 2.1.1](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1.1) pour PKCE. Le choix des méthodes MFA appartient au contrat local.
