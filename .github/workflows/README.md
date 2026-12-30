# Validation Linux

`ci.yml` lance les [contrôles automatisés](../../tests/README.md#validation-linux) sur Ubuntu 24.04 à chaque push ou pull request. Le jeton est limité à la lecture du contenu et ses identifiants ne sont pas conservés dans le checkout. Les actions sont fixées à des commits. Le dépôt utilise des objets Git SHA-256. Conserver une version de [checkout compatible](https://github.com/actions/checkout/blob/v6.1.0/src/git-source-provider.ts) et vérifier le format avec `git rev-parse --show-object-format`.

Le job indépendant `capture` lance le [test de masquage](../../tests/browser/capture-test.mjs) sous charge dès que son runner Ubuntu est disponible, sans attendre Rust ou PostgreSQL. La commande `node tests/browser/capture-test.mjs --stress` compare les pixels en mémoire et ne publie aucune image. Le même contrôle reste obligatoire dans [la suite Linux](../../tests/ci.sh).

Les versions de Node.js, de Rust et de cargo-audit sont fixées dans le workflow. Les paquets Ubuntu et les bases d’avis de sécurité évoluent. Lors d’une mise à jour, vérifier les Cargo.lock et les deux package-lock.json. Aucun scénario nécessitant un trousseau, une session graphique native ou un fournisseur S3 ne doit être lancé dans ce job.

Le paquet `ffmpeg` est nécessaire pour les tests de pistes audio, dont une conversion via la boucle locale. Vérifier la disponibilité du [protocole fd de FFmpeg 6.1](https://raw.githubusercontent.com/FFmpeg/FFmpeg/n6.1/doc/protocols.texi) avec `ffmpeg -protocols` et celle de l’encodeur `libopus` avec `ffmpeg -encoders`.


Avant les compilations natives, le workflow construit `guuu-web.zip` dans le dossier temporaire du runner, vérifie les ressources suivies dans Git puis contrôle le SHA-256. Le job passe cette même archive à `tests/ci.sh` via `GUUU_WEB_ZIP`. La suite compare aussi deux constructions et les fichiers extraits. Après vérification des octets contre `HEAD`, Chromium exécute une fois par archive les scénarios PWA, confidentialité et cinq vues. Les captures de `target/views-zip/` restent locales au runner. Aucun paquet ni capture n’est publié par ce workflow.

Le checkout reste limité à une révision. La [qualification T22](../../tests/README.md#référence-rc17) nécessite aussi l’objet Git RC17 et s’exécute séparément avant diffusion.

## Qualification native RC58

[rc58.yml](rc58.yml) se déclenche sur `main` et `codex/qualification-rc58` si le workflow ou ses tests `tests/browser/rc58-*` changent. On peut aussi le relancer manuellement depuis Actions.

Windows Server vérifie le ZIP avec Edge et exécute les tests Rust et DPAPI sur les sources de la révision sélectionnée. Fedora 44 et Debian 13 installent les paquets de la [RC58](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc58) dans des conteneurs éphémères. Voir les [résultats et limites](../../QUALIFICATION.md).

Le job indépendant `collaboration` compile les [sources PostgreSQL 18.3](https://ftp.postgresql.org/pub/source/v18.3/) après contrôle SHA-256 et lance le [journal Rust et son relais Axum](../../collaboration/README.md) sur un cluster temporaire privé. PostgreSQL utilise un socket Unix privé. Le relais et le fournisseur OIDC synthétique ouvrent des ports éphémères sur la boucle locale pour le parcours Chromium. Le job installe les dépendances npm verrouillées de `portable/team` et `tests/browser`, puis Chromium avec Playwright. Aucun service permanent ni compte externe n’est requis.
