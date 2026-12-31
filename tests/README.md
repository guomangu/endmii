# Tests d’intégration


Le [test de synchronisation documentaire](browser/README.md#synchronisation-documentaire) complète `node --test tests/cloud-s3-guard.mjs` avec deux profils et un serveur HTTP local. La [résolution dans deux fenêtres](browser/README.md#résolution-de-conflits) se teste avec `node tests/browser/sync.mjs`. Le [test hors ligne](browser/README.md#hors-ligne) contrôle la reprise locale. Le [test de redémarrage](browser/README.md#redémarrage-du-serveur) contrôle le mode persistant facultatif.

Le [parcours de sauvegarde](browser/README.md#archive-des-notes) couvre la restauration d’une branche dans Documents après arrêt du serveur.
Le [laboratoire Drive](browser/README.md#drive-fictif) vérifie la création et la restauration de copies TXT et Markdown avec deux sessions propriétaires fictives. Le [guide de lancement](CLOUD_PILOTES.md#lancer) précise les limites de conservation.

Le [prévol DOCX](docx/README.md) reconnaît les formats et compare deux copies sans extraction ni conversion. La CI teste le corpus synthétique avec `python3 -B -m unittest discover -s tests/docx`.

Le [guide des pilotes](CLOUD_PILOTES.md) regroupe les commandes de lancement et de reprise. La [qualification locale](CLOUD_QUALIFICATION.md) sépare mesures, simulations et cibles encore non vérifiées.

Le [parcours PDF](studio/README.md#pdf) vérifie la sauvegarde séparée des notes, surlignages et tracés et leur restauration sur le PDF exact. Les [documents riches](../portable/documents/README.md#documents-riches) utilisent le même modèle dans les profils locaux et synchronisés. Le [studio](studio/README.md) couvre le projet, les échéances, le modèle riche et la copie PDF annotée dans un cadre isolé. Les recettes Node et Chromium sont incluses dans `ci.sh`.

Le [pilote chiffré entre navigateurs](team/README.md#trois-profils-chiffrés) utilise des kits de test hors serveur. Le [fil de commentaires](team/README.md#commentaires-ancrés) ajoute un profil sans droit d’édition du texte. La [présence temporaire](team/README.md#présence-temporaire) demande une activation dans chaque profil. La [recette d’invitation](team/README.md#inviter-camille) utilise un appareil initialement sans droit. Les nouveaux espaces sélectifs acceptent des [cartes à rôles configurables](team/README.md#membres-configurables). La [sauvegarde du relais](team/README.md#sauvegarde-et-reprise) permet la consultation hors ligne et la [reprise d’un transfert interrompu](team/README.md#reprendre-un-transfert-interrompu). Après [perte totale du relais](team/README.md#reconstruire-après-perte-du-relais), la reconstruction crée un espace indépendant. Un [secours chiffré](team/README.md#préparer-un-secours-indépendant) peut remplacer les kits perdus. La CI contrôle les trames et le retrait d’accès dans quatre profils Chromium. [La reprise](browser/README.md#reprise-des-profils-collaboratifs) contrôle les interruptions et le refus de rejeu après retrait. Les [instantanés](team/README.md#instantanés-yjs-vérifiés) sont vérifiés contre le journal complet avant utilisation d’une [preuve locale](team/README.md#réouverture-avec-preuve-locale). Le [journal structuré](team/README.md#journal-structuré) isole les blocs riches des flux texte.

La [démonstration interactive](team/README.md#essai-interactif) démarre avec `node tests/team/interactive.mjs`. Le [laboratoire de coédition](team/README.md) exécute trois clients Yjs et un relais local isolé sur données fictives. Installation avec `npm ci --prefix portable/team --ignore-scripts`, puis `node --test tests/team/demo.mjs`.

Le [pilote texte](../portable/documents/README.md) se vérifie avec `node --test tests/cloud-text.mjs` puis `node tests/browser/cloud-documents.mjs` sous Chromium. Voir [les parcours](browser/README.md).
Depuis la racine, `node --test tests/cloud-documents.mjs` contrôle les [versions personnelles](../portable/README.md#versions-personnelles) sur stockage simulé, y compris les courses, la restauration et les coupures.

Le [banc mixte Chromium](browser/README.md#charge-mixte) complète la simulation en exécutant les transferts chiffrés, la fermeture d’onglet et la coédition. Les [mesures et limites](CLOUD_QUALIFICATION.md#charge-mixte-du-drive) distinguent les deux protocoles.

Depuis la racine, exécuter `node --test tests/cloud-{conditions,mixed,storage}.mjs` dans Bash pour reproduire le lot 0 du cloud collaboratif. La CI simule les écritures concurrentes, la charge mixte et les limites du stockage local sur données synthétiques, sans réseau ni accès à un coffre réel. Voir la [décision](CLOUD_LOT_0.md) et les limites de ces mesures.

La CI vérifie les rangées de sagas et séries, les compteurs locaux et en ligne de 36 séries, la reconnaissance V5, les décisions de migration, le parcours Vidéos hors ligne et les trois centres sur le ZIP. Voir [les scénarios du client](../portable/tests/README.md).

`background.mjs` contrôle la reprise des blocs parallèles et les écritures Linux partielles après saturation. `native-boundaries.mjs` vérifie le masquage des champs privés avant capture, le retrait du style après capture et autorise uniquement la capture vidéo sans audio du scanner QR TV après clic. La CI exécute aussi les tests du catalogue et les corpus de dossiers et cinq scénarios Chromium sur le ZIP extrait, avec des services simulés.

Le contrôle **SEC-01** de [native-boundaries.mjs](native-boundaries.mjs) lance Chromium sur une page synthétique hors ligne. Avant `node --test tests/native-boundaries.mjs`, installer Playwright dans `tests/browser` et mettre en cache la version correspondante de Chromium. Le job indépendant `capture` démarre en parallèle de la validation Linux. Il compare en mémoire tous les pixels RGBA des [captures synthétiques](browser/capture-test.mjs) à une référence indépendante de 480 × 320 pixels. Ce contrôle inclut les marges opaques de 2 pixels CSS, les débordements des deux côtés et le témoin public. Les écarts sont localisés par région sans enregistrer les images. Voir la [préparation et les essais sous charge](browser/README.md#sec-01-masquage-des-captures).

Depuis la racine, `node --test tests/native-boundaries.mjs desktop/src/keyring.test.mjs` vérifie les garde-fous du microphone, les cinq ports WebView Android et le document principal autorisé pour le trousseau Linux. Les contrôles Android portent sur les sources, à compléter avec `android/verify.sh` sur l’APK final. La CI lance aussi `python3 -B packaging/test_preflight.py` pour contrôler les ressources Web, les scripts externes et des archives synthétiques, puis les [tests de confidentialité](../portable/tests/README.md).

Le parcours Chromium [windows-browser.mjs](../portable/tests/windows-browser.mjs) de `ci.sh` contrôle l’export du profil chiffré, le changement de port, l’import et l’oubli. Compléter avec les [tests du lanceur](../windows/README.md) et les [contrôles de distribution](../DEVELOPPEMENT.md#qualification-rc17).

Le [test HTTPS à froid](browser/README.md#ouverture-à-froid-via-https) mesure aussi le coût des requêtes CORS et vérifie le passage au centre Vidéos.
Le [test WebKitGTK](native/README.md#vidéo-du-drive-sous-webkitgtk) vérifie le flux MKV dans le moteur du bureau Linux. Le [banc de médias courts](native/README.md#médias-courts) compare le témoin local et le lecteur Drive.
`ci.sh` inclut les tests Node de sous-titres PGS, de tri, de prélecture et de sélection MP4. Avec le serveur de test et Chromium, `portable/tests/mp4-browser.mjs` vérifie le changement de fréquence réelle en mémoire et par plages. Le test `portable/tests/remux-browser.mjs` génère un MKV avec espace réservé de 2 Gio et un AVI, puis mesure la fréquence des pistes après déplacement. Voir [les parcours du client](../portable/tests/README.md) et [l’installation Web](../DEVELOPPEMENT.md#installation-et-débit).

Depuis la racine, `bash tests/app-link.sh` teste le filtre Android des liens sans SDK ni réseau (JDK 11+). La CI saute ce contrôle si le module `jdk.compiler` manque. La vérification du manifeste impose deux filtres distincts pour la commande vide `guuu://open` et le domaine HTTPS vérifié. Le filtre Java refuse les paramètres, fragments et chemins ajoutés à la commande. Le test croise 256 premiers octets d’IV et 256 derniers octets pour chaque forme de lien, puis vérifie les anciens formats, les domaines, les drapeaux et les versions refusées. Les vecteurs v2 couvrent aussi un relais distinct et le refus des substitutions de domaine ou d’empreinte. Des vecteurs supplémentaires couvrent les associations et partages S3 directs et leurs empreintes. Les classes temporaires sont supprimées à la sortie.

Depuis la racine du projet, lancer `cargo test --locked --test corpus`.
`corpus.rs` vérifie les lectures discontinues, les adresses au-delà de 4 Gio et la limite de `u64` via l’API publique. Aucun fichier de données ni accès réseau requis pour les scénarios.

`cargo test --locked --test lecture` couvre T06 sur pages simulées, la commande T10 locale et les fins de flux age autour des multiples de 64 Kio.

`cargo test --locked --test cache` contrôle la promotion et l’éviction LRU à la 33e page de 1 Mio, puis la relecture systématique des pages invalides sans restitution.

## Transfert autonome Linux

Après `(cd ui && npm run build)`, exécuter `node --test tests/background.mjs` depuis la racine avec 300 Mio libres. Le test démarre `target/transfer/runner.cjs` avec `mock-transfer.cjs` préchargé, sans réseau. Il crée un coffre factice, teste pause, annulation et reprise depuis un second processus, puis contrôle la confidentialité de l’état, le refus des liens et la protection des destinations existantes. Un second scénario interrompt une écriture à 174 616 576 octets, vérifie le refus d’un suffixe altéré et compare le fichier repris bloc par bloc. Les dossiers jetables sont créés sous `target/` puis supprimés.

## Réouverture et portabilité

`tests/ci.sh` contrôle la syntaxe et les tests unitaires du pont Linux (`desktop/src/keyring.test.mjs`) puis exécute les [tests portables](../portable/tests/README.md) Node et Chromium. Le serveur local éphémère ne sert que le client portable. Les essais utilisent des doubles S3 et un trousseau simulé, y compris pour les refus, la reprise après troncature et la restauration. Les contrôles système natifs et les essais sur fournisseur réel restent distincts.

Le [secours des journaux structurés](team/README.md#secours-des-journaux-structurés) couvre les documents riches, les annotations PDF et les projets hors ligne.

## Validation Linux

Pour retrouver un projet et un PDF annoté après une rotation, suivre la [reprise du Drive sur profil vierge](../collaboration/README.md#reprendre-le-drive-sur-un-profil-vierge).

La [recette de secours PostgreSQL et S3](../collaboration/README.md#secours-postgresql-et-s3) restaure le jeu synthétique sur un relais neuf, après arrêt de la source.

Le [Drive de laboratoire relié à Axum](../collaboration/README.md#espaces-depuis-le-drive) permet de créer des espaces et des documents avec des comptes fictifs. Lancer `bash collaboration/check.sh --drive` depuis la racine. Le Drive ordinaire reste indépendant du relais.

Les [tests de fiabilité Linux](browser/README.md#fiabilité-linux) couvrent la reprise du port des profils persistants et les captures masquées sous charge.


L’[éditeur Équipe sous Axum](../collaboration/README.md#essayer-léditeur) se teste localement dans plusieurs profils Chromium avec des kits temporaires sans jeton et une connexion OIDC simulée. [Choisir parmi quatre documents et définir leur format](../collaboration/README.md#choisir-le-format) avant la première publication. Voir l’[invitation nominative](../collaboration/README.md#invitation-nominative), le [retrait d’un appareil](../collaboration/README.md#retrait-et-rotation) et les [conditions de fermeture et de reprise](../collaboration/README.md#fermeture-et-reprise). Voir aussi le [transfert chiffré de notes](../collaboration/README.md#copier-une-note-entre-les-espaces).

Le [pilote PostgreSQL et Axum](../collaboration/README.md#validation-locale) possède un job distinct qui couvre les [messages v1 à v11](../collaboration/src/README.md#formats-et-transitions), les écritures concurrentes, les droits, l’archivage des projets et la reprise des [instantanés Yjs](../collaboration/src/README.md#instantanés-yjs) après redémarrage de PostgreSQL. Le [simulateur S3 local](../collaboration/src/README.md#stockage-objet-local) vérifie les requêtes signées et la reprise depuis le journal en cas de panne du stockage. Le test de [présence éphémère](../collaboration/src/README.md#présence-éphémère) vérifie aussi les départs, les rejeux et la disparition des curseurs au redémarrage du relais. Installer les dépendances des dossiers `portable/team`, `tests/studio` et `tests/browser` ainsi que Chromium avant de lancer `bash collaboration/check.sh`. Le [parcours OIDC](../collaboration/tests/README.md) emploie des identités fictives. Le [banc de charge local](../collaboration/tests/README.md#charge-et-reprise) contrôle la convergence après interruption du relais. Une [recette sur une note partagée](../collaboration/tests/README.md#concurrence-sur-une-note) teste aussi la reprise de 1, 5 et 20 éditeurs après expiration de leurs sessions.

Depuis la racine, `bash tests/ci.sh` utilise par défaut les caches locaux Cargo et npm, Chromium déjà installé pour Playwright et la base locale RustSec. Le script réinstalle les dépendances npm verrouillées, construit Vue, vérifie le formatage, compile, lance Clippy et les tests Rust des deux projets, puis contrôle l’aperçu sur le port local 1420 et audite les trois verrous Rust. Laisser ce port libre. Sous Linux, si `dbus-run-session` est installé, le script ajoute le test MPRIS normalement ignoré sur un bus privé. Il ne faut jamais le lancer sur le bus de session de l’utilisateur. Pour le reproduire isolément, exécuter `dbus-run-session -- env GUUU_ISOLATED_MPRIS=1 cargo test --manifest-path desktop/Cargo.toml --locked -j2 mpris::tests::isolated_bus -- --ignored --exact`. Les autres tests ignorés restent exclus.

La [CI](../.github/workflows/README.md) utilise Node.js 22.23.4, Rust 1.100.1 avec rustfmt et Clippy, cargo-audit 0.23.0 et les paquets natifs listés dans le workflow. Sur une machine Ubuntu de préparation, `bash tests/ci.sh --online` peut télécharger les dépendances, installer Chromium et ses bibliothèques système, actualiser RustSec et interroger le registre npm pour auditer les deux arbres JavaScript. L’audit npm est omis hors ligne. Les deux modes excluent les essais S3 et les profils natifs.

### Parcours du ZIP Web

La CI fournit à `tests/ci.sh` le chemin absolu de `guuu-web.zip` dans `GUUU_WEB_ZIP`. Pour rejouer une archive locale, utiliser `GUUU_WEB_ZIP=/chemin/guuu-web.zip bash tests/ci.sh --offline`. Si la variable est absente, le script construit localement le ZIP avec `packaging/web.sh`. Dans les deux cas, les ressources du client doivent correspondre à la révision Git courante. Une archive indiquée mais absente, liée symboliquement ou non conforme arrête la suite.

Le script extrait la copie vérifiée dans un dossier temporaire puis passe ce même dossier à `portable/tests/static-pwa.mjs`, `portable/tests/privacy-browser.mjs` et `tests/browser/views.mjs`. Ces trois parcours ne sont pas répétés sur les sources. Ils couvrent les trois chemins HTTPS, les contrôles de confidentialité et les cinq vues Web de T24. Le dossier temporaire est supprimé en sortie. Les 35 captures dans `target/views-zip/` restent à comparer avec les autres plateformes. Voir le [protocole Chromium](browser/README.md).

## Contrôles hors réseau

`cargo test --locked --test cli` vérifie le refus des arguments incomplets ou invalides sans configuration ni connexion. Les tests de `ranged.rs` contrôlent les réponses partielles en mémoire. Seul un essai explicite sur un bucket de test dédié permet de qualifier le fournisseur.

## Coffre Linux jetable

Lancer `tests/isolated.sh` avec Bash, Cargo, Python 3, OpenSSL, D-Bus, GNOME Keyring et un tmpfs accessible sous `/dev/shm`. Après compilation, le script démarre un bus privé avec un profil temporaire, déverrouille le trousseau par un mot de passe aléatoire transmis par tube, puis exécute le test ignoré `isolated_vault` et `guuu identity-demo`. Les sorties de ces deux commandes restent masquées. Ne pas définir `GUUU_ISOLATED` dans une session de bureau.

## Publication SQLite

`cargo test --locked --test publication` utilise une base temporaire par scénario. T04 synchronise deux écrivains sur des connexions distinctes. T05 ignore la réponse puis rouvre la base et réessaie la même publication. T07 remplace directement le pointeur par un ancien état ou celui d’un autre espace et vérifie aussi le refus d’un lecteur sans droit. Ces simulations locales ne mesurent pas les garanties d’un service distant.

## Partage logique

`cargo test --locked --test sharing` vérifie sur SQLite les espaces homonymes et la copie sans clé (T01/T14), les rôles, l’auteur, les doublons et l’époque (T09), puis l’accès avant et après révocation (T08). Le contrôle porte sur les appareils et les objets chiffrés. Le retrait des droits physiques S3 reste indépendant.

## Interface

Voir [les contrôles Playwright](browser/README.md) pour l’aperçu, les sessions réelles en profil isolé et la [matrice des actions](browser/ACTIONS.md).

## Restauration du bureau

Après compilation de [l’interface](../ui/README.md), lancer `tests/recovery.sh` avec les dépendances du [bureau](../desktop/README.md) et du coffre jetable ci-dessus. Le script respecte `CARGO_TARGET_DIR` et crée une session D-Bus et un trousseau temporaires sous un profil en mémoire. Le test ignoré `isolated_recovery` doit uniquement être lancé par ce script.

Le test sauvegarde un objet synthétique, retire la clé et le profil d’origine, puis compare les octets restaurés sur un profil neuf. Il vérifie le refus de sauvegarder un profil ouvert ainsi que le rejet d’un lien symbolique, d’un objet tronqué ou altéré, d’une phrase incorrecte et d’un écrasement. La phrase est générée en mémoire. Prévoir le coût de scrypt en mode debug. Cette vérification locale ne couvre pas la migration entre fournisseurs.

## Compatibilité des signatures

`cargo test --locked --test signatures` vérifie le format historique `guuu-device-v1` avec la graine hexadécimale publique du premier vecteur [RFC 8032 §7.1](https://www.rfc-editor.org/rfc/rfc8032.html#section-7.1). Le test compare la clé publique et la signature du message vide puis vérifie le rejet des altérations du message et de la signature. L’identité age est éphémère et reste en mémoire.

## Import mixte natif

Le [test de fenêtre Mon Drive](native/README.md#fenêtre-mon-drive) vérifie séparément le cycle de vie du client portable. Le [parcours Linux](native/README.md) contrôle automatiquement l’import GTK et les lecteurs après relance sur profil local isolé. Le contrôle S3 manuel reste distinct.

## Publication et partage entre trois appareils

`cargo test --locked --test real_space` exécute uniquement le parcours SQLite temporaire. Deux propositions chiffrées issues du même état sont publiées en concurrence sur des connexions distinctes. Le test exige un conflit explicite, rejoue la publication gagnante avant et après révocation et vérifie que le lecteur conserve l’accès tandis que le contributeur révoqué ne peut plus déchiffrer le catalogue.

Le cas ignoré `real_space` écrit sur un fournisseur réel. Le réserver à un bucket de test dédié. Le coordinateur fournit `GUUU_REAL_CONFIG` (chemin absolu du fichier privé) et `GUUU_REAL_SPACE` (32 octets aléatoires neufs encodés en 64 caractères hexadécimaux minuscules). Aucune valeur par défaut. La commande explicite est `cargo test --locked --test real_space real_space -- --ignored --exact`. Les objets sous `guuu-tests/<espace>/` persistent après le test. Le scénario ne supprime rien et ne vérifie pas le retrait des droits physiques S3.

## Partage sur le bureau

Pour Partage, le [parcours Playwright](browser/README.md) couvre uniquement la navigation en aperçu vide. Pour qualifier le [partage natif](../README.md#partager-des-textes-et-des-fichiers), réserver trois profils jetables et une destination S3 de test explicitement autorisée. Ces opérations créent des objets distants. Ne pas journaliser les cartes, les invitations ou les codes.

Vérifier sur les profils propriétaire, contributeur et lecteur le refus d’une empreinte incohérente, l’absence de dépôt pour le lecteur, la limite de 65 536 octets UTF-8 et l’absence du texte avant approbation. Après publication, actualiser et comparer le texte sur les trois profils. Vérifier le refus d’un second traitement du même dépôt. Fermer puis rouvrir le coffre et contrôler le maintien de la dernière révision. Révoquer un appareil, publier un autre texte et contrôler que seul l’appareil conservé y accède avec le propriétaire. Tester les droits physiques séparément avec des identités S3 distinctes.

Pour qualifier une pièce jointe, importer une vidéo WebM synthétique dans le coffre du contributeur, la déposer et transmettre son code au propriétaire. Après publication, fermer les profils du propriétaire et du contributeur. Dans le profil du lecteur, contrôler le démarrage et les sauts avant et arrière. Vérifier la fermeture du lecteur et le refus de réutiliser le code de dépôt. Contrôler que les nouveaux objets `media/<nonce>/payload.age` et `media/<nonce>/manifest.age` restent sous le préfixe de l’espace jetable. Tester séparément un document texte saisi pour écarter une confusion entre les deux parcours.

Avant de lancer les parcours sur le port 1420, `ci.sh` vérifie la [fermeture des requêtes interceptées](../portable/tests/guarded-routes-browser.mjs) dans Chromium avec son propre serveur temporaire sur la boucle locale. Voir la [recette du client portable](../portable/tests/README.md#autres-parcours).

Avant les builds Rust, ci.sh teste également le client portable. Un serveur statique temporaire limité au client sur 127.0.0.1:1420 sert les parcours Chromium de formulaire, lecture, repères, vérification hors connexion et [passage ordinateur-mobile sur S3 simulé](../portable/tests/README.md). Aucun accès S3 requis.

La CI exécute aussi le transfert V2 par blocs sur disque et le test Chromium du dossier privé, sans aucune clé de stockage.

Pour les invitations, la CI vérifie aussi iam.mjs, invitation.mjs et invitation-browser.mjs hors réseau. Les refus IAM effectifs exigent des identités indépendantes chez le fournisseur.

## Permissions physiques S3

Les [contrôles T02 et T03](permissions/README.md) préparent un plan et trois politiques de membre sans réseau. La qualification réelle est distincte et exige quatre identités et un bucket jetable dédié.

## Référence RC17

Pour T22, dans un checkout contenant aussi la RC17, lancer `bash packaging/validate-upgrade.sh --check-only` pour vérifier la présence des deux révisions. Lancer ensuite `bash packaging/validate-upgrade.sh` pour exercer la mise à niveau et la restauration. Le script ne télécharge aucun historique. Cette qualification est distincte de la CI superficielle.

Exécuter `node --test tests/rc17-access.mjs` pour les accès simulés et suivre le [protocole Chromium](browser/README.md#référence-rc17-du-client-portable) pour les captures. Pour la compatibilité des profils Windows, voir [le test de portabilité](../portable/tests/windows-browser.mjs).

## Pochettes et transitions audio

`node --test portable/tests/{audio-tags,artwork,appearance}.mjs` vérifie les métadonnées, le cache et les préférences d’affichage. La suite `tests/ci.sh` exécute aussi `node portable/tests/artwork-browser.mjs` avec Chromium et le serveur local du client portable. FFmpeg doit fournir les encodeurs libmp3lame et PNG. Le test génère un MP3 de 30 secondes avec pochette intégrée et supprime le répertoire temporaire après lecture.

Le scénario T16 passe d’une piste dont le cache répond tardivement au morceau illustré, puis à une piste sans métadonnées. Il contrôle le texte non interprété, la miniature, la durée en mode réduit, les informations génériques de Media Session et l’absence de recherche de voisin à la racine invitée. Les contrôles natifs et l’écran verrouillé physique demandent une validation distincte.

`app-link.sh` exécute les vecteurs de `AppLinkTest.java`, y compris GUUU1 et GUUU2. `ci.sh` lance les [tests portables](../portable/tests/README.md) et les contrôles du [bureau natif](native/README.md).

Le groupe Chromium de `ci.sh` inclut la sélection de dossier. Avec Firefox installé par Playwright, `GUUU_TEST_FIREFOX=1` ajoute six parcours de partage, association, transfert de profil et sélection de dossier. Voir les [tests portables](../portable/tests/README.md#codes-consentement-et-grands-partages).

La CI exerce aussi le collage GUUU2 depuis une origine locale vers le ZIP extrait avec S3 simulé et les cas AVI, MKV et reprise du lecteur. Pour reproduire le collage, exécuter `GUUU_TEST_WEB_ROOT=/chemin/du/zip-extrait node portable/tests/direct-pairing-browser.mjs`. Définir aussi `GUUU_TEST_SENDER_ROOT` pour utiliser les modules d’un ancien Drive.

### Retour au client RC55

Depuis la racine avec Node 22, Git et tar, lancer `node tests/pub-compat.mjs --bench`. Le dépôt doit contenir le commit local SHA-256 `b003236`. Un processus lance ses modules extraits par git archive dans un répertoire temporaire et prépare deux comptes fictifs v1 et v2. Trois processus relisent les mêmes objets avec le moteur historique, le moteur courant et le moteur historique. Les inventaires SHA-256 et les octets en clair sont contrôlés. Fetch est interdit, les appels sont comptés à l’interface S3 simulée. Ce test ne couvre ni IndexedDB ni le pont natif. L’option de mesure alterne dix ouvertures par moteur et échoue au-delà de 10 % de régression médiane.
Avec Playwright installé dans tests/browser, ajouter `--browser` à la place de `--bench` pour contrôler les deux comptes dans le même contexte Chromium, les schémas IndexedDB historiques, les requêtes interceptées et le refus de lecture après verrouillage.

`bash tests/app-link.sh` vérifie aussi le routage Android des enveloppes
`#pub1=` et le refus des origines non officielles, versions inconnues et encodages invalides.

`node tests/pub-volume.mjs` lance trois processus Node indépendants avec un relais simulé et un stockage temporaire chiffré sous target (prévoir 6 Gio libres). Les deux premiers comparent un flux binaire de 410 Mio environ à un flux dix fois plus grand franchissant la frontière 4 Gio. Le troisième vérifie la pagination de 10 000 fichiers. La mémoire maximale est celle du processus, la latence inclut ouverture et déchiffrement du premier bloc. Les données binaires de charge ne sont pas un film décodable. Voir [la recette WebM](../scripts/README.md).

La [copie personnelle vers équipe](browser/README.md#transfert-personnel) est couverte par [les tests de format](cloud-transfer.mjs) et par Playwright.

Le [transfert riche](../portable/documents/README.md#transfert-riche-dans-les-deux-sens) crée une copie indépendante. La [navigation locale entre Documents et Équipe](../portable/team/README.md) exige l’option `--team` et verrouille chaque session avant de changer d’espace.

Le [transfert Drive vers Notes](../portable/documents/README.md#transférer-une-version-du-drive-vers-les-notes) est vérifié par `node tests/browser/drive-transfer.mjs` après installation des dépendances des pilotes.

Le [journal PDF partagé](team/README.md) fonctionne uniquement dans le pilote local avec les kits de test.

Le [journal des projets](team/README.md#journal-des-projets) teste les tâches, leurs [descriptions Yjs](team/README.md#descriptions-yjs), leurs révisions et les conflits entre profils du laboratoire.

Le [projet partagé](../portable/team/README.md#agenda-partagé) réutilise le moteur du Studio. Le contrôle global de révision et la fusion ICS sont testés dans le client Équipe.
Le [parcours avancé](browser/team-advanced.mjs) vérifie les dépendances, les discussions et la lecture seule après archivage.
Le [tableau partagé](browser/team-board.mjs) teste les déplacements au pointeur et au clavier et la progression des jalons.
Le [test de liaison entre note et tâche](browser/team-links.mjs) vérifie les accès distincts dans le laboratoire combiné. Il attend que l’administrateur voie le lien avant d’archiver le projet.
Le scénario [rappels locaux](browser/team-reminders.mjs) contrôle la reprise et la révocation avec une horloge pilotée.

La [reconstruction structurée](team/README.md#reconstruction-structurée) vérifie la réouverture et la poursuite du travail dans un espace indépendant.

Le [test de reprise après arrêt forcé](team/rebuild-resume.test.mjs) contrôle la publication des kits et du relais selon la [procédure de reprise](team/README.md#reprendre-une-reconstruction-interrompue).
