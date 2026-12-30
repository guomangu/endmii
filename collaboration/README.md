# Journal transactionnel expérimental

Cette bibliothèque Rust autonome persiste les messages opaques v1 de l’équipe. Elle ne démarre aucun service et reste séparée de la passerelle, du pilote SQLite et du ZIP RC58. Le client ne la contacte pas encore.

## Validation locale

Sur Linux, utiliser un compte non privilégié avec PostgreSQL 18 (`postgres`, `initdb`, `pg_ctl`, `psql` dans le PATH), Rust 1.100.1 avec Clippy et rustfmt, et Node.js 22.23.4. Depuis la racine du dépôt, lancer

```bash
bash collaboration/check.sh
```

Le [script](check.sh) ignore les variables PG héritées. Il crée sous `/tmp` un dossier privé 0700 et un cluster neuf, sans écoute TCP. Seul le socket Unix privé accepte les connexions locales de test sans mot de passe. La recette vérifie l’isolation et la durabilité, applique la [migration](migrations/README.md), lance les [tests concurrents](tests/README.md), force un arrêt immédiat, puis vérifie la récupération WAL et une [signature du client portable](tests/wire/README.md). Elle arrête le serveur avant de supprimer le dossier temporaire. Une interruption non interceptable du script peut nécessiter de contrôler ce dossier manuellement. Les produits Cargo sous `target/` sont exclus de Git.

## Contrat et limites

- La [bibliothèque](src/README.md) utilise tokio-postgres 0.7.19 verrouillé par Cargo.lock. Chaque requête verrouille une ligne d’espace avant de contrôler le membre et le document. Les espaces indépendants peuvent avancer en parallèle. Cette stratégie sérialise aussi les lectures d’un même espace.
- Les rôles actifs peuvent lire la génération courante, y compris les époques antérieures. Un lecteur ne publie rien. Un commentateur publie sur `comment`. Éditeur et administrateur publient également sur `text`. L’administrateur peut révoquer un autre appareil à l’échelle de l’espace. Le retrait et le changement d’époque sont atomiques.
- Le curseur attendu facultatif concerne uniquement le canal demandé. En cas de perte d’accusé, renvoyer exactement la même opération dans son contexte signé. Après contrôle des droits, la séquence précédente est restituée avant comparaison du curseur. Les divergences sont refusées. Poursuivre la pagination jusqu’à une page vide, même si la page précédente était courte. Le plafond de 2 Mio porte sur les charges binaires, avant encodage Base64 et métadonnées.
- L’identité, la vérification Ed25519 à l’entrée et la rotation réelle des clés relèvent de l’autorité de confiance à intégrer. Elle doit empêcher la publication avant remise des nouvelles clés aux seuls membres restants. Ne jamais remettre de connexion SQL aux clients. Les tests ne qualifient ni Axum, ni OIDC, ni la réplication, ni la restauration après perte du serveur. Les formats structurés restent hors de ce contrat v1.

La recette locale utilise PostgreSQL 18.3. Voir les références PostgreSQL 18 sur les [verrous de lignes](https://www.postgresql.org/docs/18/explicit-locking.html), la [durabilité des confirmations](https://www.postgresql.org/docs/18/runtime-config-wal.html) et les [sockets Unix](https://www.postgresql.org/docs/18/runtime-config-connection.html). Le [job Linux](../.github/workflows/ci.yml) compile les sources 18.3 vérifiées par SHA-256 sur un runner éphémère.
