# GUUU portable

Servir les fichiers HTML, CSS et JS de ce dossier sous HTTPS à `/portable/`. Exclure les tests du déploiement. Le client nécessite WebCrypto, WebAssembly (Argon2id local, licence dans `LICENSE.hash-wasm`) et l’accès HTTPS aux buckets. Autoriser les URL Blob pour les médias, images et cadres. Chaque compte portable utilise son propre format, indépendant du coffre Tauri.

## Connexion

Dans le formulaire direct, indiquer l’origine HTTPS du bucket en hébergement virtuel, par exemple `https://bucket.s3.eu-west-4.idrivee2.com`. Indiquer la région si elle n’est pas reconnue. Limiter les droits à ListBucket, GetObject et PutObject sur le préfixe concerné. Autoriser l’origine exacte de l’application dans CORS avec GET et PUT et les en-têtes Authorization, If-None-Match, x-amz-date et x-amz-content-sha256. Le service doit respecter les créations conditionnelles. Avant création, deux écritures sur une sonde aléatoire doivent donner un succès puis HTTP 412. La sonde reste dans le compte.

Choisir explicitement la création. Conserver séparément la clé de récupération et les accès S3. La récupération remplace le mot de passe pour ouvrir le compte, mais il faut toujours les clés S3. L’option de connexion simplifiée confie à guuu.fr une fiche chiffrée des accès S3 via `accounts.js`. Son retrait laisse le compte S3 intact.

`app.js` expose `login(config,password,{create,recover})`. La configuration contient url, region, username, accessKey et secretKey. Le callback enregistré par `setLoginHook(fn)` reçoit config et password après ouverture directe interactive réussie, hors récupération. Le sélecteur conserve les comptes ouverts en mémoire. Le verrouillage annule les requêtes du compte actif et ferme les aperçus. Quitter la page verrouille tous les comptes. Les exports en clair restent sur l’appareil.

## Stockage et limites

- `s3.js` signe les appels SigV4 directs. Sous `guuu-portable-v1/<hash>/`, le hash est le SHA-256 hexadécimal de l’origine HTTPS, un LF, puis l’identifiant UTF-8 normalisé NFC sans blancs périphériques, sensible à la casse. Un observateur peut deviner un identifiant. Les tailles, nombres et dates des objets restent visibles.
- `crypto.js` protège la clé aléatoire du compte dans `account.key` avec AES-256-GCM. Le mot de passe utilise Argon2id avec 64 Mio, 3 passes et une voie. La clé de récupération aléatoire de 256 bits utilise une enveloppe distincte. Un code compromis sur l’origine de l’application peut accéder aux secrets ouverts.
- `engine.js` chiffre chaque fichier avec une clé indépendante par blocs de 4 Mio dans `data/`. L’authentification lie chaque bloc à sa position et au compte. Le journal chiffré `journal/` publie la clé et les métadonnées après le dernier bloc. Un arrêt peut laisser des blocs orphelins. Aucune suppression automatique. Actualiser pour intégrer les ajouts concurrents. Les homonymes coexistent. Favoris, reprise et étiquettes convergent par horloge logique puis identifiant. La session refuse la disparition d’événements déjà lus, sans protection durable contre le recul après reconnexion.
- Import jusqu’à 10 000 fichiers par sélection, 50 Gio par fichier et profondeur 64. Les sélecteurs de dossiers ne fournissent pas toujours les dossiers vides. Créer ces dossiers manuellement. Écriture jusqu’à 20 000 événements connus et lecture jusqu’à 100 000 pour absorber des ajouts concurrents. Le premier chargement relit chaque événement.
- `viewer.js` déchiffre en mémoire avant aperçu, avec une limite de 256 Mio et 2 Mio pour le texte. Les codecs et le rendu PDF isolé dépendent du navigateur. Les médias visibles du même type forment la liste de lecture. Au-delà de 256 Mio, le téléchargement par blocs requiert showSaveFilePicker. Aucune miniature n’est téléchargée en arrière-plan.

Voir [les contrôles hors fournisseur](tests/README.md).
