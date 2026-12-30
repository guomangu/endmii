# Journal PostgreSQL

Lancer depuis la racine du projet `bash collaboration/check.sh`, la recette isolée décrite dans le [guide de la crate](../README.md). Le test `journal` attend un schéma neuf avec sa migration déjà appliquée. Le test `restart` est explicitement lancé par la recette après arrêt puis redémarrage du même cluster. Les connexions utilisent exclusivement le socket Unix privé sous `/tmp/guuu-pg-*`. Aucun test ne vide une base.

Les deux organisations fictives partagent tous les identifiants locaux. Trois auteurs utilisent des connexions indépendantes. Une course de révision doit avoir un seul gagnant. Une publication concurrente au retrait doit soit précéder celui-ci, soit être refusée. Après redémarrage, la recette vérifie la continuité, les permissions, la dernière charge et la déduplication avec une ancienne révision attendue.

Les cas de concurrence utilisent des octets synthétiques. Le [test de compatibilité](wire/README.md) signe séparément un message avec une paire Ed25519 jetable, puis vérifie la signature après redémarrage. Aucun fournisseur d’identité n’est simulé.

Les canaux `text` et `comment` ont chacun une séquence continue. Un même appareil peut réutiliser un identifiant d’opération sur un autre canal ou à une autre époque. Quatre charges de 675 000 octets vérifient que la lecture renvoie trois éléments puis le quatrième sans trou au curseur suivant.

[http.mjs](http.mjs) lance deux fois le binaire Axum de test sur une boucle locale éphémère. Les clients portables partagent deux clés de test distinctes pour le texte et les commentaires. Le scénario contrôle les signatures, le rejeu divergent, la portée de session, les refus de rôle et d’origine, la relecture après redémarrage et l’absence de témoins privés dans les traces. Les sessions fictives sont provisionnées dans le cluster temporaire par la recette, sans serveur d’identité. Le retrait et l’expiration sont injectés directement en base.

Le scénario de contention bloque une lecture autorisée sur la ligne de l’espace `wire`. Il observe le blocage avec `pg_blocking_pids`, puis attend que `clock_timestamp()` atteigne l’expiration de la session avant de libérer le verrou. La lecture doit alors être refusée sans livrer le message. Le test échoue si ce parcours dépasse dix secondes.
