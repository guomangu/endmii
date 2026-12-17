# GUUU portable

Servir les fichiers HTML, CSS et JS de ce dossier sous HTTPS à `/portable/`. Exclure les tests du déploiement. Le client nécessite WebCrypto, WebAssembly (Argon2id local, licence dans `LICENSE.hash-wasm`) et l’accès HTTPS aux buckets. Autoriser les URL Blob pour les médias, images et cadres. Chaque compte portable utilise son propre format, indépendant du coffre Tauri.

La connexion S3 précède les autres accès dans le parcours clavier. Déplier **Utiliser un kit de compte** pour ouvrir un kit. Dans **Mon Drive**, **Nouveau** propose la création de dossier et les imports. **Gérer le compte** regroupe partage, sauvegardes, contrôle, carnet et préférences. Sur petit écran, faire défiler la bibliothèque horizontalement et ouvrir ⋯ pour les actions du fichier. Contrôler le focus et la largeur du formulaire à 320, 390 et 1440 px avec `tests/form.mjs`.

## Connexion

Dans le formulaire direct, indiquer l’origine HTTPS du bucket en hébergement virtuel, par exemple `https://bucket.s3.eu-west-4.idrivee2.com`. Indiquer la région si elle n’est pas reconnue. Limiter les droits à ListBucket, GetObject et PutObject sur le préfixe concerné. Autoriser l’origine exacte de l’application dans CORS avec GET et PUT et les en-têtes Authorization, If-None-Match, x-amz-date et x-amz-content-sha256. Le service doit respecter les créations conditionnelles. Avant création, deux écritures sur une sonde aléatoire doivent donner un succès puis HTTP 412. La sonde reste dans le compte.

Choisir explicitement la création. Conserver séparément la clé de récupération et les accès S3. La récupération remplace le mot de passe pour ouvrir le compte, mais il faut toujours les clés S3. Le client ne consulte aucun registre de connexion. Les anciennes fiches distantes ne sont ni utilisées ni supprimées.

`app.js` expose `login(config,password,{create,recover})`. La configuration contient url, region, username, accessKey et secretKey. Le callback enregistré par `setLoginHook(fn)` reçoit uniquement url, region et username après ouverture directe interactive réussie, hors récupération. Le sélecteur conserve les comptes ouverts en mémoire. Tout verrouiller ferme simultanément les comptes ouverts. Le verrouillage annule les requêtes du compte actif et ferme les aperçus. Quitter la page verrouille tous les comptes. Les exports en clair restent sur l’appareil.

## Kit de connexion privé

1. Dans **Gestionnaire · Préparer un kit**, indiquer le bucket, son origine HTTPS et le nom du titulaire. Télécharger la politique IAM hors ligne et l’appliquer chez le fournisseur à une identité neuve sans autre droit. Vérifier les droits effectifs, y compris les groupes et la politique du bucket. Ne jamais saisir de clé de gestionnaire.
2. Saisir les clés dédiées et une phrase aléatoire de transport. Transmettre le fichier `.guuuaccount` et la phrase par deux canaux différents. Cette réservation est logique. Elle ne bloque pas une activation par un autre détenteur des droits S3.
3. Le titulaire confirme l’origine et l’identifiant obtenus indépendamment avant toute requête. Cocher **Première activation**, choisir seul un mot de passe privé différent de la phrase de transport (12 caractères utiles minimum pour chacun). Conserver la récupération hors ligne. Si le compte existe ou si un journal subsiste, l’activation est refusée. La création conditionnelle de `account.key` tranche les activations concurrentes.
4. Pour rouvrir, utiliser les mêmes coordonnées, fichier et phrase avec le mot de passe privé sans cocher l’activation. Conserver un moyen indépendant d’obtenir les accès S3 directs pour la récupération. En cas de fuite ou de perte du kit, révoquer les clés chez le fournisseur et utiliser de nouveaux accès directs. La génération du kit est réservée aux comptes neufs.

`account-codec.js` protège les coordonnées et les deux clés S3 par Argon2id et AES-GCM (GUUUACC1, 16 Kio maximum). Le kit ne contient ni clé de chiffrement du coffre ni récupération. Le gestionnaire conserve la capacité d’agir sur le stockage. Un détenteur de l’enveloppe peut tester des mots de passe hors ligne. Utiliser des secrets longs et uniques et un client de confiance.

`account-kit.js` et `account-policy.js` contrôlent les listes vides de l’enveloppe et du journal, exigent un LIST extérieur aléatoire refusé par HTTP 403 avec XML AccessDenied et testent la création conditionnelle sur un témoin aléatoire de 32 octets dans `probe/`. Le témoin reste en place. Un refus illisible à cause de CORS bloque la génération. Ces contrôles ne prouvent ni l’absence de droits hérités ni le refus de GET, PUT ou DELETE hors préfixe. Cette politique limitée ne permet pas de créer une boîte au nom d’un autre compte.

## Mes adresses S3

`device.js` conserve au maximum 32 raccourcis contenant l’origine du bucket, la région et l’identifiant. Sur le Web et dans le client Android, le stockage local est facultatif. En boucle locale sur Linux et Windows, les ports changent et peuvent être réutilisés par d’autres programmes. Les raccourcis restent donc en mémoire pour la session. Choisir **Exporter les adresses** puis **Charger un fichier** pour les reprendre. Le JSON est en clair, sans mot de passe ni clé. Vérifier les domaines avant toute connexion. **Oublier** retire le raccourci de cet appareil sans supprimer de fiche chiffrée.

## Inviter à un espace dédié

1. Créer un compte réservé aux éléments à partager. La clé de lecture couvre **tout le compte**, y compris les ajouts futurs, l’historique et le carnet chiffré, même si certaines vues sont masquées. Ne pas y ranger de données privées.
2. Dans **Inviter à ce compte**, choisir le rôle, préciser le nom réel du bucket et confirmer son mot de passe propriétaire. Choisir une phrase d’invitation forte, unique, de 12 caractères minimum. Pour chaque droit de dépôt, conserver séparément l’identifiant aléatoire et le mot de passe privé de la nouvelle boîte avant de changer de compte. Ils servent au propriétaire pour rouvrir cette boîte avec ses propres clés S3.
3. Télécharger la politique IAM et le fichier `.guuuinvite`. Le gestionnaire du bucket doit appliquer et vérifier les droits effectifs sur une **nouvelle identité sans autres droits**. Le JSON généré par `iam.js` ne modifie aucun droit. Vérifier la prise en charge des créations conditionnelles par le fournisseur. Refuser toute clé trop permissive. Ne jamais communiquer les clés du propriétaire.
4. Communiquer l’invitation, la phrase et les accès dédiés par des voies sûres et séparées. Faire confirmer l’origine HTTPS du bucket indépendamment. Depuis **Ouvrir une invitation**, le membre saisit cette origine et ses propres clés dédiées. Le client refuse une origine différente de celle du fichier.

| Rôle | Espace de lecture | Boîte distincte |
| --- | --- | --- |
| Lecteur | Lecture et téléchargement, sans enregistrement de préférences, de position ou de métadonnées | Aucune |
| Déposant | Aucune clé de cet espace | Consultation des noms, création de dossiers et envoi de fichiers |
| Contributeur | Mêmes droits que le lecteur | Même boîte dédiée que pour un déposant, dans une seconde session |

Le propriétaire ouvre sa boîte et le compte destinataire, sélectionne ce dernier puis choisit **Approuver** sur un fichier. `sharing.js` copie le contenu authentifié par blocs et le rechiffre à la racine du compte choisi. Le dépôt reste intact. Considérer tout dépôt comme non fiable. Vérifier le fichier et son coût avant approbation.

`invitation.js` protège le format GUUUINV1 avec Argon2id et AES-GCM. Chaque enveloppe invitée a un contexte distinct de celui du compte. L’invitation ne contient ni clé S3 ni mot de passe propriétaire. Le client contrôle l’empreinte de l’enveloppe du stockage. La boîte possède sa propre clé. La politique de dépôt autorise techniquement la lecture des objets de cette boîte, même si l’interface de dépôt ne propose pas leur téléchargement.

Révoquer la clé S3 chez le fournisseur pour couper l’accès réseau. Le client ne peut pas prouver les droits effectifs, empêcher le transfert d’une invitation ou effacer une copie déjà obtenue. Les clés de chiffrement étant symétriques, une permission S3 d’écriture trop large compromet la séparation des rôles. Pour changer la clé de lecture, transférer le contenu dans un nouveau compte et émettre de nouvelles invitations.

## Carnet synchronisé

Ouvrir les deux comptes sur le même appareil. Revenir au compte qui doit conserver la fiche, choisir l’autre compte dans le carnet, donner un libellé et confirmer. Ce choix n’active pas la mémorisation locale. Une fiche contient uniquement le libellé, l’origine HTTPS du bucket, la région et l’identifiant. Ne pas employer de secret comme libellé. L’origine et l’identifiant déterminent la cible de la fiche.

Sur un autre appareil, ouvrir le compte contenant le carnet puis sélectionner la fiche. Vérifier l’adresse et l’identifiant avant de saisir le mot de passe. Le formulaire direct demande aussi les clés S3. Aucun envoi ni changement de site n’est déclenché par le préremplissage. En mode kit, sélectionner aussi le fichier et saisir sa phrase de transport.

Pour modifier une fiche, la retirer puis la recréer. Le retrait est synchronisé par un nouvel événement chiffré. Il conserve l’historique immuable, le compte cible, les accès locaux et les sessions ouvertes. Les écritures concurrentes sur une même cible suivent l’ordre logique du journal. Un appareil hors ligne doit actualiser avant de constater le retrait.

## Vérification du coffre et repère de confiance

- **Contrôler le compte** relit l’enveloppe et le journal complet, même les événements en cache. Chaque bloc de fichier référencé et chaque miniature déclarée sont déchiffrés et authentifiés. La vérification ignore les objets orphelins. Les trois opérations exigent un accord explicite, car le fournisseur peut facturer les lectures et le trafic. Verrouiller le compte interrompt le contrôle.
- **Créer un repère** effectue le même contrôle avant de télécharger un fichier `.guuutrust`. Conserver la version fiable la plus récente hors du bucket. Le repère ne contient pas les fichiers et ne permet pas de les restaurer.
- **Comparer au repère** après reconnexion avec le même compte accepte les événements supplémentaires. Un identifiant disparu ou un événement chiffré modifié invalide le contrôle. Une interruption, un objet référencé manquant ou une liste de clés modifiée en cours de lecture empêchent la validation. En cas d’échec, conserver le dernier repère fiable. Si une écriture concurrente a eu lieu, réessayer après stabilisation.

`trust.js` utilise le format GUUUTR01, lié à l’identifiant du compte et authentifié par AES-GCM avec sa clé. Il protège au plus 100 000 couples identifiant et SHA-256 de l’événement chiffré. Le contrôle final relit l’enveloppe et la liste du journal. Les lectures S3 ne sont pas atomiques. Une modification sous la même clé après son contrôle peut échapper à cette passe. Un repère ancien ne couvre pas les événements ultérieurs, et sans repère un ancien état complet peut paraître valide après redémarrage. Comparer au repère précédent avant de le renouveler.

## Sauvegarde complète V2

Dans **Sauvegarde complète · V2**, choisir Exporter, puis le dossier local ou un stockage S3 compatible. Utiliser un emplacement indépendant, idéalement avec d’autres accès. Le même bucket reste exposé à la perte de la source. Conserver séparément le nom exact, le mot de passe de sauvegarde robuste et distinct de celui du compte et les moyens d’accès au stockage. Le nom est sensible à la casse. Ne pas y placer de secret.

- L’export fige le contenu logique du compte actif. Pour reprendre après interruption, conserver ce contenu inchangé et redonner le même emplacement, nom et mot de passe. Les blocs déjà présents sont authentifiés et comparés. Si le contenu a changé, utiliser un nouveau nom. La vérification finale relit tous les fichiers avant publication du marqueur de fin. Ces lectures peuvent être facturées.
- Vérifier relit l’archive entière. Restaurer exige un compte neuf et contrôle l’archive avant toute écriture dans la cible. Une seconde lecture déchiffre chaque bloc avant rechiffrement. En cas d’interruption, relancer avec la même archive et le même compte. La réservation chiffrée `restore.claim` lie la reprise au nom et au manifeste. Les événements et blocs déjà publiés doivent correspondre. Ne faire aucune autre modification pendant la restauration. Les écritures ne sont pas transactionnelles entre appareils.
- La V2 conserve les dossiers, les fichiers, leurs métadonnées, les listes, l’historique, les préférences et le carnet synchronisé, hors fiche de la cible elle-même. Elle exclut les miniatures dérivées, les profils locaux, les moyens de connexion et les clés du compte. Elle ne transfère pas les anciens événements ni le repère de confiance. Créer un nouveau repère après contrôle de la cible.
- `vault-backup.js` orchestre les opérations. `vault-manifest.js` contrôle les références et les limites. `vault-codec.js` protège l’enveloppe indépendante par Argon2id et les objets par AES-GCM. Le préfixe S3 est `guuu-portable-v1/<hash>/`, où le hash est le SHA-256 hexadécimal de GUUU-backup-v2, un LF puis le nom NFC sans blancs périphériques. Les identifiants de fichiers et tailles de blocs restent visibles. Le manifeste en mémoire est limité à 128 Mio de JSON et écrit par pages de 1 Mio. Les fichiers sont traités par blocs de 4 Mio, jusqu’à 2 Tio par fichier. Un journal de restauration accepte 100 000 événements, y compris les attributs, profils et associations de listes.

## Sauvegarde indépendante en fichier unique V1

1. Dans **Ancien format · fichier unique**, choisir une phrase de sauvegarde robuste et unique, différente du mot de passe du compte, puis exporter le fichier `.guuu`. Le ranger sur un support indépendant. Conserver la phrase séparément et garder une copie du client compatible. Sans cette phrase, l’archive est irrécupérable.
2. Sur l’accueil, ouvrir **Vérifier une sauvegarde hors ligne**. La page doit être déjà chargée ou fournie par le client local. La vérification complète du fichier et de sa phrase fonctionne alors sans réseau et sans ouvrir de compte.
3. Créer un compte de destination neuf sur un stockage compatible. Conserver sa clé de récupération. Ne rien écrire sur ce compte, même depuis un autre appareil. Dans **Ancien format · fichier unique**, choisir le fichier puis **Vérifier et restaurer**. Le client authentifie toute l’archive, contrôle le plan et vérifie que le journal est vide avant son premier envoi. Il rechiffre les fichiers avec de nouvelles clés.
4. Actualiser, rouvrir les fichiers puis contrôler leurs empreintes avant d’abandonner l’ancien stockage. Une réservation chiffrée conditionnelle `restore.claim` empêche une seconde restauration. Les opérations suivantes sont progressives et ne constituent pas une transaction. Une interruption après réservation laisse le compte réservé et éventuellement des données partielles. Garder l’archive et recommencer sur un autre compte neuf.

`backup.js` exporte les dossiers, fichiers, dates, favoris, étiquettes, mesures média, préférences, listes, historique et positions. Les miniatures sont régénérées si possible. Les accès S3, profils, mots de passe et clés du compte restent exclus. Maximum 5 000 éléments, 256 Mio de contenu et 8 Mio de manifeste. Le plan de restauration doit tenir dans les 100 000 événements du journal. Les objets File déchiffrés sont gérés par le navigateur pendant le contrôle. Prévoir assez de mémoire et utiliser un appareil de confiance.

`archive.js` encode GUUUARC1 avec une enveloppe GUK2 dédiée (Argon2id et AES-256-GCM), la taille du manifeste chiffré sur 32 bits petit-boutistes, puis le manifeste et les blocs de 4 Mio. Le manifeste authentifie l’en-tête. Les blocs authentifient l’empreinte du manifeste chiffré et leurs indices de fichier et de bloc. Le décodeur refuse les tailles incohérentes et les octets supplémentaires.

## Stockage et limites

- `s3.js` signe les appels SigV4 directs. Sous `guuu-portable-v1/<hash>/`, le hash est le SHA-256 hexadécimal de l’origine HTTPS, un LF, puis l’identifiant UTF-8 normalisé NFC sans blancs périphériques, sensible à la casse. Un observateur peut deviner un identifiant. Les tailles, nombres et dates des objets restent visibles.
- `crypto.js` protège la clé aléatoire du compte dans `account.key` avec AES-256-GCM. Le mot de passe utilise Argon2id avec 64 Mio, 3 passes et une voie. La clé de récupération aléatoire de 256 bits utilise une enveloppe distincte. Un code compromis sur l’origine de l’application peut accéder aux secrets ouverts.
- `engine.js` chiffre chaque fichier avec une clé indépendante par blocs de 4 Mio dans `data/`. L’authentification lie chaque bloc à sa position et au compte. Le journal chiffré `journal/` publie la clé et les métadonnées après le dernier bloc. Un arrêt peut laisser des blocs orphelins. Aucune suppression automatique. Le compte actif visible relit la liste du journal toutes les 30 secondes et au retour réseau ou à la reprise de visibilité, hors opération, dialogue ou préférences ouvertes. Seuls les événements inconnus sont téléchargés. Actualiser permet de forcer la lecture. Les homonymes coexistent. Favoris, historique, reprise, préférences par clé, appartenance à une liste par couple nom et fichier et étiquettes convergent par horloge logique puis identifiant. La session refuse la disparition d’événements déjà lus, et la comparaison manuelle au repère prolonge ce contrôle après reconnexion.
- Glisser ensemble fichiers et dossiers sur la zone des fichiers, ou ouvrir Nouveau pour utiliser les sélecteurs séparés. Le dépôt parcourt aussi les dossiers vides si le navigateur expose leur arborescence. Maximum 10 000 entrées par dépôt. Import jusqu’à 10 000 fichiers par sélection, 2 Tio par fichier et profondeur 64. Les sélecteurs de dossiers ne fournissent pas toujours les dossiers vides. Créer ces dossiers manuellement. Le journal est limité à 100 000 événements en lecture comme en écriture. Les fichiers sont affichés par pages de 150 lignes. Le premier chargement relit chaque événement.
- Les JPEG, PNG, GIF et WebP éligibles à l’import (16 Mio et 16 mégapixels maximum, côté inférieur ou égal à 8192 pixels) peuvent produire une miniature JPEG de 256 pixels maximum, chiffrée sous `thumb/`. Chargement à proximité de la zone visible.
- `viewer.js` déchiffre en mémoire avant aperçu dans la limite de 256 Mio, ou 2 Mio pour le texte. Au-delà de 256 Mio, les navigateurs compatibles MediaSource peuvent lire progressivement MP3, AAC ou WebM VP8/VP9 avec Opus ou Vorbis par blocs authentifiés. La lecture est alors séquentielle sans reprise automatique. Les exports plus grands exigent showSaveFilePicker. Pour les fichiers plus petits, le lien de téléchargement Blob peut être capturé par le client Android.
- Les sélecteurs de langues s’appliquent aux pistes exposées par le navigateur. Utiliser un code comme fr, laisser vide pour le choix automatique ou saisir off pour désactiver les sous-titres. Le rendu PDF isolé et les codecs dépendent du navigateur. Diffuser utilise Remote Playback sur demande si disponible. Certains appareils refusent les médias Blob.
- Ajouter des fichiers à une liste nommée via « + Liste ». Retirer son dernier membre masque la liste. La lecture enchaîne les médias visibles du même type. Historique affiche la dernière position enregistrée à la pause ou fermeture de chaque média, selon l’heure de l’appareil.

## Médias et recherche

Pour `langues.webm`, placer `langues.fr.srt` et `langues.en.vtt` dans le même dossier. Un fichier sans langue comme `langues.vtt` est également reconnu. Le lecteur propose les pistes par leur nom. Il applique la langue préférée, puis laisse la main au sélecteur. Les pistes voisines sont lues en UTF-8 et converties en texte sans balises actives. Les directives VTT et réglages de position ne sont pas pris en charge. Maximum 12 pistes, 2 Mio et 10 000 répliques par fichier, 8 Mio et 20 000 répliques en tout.

`metadata.js` examine les premiers octets des fichiers locaux typés, puis demande la durée et les dimensions au navigateur avec un délai de 2,5 secondes. Les médias plus anciens ou migrés peuvent compléter leur fiche pendant la lecture. Le journal conserve ces trois valeurs si la durée est positive et ne dépasse pas sept jours, avec au plus 16 384 pixels par côté. Le débit affiché est une estimation globale d’après la taille et la durée. La classe de résolution dépend du petit côté.

Étiquettes permet d’associer jusqu’à 32 valeurs de 64 caractères chacune, séparées par une virgule. Un fichier doit porter toutes les étiquettes sélectionnées pour apparaître. Réinitialiser les étiquettes conserve la recherche et le type choisi.

Si la création est interrompue après envoi, tenter d’abord Se connecter avec le même mot de passe. En cas de création simultanée, seule l’enveloppe acceptée par le stockage permet d’ouvrir le compte. La clé de récupération ne peut pas être réaffichée si la confirmation initiale a été interrompue.

## Intégration

À chaque activation, l’événement document `portable-active` fournit la session en mémoire dans detail. Seul un module de confiance peut employer cette capacité. Le bouton `#migrate` est masqué par défaut. `session.mkdir(parent,name)` renvoie un identifiant. `session.upload(parent,files,onProgress)` accepte des fichiers avec name, type, size et slice(start,end).arrayBuffer(). La racine vaut une chaîne vide. Vérifier session.locked et conserver la session initiale pendant chaque opération. Les anciennes données restent lisibles. Mettre à jour les clients avant d’utiliser les nouveaux événements du journal.

Voir [les contrôles hors fournisseur](tests/README.md).

## Copie Linux

`migrate.js` ne s’active que via le lien de copie sur la boucle locale. Il lit l’ancien index, crée un dossier daté et copie les fichiers par blocs de 4 Mio. Le serveur historique authentifie la source et le client rechiffre chaque bloc avec la nouvelle clé. Les métadonnées historiques sont conservées dans un fichier JSON chiffré du nouveau dossier. Les autorisations de partage et l’identité de l’ancien coffre ne sont pas transférées. Un nouvel essai peut créer des doublons.

Le fichier argon2.js reprend la distribution UMD argon2 de hash-wasm 4.13.0 avec licence MIT jointe. Pour le renouveler, contrôler la provenance et la licence du paquet, vérifier la compatibilité des paramètres et relancer les tests de déchiffrement avant de republier les clients.

En cas de coupure, HTTP 408, 429 ou 500/502/503/504, le transport retente trois fois avec attente aléatoire et signature renouvelée. Au-delà de 15 s demandées par Retry-After, la main revient immédiatement à l’utilisateur. Après une réponse perdue, un conflit 412 exige une relecture identique octet par octet. Le verrouillage annule les attentes.

Le module local-backup.js écrit sous GUUU-<empreinte du nom> dans le dossier choisi. Sélectionner à nouveau son dossier parent pour vérifier ou reprendre. Les chemins de blocs sont répartis par groupes de 512. La version Android utilise le port de la page intégrée et le sélecteur système. Le navigateur doit proposer showDirectoryPicker, sinon utiliser la destination S3. Ne pas déplacer les composants individuellement. Un téraoctet décimal requiert au moins 238 419 blocs de 4 Mio, plus les métadonnées et les arrondis par fichier. Prévoir de la marge.

## Lecteur intégré

`viewer.js` ouvre un dialogue sombre stylé par `viewer.css`. J et L reculent ou avancent de dix secondes. K alterne lecture et pause. Les commandes natives conservent le volume, la progression et les pistes disponibles. Le plein écran vidéo dépend du navigateur. La file audio affiche jusqu’à douze titres autour du morceau actif dans l’ordre de la sélection.

Les flèches gauche et droite parcourent les images ou les documents. Les touches +, − et 0 agrandissent, réduisent ou ajustent l’aperçu. Le texte est rendu sans HTML et le PDF reste dans un cadre isolé. Tester à 320 px puis sur ordinateur avec des fichiers locaux, vérifier le changement de piste, la reprise, le zoom et la fermeture au verrouillage.

**Réduire le lecteur** garde le même flux pendant la navigation dans les dossiers. **Restaurer le lecteur** retrouve la file et les commandes de diffusion du navigateur. La piste suivante conserve le mode réduit. **Fermer**, le changement de compte et le verrouillage arrêtent la lecture. Les contrôles système Web utilisent Media Session si disponible, avec le titre générique GUUU.

Dans la WebView embarquée, les commandes système passent par Android. `background.js` accepte le port natif `guuu-background` uniquement sur la page intégrée. Seuls l’état de lecture et un booléen de transfert sont transmis. Un signal toutes les 30 secondes est complété par les événements de progression et de visibilité. Entre deux pistes d’une même session, le service reste en pause pendant le chargement, au maximum 30 secondes si la piste échoue. L’arrêt système annule aussi les transferts ouverts, tandis qu’une expiration du service de transfert laisse la lecture intacte. Une suspension de la WebView ou la fermeture du processus peut interrompre ces activités.

Vérifier la réduction, le changement de dossier, le passage à la piste suivante et la restauration à 320 et 1440 px. Sur Android, contrôler la notification pendant la mise en arrière-plan, les commandes système puis l’arrêt au verrouillage.

## File de transferts

**Nouveau** et le glisser-déposer ajoutent les imports à une file par compte. **Sélectionner** permet de cocher des fichiers et des dossiers. **Tous les résultats** inclut toutes les pages du filtre courant. **Télécharger** écrit la sélection déchiffrée dans un dossier choisi via `showDirectoryPicker` ou un pont `window.guuuDirectoryPicker({mode:'readwrite'})` compatible. Sans ce sélecteur, utiliser le téléchargement individuel du navigateur. Depuis la liste, un seul téléchargement individuel peut être actif. Il continue pendant les aperçus et s’arrête au changement ou au verrouillage du compte. Les téléchargements lancés dans le lecteur restent liés à ce lecteur. Les transferts groupés utilisent `export-files.js`, les imports `session.upload` et les dépôts imbriqués `uploadDrop`. Le moteur traite les octets par blocs, avec une limite de 2 Tio par fichier, 10 000 fichiers par sélection et 10 000 entrées par dépôt.

Dans **Transferts**, la pause prend effet entre deux blocs. La navigation et la lecture restent disponibles. Pendant les imports et les exports groupés, les erreurs réseau temporaires déclenchent des relances automatiques pendant 30 minutes au maximum. La ligne du lot indique le délai avant la prochaine tentative puis le rétablissement de la connexion. Changer de compte laisse sa file active. Verrouiller le compte ou quitter la page annule sa file, sans supprimer les fichiers déjà enregistrés.

**Import propriétaire.** Resélectionner les fichiers inchangés dans le même ordre, dans le même dossier du compte et depuis la même origine du même navigateur. Un dépôt forme un seul lot à chemins relatifs. Les dossiers réellement vides sont créés séparément. Si le stockage local est indisponible, garder la session ouverte. Les dépôts invités ne reprennent pas après rechargement. La reprise vérifie les empreintes SHA-256 chaînées de la source, inventorie les blocs distants avec LIST et relit avec GET le dernier bloc de chaque fichier et les blocs en conflit. Une corruption distante de même longueur sur un bloc antérieur peut rester invisible jusqu’à sa lecture ou à un audit complet.

**Export.** Réserver un dossier local au transfert. Après interruption, resélectionner le même lot et la même destination depuis le même compte. Sur le Web, conserver les marqueurs chiffrés voisins `.guuu-*.resume` sans les déplacer ni les supprimer manuellement. GUUU les retire après réussite du lot. Une coupure brutale peut faire perdre la progression du fichier en cours. Vérifier les collisions avant de réessayer.

**Export Android.** Le sélecteur système fournit à `android-files.js` un jeton temporaire sur le port dédié `guuu-files`, uniquement dans la page principale intégrée. Seuls les chemins du lot sont demandés. Le client ne liste pas le dossier. Les marqueurs chiffrés restent dans le stockage privé de l’application. Conserver ses données et sélectionner à nouveau le même dossier avec le même compte. La reprise relit le préfixe local pour le vérifier et ajoute les blocs suivants sans recopier ce préfixe. Les fragments du pont sont limités à 128 Kio et la publication à 64 Mio par transaction. Prévoir cet espace temporaire en plus des données exportées. Toute divergence entraîne un refus de reprise. Le sélecteur d’import et le port de sauvegarde sont indépendants.

Valider à 320 px et sur ordinateur avec des fichiers fictifs. Lancer deux lots, suspendre, naviguer dans un dossier, reprendre puis annuler. Vérifier l’isolation des comptes et la disparition des transferts au verrouillage.
