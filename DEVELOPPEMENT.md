# GUUU · Construction et validation

Le dossier local `releases/` est ignoré par Git. Publier les distributions et leur manifeste SHA-256 sur [GitHub Releases](https://github.com/guomangu/endmii/releases).

[Retour au guide utilisateur](README.md)

[Diagnostic du premier démarrage du Drive](PERFORMANCE_DRIVE.md)

<a id="distribution-web"></a>
## Distribution Web et versions RC18 en préparation

La cible fonctionnelle est `0.1.0-rc18` pour le Web et les clients embarqués. Les paquets [Linux](packaging/README.md) visent la révision 13, [Android](android/README.md) le code 18 et [Windows](windows/README.md) la version du client dans `VERSION.txt`. Conserver les liens natifs RC17 jusqu’à qualification des nouveaux fichiers. Les contrôles historiques ci-dessous concernent les versions indiquées.

Depuis la racine du checkout propre à distribuer, construire le seul livrable Web public dans un dossier temporaire neuf et vérifier l’archive contre la même révision.

```bash
out=$(mktemp -d)
bash packaging/web.sh "$out"
python3 packaging/static-zip.py --verify "$out/guuu-web.zip"
python3 packaging/test_static_zip.py
```

Pour T19, utiliser le ZIP du [lot RC18 vérifié](packaging/DISTRIBUTIONS.md), avec `lot` défini comme dans ce guide. Après installation des dépendances [Playwright](tests/browser/README.md), prévoir OpenSSL et exécuter sur une extraction neuve. Sans argument, le test utilise les sources du checkout.

```bash
extrait=$(mktemp -d) &&
  python3 -m zipfile -e "$lot/guuu-web.zip" "$extrait" &&
  node portable/tests/static-pwa.mjs "$extrait"
```

Compléter la simulation HTTPS locale par l’installation réelle de la PWA et sa mise à jour sur un profil de test. Conserver le commit, l’identifiant Git de l’arbre portable et l’empreinte du ZIP. Décompresser dans un répertoire vierge et comparer les fichiers servis à cette extraction, en particulier `index.html`, `manifest.webmanifest`, `media-sw.js`, les modules JS et les icônes. Servir chaque type avec son MIME, sans réécrire les modules absents vers le HTML. Tester séparément `/`, `/portable/` et `/drive_1/app-v2/` sur une origine HTTPS dédiée. Utiliser des segments composés de lettres ASCII, chiffres, tirets ou soulignés avec barre finale. Réserver `/s/` aux liens historiques. La base publique personnalisée accepte au plus 300 caractères, sans port explicite, paramètres ni fragment.

Vérifier que `start_url` et `scope` du manifeste résolvent le même dossier que la page. Contrôler dans les outils du navigateur le script et la portée du service worker. Si un autre script couvre la page, GUUU signale le conflit et désactive la lecture par plages. Ne pas désinscrire le service tiers. Tester sur une origine dédiée. Déployer l’ensemble des fichiers en une opération, avec revalidation des ressources. Attendre la fin des transferts et lectures avant de fermer les onglets pour laisser le nouveau worker prendre le relais. Ne pas mettre en cache les réponses déchiffrées `__media/` ni enregistrer les liens privés dans les traces.

Le ZIP ne contient aucun service Python/SQLite. Déployer séparément la [passerelle facultative](gateway/README.md) si des liens historiques ou des remises uniques l’exigent. Préserver leurs adresses et leur état. Pour une nouvelle origine, suivre la [procédure de reprise du profil](README.md#web-autonome) avant de supprimer des données locales.

<a id="cors-s3"></a>
### CORS du stockage S3

Exemple minimal pour le Drive Web en lecture et création conditionnelle, à adapter à l’origine du client. Vérifier les règles existantes avant de les modifier. La syntaxe suit la [documentation Amazon S3 sur CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html), consultée le 18 décembre 2026. Les requêtes sont définies dans [s3.js](portable/s3.js) et [direct-s3.js](portable/direct-s3.js).

```json
[
  {
    "AllowedOrigins": ["https://drive.example.org"],
    "AllowedMethods": ["GET", "PUT"],
    "AllowedHeaders": ["Authorization", "If-None-Match", "x-amz-date", "x-amz-content-sha256"]
  }
]
```

Pour la révocation directe et le nettoyage conditionnel, ajouter `DELETE` aux méthodes, `If-Match` aux en-têtes et `"ExposeHeaders": ["ETag"]` à la règle. Limiter les autorisations de suppression dans la politique S3 aux objets de partage et d’association concernés. CORS ne confère aucun droit sur les objets. Les plages locales du lecteur ne nécessitent pas d’autoriser `Range` sur S3.

Avec des données synthétiques, vérifier dans le navigateur la réponse préliminaire OPTIONS, l’origine renvoyée et les en-têtes demandés puis la réponse réelle, y compris sur erreur 403 ou 412. Contrôler que le second PUT conditionnel refuse l’écrasement et que l’ETag est lisible avant tout essai de retrait. Si le navigateur masque la réponse, comparer avec les traces du fournisseur sans copier les identifiants, signatures ou paramètres privés.

## Référence avant évolution du Drive (BASE-01, BASE-02, BASE-05)

Le 18 décembre 2026, la branche `main` était propre à `20e72f0` avant planification. À `a436f3a`, `git diff --stat 20e72f0` ne distingue que la roadmap. Le paquet Rust racine indique 0.1.0, la [préversion distribuée](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc17) porte le suffixe RC17. La version effectivement servie par un site reste à contrôler par comparaison des ressources déployées avec l’archive. La matrice décrit le code, sans présumer des capacités des appareils.

| Client | Démarrage et provenance | Persistance | Lecture et réseau |
|---|---|---|---|
| Web | Origine HTTPS, `portable/index.html` | Profils chiffrés IndexedDB, gestionnaire de mots de passe si disponible | Lecteur du navigateur, ressources de l’origine et S3 avec CORS |
| PWA | Même origine installée, `media-sw.js` selon le navigateur | Stockage du site soumis à éviction | Même lecteur, cache local sans garantie de disponibilité des objets S3 hors ligne |
| Android | `android/src/Portable.java`, ressources APK en WebView | Pont `Profiles.java` et Android Keystore | WebView avec service de premier plan, accès S3 |
| Windows | `windows/src`, ressources locales sur port temporaire dans Edge ou navigateur | Export et import chiffrés manuels à chaque changement de port | Lecteur du navigateur, renouvellement local et S3 |
| Linux intégré | `desktop/src/portable_window.rs`, serveur local et WebKitGTK éphémère | Pont du trousseau Linux | Lecteur portable, plein écran GTK, S3 et pont journal signé |
| Bureau Linux complet | `ui/App.vue` embarqué via Tauri, `desktop/src/main.rs` | Coffre et index locaux | WebKitGTK, lecture locale ou distante S3, fenêtre intégrée distincte pour le Drive |

Les cinq premiers parcours partagent `portable/app.js`. Tester la présence du pont de profil avant de choisir le stockage, la disponibilité du service worker dans `media-range.js` et le type exact via `MediaSource.isTypeSupported` dans `viewer.js`. Vérifier séparément les flux de liens historiques qui contactent une passerelle. Pour reproduire la construction, utiliser Git, Rust/Cargo, Node 22 et npm avec `bash tests/ci.sh --offline` après préparation des caches. Les tests de bureau nécessitent aussi les bibliothèques WebKitGTK et un affichage isolé. Voir [Android](android/README.md) et [Windows](windows/README.md) pour les prérequis natifs.

## Vérifier GUUU Links

Voir le [contrat de la passerelle](gateway/README.md), les [parcours du client](portable/README.md) et les [tests](portable/tests/README.md). Utiliser un profil invité sans session. Confirmer le retrait du fragment, l’absence du fichier non sélectionné, le refus après révocation et la consommation unique sous concurrence. Isoler les données de test du stockage réel.

Les signatures GET du client ont été comparées à Botocore 1.45.2 avec des identifiants fictifs aux indices 0, 1, 1280 et 524287. Contrôler la même date UTC et le même chemin canonique pour les deux implémentations. Le mécanisme suit la [signature AWS SigV4](https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html) et les [URL présignées E2](https://www.idrive.com/s3-storage-e2/guides/pre_signed_url) consultées le 17 décembre 2026. Vérifier séparément les droits sur le fournisseur avant toute mise à disposition de clés dédiées.

Pour chaque publication Android, suivre les [instructions de signature](android/README.md) et contrôler le certificat sur `/.well-known/assetlinks.json`. [Association au domaine](https://developer.android.com/training/app-links/configure-assetlinks) et [signature APK](https://developer.android.com/studio/publish/app-signing) consultées le 17 décembre 2026 pour la cible Android 36. Les clés de signature et le mot de passe du keystore doivent rester en dehors du dépôt et des archives. Conserver une sauvegarde privée indépendante pour les futures mises à jour.

Pour un déploiement, vérifier les ressources publiques contre les fichiers de la distribution. Répéter depuis un profil vierge la lecture d’un document de test, la révocation, l’ouverture d’un lien consommé et l’appairage après validation des deux codes. Vérifier séparément la migration d’une base de liens existante. Le déploiement introduisant la version des liens ajoute une colonne SQLite. Un ancien serveur utilisant une insertion sans liste de colonnes ne peut plus écrire dans cette table. Pour un retour arrière conserver une passerelle compatible avec la colonne ou adapter les insertions avant relance. Ne pas supprimer la base des liens.

## Vérifier le Drive commun

### Installation et débit

Dans un profil Chrome vierge, ouvrir l’instance HTTPS sous `/portable/`. Vérifier le manifeste dans Application, confirmer **Installer GUUU** et ouvrir l’application. Vérifier `matchMedia('(display-mode: standalone)').matches`, le départ sans fragment, puis couper le réseau, recharger, rétablir le réseau et choisir **Réessayer**. Tester aussi sur un appareil déjà équipé du client natif. Le test Chromium sur guuu.fr le 17 décembre 2026 a validé le mode autonome, la page hors ligne et le retour au formulaire. Références consultées le même jour [critères Chrome](https://web.dev/articles/install-criteria) et [événement d’installation](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeinstallprompt_event).

Pour isoler les coûts, mesurer séparément l’inventaire, les GET et PUT de données, la validation du journal, le chiffrement et les écritures disque. Avec le double S3 de `portable/tests/transfers.mjs`, un fichier binaire de 32 Mio sans miniature a nécessité huit lectures de données et huit écritures de données pour une copie. Le déplacement a écrit un seul événement de 401 octets dans ce cas. Ces volumes excluent les en-têtes et le coût de LIST. Ils ne mesurent pas le débit IDrive.

Sur un espace de test dédié, comparer un fichier de 1 Gio à 1 024 fichiers de 1 Mio sur le même trajet réseau. Relever débit utile, latence p50/p95, CPU, mémoire et réponses 429/503. Tester une file bornée de deux puis quatre blocs concurrents en conservant la validation ordonnée des repères de reprise. Mesurer aussi la superposition du téléchargement N+1 et de l’envoi N pendant une copie. Le contexte de chiffrement dépend du chemin, une copie S3 brute ne permet pas de relire la destination. Voir les [recommandations de performance S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance-guidelines.html) consultées le 17 décembre 2026.

### Contrôles communs

Les [ressources portables](portable/README.md) sont embarquées par le [lanceur Linux](desktop/README.md), [Android](android/README.md) et [Windows](windows/README.md). Recompiler chaque paquet après modification. Sur le Web, revalider ensemble HTML, CSS et modules JS pour éviter de mélanger deux versions en cache. Les lecteurs [Vue](ui/README.md) et [compagnon](web/companion/README.md) utilisent le même vocabulaire avec des sources de données différentes.

Repères consultés le 17 décembre 2026 pour la navigation, les commandes et l’accessibilité — [Drive](https://support.google.com/drive/answer/2424384?hl=fr), [raccourcis vidéo](https://support.google.com/youtube/answer/7631406?hl=fr), [WCAG 2.2](https://www.w3.org/TR/2024/REC-WCAG22-20241212/). Le formulaire direct précède les kits pour réduire le défilement. Les actions secondaires se replient sur téléphone afin de garder les fichiers visibles. Le fond sombre est réservé à la lecture immersive ou au thème choisi.

Contrôler le formulaire et le lecteur au clavier et sur écran étroit avec les [tests portables](portable/tests/README.md). Sur Chromium à 360 × 768, le premier champ URL passe de 1 531 à 428 px du haut du document entre la RC7 et la refonte. Comparer à zoom initial avec `document.querySelector('#url').getBoundingClientRect().top` avant tout défilement. La mesure porte sur le client Web, hors barre système Android.

### Essai de classement sur compte jetable

Avec un stockage en mémoire et deux moteurs isolés, créer deux dossiers et déplacer un fichier du premier vers le second. Copier le second dossier dans le premier. Ouvrir le journal avec la RC8 (`df769bc`) et ajouter un autre fichier. Rouvrir avec le moteur actuel. Les deux clients doivent lire le compte et voir le nouvel ajout. La RC8 voit le fichier déplacé à son emplacement initial. Ce contrôle a réussi avec les deux versions du moteur et le même jeu de blocs chiffrés.

Dans la WebView d’Android 15 émulé, sélectionner un dossier avec trois fichiers et une vidéo séparée. Vérifier la navigation audio → image → texte → vidéo → texte, puis le filtre Vidéos et le plein écran. Copier la sélection dans un nouveau dossier et déplacer les trois fichiers copiés à la racine. Vérifier que le sous-dossier copié est vide et que la source est intacte. Parcours contrôlé avec des réponses S3 simulées et une APK instrumentée réservée au test. Les [tests automatisés](portable/tests/README.md) couvrent aussi le navigateur et les cas d’erreur.

## Vérifier la lecture par plages

Exécuter le [scénario Chromium](portable/tests/README.md) et contrôler sur Android le démarrage, le saut et la révocation de l’URL. Un MP4 de test H.264/AAC à index final et offsets 64 bits, de 5 369 572 819 octets logiques, a atteint 20,5 s après un saut à 18 s sous Android 15 émulé, WebView 124. Une requête après fermeture a renvoyé 404. La zone vide entre deux séquences permet de tester les adresses au-delà de 4 Gio. Cet essai ne mesure pas deux heures de lecture sur un réseau mobile.

Références consultées le 17 décembre 2026 — [requêtes HTTP par plages](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests), [enregistrement par portée](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register) et [ServiceWorkerController Android, API 24+](https://developer.android.com/reference/android/webkit/ServiceWorkerController).

## Qualifier les gros lots

Sur un compte de test isolé, comparer les SHA-256 de la source et de la sortie après une coupure, un changement de fenêtre puis une reprise. Vérifier que le dossier de destination préexistant est protégé. Relever les octets réellement lus et écrits, la mémoire résidente, les requêtes et les erreurs. Une simulation des compteurs à 4 Tio ne mesure ni le débit ni le coût réseau. À 4 Mio par bloc plein, 1 Tio représente déjà 262 144 objets de données.

Le 17 décembre 2026, le moteur portable sous Node 22.23.4 a traité un fichier de 2 Gio + 11 octets sur stockage simulé sur disque avec interruption à 1 Gio. Une relecture distante de données à la reprise, empreintes finales identiques, pic résident de 204 Mio. Une seconde série avec le [moteur Linux](ui/transfer/README.md) et un stockage S3 simulé a donné la même empreinte après arrêt forcé du processus dans les deux sens. La saturation du disque à 174 616 576 octets a également été reproduite. Le fichier partiel et son repère chiffré ont été transférés sur un volume de test plus grand pour vérifier la fin de l’export. Un octet altéré entraîne un refus sans modification. Ce cas est couvert dans [les tests du processus](tests/README.md).

Sous Android 15 émulé, le sélecteur système a permis un export de 20 Mio et 72 octets répartis sur deux fichiers depuis une application passée en arrière-plan, avec contrôle des empreintes et refus de réécriture.

Repères consultés le 17 décembre 2026 — [fichiers Node 22](https://nodejs.org/docs/latest-v22.x/api/fs.html), [tâches Android 14+](https://developer.android.com/develop/background-work/background-tasks/uidt), [cycle des pages Chromium](https://developer.chrome.com/docs/web-platform/page-lifecycle-api), [commandes multimédias Web](https://developer.mozilla.org/en-US/docs/Web/API/Media_Session_API).

Sur Fedora, avec une compilation de test utilisant le stockage fictif du dépôt, effectuer un envoi et un téléchargement via Zenity. Fermer Tauri après le premier bloc, vérifier que les octets progressent, rouvrir le panneau, suspendre puis reprendre. Le 17 décembre 2026, le lot de 128 Mio + 9 octets a progressé dans les deux sens après fermeture et ses SHA-256 correspondent. Le remplacement de la couche réseau n’est présent dans aucun paquet livré.

Pour la diffusion, contrôler l’interface [MPRIS 2.2](https://specifications.freedesktop.org/mpris/latest/Player_Interface.html) sur un bus de session jetable. Vérifier la disparition du lecteur système à l’arrêt et l’absence de titre privé. Les tests de commandes et d’expiration ne valident pas les codecs d’un récepteur physique.

## Construire le client Linux

Installer Node.js, npm, Rust et les bibliothèques de développement GTK 3 et WebKitGTK 4.1 requises par Tauri 2. Pour les PDF, installer les outils Poppler `/usr/bin/pdfinfo` et `/usr/bin/pdftoppm` ainsi que `/usr/bin/prlimit` (util-linux). Les aperçus bureautiques nécessitent Python 3 dans `/usr/bin/python3` et le même outil `prlimit`. Prévoir Zenity, secret-tool et une session GNOME avec trousseau accessible pour les fonctions natives.

```sh
(cd ui && npm ci && npm run build)
cargo build --locked --manifest-path desktop/Cargo.toml
./desktop/target/debug/guuu-desktop
```

Le [client Vue](ui/README.md) fournit les ressources du [binaire Tauri autonome](desktop/README.md). Pour contrôler l’aperçu sans ouvrir le coffre, suivre [les tests Playwright](tests/browser/README.md).

Pour le Drive S3, utiliser le [scénario natif isolé](tests/native/README.md) et le [test WebKitGTK](desktop/src/README.md). Ouvrir la fenêtre deux fois, vérifier qu’elle reste unique puis la fermer et contrôler que le port local n’écoute plus. Refaire le parcours après réouverture. Pour les téléchargements, choisir un nom libre sur un volume acceptant les liens physiques, vérifier les octets puis contrôler le refus d’une cible existante. Le contexte privé est recréé à chaque ouverture. Utiliser **Transferts en arrière-plan** à l’accueil pour les gros lots qui doivent survivre à la fermeture de cette fenêtre.

Références WebKitGTK 4.1 consultées le 17 décembre 2026 — [contexte WebKit](https://webkitgtk.org/reference/webkit2gtk/stable/class.WebContext.html) et [choix de la destination](https://webkitgtk.org/reference/webkit2gtk/stable/signal.Download.decide-destination.html).

## Vérifier 100 plages

```sh
cargo run --release --locked
cargo run --release --locked -- 16777216
```

La commande accepte une taille positive en octets (8 Mio + 37 par défaut). Prévoir assez de disque pour le fichier temporaire chiffré avec age. La clé reste en mémoire. La bibliothèque age 0.13 déprécie X25519 en raison de sa vulnérabilité aux attaques quantiques. Ce prototype réserve cette identité aux données synthétiques jetables. Le manifeste calculé sur place sert de référence pour cette exécution.

Le contrôle T10 compare les octets déchiffrés au corpus sur 100 plages déterministes, dont le début, la fin et les frontières de 64 Kio et 1 Mio si la taille le permet. Le p95 mesure le déplacement et la lecture, hors comparaison. Le compteur chiffré inclut l’ouverture du lecteur et exclut la construction du manifeste. Ces mesures locales ne couvrent ni le réseau ni le décodage vidéo.

Chaque lecteur conserve au plus 32 pages chiffrées de 1 Mio et évince la moins récemment utilisée (LRU). Les chargements réussis comptent les pages vérifiées depuis la source, y compris les rechargements après éviction. Une lecture servie par le cache ne les incrémente pas. Pour comparer deux versions, répéter la même commande en mode release sur la même machine avec une taille identique. Chaque exécution démarre avec un cache applicatif vide. Utiliser 67108864 octets pour dépasser la capacité du cache.

## Vérifier les lectures sur un bucket S3 dédié

Cette commande écrit sur le fournisseur réel. Utiliser uniquement un bucket de test sans données personnelles et des identifiants réservés aux essais. Depuis la racine du projet, indiquer le chemin du fichier privé puis, éventuellement, la taille du corpus en octets.

```sh
cargo run --release --locked -- s3-test "$HOME/.config/guuu/test.env" 8388645
```

Le fichier hors Git doit définir `S3_BUCKET`, `S3_ENDPOINT` (hôte DNS sans schéma ni chemin), `S3_REGION`, `S3_ACCESS_KEY` et `S3_SECRET_KEY`. Garder les secrets hors des arguments et des journaux. Le client utilise HTTPS sans redirection et place le nom du bucket dans le chemin de la requête.

Le test envoie un corpus synthétique chiffré sous `guuu-tests/<nonce>/payload.age`, puis lit les plages en les comparant au manifeste local. Le compteur couvre les octets chiffrés lus, hors envoi et en-têtes HTTP. Après création, le client tente une suppression conditionnelle de cet objet même si la lecture échoue. Il affiche `T10 s3-test OK` après lecture et nettoyage réussis. Une interruption peut laisser un objet résiduel. Ne jamais purger le préfixe partagé. IDrive e2 a accepté une suppression malgré un ETag périmé pendant les [essais du fournisseur](DECISION.md).

## Valider

Pour reproduire la [validation Linux](tests/README.md#validation-linux) avec les caches déjà prêts, lancer `bash tests/ci.sh`. Le [workflow GitHub](.github/CI.md) ajoute les audits npm en ligne. Ces contrôles ne nécessitent ni secrets ni compte S3.

Depuis la racine du projet, avec Rust édition 2024, rustfmt et Clippy, exécuter les commandes suivantes.

```sh
cargo build --locked
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

Cargo produit les artefacts locaux dans `target/`, exclu de Git.

### Contrôler les dépendances Rust

Installer `cargo-audit` et actualiser la base RustSec avec `cargo audit` lors de la préparation du contrôle. Depuis la racine, comparer les deux résolutions avec la même base locale.

```sh
cargo audit --no-fetch --file Cargo.lock
cargo audit --no-fetch --file desktop/Cargo.lock
```

Conserver la date et la révision de la base avec les résultats. `--no-fetch` dépend du contenu déjà téléchargé. Examiner séparément les vulnérabilités et les avertissements de maintenance. Pour [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620.html), vérifier que chaque résolution de `curve25519-dalek` utilise au moins 5.1.0, y compris les versions transitives. Voir [la portée du correctif](src/README.md#dépendances-cryptographiques). Ce contrôle ne couvre ni les dépendances JavaScript ni la conception cryptographique du projet.

## Vérifier l’identité dans une session jetable

Sous Linux, utiliser `bash tests/isolated.sh` avec D-Bus, GNOME Keyring et `/usr/bin/secret-tool`. La commande `guuu identity-demo` exige `GUUU_ISOLATED=1` et une adresse de bus de session. Ces variables ne garantissent pas à elles seules l’isolation. Réserver la commande au script et ne jamais la lancer sur le trousseau personnel.

La démonstration crée une identité synthétique, la relit depuis un profil temporaire du coffre puis efface cette entrée. Elle restaure le kit chiffré, compare l’empreinte des deux clés publiques à la référence initiale et vérifie une invitation signée de lecture sans connexion réseau. Le kit et sa clé de récupération restent en mémoire. Ce test ne couvre ni le redémarrage du poste ni la vérification des empreintes entre deux personnes.

## Vérifier la publication SQLite et S3

Lancer `cargo test --locked --test publication` pour contrôler trois scénarios sur SQLite embarqué. Deux auteurs concurrents sur la même base ne peuvent faire avancer le pointeur qu’une fois (T04). Rejouer une publication après perte de sa confirmation ne duplique pas la révision et ne ramène pas le pointeur en arrière (T05). Un lecteur refuse un recul depuis son dernier état fiable, un autre espace ou un catalogue auquel il n’a pas accès (T07).

Le [protocole de publication](src/README.md#publication-conditionnelle) traite le contenu du catalogue comme des octets opaques. Le cœur Rust utilise SQLite ou un espace S3 dédié. Le bureau utilise S3 pour les espaces de partage. Chaque fournisseur doit respecter les préconditions de création et de remplacement du pointeur signé. Le test distant `tests/real_space.rs`, ignoré par défaut, écrit sur un stockage réel. Le réserver à la validation coordonnée sur un espace de test neuf. Voir le [guide des tests](tests/README.md).

## Vérifier le partage

Lancer `cargo test --locked --test sharing` pour vérifier la séparation des espaces, le refus des dépôts non autorisés, le rejeu et la révocation. Le [catalogue de partage](src/README.md#partage) intègre les textes ou les descripteurs de pièces jointes dans la limite de 64 Kio par dépôt et 1 Mio pour le corps complet du catalogue. Les fichiers et leurs manifestes sont chiffrés et stockés séparément. Le bureau conserve la dernière révision de confiance dans l’index chiffré. Cette ancre permet de détecter un recul distant après redémarrage tant que l’index local est à jour. Restaurer une ancienne copie de cet index peut aussi ramener l’ancre en arrière.

Après publication de la révocation, l’appareil retiré ne peut plus déchiffrer les nouveaux catalogues. Il conserve les clés et copies déjà obtenues. Le retrait des droits S3 reste une opération distincte.

## Repères

- [Automatisation GitHub](.github/CI.md)

- [Cahier des charges](CAHIER_DES_CHARGES.md), [choix techniques](DECISION.md) et [jalons ouverts](ROADMAP.md)
- [Cœur Rust et CLI dans src/](src/README.md) et [tests d’intégration](tests/README.md)
- [Interface Vue](ui/README.md), [bureau Tauri](desktop/README.md) et [parcours navigateur](tests/browser/README.md)
- [Paquets Linux et clients web](packaging/README.md) et [site de distribution](web/README.md)
- [Client Windows x86-64 et CLI](windows/README.md)
- [Client Android et APK de qualification](android/README.md)

## Qualification de la reprise propriétaire

Le 17 décembre 2026, sur la base de 16b5ef0, une APK de qualification à signature éphémère a exécuté un scénario instrumenté sous Android 15 (API 35, WebView 124.0.6367.219). Le test crée un profil avec `prepareProfile` puis `saveProfile`, en conservant uniquement une enveloppe distante synthétique dans le double S3. Après `am force-stop` puis après redémarrage de l’émulateur, le formulaire présente un seul champ. Le mauvais mot de passe est effacé sans appel au double. Le bon mot de passe affiche le Drive. Le pont et Android Keystore sont réels dans l’émulateur. La saisie initiale, le téléphone physique et le réseau réel ne sont pas couverts par cette instrumentation.

Sur Linux, un programme temporaire a repris la partie Rust de `desktop/src/keyring.rs` de eae039a jusqu’à la fonction précédant `attach`. Trois sessions D-Bus privées successives avec GNOME Keyring, un même HOME jetable et des secrets fictifs ont vérifié l’enregistrement puis la lecture après relance, la suspension puis le refus de lecture après relance et enfin la suppression vérifiée. Le pont graphique est testé séparément. Ne jamais utiliser un trousseau personnel pour cette qualification. Le test ne couvre pas un redémarrage physique Linux.

Références consultées le 17 décembre 2026 pour les contrôles de conception. [Android Keystore](https://developer.android.com/privacy-and-security/keystore) décrit la protection des clés. [Tink AEAD](https://developers.google.com/tink/aead) précise le rôle des données associées. [OWASP HTML5](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html) explique les limites du stockage côté navigateur. Pour S3, vérifier [ListObjectsV2](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html) avec délimiteur et les [écritures conditionnelles](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) sur chaque fournisseur avant utilisation réelle.

### Résultat de la suite globale du 18 décembre 2026

Depuis 536f852, les points d’intégration sont 16b5ef0 pour les profils, 7dbb744 pour les copies v1, 9db20c8 pour v2, 548d458 pour le secours et la copie, 28d154a pour les repères et options, 2d92ca9 pour la récupération et les tests mobiles et f82ef8f pour la libération du verrou de dossier. Utiliser `git diff --stat 536f852..f82ef8f` pour retrouver le détail. Les [contrats de formats et options de retrait](portable/README.md) et les [parcours de test](portable/tests/README.md) complètent les [mesures](PERFORMANCE_DRIVE.md).

La commande `bash tests/ci.sh` hors ligne a réussi, avec 109 tests Node, les parcours Chromium, 124 exécutions Rust réussies incluant la reprise isolée du test MPRIS, formatage et Clippy. Six tests Rust sont marqués ignorés lors des passages standards, dont MPRIS relancé séparément. Audit npm en ligne non exécuté. Cargo Audit 0.23.0 signale [basic-toml 0.1.10 non maintenu](https://rustsec.org/advisories/RUSTSEC-2026-0374.html). Revue Neo des formulaires dans un onglet local unique. Les README des dossiers touchés ont été vérifiés.

Une seconde APK instrumentée de 28d154a a validé la relance du processus sur Android 15 émulé. La construction de qualification isolée de 2d92ca9 contient les 60 ressources HTML, CSS et JS attendues, vérifiées octet par octet. Le module Windows passe quatre tests sur Linux. Le lanceur et ses tests ont été compilés pour x86_64-pc-windows-gnu, sans exécution Windows. Le redémarrage physique Linux, la qualification Windows et téléphone, la mesure 4K par plateforme et le transfert entre deux fournisseurs réels restent distincts de ces essais. Aucun service public ni application installée n’a été mis à jour.

## Qualification RC17

**Lecteur Linux.** Sur Fedora 44 avec WebKitGTK 2.54.3, un clic sur l’icône native en haut à gauche du lecteur RC16 reproduit un écran noir avec sous-titres seuls. Le bouton de la barre GUUU conservait l’image. Avec le pont GTK et la même mire MKV sous Weston 15.0.2 en session isolée de 1 200 × 820, la surface bleue passe de 554 × 311 à 1 200 × 675 et revient à 554 × 311 après Échap. Le texte reste visible. La vérification [sous Mutter et Xwayland](tests/native/README.md#vidéo-en-plein-écran-sous-webkitgtk) contrôle aussi les pixels après désactivation des sous-titres. Le bureau complet a été vérifié en profil jetable sur deux ouvertures avec une vidéo WebM et une piste WebVTT sélectionnée. Essais sur médias synthétiques, sans accès au film de l’utilisateur.

**Corbeille.** Essai entre deux clients Chromium isolés, dont un de 360 pixels de large, sur stockage HTTPS local contrôlant les signatures. Un fichier et son dossier sélectionnés avec un deuxième fichier donnent deux fichiers et un dossier. Vérification de l’annulation sans écriture, de la disparition après confirmation, de la restauration groupée sur le second appareil et de la relecture du contenu en clair sur le premier après actualisation. Les objets chiffrés initiaux ont conservé leurs octets. Les [tests du Drive](portable/tests/README.md) couvrent aussi les erreurs partielles et les refus d’accès. Les clients antérieurs ignorent les événements de corbeille.

**Distribution du 18 décembre 2026.** Les huit fichiers proviennent de 458a696. Les 65 fichiers HTML, CSS et JavaScript du Drive sont identiques dans les archives, le binaire Windows, le binaire Linux et l’APK. Les doubles assemblages Linux et Web donnent les mêmes empreintes. Vérifications du binaire extrait du RPM en profil jetable, démarrage du Drive Android après installation sur RC16 dans l’émulateur Android 15, compilation croisée Windows et contrôles PWA sur les deux chemins. Les essais ne couvrent pas Windows natif, un téléphone physique ni une installation Debian. Onze ressources vérifiées sur guuu.fr. Aucun changement de production ni écriture sur le Drive de l’utilisateur.

La suite locale complète a validé 158 tests Node et 128 exécutions Rust, avec sept tests ignorés au passage standard. Contrôles supplémentaires des lecteurs ci-dessus, scénarios Chromium à 320 et 1 366 pixels pour la corbeille et 25 tests sur la passerelle extraite. Audits npm sans vulnérabilité signalée. Avertissement Rust conservé sur basic-toml 0.1.10 non maintenu.

## Qualification RC16

Les distributions du 18 décembre 2026 correspondent à ed7055c. Les contrôles portent sur les fichiers extraits et des données fictives. Les [mesures de performance du Drive](PERFORMANCE_DRIVE.md) distinguent les essais précédents sur stockage réel. Les [tests du client](portable/tests/README.md) décrivent les scénarios reproductibles.

**Parité.** Les 64 fichiers HTML, CSS et JavaScript du ZIP sont présents à l’identique dans l’APK, les exécutables Linux et Windows et les deux archives Web. Les 67 ressources du ZIP correspondent aux sources. Deux constructions du ZIP et deux assemblages des paquets Linux et Web donnent les mêmes empreintes par fichier. Les paquets RPM et DEB contiennent le même exécutable que l’archive Linux.

**Échanges directs.** Deux clients Chromium sur des ports différents ont utilisé le ZIP avec un stockage HTTPS local contrôlant les signatures SigV4 et interdisant les autres destinations. Après modification du domaine, le parcours d’association a vérifié 20 requêtes, dont 10 présignées. Le partage d’un texte protégé par phrase, sa lecture, sa révocation et le refus de réouverture ont vérifié 14 requêtes dont 3 présignées. Aucun appel au site de secours ni au relais. Ces nombres décrivent un essai et peuvent varier avec les délais de réponse. Les essais BrowserOS Neo ont couvert les refus, le QR, le changement de site seul et le nettoyage des consentements. Les droits, les écritures conditionnelles et CORS restent à qualifier chez le fournisseur.

**Compatibilité et affichage.** Un partage au format RC13 de 1 000 fichiers synthétiques dans 50 dossiers a demandé une seule lecture du manifeste par client. À 360 et 1 440 pixels, les 50 dossiers se sont affichés sans débordement en 448 et 705 ms respectivement lors d’un essai local pendant les compilations. Les mesures excluent le transfert des fichiers et ne prédisent pas les délais sur Internet.

| Cible | Contrôles | Limites |
|---|---|---|
| Web et PWA | Chromium, ZIP servi en HTTPS local à la racine et sous /portable/, aucune erreur d’installabilité, hors connexion, plages et révocation. Gestionnaire de mots de passe testé dans un profil jetable après redémarrage. | Les autres navigateurs peuvent imposer la saisie manuelle. Installation par les menus système à vérifier. |
| Linux | Démarrage du Drive extrait sous Xvfb et D-Bus isolé, lecteur WebKitGTK, contrôle des paquets et test MPRIS isolé. | Debian 13 en conditions réelles à qualifier. |
| Android | Signature inchangée, installation sur RC15 dans un émulateur Android 15 avec WebView 124. Intent de lancement vide, puis lien HTTPS synthétique adressé à l’APK, affichage de l’origine S3 avant confirmation. | Téléphone physique et choix automatique par le navigateur à qualifier. |
| Windows x64 | Compilation croisée MinGW, cinq tests du serveur sous Linux, profils et changement de port simulés sous Chromium. | Exécution sous Windows avec Edge à qualifier. |

Le premier passage parallèle a échoué sur un contrôle du port Linux immédiatement après fermeture. Vingt répétitions ciblées sont passées sans reproduire cet échec. Pour éviter l’héritage transitoire d’un descripteur lors du lancement concurrent d’autres processus, le test s’exécute désormais seul dans un sous-processus et exige toujours le refus immédiat de connexion. Cette modification concerne uniquement le test.

La suite complète `bash tests/ci.sh` a réussi avec 146 tests Node, les parcours Chromium et 126 exécutions Rust réussies. Six tests ignorés au passage standard dont MPRIS relancé séparément. Les 25 tests de la passerelle extraite ont réussi. Les deux audits npm exécutés séparément ne signalent aucune vulnérabilité. L’audit Rust conserve l’avertissement autorisé [RUSTSEC-2026-0374](https://rustsec.org/advisories/RUSTSEC-2026-0374.html) sur basic-toml 0.1.10 non maintenu.

Dix ressources du site de développement guuu.fr ont été comparées à la distribution après remplacement. Sur Chromium vierge à 390 pixels, la case de sauvegarde du mot de passe devient disponible après celle du profil. Le site de secours personnalisé persiste après confirmation puis rechargement. Aucun défaut d’installabilité PWA remonté.

## Qualifier la lecture longue

Ce protocole décrit les essais à effectuer. Les [résultats de qualification](QUALIFICATION.md) indiquent les combinaisons effectivement testées. Réserver les essais coûteux à un stockage de test et chiffrer au préalable le volume de téléchargement sur le forfait mobile.

### Préparer une comparaison

1. Relever révision, empreinte du paquet, système, moteur et version, appareil, alimentation, économie d’énergie et de données, réseau, format, codec, durée et débit. Viser un Pixel 8 Pro, un Dell XPS 13 sous Fedora avec Iris Xe, Windows x64 et un émulateur Android. Distinguer Chromium et Firefox sur le Web, WebKitGTK du bureau Linux, navigateur lancé sous Windows et WebView de l’APK. Marquer chaque mode absent ou non exécuté.
2. Partir d’un profil vierge et de médias synthétiques sans information privée. Comparer un Blob local dans le banc et le même contenu chiffré sur S3 dans le client livré. Vérifier les empreintes des fichiers témoins. Refaire le parcours réseau comme propriétaire puis dans une session indépendante de lecture par lien. Choisir une échéance dépassant la fin prévue, avec marge pour la préparation. Tester l’expiration à part.
3. Depuis la racine, suivre les [prérequis et commandes](portable/tests/README.md) de `endurance.mjs`. Exécuter séparément `short`, `playlist-short`, puis `audio`, `playlist` et `expiry`. Le MP3 de 123 minutes vise deux heures de progression des deux lecteurs. La liste WAV de cinq minutes par piste vise quatre heures avec restauration après deux heures. Le test d’expiration utilise un lien d’une minute. Ces simulations Chromium sans service worker ne valident ni la veille ni les plages réelles.
4. Activer le [diagnostic local](portable/README.md#diagnostic-de-lecture). Relever toutes les 30 secondes le temps écoulé, la position, les pauses, attentes, erreurs et transitions. Pour la liste, échantillonner toutes les 15 secondes et compter aussi chaque fin et début de piste. Comparer la mémoire au départ, toutes les cinq minutes, au retour et après fermeture avec le même outil et le même périmètre de processus. Indiquer le pic et les tendances. Les 256 événements glissants ne couvrent pas deux heures. Conserver des relevés intermédiaires anonymes, sans URL, titre, chemin, clé ou capture de trafic brut.
5. Pour la veille, employer aussi une horloge externe et vérifier la sortie sonore. Distinguer absence de relevés et interruption audible. Un minuteur suspendu ne prouve pas une pause. Répéter sans outils de débogage connectés pour éviter qu’ils empêchent la suspension. Si le son n’a pas été observé, limiter la conclusion à la progression instrumentée.

### Contrôles Android

Dans une APK isolée instrumentée de test, dater côté Java la réception du signal actif, le déclenchement de l’échéance, l’activité musicale et l’envoi de la commande d’arrêt. Utiliser les écarts depuis le dernier signal avec `SystemClock.elapsedRealtime()`. Côté page, noter progression et réception des commandes par rapport au même départ. Ne pas soustraire directement les horloges Java et JavaScript.

- Lire une piste de plus de sept minutes, sans autre application audio, avec les signaux normaux. Refaire sur la même installation en filtrant uniquement les renouvellements périodiques et ceux de progression pendant 260 secondes après le premier signal actif. Garder les commandes, les changements d’état et le flux opérationnels. Rétablir les signaux et observer au moins jusqu’à 310 secondes. Comparer la RC17 et le candidat sur profils séparés. Dater toute coupure sonore par rapport à la commande native.
- Refaire en pause volontaire avant quatre minutes, puis avec une interruption audio système. Aucune reprise sans demande après une pause. Dans un essai distinct, supprimer les renouvellements au-delà de six minutes. `PlaybackLease` contrôle après 240 secondes et accorde jusqu’à 120 secondes supplémentaires si la lecture est déclarée active et Android détecte de la musique. Cette indication peut appartenir à une autre application. Vérifier la libération après échéance, avec marge pour l’ordonnancement. La grâce ne prouve pas une continuité illimitée.
- Retarder séparément le chargement de la piste suivante de 20 puis de 40 secondes avec la page active. Observer le passage en pause et la demande de désactivation à 30 secondes si la lecture n’a pas démarré. Refaire page masquée et relever le délai réel. Tester une commande tardive de la piste précédente. Comparer le [laboratoire Media3](android/media3-lab/README.md) séparément, sans lancer deux moteurs sur la même piste.

### Scénarios sur les clients livrés

| Essai indépendant | Manipulation et critères de contrôle |
|---|---|
| Réduction dans GUUU, 2 h | Réduire, naviguer, changer de dossier et restaurer. Vérifier progression sans pause imprévue, piste, file, volume et langues. Sur mobile, tourner aussi l’appareil. |
| Image dans l’image, 2 h si disponible | Détacher une vidéo, puis revenir à la page. Contrôler continuité, position et sortie de la fenêtre système. Relever les limites des sous-titres superposés. Si indisponible, essayer le lecteur réduit séparément. |
| Autre application, 2 h | Garder l’écran actif, passer dans une autre application sans lecture audio. Relever visibilité, gel, reprise, état du service et mémoire. Vérifier la progression au retour. |
| Audio écran verrouillé, 2 h | Verrouiller l’écran physique après démarrage. Contrôler le son autour de quatre minutes et jusqu’au réveil. Essayer aussi les commandes système dans un passage distinct pour séparer les pauses demandées. |
| Liste, 4 h | Préparer 50 pistes de 300 secondes. Vérifier l’ordre et une seule lecture à la fois. Calculer la progression cumulée par nombre de pistes terminées × 300 s + position courante. Comparer aux 14 400 secondes visées, noter les silences et toute dérive. |
| Film 4K, 2 h | Utiliser un fichier 3840 × 2160 de plus de deux heures et de plus de 256 Mio, décodable sur la cible. Relever première image, octets reçus avant lecture, requêtes de blocs, réponses locales 206 et attentes. Chercher à 25 %, 75 % puis revenir, changer de piste audio et de sous-titres. Maintenir deux heures de lecture effective hors sauts et vérifier qu’aucune copie intégrale préalable n’a été nécessaire. |
| Wi-Fi et réseau mobile, 10 transitions | Sur téléphone physique avec données autorisées, alterner cinq allers-retours pendant la lecture par plages. Vérifier le réseau réellement utilisé et provoquer une demande hors tampon après chaque transition. Dater perte, retour, nouvelle requête et progression. Noter les réouvertures manuelles séparément. |
| Veille et réveil, 20 cycles | Désactiver le maintien artificiel sous alimentation. Distinguer écran éteint et suspension effective vérifiée par le système. Alterner dix cycles en lecture et dix en pause, au moins une minute par cycle, relever durée réelle, file, position, commandes et services après réveil. Ne pas compter une simple réduction comme une veille. |

### Pannes et arrêt

Sur le double de stockage, reproduire séparément panne brève, panne prolongée, refus 403, objet absent 404, bloc altéré et codec incompatible. Relever les tentatives sur la dernière plage utile et le diagnostic affiché. Pendant une attente, essayer pause, fermeture, verrouillage du compte et retrait confirmé du partage dans des essais distincts. Vérifier qu’aucun événement tardif ne relance la piste. Pour l’expiration, observer la progression juste avant l’échéance puis l’arrêt du lecteur invité, la disparition de sa bibliothèque et l’absence de renouvellement automatique. Un refus réseau seul ne démontre pas une expiration.

Fermer explicitement le lecteur pendant un transfert synthétique indépendant. Contrôler l’arrêt du son, la fin des requêtes média, la fermeture du canal de plages, la libération des URL temporaires, minuteries, verrous de veille et commandes. Sur Android, contrôler la disparition du service et de la notification de lecture dans les vues système, sans confondre la tâche de transfert. Vérifier que le transfert progresse encore puis l’arrêter séparément. Un service worker installé peut rester enregistré. Distinguer ce cas d’un flux actif orphelin. Consigner séparément la fermeture forcée du processus, sans exigence de continuité après destruction.
