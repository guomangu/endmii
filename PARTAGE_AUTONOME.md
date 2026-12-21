# Partage permanent autonome

Fonction facultative de laboratoire, désactivée sans configuration. Aucun client déjà installé, lien existant, serveur ou bucket ne doit être migré. [Recette et limites](PARTAGE_RECETTE.md).

## Choisir le bon mode

| Mode | Ce que reçoit le proche | Condition de lecture |
|---|---|---|
| Direct temporaire, choix initial | Lien de lecture S3 signé | Au plus sept jours, parfois moins |
| Adresse permanente historique, service avancé et durée « Sans expiration » | Adresse stable et autorisations temporaires | Renouvellement périodique par le propriétaire |
| Permanent autonome · copie chiffrée | Même adresse pour les révisions successives | Relais, DNS, HTTPS, registre, clé de lecture et destination opérationnels |

Le proche peut conserver ou retransmettre ce qu’il reçoit. Créez un lien par personne si vous souhaitez les révoquer séparément. Une expiration de signature ne supprime aucun fichier. Pour 100 Go publiés, comptez environ 100 Go lus depuis le coffre, 100 Go envoyés, 100 Go de stockage supplémentaire et une relecture par le relais pour vérifier les copies. Ajoutez les métadonnées, anciennes versions, essais interrompus et transferts du relais vers chaque invité.

```mermaid
flowchart LR
  A[Coffre privé] -->|GET et listes| B[Application propriétaire]
  B -->|Blocs rechiffrés| C[Bucket privé dédié]
  C -->|GET| D[Relais et registre]
  B -->|Activation| D
  D -->|Blocs autorisés| E[Application invitée]
```

## Préparer un laboratoire

1. Utilisez deux buckets privés distincts sans alias, idéalement deux comptes. Conservez les accès habituels du Drive. Le relais ne possède aucun droit sur la source. Choisissez un client HTTPS indépendant du relais, sans script tiers. Vérifiez le domaine avant d’y coller une adresse.
2. Provisionnez une identité dédiée au propriétaire pour les créations conditionnelles et la relecture des seuls objets de destination. Interdisez suppression, administration et accès au coffre. La sonde locale vérifie la création, le refus d’un remplacement et les octets relus. Elle ne prouve pas la politique IAM. Le second PUT de la sonde ne vise que son propre objet synthétique avec condition. Il restera stocké. Ne lancez aucun essai sur un bucket personnel.
3. Pour IDrive e2, consultez les [permissions des clés](https://www.idrive.com/s3-storage-e2/faq-access-keys). Choisissez une identité de lecture seule sans listing pour le relais. Le mode Upload only ne suffit pas si la relecture est refusée. Le mode Read and write demande un contrôle indépendant des droits de suppression. Ne cochez pas l’attestation sans preuve. Si l’isolation ou [If-None-Match](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) ne sont pas établis, gardez la création désactivée. Les garanties AWS ne qualifient pas IDrive.
4. Configurez [la passerelle dédiée](gateway/README.md) avec une origine exacte par client. Autorisez côté destination les requêtes CORS GET et PUT du seul client propriétaire avec les en-têtes SigV4 et If-None-Match. Aucun CORS S3 invité n’est nécessaire. Ne donnez jamais au client le fichier de secrets du relais.
5. Dans **Paramètres avancés → Partage et connexion → Partages autonomes · paramètres et kits**, renseignez l’adresse du client invité, l’origine du relais, votre jeton individuel et la destination dédiée. Vérifiez le bucket et le coût avant **Tester et enregistrer**. Sans confirmation, aucune sonde.

## Publier et mettre à jour

Sélectionnez les éléments dans le Drive puis ouvrez **Partager → Permanent autonome · copie chiffrée**. Vérifiez chaque chemin, y compris les fichiers cachés. Le destinataire aura accès à toute cette sélection. Saisissez éventuellement une phrase longue, unique et aléatoire, de 16 caractères au minimum. Communiquez-la séparément. Une phrase faible reste devinable hors ligne. Cliquez sur **Créer un nouveau partage autonome** et confirmez. Attendez la vérification avant de copier l’adresse complète.

Pour un ancien partage, resélectionnez ses fichiers et créez un nouveau lien autonome. Les anciens liens et signatures déjà transmis restent soumis à leurs propres échéances. Le bouton de suspension attend la fin du bloc en cours. Après interruption, reconnectez le même compte, sélectionnez à nouveau les éléments puis utilisez **Actualiser ou reprendre** sur le bon identifiant. En cas de modification du journal, synchronisez le Drive et recommencez la confirmation. Aucun ajout automatique. Pour changer de phrase, publiez un autre lien et révoquez le précédent.

Supprimer un original du Drive ne retire pas sa copie. Une actualisation retire les anciennes autorisations à la bascule. Le proche doit rouvrir l’adresse si une lecture est interrompue. Dans le client invité, vérifiez le relais affiché avant d’autoriser la lecture. Le fragment disparaît de la barre d’adresse. Utilisez le bouton de copie si nécessaire.

## Gérer et récupérer

Rouvrez les paramètres autonomes, choisissez une phrase indépendante, exportez le kit et conservez son texte chiffré séparément de la phrase. Restaurez d’abord le même compte puis le kit dans le nouveau profil. Réinstallez séparément la configuration de destination pour republier. Le kit ne remplace ni une sauvegarde du coffre ni les identifiants S3. Sans profil ni kit, demandez une suspension administrative.

**Retirer l’accès** nécessite une confirmation distante. Si elle échoue, réessayez tant que l’état reste incertain. Les octets déjà reçus et téléchargements terminés restent disponibles. **Retirer de ma liste** oublie la gestion locale sans révoquer le lien. Une révocation ne supprime aucun objet.

## Contrat v1

Le client communique par POST JSON sous `/portable/publications/v1/`, sans cookie, redirection ou cache. Jetons Bearer séparés. Le fragment `#pub1=` contient du JSON UTF-8 compact en base64url canonique sans remplissage. Les champs sont v, origin, id, read et key. Le secret de gestion reste local. Identifiants de 16 octets, secrets et clés de 32 octets. Les empreintes des jetons sont SHA-256 sur `pub1:<rôle>:<id>:<jeton>`, en base64url. Le rôle owner utilise un id vide.

| Commande | Droit et données principales |
|---|---|
| capabilities | Limites publiques ou contrôle propriétaire avec destinationHash |
| create | Propriétaire, id, readHash, manageHash, requestId |
| begin | Gestion, id, expectedVersion, requestId |
| catalog | Gestion, id, attempt, page, objects avec objectId, size, digest, role |
| verify, status, renew, abort | Gestion, id et attempt, facultatif pour status |
| commit | Gestion, id, attempt, expectedVersion, rootId, catalogDigest, requestId |
| open | Lecture, id |
| object | Lecture, id, version, objectId |
| revoke | Gestion, id, requestId |

Voir [le client](portable/publication.js) et [les contraintes du serveur](gateway/publications.py). Le registre distinct vérifie un catalogue ordonné, chaque ligne étant `objectId:size:digest:role` terminée par LF. Les objets portent des noms aléatoires dans `permanent/v1/<id>/<objectId>`. Chaque référence désigne la taille et le SHA-256 du chiffré. Les pages et la racine sont bornées à 512 Kio de clair, les blocs à 4 Mio. Le chiffrement AES-GCM du projet ajoute 29 octets. Les données authentifiées lient publication, révision, rôle ou fichier et rang. Les fichiers réutilisés conservent la révision de chiffrement. Leur clé reste dans la page chiffrée. L’enveloppe de phrase utilise le format existant de 184 octets et Argon2id avec 64 Mio, trois passes et parallélisme 1. Les secrets de gestion sont protégés par la clé de compte et un contexte local distinct.

Le relais observe les volumes, horaires et identifiants opaques. Un premier client ne peut pas détecter tout rejeu d’une révision antérieure. Un client ayant conservé sa révision maximale refuse un recul. Une origine cliente compromise peut lire le fragment. Les codes 404 regroupent les refus d’accès, 409 signale une version incompatible, 413 une taille excessive, 429 une limite et 503 une indisponibilité.

## Sauvegarde et repli

Avant toute mise en service ultérieure, conservez l’ancien installateur, les profils, trousseaux, éléments de récupération, anciens liens et bases du relais. Sauvegardez séparément le coffre entier avec ses objets cachés, versions et métadonnées au repos. Vérifiez les inventaires et le déchiffrement avec l’ancien logiciel sur une destination vierge. Utilisez la sauvegarde SQLite et le témoin indépendant décrits dans [le guide d’exploitation](gateway/README.md). N’activez aucune expiration automatique.

Pour revenir en arrière, suspendez les tâches, mettez GUUU_PUBLICATIONS_CREATE à 0, gardez les lectures et révocations du relais compatible. Conservez les brouillons, registres, kits et objets. Rétablissez ensemble le paquet, le Web et son service worker, sans vider le profil. Une ancienne passerelle seule ne dessert pas pub1. En cas de doute sur la source ou le témoin de révocation, suspendez tout accès, préservez les preuves expurgées, ne réparez rien en place et restaurez exclusivement dans un environnement vierge.
