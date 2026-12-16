# GUUU portable

Servir les fichiers HTML, CSS et JS de ce dossier sous HTTPS à `/portable/`. Exclure les tests du déploiement. Le client nécessite WebCrypto, WebAssembly (Argon2id local, licence dans `LICENSE.hash-wasm`) et l’accès HTTPS aux buckets. Autoriser les URL Blob pour les médias, images et cadres. Chaque compte portable utilise son propre format, indépendant du coffre Tauri.

## Connexion

Dans le formulaire direct, indiquer l’origine HTTPS du bucket en hébergement virtuel, par exemple `https://bucket.s3.eu-west-4.idrivee2.com`. Indiquer la région si elle n’est pas reconnue. Limiter les droits à ListBucket, GetObject et PutObject sur le préfixe concerné. Autoriser l’origine exacte de l’application dans CORS avec GET et PUT et les en-têtes Authorization, If-None-Match, x-amz-date et x-amz-content-sha256. Le service doit respecter les créations conditionnelles. Avant création, deux écritures sur une sonde aléatoire doivent donner un succès puis HTTP 412. La sonde reste dans le compte.

Choisir explicitement la création. Conserver séparément la clé de récupération et les accès S3. La récupération remplace le mot de passe pour ouvrir le compte, mais il faut toujours les clés S3. L’option de connexion simplifiée confie à guuu.fr une fiche chiffrée des accès S3 via `accounts.js`. Son retrait laisse le compte S3 intact.

`app.js` expose `login(config,password,{create,recover})`. La configuration contient url, region, username, accessKey et secretKey. Le callback enregistré par `setLoginHook(fn)` reçoit config et password après ouverture directe interactive réussie, hors récupération. Le sélecteur conserve les comptes ouverts en mémoire. Tout verrouiller ferme simultanément les comptes ouverts. Le verrouillage annule les requêtes du compte actif et ferme les aperçus. Quitter la page verrouille tous les comptes. Les exports en clair restent sur l’appareil.

## Mes adresses S3

`device.js` conserve au maximum 32 raccourcis contenant l’origine du bucket, la région et l’identifiant. Sur le Web et dans le client Android, le stockage local est facultatif. En boucle locale sur Linux et Windows, les ports changent et peuvent être réutilisés par d’autres programmes. Les raccourcis restent donc en mémoire pour la session. Choisir **Exporter les adresses** puis **Charger un fichier** pour les reprendre. Le JSON est en clair, sans mot de passe ni clé. Vérifier les domaines avant toute connexion. **Oublier** retire le raccourci de cet appareil sans supprimer de fiche chiffrée.

## Carnet synchronisé

Ouvrir les deux comptes sur le même appareil. Revenir au compte qui doit conserver la fiche, choisir l’autre compte dans le carnet, donner un libellé et confirmer. Ce choix n’active ni la connexion simplifiée ni la mémorisation locale. Une fiche contient uniquement le libellé, l’origine HTTPS du bucket, la région et l’identifiant. Ne pas employer de secret comme libellé. L’origine et l’identifiant déterminent la cible de la fiche.

Sur un autre appareil, ouvrir le compte contenant le carnet puis sélectionner la fiche. Vérifier l’adresse et l’identifiant avant de saisir le mot de passe. Le formulaire direct demande aussi les clés S3. Aucun envoi ni changement de site n’est déclenché par le préremplissage. Le mode simplifié nécessite une fiche d’accès chiffrée enregistrée séparément.

Pour modifier une fiche, la retirer puis la recréer. Le retrait est synchronisé par un nouvel événement chiffré. Il conserve l’historique immuable, le compte cible, les accès locaux et les sessions ouvertes. Les écritures concurrentes sur une même cible suivent l’ordre logique du journal. Un appareil hors ligne doit actualiser avant de constater le retrait.

## Vérification du coffre et repère de confiance

- **Contrôler le compte** relit l’enveloppe et le journal complet, même les événements en cache. Chaque bloc de fichier référencé et chaque miniature déclarée sont déchiffrés et authentifiés. La vérification ignore les objets orphelins. Les trois opérations exigent un accord explicite, car le fournisseur peut facturer les lectures et le trafic. Verrouiller le compte interrompt le contrôle.
- **Créer un repère** effectue le même contrôle avant de télécharger un fichier `.guuutrust`. Conserver la version fiable la plus récente hors du bucket. Le repère ne contient pas les fichiers et ne permet pas de les restaurer.
- **Comparer au repère** après reconnexion avec le même compte accepte les événements supplémentaires. Un identifiant disparu ou un événement chiffré modifié invalide le contrôle. Une interruption, un objet référencé manquant ou une liste de clés modifiée en cours de lecture empêchent la validation. En cas d’échec, conserver le dernier repère fiable. Si une écriture concurrente a eu lieu, réessayer après stabilisation.

`trust.js` utilise le format GUUUTR01, lié à l’identifiant du compte et authentifié par AES-GCM avec sa clé. Il protège au plus 100 000 couples identifiant et SHA-256 de l’événement chiffré. Le contrôle final relit l’enveloppe et la liste du journal. Les lectures S3 ne sont pas atomiques. Une modification sous la même clé après son contrôle peut échapper à cette passe. Un repère ancien ne couvre pas les événements ultérieurs, et sans repère un ancien état complet peut paraître valide après redémarrage. Comparer au repère précédent avant de le renouveler.

## Sauvegarde indépendante

1. Dans **Sauvegarde chiffrée**, choisir une phrase de sauvegarde robuste et unique, différente du mot de passe du compte, puis exporter le fichier `.guuu`. Le ranger sur un support indépendant. Conserver la phrase séparément et garder une copie du client compatible. Sans cette phrase, l’archive est irrécupérable.
2. Sur l’accueil, ouvrir **Vérifier une sauvegarde hors ligne**. La page doit être déjà chargée ou fournie par le client local. La vérification complète du fichier et de sa phrase fonctionne alors sans réseau et sans ouvrir de compte.
3. Créer un compte de destination neuf sur un stockage compatible. Conserver sa clé de récupération. Ne rien écrire sur ce compte, même depuis un autre appareil. Dans **Sauvegarde chiffrée**, choisir le fichier puis **Vérifier et restaurer**. Le client authentifie toute l’archive, contrôle le plan et vérifie que le journal est vide avant son premier envoi. Il rechiffre les fichiers avec de nouvelles clés.
4. Actualiser, rouvrir les fichiers puis contrôler leurs empreintes avant d’abandonner l’ancien stockage. Une réservation chiffrée conditionnelle `restore.claim` empêche une seconde restauration. Les opérations suivantes sont progressives et ne constituent pas une transaction. Une interruption après réservation laisse le compte réservé et éventuellement des données partielles. Garder l’archive et recommencer sur un autre compte neuf.

`backup.js` exporte les dossiers, fichiers, dates, favoris, étiquettes, mesures média, préférences, listes, historique et positions. Les miniatures sont régénérées si possible. Les accès S3, profils, mots de passe et clés du compte restent exclus. Maximum 5 000 éléments, 256 Mio de contenu et 8 Mio de manifeste. Le plan de restauration doit tenir dans les 20 000 événements du journal. Les objets File déchiffrés sont gérés par le navigateur pendant le contrôle. Prévoir assez de mémoire et utiliser un appareil de confiance.

`archive.js` encode GUUUARC1 avec une enveloppe GUK2 dédiée (Argon2id et AES-256-GCM), la taille du manifeste chiffré sur 32 bits petit-boutistes, puis le manifeste et les blocs de 4 Mio. Le manifeste authentifie l’en-tête. Les blocs authentifient l’empreinte du manifeste chiffré et leurs indices de fichier et de bloc. Le décodeur refuse les tailles incohérentes et les octets supplémentaires.

## Stockage et limites

- `s3.js` signe les appels SigV4 directs. Sous `guuu-portable-v1/<hash>/`, le hash est le SHA-256 hexadécimal de l’origine HTTPS, un LF, puis l’identifiant UTF-8 normalisé NFC sans blancs périphériques, sensible à la casse. Un observateur peut deviner un identifiant. Les tailles, nombres et dates des objets restent visibles.
- `crypto.js` protège la clé aléatoire du compte dans `account.key` avec AES-256-GCM. Le mot de passe utilise Argon2id avec 64 Mio, 3 passes et une voie. La clé de récupération aléatoire de 256 bits utilise une enveloppe distincte. Un code compromis sur l’origine de l’application peut accéder aux secrets ouverts.
- `engine.js` chiffre chaque fichier avec une clé indépendante par blocs de 4 Mio dans `data/`. L’authentification lie chaque bloc à sa position et au compte. Le journal chiffré `journal/` publie la clé et les métadonnées après le dernier bloc. Un arrêt peut laisser des blocs orphelins. Aucune suppression automatique. Le compte actif visible relit la liste du journal toutes les 30 secondes et au retour réseau ou à la reprise de visibilité, hors opération, dialogue ou préférences ouvertes. Seuls les événements inconnus sont téléchargés. Actualiser permet de forcer la lecture. Les homonymes coexistent. Favoris, historique, reprise, préférences par clé, appartenance à une liste par couple nom et fichier et étiquettes convergent par horloge logique puis identifiant. La session refuse la disparition d’événements déjà lus, et la comparaison manuelle au repère prolonge ce contrôle après reconnexion.
- Glisser ensemble fichiers et dossiers sur la zone des fichiers, ou ouvrir Importer pour utiliser les sélecteurs séparés. Le dépôt parcourt aussi les dossiers vides si le navigateur expose leur arborescence. Maximum 10 000 entrées par dépôt. Import par sélection jusqu’à 10 000 fichiers par sélection, 50 Gio par fichier et profondeur 64. Les sélecteurs de dossiers ne fournissent pas toujours les dossiers vides. Créer ces dossiers manuellement. Écriture jusqu’à 20 000 événements connus et lecture jusqu’à 100 000 pour absorber des ajouts concurrents. Le premier chargement relit chaque événement.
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

## Connexion simplifiée et copie Linux

`accounts.js` normalise l’URL et l’identifiant. Sur demande explicite, Argon2id dérive deux valeurs indépendantes de 32 octets à partir du mot de passe et du contexte du compte. L’une permet de trouver et de supprimer la fiche, l’autre chiffre les clés du fournisseur et la région par AES-GCM. La fiche est facultative et indépendante du compte S3. Pour la retirer, renseigner les trois champs simplifiés, ouvrir **Gérer mes accès enregistrés** et choisir **Supprimer la fiche chiffrée**. La suppression ne révoque pas les clés chez le fournisseur. En cas de perte du mot de passe, il faut la clé de récupération et les accès S3 directs.

Utiliser un mot de passe long, unique et aléatoire. Le répertoire et tout détenteur du fichier account.key peuvent tenter des vérifications hors ligne. Une version modifiée du site ou une extension malveillante pourrait compromettre le secret saisi. Le client intégré évite de télécharger le code depuis guuu.fr. Le mode simplifié dépend du service et de sa disponibilité. Il ne distribue pas de jetons temporaires. Une clé S3 avec des droits étendus garde tous ses droits, même si l’interface limite les opérations à un préfixe.

`migrate.js` ne s’active que via le lien de copie sur la boucle locale. Il lit l’ancien index, crée un dossier daté et copie les fichiers par blocs de 4 Mio. Le serveur historique authentifie la source et le client rechiffre chaque bloc avec la nouvelle clé. Les métadonnées historiques sont conservées dans un fichier JSON chiffré du nouveau dossier. Les autorisations de partage et l’identité de l’ancien coffre ne sont pas transférées. Un nouvel essai peut créer des doublons.

Le fichier argon2.js reprend la distribution UMD argon2 de hash-wasm 4.13.0 avec licence MIT jointe. Pour le renouveler, contrôler la provenance et la licence du paquet, vérifier la compatibilité des paramètres et relancer les tests de déchiffrement avant de republier les clients.

En cas de coupure, HTTP 408, 429 ou 500/502/503/504, le transport retente trois fois avec attente aléatoire et signature renouvelée. Au-delà de 15 s demandées par Retry-After, la main revient immédiatement à l’utilisateur. Après une réponse perdue, un conflit 412 exige une relecture identique octet par octet. Le verrouillage annule les attentes.
