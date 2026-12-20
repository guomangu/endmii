# Distribution Linux et compagnon

L’[interface web complète](../ui/README.md#interface-web-complète) utilise le même build Vue que le bureau. Elle ne fait pas partie du site de distribution.

Les [paquets Linux et archives des clients](../packaging/README.md) sont assemblés séparément. Le script de ce dossier prépare uniquement le site et son archive signée du bureau.

La page indique où trouver le livrable Web unique `guuu-web.zip` à partir de la RC18. Sa vérification utilise le manifeste de la publication correspondante. Le site public V1 tient dans `index.html` et `style.css`. Le [compagnon](companion/README.md) est une application séparée, embarquée dans le bureau. Aucun fichier du compagnon ne rejoint le site public.

## Produire le site localement

Depuis la racine du projet, choisir un dossier neuf hors Git dont le parent existe. Le script attend Bash, Git, GNU tar, gzip, les coreutils et OpenSSL 3. Fournir un exécutable de production Linux x86_64 et une clé de signature **de test** conservée hors dépôt.

```sh
bash web/package.sh desktop/target/release/guuu-desktop /chemin/prive/test.pem /chemin/hors-git/site
```

Adapter le chemin du binaire si `CARGO_TARGET_DIR` est défini. L’archive contient uniquement `guuu-desktop`. Le script signe le manifeste SHA-256, vérifie signature et somme, puis affiche l’empreinte SHA-256 du fichier PEM public à communiquer séparément par un canal de confiance. La signature couvre le paquet via le manifeste. La page et ses instructions restent à contrôler indépendamment. Une clé de test ne prouve aucune identité d’éditeur.

Le dossier produit reste privé. Pour relire la page en local, lancer `python3 -m http.server 1421 --bind 127.0.0.1 --directory /chemin/hors-git/site`. N’exposer ni le dépôt ni le dossier contenant la clé. Le site source seul ne fournit aucun téléchargement. Aucune publication ni mise à jour automatique.

Vérifier le lien **Vérifier la signature** et les quatre téléchargements avec `tests/browser/static.mjs`. Le guide Mon Drive reste une page de distribution sans formulaire de connexion.

Le [lecteur Cast par plages](cast/README.md) est hébergé séparément et exclu de la distribution. Vérifier le transport simulé avec `node --test web/cast/test.mjs`.
