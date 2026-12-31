# Journal et relais d’équipe

[lib.rs](lib.rs) réserve `initialize`, `append`, `pull` et `revoke` aux appels internes de confiance. Toutes les routes du journal et des instantanés exigent une session active. Dans la transaction, le condensat de session désigne le sujet et le périmètre autorisés. La publication vérifie la signature Ed25519 selon [web-signatures.mjs](../../portable/team/web-signatures.mjs) contre la clé enrôlée avant toute déduplication.

Les lectures `pull` prennent des [verrous de ligne partagés](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS) sur l’espace puis le document. Elles peuvent avancer simultanément. Les écritures et les retraits gardent leurs verrous exclusifs. Les contrôles de session et de droits restent dans la transaction, dans le même ordre. Les séquences du texte et des commentaires sont indépendantes. Un membre actif peut relire les époques antérieures de la génération courante par lots de 1 à 128 messages et au plus 2 Mio de charges brutes. Une reprise identique retrouve sa séquence après contrôle des droits.

[main.rs](main.rs) accepte uniquement le cluster privé de la [recette PostgreSQL](../README.md). Le processus affiche une seule ligne, son URL HTTP sur `127.0.0.1` avec port dynamique. Le [pool](pool.rs) fournit au plus 16 connexions PostgreSQL, avec un délai maximal de cinq secondes pour en obtenir une. Après un retour, le prêt suivant exige [DISCARD ALL](https://www.postgresql.org/docs/18/sql-discard.html) hors transaction. La connexion est remplacée si elle est fermée ou si cette remise à zéro échoue. Chaque prêt vérifie le dossier privé, la base, le rôle, le socket Unix, le schéma, `fsync` et `synchronous_commit`. Les sessions applicatives restent vérifiées à chaque requête. Aucun ordre métier n’est rejoué automatiquement.

Le serveur HTTP accepte 16 connexions simultanées, une requête par connexion et dix secondes par échange. Aucun corps, jeton ou détail SQL n’est journalisé par le relais.

- Envoyer en POST avec `Content-Type: application/json` et `Authorization: Bearer <jeton>`. Le jeton jetable contient 64 caractères hexadécimaux minuscules. Le champ Host et l’origine si présente doivent correspondre à l’adresse annoncée.
- `/initialize` exige une génération vierge sur les deux canaux. `/append` ajoute une opération compatible avec le format initial. Les deux routes renvoient `seq`. La charge Base64 canonique accepte au plus 900 000 caractères sur `text` en v1 à v4, 65 536 en v5 à v11 et 18 000 sur `comment` en v1.
- `/pull` reçoit le périmètre, le canal, l’appareil, l’époque et le curseur `after`. Tant que `more` est vrai, demander la page suivante après la dernière séquence, même pour une page courte. Le relais calcule cette indication à partir de la fin du journal lue sous le même verrou. Une dernière page non vide peut donc déjà indiquer `more: false`. Une nouvelle synchronisation récupère les publications ultérieures.
- Une session inconnue, expirée ou hors périmètre produit 401. Les droits insuffisants ou une signature incorrecte produisent 403. Une révision incompatible ou un rejeu divergent produit 409. Après une coupure ou une réponse perdue, reprendre exactement la même opération signée.

## Formats et transitions

Le canal `text` porte le journal principal. Le canal `comment` possède sa propre séquence et accepte uniquement les commentaires v1 des notes. Une rotation de clé conserve les séquences et l’état d’archivage.

| Format | Première écriture | Ajouts sur `text` |
| --- | --- | --- |
| Note | v1 par `/append` ou copie v2 par `/initialize` | v1 |
| Document riche Yjs | v3 par `/initialize` | v4 |
| Annotations PDF | v5 par `/initialize` | v6 |
| Projet | v7 par `/initialize` | v8 modification, v9 commentaire de tâche, v10 archivage, v11 réouverture |

L’éditeur et l’administrateur peuvent écrire dans chaque format. Le commentateur peut publier sur `comment` et ajouter une v9 sur un projet actif. Le lecteur ne publie rien. Seul un administrateur peut archiver un projet actif ou rouvrir un projet archivé. Après la v10, seule une nouvelle v11 est admise.

En v6 et de v8 à v11, les huit premiers chiffres hexadécimaux de l’identifiant d’opération signé indiquent la dernière séquence `text` observée. PostgreSQL compare cette valeur à la séquence courante dans la transaction d’écriture. Un écart produit 409. Le rejeu exact déjà autorisé et vérifié retrouve sa séquence avant cette comparaison.

Un journal PDF accepte 101 entrées et un projet 4 096, initialisation comprise. Une v10 ne peut pas prendre la dernière place, afin de permettre une v11. Le dépassement produit 507.

## Instantanés Yjs

Un éditeur ou un administrateur envoie à `POST /snapshot` un instantané chiffré v1 du canal `text`, signé avec la clé de son appareil. La charge brute accepte de 29 à 675 000 octets. La transaction vérifie les droits, la génération, l’époque et la signature. La frontière `frontier` doit correspondre à la dernière séquence d’un journal continu et non vide. À frontière et époque identiques, seul le rejeu exact est accepté. Les PDF et projets sont exclus.

`POST /latest` renvoie le dernier instantané de la génération et de l’époque courantes ou `{"snapshot":null}` si aucun ne convient, notamment après révocation de son auteur. Un profil vierge du [client portable](../../portable/team/client.mjs) vérifie la signature, déchiffre puis reconstruit indépendamment le préfixe du journal pour comparer l’état Yjs complet avant adoption. Il reprend ensuite la lecture après la frontière. La [migration 005](../migrations/005.sql) conserve un instantané par génération et canal. Remplacer cet instantané ne supprime aucune opération.

### Stockage objet local

Sans configuration S3, le relais conserve les instantanés dans PostgreSQL. La [migration 006](../migrations/006.sql) laisse les anciens contenus en place. Le banc fournit ensemble `GUUU_S3_ENDPOINT`, `GUUU_S3_ACCESS` et `GUUU_S3_SECRET` au relais pour simuler S3 sur `127.0.0.1`. Une configuration partielle est refusée. Réserver ces variables au test et ne jamais enregistrer les URL présignées.

Le relais vérifie les droits, la signature et la frontière avant le transfert. Hors verrou SQL, [objects.rs](objects.rs) signe les requêtes en SigV4 et impose [l’écriture conditionnelle](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) avec `If-None-Match: *`. Après succès, conflit 409, précondition 412 ou perte d’accusé, il relit l’objet et exige des octets identiques. Après 409 ou perte d’accusé, seul un GET 404 autorise un second [PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html) conditionnel.

Une nouvelle transaction revérifie les droits, l’époque et la frontière avant de publier la référence dans PostgreSQL. Un échec ou un remplacement peut laisser un objet sans référence. Le banc conserve ces objets sans purge. À la lecture, le relais vérifie l’empreinte SHA-256, les droits, la référence et la signature. Un objet inaccessible ou corrompu produit HTTP 503 sans bascule silencieuse vers un ancien instantané. Pour reprendre, ouvrir un client vierge et relire le journal avec `sync()` depuis la séquence zéro sans appeler `restoreSnapshot()`.

## Présence éphémère

Sur activation explicite, le [client](../../portable/team/client.mjs) échange les positions relatives Yjs du curseur ou de la sélection par `POST /presence`. Il chiffre ces positions avec une clé AES-GCM distincte pour la présence de l’époque courante. Le paquet signé Ed25519 utilise le canal `presence` en v1 et un champ `cipher` limité à 512 caractères Base64. Le départ est signalé par la valeur signée `leave`.

Le [relais](presence.rs) vérifie la session, les droits et la signature. Même un lecteur actif peut participer. La réponse `messages` contient uniquement les positions encore valides des autres appareils autorisés du même document, dans la même organisation, le même espace, la même génération et la même époque.

Le champ `operation` indique l’heure Unix d’envoi en millisecondes sur 13 chiffres. Les horloges doivent être synchronisées. Le relais refuse les envois futurs, ceux qui ont atteint six secondes et les horodatages déjà reçus ou plus anciens du même appareil dans ce contexte. Un départ retire le curseur immédiatement et garde sa marque temporaire contre le rejeu jusqu’à expiration.

La présence reste en mémoire sur une seule instance, sans écriture dans PostgreSQL, le journal ni les instantanés. Le redémarrage efface les positions et le relais refuse les paquets horodatés avant ou à la milliseconde de son démarrage. Le pilote limite la mémoire à 128 entrées et refuse la présence dans un espace de plus de 128 appareils actifs.

## Connexion du navigateur

Le [banc Chromium](../tests/oidc.mjs) fournit au processus de test `GUUU_OIDC_ISSUER` et `GUUU_OIDC_JWKS` (clé publique). Sans ces deux paramètres, les routes de connexion sont absentes. Une configuration partielle est refusée.

1. Depuis `/login/`, le navigateur appelle `POST /login/start`. [login.rs](login.rs) lie la tentative à un cookie HttpOnly SameSite Strict et conserve en mémoire au plus 128 tentatives pendant 120 secondes. Le redémarrage invalide les tentatives en cours.
2. [provider.rs](provider.rs) prépare Authorization Code avec PKCE S256. Le fournisseur renvoie le code par formulaire POST à `/login/callback`. Le relais contrôle l’origine et `state`, échange le code, puis vérifie la signature RS256, l’émetteur, l’audience unique `guuu-pilot`, le nonce et les dates du jeton. L’authentification doit dater de 120 secondes au plus. Le contrat local exige `acr=urn:guuu:mfa` et les deux méthodes `pwd` et `otp` dans `amr`.
3. Le navigateur signe le défi à usage unique et le périmètre demandé avec sa clé Ed25519, puis appelle `POST /login/finish`. [identity.rs](identity.rs) vérifie en transaction la correspondance entre émetteur, sujet et organisation, les droits du membre et la signature avec la clé enrôlée. Le serveur renvoie un jeton opaque de cinq minutes et ne conserve en base que son condensat avec les données de session.

Pour un [document à connexion dédiée](../migrations/008.sql), le relais exige la clé de connexion du couple document et appareil. Il refuse une clé absente ou identique à la clé de signature de cet appareil. Les documents historiques conservent leur authentification par clé d’appareil. Le jeton reste lié au document demandé. La réponse fournit aussi `documentSlot`, numéro d’emplacement enregistré en base ou valeur nulle en mode historique. La signature des messages et leur relecture continuent à utiliser la clé publique de l’auteur.

Voir [OpenID Connect Core 1.0, errata 2](https://openid.net/specs/openid-connect-core-1_0-errata2.html#IDTokenValidation) pour la validation du jeton et [RFC 9700, section 2.1.1](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1.1) pour PKCE. Le choix des méthodes MFA appartient au contrat local.

## Interface locale

[assets.rs](assets.rs) sert `/team-axum`, `/browser.css`, `/browser.js` et `/team-pdf.html` lorsque le fournisseur OIDC est configuré et que `GUUU_TEAM_ASSETS` désigne le dossier privé `ui` du cluster de test. Le rôle renvoyé à la connexion provient du membre vérifié en transaction. Les contrôles PostgreSQL restent obligatoires à chaque requête. Voir la [recette interactive](../README.md#essayer-léditeur).

Le lecteur PDF est réservé à une iframe de même site et de même origine à la navigation. Son bac à sable lui attribue ensuite une origine opaque. La page parente ne peut intégrer que cette route. Au démarrage, le relais incorpore `viewer.js` et `studio.css` dans le HTML du lecteur et limite les scripts et styles à leurs empreintes SHA-256. Les deux fichiers restent inaccessibles par HTTP. Le lecteur interdit les connexions réseau et autorise les téléchargements locaux. L’original reste dans le navigateur.

## Retrait et rotation

`POST /revoke` reçoit exactement `org`, `space`, `doc`, `generation`, `epoch` et `target`. Le relais déduit l’appareil administrateur de la session OIDC et refuse le retrait de soi-même. Le verrou de l’espace précède celui des sessions afin de sérialiser le retrait avec les publications. La transaction révoque la cible, augmente l’époque, bloque les accès et supprime toutes les sessions de cet espace. Le relais vide aussi les présences de l’espace avant de renvoyer `200 {}`. Un autre espace reste indépendant.

Seul le poste privé termine la rotation. Le [schéma](../migrations/README.md) interdit de réutiliser une tentative de connexion commencée avant cette validation. Chaque membre restant se reconnecte, puis compare son kit avec `epoch` renvoyé par `/login/finish`. Le retrait ne peut effacer les copies privées et les clés historiques déjà remises.

## Fin de session

La réponse de `POST /login/finish` inclut `expiresAt`, échéance PostgreSQL exprimée en millisecondes depuis l’époque Unix. La durée est de cinq minutes. Les contrôles côté serveur restent applicables quelle que soit l’horloge du navigateur.

Envoyer `POST /logout` avec le jeton Bearer de la session concernée et le corps JSON `{}`. Le relais refuse les paramètres d’URL et les champs supplémentaires. Il renvoie 204 sans contenu avec `Cache-Control: no-store` après suppression ou si la session est déjà absente. Les autres sessions du même appareil restent actives. Sans confirmation, le navigateur ne peut pas conclure que le serveur a supprimé le jeton.

Dans l’espace fictif `atelier/essai`, `POST /invite` et `POST /cancel` exigent une session administrateur OIDC sur le document déclaré. L’invitation couvre l’espace entier et peut être annulée depuis un autre document de cet espace avec sa propre session. Le seul destinataire autorisé est l’appareil préenrôlé `guest` comme commentateur. Remettre la référence de 64 caractères hexadécimaux hors bande.

Après connexion OIDC, `POST /login/accept` consomme le défi du navigateur et vérifie la signature de connexion avec la référence à la place du document et la clé publique de l’appareil. Sous verrou de l’espace, le relais contrôle identité, époque et échéance, ajoute le membre et retire les sessions, invitations et présences. La réponse indique l’ancienne époque et ne fournit aucun accès. La rotation privée puis une nouvelle connexion avec un kit de document restent nécessaires.

## Provisionnement Drive

[provision.rs](provision.rs) installe `POST /provision` uniquement avec le fournisseur OIDC synthétique et le secret de poste de confiance `GUUU_DRIVE_PROVISION`. Toutes les actions exigent ce jeton Bearer, un hôte et une origine identiques à ceux du relais local et un corps JSON limité à 4 096 octets, ou 40 Kio pour `change` ou `manage`. Le secret du poste autorise les deux propriétaires fictifs `v1` et `v2`. Ce périmètre ne remplace pas l’authentification individuelle pour lire ou modifier le contenu.

- `create` réserve un espace, son organisation indépendante et les appareils choisis parmi `admin` obligatoire, `alice` et `bob` éditeurs et `reader` lecteur. Le relais déduit les rôles. La création sérialise le contrôle des 12 espaces par propriétaire.
- `append` exige l’époque attendue et une clé publique de connexion par membre actif. La transaction verrouille l’espace et choisit son prochain emplacement de document, jusqu’à 64. Un rejeu identique de création retrouve son identifiant et un rejeu divergent échoue.
- `change` verrouille l’espace à l’époque attendue et modifie un seul membre hors administrateur. L’ajout exige le partage explicite de l’historique (`history: true`). Le changement de rôle ou retrait exige `false`. Les rôles disponibles sont lecteur, commentateur et éditeur. Aucun appareil retiré ne peut revenir. Le poste fournit tous les signataires actifs et de nouvelles clés de connexion pour chaque document. La transaction renouvelle les accès, invalide les sessions et les défis OIDC antérieurs et avance l’époque jusqu’à 12. Le relais ne peut contrôler le renouvellement des clés de contenu privées.
- `manage` exige l’époque et la révision courantes sous verrou de l’espace. Renommer ou déplacer remplace les métadonnées opaques. La corbeille suspend les sessions du document (403 tant que valides), refuse toute connexion et purge la présence de l’espace. La restauration impose une rotation complète sans changement de rôle. Elle supprime toutes les sessions de l’espace. Après chaque opération, la somme de l’époque, du nombre de documents en corbeille et du nombre de membres actifs hors administrateur ne peut dépasser 12. À cette limite, chaque retrait urgent et chaque restauration restent possibles car ils consomment leur propre réserve.
- `list` renvoie au poste un inventaire cohérent par propriétaire, avec époque, rôles et clés publiques actives de signature et de connexion pour contrôler une reprise. Les libellés sont des données opaques de 29 à 512 octets transportées en Base64 canonique. Le relais connaît les identifiants, les appartenances, les emplacements et les tailles. Il ne vérifie pas le contenu des libellés.

Le [schéma](../migrations/010.sql) conserve les clés publiques et les références du journal. Les clés privées restent sur le poste de confiance ou dans les kits. Une session porte sur un document et une organisation. Les routes de l’éditeur `/invite`, `/cancel` et `/revoke` restent réservées à `atelier/essai`. Les espaces du Drive passent par la [gestion des membres](../README.md#modifier-les-membres-du-drive) du poste privé.
