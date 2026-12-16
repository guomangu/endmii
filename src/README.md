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

## Simulation S3

Dans `ranged.rs`, `Remote` déplace son curseur sans requête. Chaque lecture non vide avant la fin demande au plus une page à `moto.rs`. Le transport appelle `validate` pour contrôler le statut 206 et les valeurs exactes de `Content-Range` et `Content-Length` avant de lire le corps. Le contrôle SHA-256 reste dans `pages.rs`. Exécuter `cargo test --locked ranged::tests` pour tester les limites et les réponses non conformes sans serveur.

## Identité et invitations

- `identity.rs` génère une identité age PQ et une clé de signature Ed25519 par appareil. La sauvegarde chiffrée exige une clé de récupération distincte pour la restauration.
- `vault.rs` accède au coffre Linux par `/usr/bin/secret-tool`. Les secrets transitent par les flux du processus. Un coffre indisponible provoque un échec sans repli sur un fichier en clair.
- `invitation.rs` signe une invitation publique au format COSE_Sign1 avec Ed25519. La signature lie les empreintes des appareils (clés age PQ et Ed25519), l’origine HTTPS, l’espace, le rôle et la révision. Vérifier les clés du propriétaire et les paramètres attendus par un canal indépendant. L’invitation ne fournit aucun droit physique S3.

Depuis la racine, `bash tests/isolated.sh` lance le test de restauration et la commande `identity-demo` de `main.rs` dans une session D-Bus avec trousseau jetable. Cette démonstration ne valide ni le déverrouillage après redémarrage du poste ni les permissions d’un fournisseur.
