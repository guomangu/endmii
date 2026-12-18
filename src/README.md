# Cœur Rust et CLI

Dans `lib.rs`, `fill_at` génère directement les octets demandés avec un espace auxiliaire constant. Le bloc v1 de rang n (à partir de zéro) encode n × 0x9e3779b97f4a7c15 modulo 2⁶⁴ sur huit octets en ordre big-endian. Toute plage débordante échoue avant écriture.

Ce motif prévisible permet de comparer des lectures fragmentées. Il ne représente ni une vidéo ni une source d’aléa. Exécuter `cargo test --lib` pour contrôler le vecteur de référence.

## Lecture chiffrée

`encrypt_corpus` génère le clair par tranches de 64 Kio et finalise le flux binaire age pour un destinataire X25519. Seul le clair est reproductible. Écarter toute sortie partielle en cas d’erreur.

`open_age` attend une source au début du chiffré et délègue le déchiffrement et les sauts à age. Une ouverture réussie ne valide pas les blocs encore non lus. Le module `pages.rs` contrôle les pages chiffrées en amont. Vérifier avec `cargo test --locked`.

`main.rs` lance le contrôle local des 100 plages via la CLI. `pages.rs` compare le SHA-256 de chaque page de 1 Mio (ou du dernier fragment) au manifeste avant restitution.

age 0.13 déprécie le destinataire X25519 classique, qui ne résiste pas aux attaques quantiques. Le prototype le conserve pour l’interopérabilité prévue au cahier des charges.

## Cache et mesures

Chaque curseur `Verified` conserve au plus 32 pages chiffrées validées (32 Mio de données). Quand le cache est plein, il réutilise le tampon de la page la moins récemment consultée (LRU). Le manifeste occupe en plus 32 octets d’empreinte par page du fichier, hors métadonnées et surcoût d’allocation.

`bytes_read()` et le compteur partagé `counter()` mesurent les octets lus à la source, y compris ceux d’une page rejetée. `load_counter()` compte les chargements validés. Une lecture servie depuis le cache ne modifie aucun des deux compteurs. Le calcul initial du manifeste par `Manifest::scan` est indépendant de ces mesures.

## Transport S3

`settings.rs` charge la configuration privée depuis le chemin explicite de la commande. `s3.rs` signe les requêtes avec rusty-s3 et utilise ureq avec rustls en HTTPS, avec le bucket dans le chemin (path-style). Chaque essai cible un objet synthétique sous `guuu-tests/<aléa>/payload.age`. Un PUT réussi sans ETag peut laisser un objet résiduel. Sans preuve de version, ne pas supprimer à l’aveugle.

Dans `ranged.rs`, `Remote` déplace son curseur sans requête. Chaque lecture non vide avant la fin demande au plus une page à `s3.rs`. Le transport appelle `validate` pour contrôler le statut 206 et les valeurs exactes de `Content-Range` et `Content-Length` avant de lire le corps. Le contrôle SHA-256 reste dans `pages.rs`. Exécuter `cargo test --locked ranged::tests` pour tester les limites et les réponses non conformes sans serveur.

## Dépendances cryptographiques

L’[avis RustSec du 29 novembre 2026](https://rustsec.org/advisories/RUSTSEC-2026-0620.html) décrit un défaut de multiplication scalaire sur certains points Edwards ou Ristretto dans le backend AVX-512 x86_64. La version 5.1.0 de `curve25519-dalek` apporte le correctif. Pour la version 4.1.3, ce backend exigeait une compilation nightly et un processeur compatible. La seule présence de cette version dans un verrou ne démontre donc pas une exposition effective. La multiplication X25519 sur la seule coordonnée x est hors du périmètre de cet avis.

Depuis la racine, examiner `cargo tree --locked -i curve25519-dalek`. Si plusieurs versions coexistent, interroger chacune avec le suffixe `@version`. Après mise à niveau, tester aussi les signatures et les données chiffrées créées avant le changement.

L’[avis RUSTSEC-2026-0374](https://rustsec.org/advisories/RUSTSEC-2026-0374.html) signale l’arrêt de la maintenance de `basic-toml`. La chaîne passe par les macros de traduction de `age` 0.13 et `i18n-config`. Suivre leur évolution avec `cargo tree --locked -i basic-toml` et conserver l’avertissement visible tant que cette dépendance subsiste.

## Identité et invitations

- `identity.rs` génère une identité age PQ et une clé de signature Ed25519 par appareil. La sauvegarde chiffrée exige une clé de récupération distincte pour la restauration.
- `vault.rs` accède au coffre Linux par `/usr/bin/secret-tool`. Les secrets transitent par les flux du processus. Un coffre indisponible provoque un échec sans repli sur un fichier en clair.
- `invitation.rs` signe une invitation publique au format COSE_Sign1 avec Ed25519. La signature lie les empreintes des appareils (clés age PQ et Ed25519), l’origine HTTPS, l’espace, le rôle et la révision. Vérifier les clés du propriétaire et les paramètres attendus par un canal indépendant. L’invitation ne fournit aucun droit physique S3.

Depuis la racine, `bash tests/isolated.sh` lance le test de restauration et la commande `identity-demo` de `main.rs` dans une session D-Bus avec trousseau jetable. Cette démonstration ne valide ni le déverrouillage après redémarrage du poste ni les permissions d’un fournisseur.

## Publication conditionnelle

1. Dans `guuu::publication`, appeler `prepare` avec le dernier `Snapshot` fiable, ou `None` à la création. Le corps opaque est limité à 1 Mio. Le propriétaire signe le catalogue au format COSE_Sign1 avec Ed25519 puis le chiffre avec age PQ pour lui-même et jusqu’à 64 lecteurs supplémentaires. Chaque tête signée lie la révision au catalogue chiffré et à la tête précédente.
2. Appeler `Pending::commit` sur un `guuu::store::Store`. Dans une transaction SQLite `IMMEDIATE`, le stockage compare la tête courante à l’empreinte attendue avant de la remplacer (CAS). En cas de confirmation perdue, rejouer le même `Pending`, même si une autre révision a suivi. En cas de conflit, resynchroniser et réexaminer les modifications avant de préparer une nouvelle révision.
3. Appeler `sync` avec la clé publique épinglée du propriétaire et le dernier état fiable. La vérification remonte l’historique signé jusqu’à cette ancre ou à la première révision, avec un écart maximal de 4 095 séquences. Conserver le nouveau `Snapshot` uniquement en cas de succès. Cette ancre reste en mémoire. Sans elle, une chaîne ancienne mais valide peut sembler actuelle.

Depuis la racine, `cargo test --locked --test publication` vérifie la concurrence, le rejeu et les refus. SQLite est compilé avec le projet. Sa transaction locale couvre plusieurs écritures que S3 ne regroupe pas atomiquement.

### Stockage distant

`store.rs` expose `Store::open(path)` pour SQLite. Pour un nouvel espace distant, générer `space` avec `guuu::store::random_space()?` puis ouvrir `Store::s3(config, &space)?`. Conserver cet identifiant opaque de 64 caractères hexadécimaux minuscules issus de 32 octets aléatoires. Le réutiliser pour les prochaines synchronisations. Il ne confère aucun droit d’accès.

Sous `guuu-tests/<space>/`, les clés suivent ce contrat.

| Clé | Rôle |
|---|---|
| `head` | Seul pointeur mutable, tête signée de la révision courante |
| `history/<sha256>` | Tête signée immuable |
| `catalogs/<sha256>.age` | Catalogue signé et chiffré |
| `inbox/<sha256>.age` | Proposition signée et chiffrée pour le propriétaire |

Après écriture des objets immuables, créer `head` avec `If-None-Match: *` ou le remplacer avec `If-Match` sur l’ETag lu. Le fournisseur doit appliquer ces deux préconditions. L’ETag sert au contrôle de concurrence. Pour confirmer une publication après perte de réponse, rejouer le même `Pending` et vérifier la présence de la révision dans la chaîne signée ainsi que son catalogue. Un objet isolé ne confirme aucune publication. Les conflits peuvent laisser des objets orphelins. Le stockage partagé ne supprime aucun objet.

## Partage

- `sharing.rs` crée avec `create` un catalogue plat par espace. Tous les lecteurs du catalogue voient le registre des membres et les clés de tous les fichiers de cette révision. Réserver un espace distinct aux données privées.
- Dans `proposal.rs`, `submit` signe le dépôt puis le chiffre pour le propriétaire. Chaque proposition lie au plus 64 Kio de données à un nom simple, un auteur, un destinataire, un espace, une époque et une révision de base.
- `sharing::accept` vérifie le rôle publié et la proposition, refuse les noms et dépôts déjà acceptés puis rechiffre le contenu avec une nouvelle identité age PQ. Le corps du catalogue inclut les objets chiffrés et leurs clés, avec deux plafonds de 256 entrées et 1 Mio au total. `sharing::read` lit un fichier depuis le `Snapshot`.
- `sharing::revoke` retire le membre et augmente l’époque. Les propositions de l’ancienne époque doivent être soumises à nouveau. Les anciennes clés restent valables pour les anciens objets.

Pour transmettre un dépôt, appeler `store.put_deposit(&enveloppe)?` sur les octets issus de `submit`. Communiquer l’empreinte obtenue au propriétaire, qui récupère `store.deposit(hash)?` avant `accept`. La révocation protège les publications futures. Les anciennes copies et les droits physiques S3 restent à traiter séparément.

Pour `create`, `accept` et `revoke`, publier le `Pending` dans SQLite ou S3 puis actualiser l’ancre en mémoire avec `sync` comme indiqué ci-dessus. Vérifier les parcours avec `cargo test --locked --test sharing`.

## Reçus de sauvegarde S3

Dans `s3.rs`, `backup` parcourt un fichier chiffré stable puis choisit un PUT conditionnel unique jusqu’à 16 Mio inclus ou un [envoi multipart](#envoi-multipart) au-delà, sous une clé aléatoire du préfixe de test. Conserver le reçu dans un index authentifié et borné. Il contient la destination condensée, la clé objet, l’ETag, la taille et les empreintes des pages. Il ne contient aucun identifiant de connexion. Il ne prouve pas à lui seul l’authenticité des empreintes.

`reopen` vérifie la destination et la structure avant toute requête. Chaque page lue est liée à l’ETag et contrôlée par SHA-256. Aucune suppression automatique. Un envoi dont la réponse finale est perdue peut laisser un objet orphelin. Tester sans réseau avec `cargo test --locked reject_invalid_receipts`.

`settings::Config::load_labeled` lit en une passe la configuration et son alias public facultatif `S3_LABEL`. Un seul alias par fichier, par exemple `S3_LABEL="Cinéma 2"`. Utiliser jusqu’à 40 caractères alphanumériques Unicode, espaces simples, tirets ou traits de soulignement, dont au moins une lettre ou un chiffre. Ne jamais y placer de secret. Les clés de connexion présentes littéralement dans l’alias sont refusées. L’alias sert à l’affichage. Comparer `s3::destination(&config)` et `receipt.destination()` pour identifier la destination indépendamment de l’alias et des clés de connexion. Tester avec `cargo test --locked public_label`.

## Envoi multipart

`parts.rs` et `multipart.rs` découpent le chiffré stable en 10 000 parties au maximum, envoyées séquentiellement. Une partie de 16 Mio peut regrouper plusieurs pages de vérification de 1 Mio. Les nouvelles tentatives sont bornées et réutilisent les mêmes octets chiffrés de la partie en cas de réponse 429 ou d’erreur 5xx transitoire.

Les requêtes sont signées avec `rusty-s3`, option `xml` activée. La finalisation utilise les ETag des parties et la précondition `If-None-Match: *`. Contrôler le corps XML, car une réponse HTTP 200 peut contenir une erreur. Vérifier l’ETag final par HEAD avant de retenir le reçu. Les empreintes SHA-256 des pages restent nécessaires pour vérifier le contenu.

La CLI et `backup` tentent d’abandonner leur propre multipart en erreur. Pour une reprise après fermeture, appeler `backup_resumable` avec un chiffré stable et un callback qui inscrit durablement le `Checkpoint` dans un index chiffré authentifié à la création puis après chaque partie. Conserver ce point jusqu’à l’enregistrement du reçu. Le SHA-256 de la longueur et des empreintes ordonnées lie la reprise au chiffré complet. Une nouvelle lecture valide ce lien avant tout saut. Les parties restantes sont vérifiées avant envoi.

Si tous les ETags sont enregistrés, une reprise recherche le résultat avec HEAD et contrôle toutes ses pages avant de le reconnaître. En cas d’absence, seule la finalisation conditionnelle est retentée. Un transfert expiré nécessite une vérification manuelle et une nouvelle opération distincte. Un échec avant le premier enregistrement peut laisser un transfert orphelin. Aucun objet final n’est supprimé. Vérifier sans réseau avec `cargo test --locked persisted_resume`.

## Échange manuel entre appareils

`exchange.rs` utilise une carte publique et une invitation COSE signée. Comparer les empreintes des appareils par un canal indépendant avant de rejoindre un espace historique. Une empreinte valide ne prouve aucune restriction S3. Seuls les tests unitaires compilent `Space::invite` et `sharing::add` pour produire les cas de compatibilité. Le bureau initialise les espaces privés sans membre invité. `inspect` lit l’empreinte déclarée, sans établir la confiance. Le rôle, les deux appareils, la destination opaque, l’espace et l’ancre sont liés par signature. Les codes CBOR hexadécimaux sont limités à 16 384 caractères. Aucun droit physique S3 n’est accordé par ce protocole.

Conserver `Space` dans un index local authentifié et enregistrer son nouvel état après chaque opération. Seul `View` convient à l’interface. La synchronisation contrôle le SHA-256 du head épinglé, la séquence et l’époque sur la chaîne signée. Restaurer un ancien index réduit la protection contre le rejeu. Les dépôts texte UTF-8 de 64 Kio au maximum exigent une acceptation sur la même révision. Une révocation ne retire pas les copies existantes.

Vérifier sur SQLite avec `cargo test --locked three_devices_and_persisted_anchor`.

## Pièces jointes partagées

`Space::attach` réserve aux contributeurs et au propriétaire un dépôt par fichier de 1 octet à 50 Gio. `attachment.rs` ajoute un préfixe aléatoire de 64 octets et chiffre le flux avec une nouvelle clé age dans un fichier temporaire anonyme. Prévoir l’espace disque pour le chiffré complet. Une taille différente ou une erreur en fin de lecture interdit l’envoi.

La proposition signée contient un descripteur CBOR à marqueur binaire, lié au nom, à la destination et à l’espace. L’acceptation vérifie le descripteur. Seule l’ouverture vérifie l’objet distant, le préfixe et la taille, puis les pages lues. `View.media` expose le nom et la taille. `Space::read` reste réservé au texte et `Space::open_media` fournit un lecteur dont les positions absolues incluent les 64 octets. Un dépôt rejeté ou périmé peut laisser des objets orphelins. Tester hors ligne avec `cargo test --locked encrypted_attachment`.

`media_store.rs` utilise le préfixe `guuu-tests/<espace>/media/<nonce>/`. Il envoie le contenu sous `payload.age`, puis le manifeste chiffré sous `manifest.age`. Le reçu authentifié lie la destination, les deux ETag, les tailles et le SHA-256 du manifeste chiffré. Le lecteur limite le manifeste à 4 Mio et vérifie le contexte puis les empreintes des pages de 1 Mio avant de rendre leurs octets. La reprise persistante des copies individuelles ne concerne pas ces pièces jointes. Vérifier la séparation des textes avec `cargo test --locked descriptor_roundtrip`.

## Marqueurs de dossier

`s3::backup_folder` publie un marqueur age binaire de 1 Mio maximum sous `guuu-tests/<id>/folder.age`. Conserver le même chiffré pour les nouvelles tentatives. Après création ou conflit 412, la lecture conditionnelle avec l’ETag du HEAD doit rendre les octets attendus et confirmer leur SHA-256. Le reçu de version 2 est lié à l’identifiant du dossier par `validate_folder`. Le lecteur de fichiers le refuse. Aucune suppression de marqueur. Tester avec `cargo test --locked folder_receipt_is_not_payload`.

## Connexion pendant la session

`settings::Config::from_fields` valide les six valeurs natives sans expansion ni concaténation de lignes. `Config::read_labeled` utilise le même contrôle pour un fichier ouvert par le bureau. `s3::check_bucket` effectue uniquement un HEAD signé sur HTTPS sans redirection ni proxy. Un succès ne confirme pas les droits de lecture ou d’écriture sur les objets. Test hors ligne avec `cargo test --locked reject_settings_injection`.
