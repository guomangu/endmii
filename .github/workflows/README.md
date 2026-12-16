# Validation Linux

`ci.yml` lance les [contrôles automatisés](../../tests/README.md#validation-linux) sur Ubuntu 24.04 à chaque push ou pull request. Le jeton est limité à la lecture du contenu et ses identifiants ne sont pas conservés dans le checkout. Les actions sont fixées à des commits.

Les versions de Node.js, de Rust et de cargo-audit sont fixées dans le workflow. Les paquets Ubuntu et les bases d’avis de sécurité évoluent. Lors d’une mise à jour, vérifier les deux Cargo.lock et les deux package-lock.json. Aucun scénario nécessitant un trousseau, une session graphique native ou un fournisseur S3 ne doit être lancé dans ce job.
