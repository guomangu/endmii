# Vérification du client portable

Le scénario `windows-browser.mjs` interdit le stockage des profils dans IndexedDB et contrôle les magasins d’ancres et d’index chiffrés. Il importe un fichier avant l’export du profil. Sur un second port, il exige le blocage si l’événement du journal manque, puis la réouverture avec le fichier visible après restauration de cet événement.

Le test `node portable/tests/catalog-v5-browser.mjs` ouvre « Bleach 3 épisodes » dans le groupe « Bleach » et vérifie hors ligne la lecture de l’épisode 168 à 1 366 et 390 pixels de largeur. La même série apparaît dans plusieurs groupes.

Le test `node portable/tests/catalog-parents-browser.mjs` couvre aussi les 26 cartes du scénario James Bond, le chargement différé du JPEG final et les 36 cartes d’un dossier de films. Pour la revue locale, `--html --films` produit le scénario synthétique à servir avec les ressources portables.

Pour la navigation depuis un épisode ou une œuvre vers sa série ou sa saga, lancer `node portable/tests/catalog-parents-browser.mjs`. L’option `--html` écrit une page synthétique sur la sortie standard à servir à la racine des ressources portables locales.

Pour la file du lecteur, lancer `node portable/tests/catalog-player-browser.mjs` avec FFmpeg et libvpx. La vidéo WebM passe du 24ᵉ au 25ᵉ épisode, puis le test vérifie les deux boutons de navigation. `catalog-upgrade-browser.mjs` exerce le choix de version en ordre de diffusion. Pour la synchronisation profonde, utiliser le rôle `mixed` avec la commande multi-plateforme ci-dessous. La publication unique doit rendre la même saga et les mêmes files sur les trois moteurs.

Lancer `node --test portable/tests/catalog-deep.mjs` puis `node portable/tests/catalog-deep-browser.mjs` pour contrôler le coffret mixte dans les deux ordres, la sélection limitée et la lecture au milieu de la série sur ordinateur et mobile.

Lancer `node --test portable/tests/catalog-{viewport,art,format}.mjs` puis `node portable/tests/catalog-rails-browser.mjs`. Le parcours Chromium défile vers un JPEG local, repart hors écran puis revient. Il exige zéro lecture au départ et une seule lecture au total. Le scénario sans argument de rôle de `catalog-platforms.mjs` vérifie qu’un seul appareil lit le bloc Matroska synthétique et que les trois obtiennent les mêmes dimensions et langues.

## Collections et métadonnées

Lancer `node --test portable/tests/catalog-{chaos,collections,recognition,automatic,knowledge,online,summary}.mjs`. Le test `catalog-chaos.mjs` examine 2 400 variantes puis inverse leur ordre avec une analyse par blocs. Les assertions portent sur le titre réellement admissible, l’année et les regroupements. Les jeux synthétiques couvrent les préfixes de diffusion, les séries de 95 vidéos avec ou sans titre et année, les captures personnelles et la distinction entre ordre local et identité publique. Le scénario de 46 films avance une horloge simulée entre les réponses et exige 50 départs, 4 associations conservées et 1 rejet localisé.

Le test de collections distingue les MKV Bond et Pixar des annexes. Il couvre aussi 95 animations numérotées et les épisodes One Pace dont le numéro recommence à chaque arc. Les lots de 26 et 28 œuvres sont synthétiques. La migration depuis la grammaire 18 pour un titre contenant « Movie » est couverte par `catalog-login-browser.mjs`. Dans `catalog-platforms.mjs`, contrôler également les identifiants et libellés des deux pays, le studio et la description P179 après chaque transfert et correction.

## Connexion et analyse

Depuis la racine, lancer `node portable/tests/catalog-login-browser.mjs` avec Chromium et Playwright. Le test compare les phases, les requêtes simulées et la série associée au démarrage et via la commande Analyser. Il vérifie également la reprise à budget constant, le retour après épuisement, la relance volontaire et un changement du Drive. Une fiche inconnue à la version 16 de la grammaire vidéo est également réexaminée une seule fois après mise à jour. Le coffre chiffré est synthétique. Le test intercepte toutes les requêtes.

Lancer `node portable/tests/catalog-budget-browser.mjs` pour simuler cinq films reportés sans appel réseau. La hausse du budget local de 1 à 2 doit autoriser une seule requête avec la même tâche et les mêmes fournisseurs.

## Échanges entre trois moteurs

Exécuter depuis la racine sur Fedora avec Playwright, Python PyGObject, GTK 3, WebKit2 4.1, Xvfb et adb. Utiliser uniquement un émulateur Android jetable démarré avec le navigateur de test AOSP `org.chromium.webview_shell`. Remplacer le numéro de série par celui du simulateur de test.

```bash
node portable/tests/catalog-budget-browser.mjs
node portable/tests/catalog-rescan-browser.mjs
dbus-run-session -- xvfb-run -a node portable/tests/catalog-platforms.mjs emulator-5594
```

Le premier test utilise un registre de crédits synthétique et 65 œuvres. Le deuxième contrôle le changement de tâche et la reprise. Le troisième expose les modules du client et un coffre synthétique en mémoire uniquement sur la boucle locale avec un préfixe aléatoire. Il crée puis retire une redirection adb. Chromium lance une analyse, GTK modifie un titre et Android le corrige pendant une attente. Le test exige les mêmes données et cartes sur les trois profils, sans nouvelle analyse. Le retour au premier plan est simulé. `catalog-multi-browser.mjs` mesure séparément le délai périodique réel.

Pour tester chaque moteur comme source de la fiche, ajouter successivement `web`, `fedora` et `android` comme dernier argument à la commande `catalog-platforms.mjs`. Les trois profils autorisent la recherche automatique. Le profil choisi ouvre une sélection autorisée et interroge un fournisseur simulé. Le titre nettoyé, l’année de première sortie, l’identifiant, le résumé et la réalisation doivent être reçus par les trois moteurs. Deux corrections manuelles successives doivent conserver les métadonnées. Le test exige trois appels sur le profil émetteur et aucun sur les deux autres. Quand Android reçoit la fiche, le test maintient aussi une file en attente.

Avec l’argument `mixed`, vérifier aussi la navigation de la série vers le film associé et la file ordonnée dans les trois moteurs. Les tests `catalog-store.mjs` couvrent les mises à jour concurrentes d’un épisode double et la protection d’un résumé volontairement absent.

## Catalogue partagé

Vérifier dans `catalog-sagas.mjs` que les 26 films de James Bond restent ensemble malgré deux sous-ensembles de 13 et 12 titres. Contrôler les épingles, les retraits et l’ordre manuel. Les tests de format distinguent les mesures et les pistes identifiées des indications de nom de fichier. Vérifier également l’accès aux détails de gestion en bas de page.

Depuis la racine, utiliser Node avec Web Crypto et Chromium comme pour la [réanalyse](#réanalyse-du-catalogue). Les trois contextes Playwright ont des bases indépendantes. Le stockage distant et les fournisseurs sont simulés. Le parcours ordinaire attend réellement le contrôle périodique de 45 secondes. Le mode sagas retarde la réponse du centre Vidéos et vérifie l’ordre à l’écran sur A, B mobile et C reconnecté. Le test de compatibilité prend en argument le répertoire extrait du ZIP RC29.

```bash
node --test portable/tests/catalog-{sagas,api,store,summary,job,knowledge,refresh-fields}.mjs
node portable/tests/catalog-multi-browser.mjs
node portable/tests/catalog-multi-browser.mjs --sagas
node portable/tests/catalog-compat.mjs target/rc29/web
for n in 1000 10000 100000; do
  node --expose-gc --max-old-space-size=3200 portable/tests/catalog-multi-bench.mjs --measure "$n"
done
```

Le banc démarre un processus par volume et rouvre le catalogue à chaque passage. Il mesure le pic mémoire cumulé du processus et les octets de contenu chiffré hors en-têtes et réponses de listage. Les fournisseurs sont désactivés. Voir les [résultats et limites](../../MEDIA_V2.md#catalogue-partagé-et-sagas).

## Réanalyse du catalogue

Depuis la racine du projet, avec Chromium et Playwright installés dans [tests/browser](../../tests/browser/README.md), exécuter les commandes suivantes.

```bash
node --test portable/tests/catalog-{api,art,automatic,centers,engine,job,knowledge,relations,store,summary}.mjs portable/tests/{concurrent,audit-rc38,catalog-refresh-fields}.mjs
node portable/tests/catalog-drive-browser.mjs --rescan
node portable/tests/catalog-rescan-browser.mjs
node portable/tests/catalog-drive-browser.mjs --ambiguous
node portable/tests/catalog-drive-browser.mjs
node portable/tests/catalog-storage-bench.mjs
```

La reproduction `audit-rc38.mjs` vérifie les passages successifs sur Horizon, la conservation d’E01 et la séparation des images de source et d’œuvre avec un cache en mémoire.

Les tests automatiques Wikidata simulent un film et un album déjà identifiés. Ils vérifient l’ajout d’un genre sans recherche de titre, la conservation du résumé et l’absence de requête au passage suivant.

Le premier parcours Chromium passe par le bouton du Drive avec un ajout distant et une réponse TVmaze retardée. Le second contrôle les lignes chiffrées sur trois passages, les cartes de fichier et leur détail (miniature propre à E02, aucune image sur E03, retour au fichier sélectionné), la reconnexion, la réouverture et le refus étendu aux nouveaux épisodes. Les vues de 390 et 1 366 pixels simulent deux largeurs de navigateur. Les captures locales sont générées sous `target/qa-v4/`, hors Git. Le test de charge compare les signatures classées encore valides sur 100 000 fichiers. Ces scénarios n’utilisent ni compte utilisateur ni fournisseur réel.

La suite `catalog-store.mjs` simule deux appareils, leur réouverture et des réponses simultanées sur un épisode réaffecté. Elle contrôle aussi les verrous et la stabilité de la génération à contenu et point de reprise identiques.

## Autres parcours

Pour les rangées complètes, lancer `node --test portable/tests/catalog-{page,relations,grammar,job}.mjs` puis `node portable/tests/catalog-rails-browser.mjs`. Sur une grande page, vérifier que les rangées éloignées restent vides au premier affichage. Faire défiler une rangée horizontalement, quitter la zone puis revenir. Contrôler la libération des images des cartes retirées et la restauration de la position horizontale. Vérifier aussi le dernier des 22 films américains parmi 39 films de 8 pays sans ouvrir la grille, la dernière série, le retour aux cartes et l’ouverture de chacune des sagas. Contrôler les liens vers les studios, les réalisateurs et les genres, la provenance du texte et le retour à la saga.

Lancer `node --test portable/tests/catalog-{summary,automatic,page}.mjs` puis `node portable/tests/catalog-anime-browser.mjs` pour vérifier 108 sources, 36 séries et sept identités admissibles à une recherche. Les titres sont fictifs.

Pour Médias V5, lancer `node --test portable/tests/catalog-{v5,grammar,format,repair,job,automatic,page}.mjs` puis `node portable/tests/catalog-v5-browser.mjs`. Le jeu reconstitué à partir de l’audit et les 14 entrées de contrôle sont synthétiques. `V5_REFERENCE` accepte une URL locale de répertoire de modules de référence. Le scénario Chromium vérifie la réouverture puis la sélection hors ligne de la bonne source, sans décoder la vidéo.

Pour Médias V4, lancer `node --test portable/tests/catalog-page.mjs` puis `node portable/tests/catalog-v4-browser.mjs`. La projection couvre les appartenances et l’unicité par rangée jusqu’à 50 000 entrées. Le parcours Chromium contrôle les familles, les filtres et les retours hors ligne à 320, 390, 768 et 1 366 px. Vérifier le regroupement par dossier avec `node --test portable/tests/catalog-parent.mjs` et le menu latéral, les rôles et les épisodes avec `node portable/tests/catalog-drive-browser.mjs`. `node --test portable/tests/catalog-centers.mjs` vérifie les sélections et `node portable/tests/catalog-centers-browser.mjs` ouvre les trois centres sans analyse préalable puis une image chiffrée, avec captures sous `target/qa-centers/`. Les autres captures restent dans `target/qa-v4/` hors Git. Les tests historiques ouvrent **Gérer la bibliothèque** pour couvrir les actions avancées.

Depuis la racine avec le commit a302211 disponible, lancer `node portable/tests/catalog-upgrade-browser.mjs`. Chromium vérifie la migration depuis les modules RC31, l’absence de restauration globale, la réanalyse cumulative, le reclassement, la création à neuf, le choix de version, la diffusion vérifiée et le retour hors ligne aux deux largeurs. Les captures synthétiques restent sous `target/qa-rc32/`, hors Git. Compléter par les scénarios de consentement et de diffusion ci-dessous.

Depuis la racine, `node portable/tests/relaunch.mjs` impose un envoi séquentiel pour interrompre la connexion après un seul bloc confirmé et vérifier la reprise après réouverture. Compléter avec `node --test portable/tests/parallel-upload.mjs` pour les transferts concurrents.

Depuis la racine, lancer `node portable/tests/catalog-drive-browser.mjs` pour la séparation Drive/Médias, la stabilité pendant le classement de 16 000 fichiers et le consentement. Ajouter `--ambiguous` pour contrôler la confirmation d’une seule série homonyme. Utiliser CATALOG_WEB_DIR pour le ZIP extrait. `node --test portable/tests/catalog-automatic.mjs` vérifie les décisions hors réseau. `ENDMII_LIVE_PUBLIC=1 node portable/tests/catalog-public-live.mjs` contacte les services publics avec des exemples fixes. `node portable/tests/catalog-families.mjs chemin/vers/watcher-compilé` compare 432 noms avec les modules de référence décrits dans [la recette](../../MEDIA_V2.md).

Le parcours Chromium de `catalog-browser.mjs` contrôle le rendu et la navigation. Le scénario Drive couvre les ajouts du journal distant et la progression des appels. `node portable/tests/catalog-folders.mjs` teste les partitions de six séries. La [recette RC31](../../MEDIA_V2.md#essais-rc31) explique comment comparer les modules locaux de référence.

Boutique France — `node --test portable/tests/catalog-shop.mjs` puis `node portable/tests/catalog-shop-browser.mjs` avec réponses simulées. Avec le serveur de développement sur 127.0.0.1:1420, `ENDMII_LIVE_ITUNES=1 node portable/tests/catalog-shop-live.mjs` autorise une seule requête réelle pour Mozart.

Pour le [diagnostic multiplateforme](../../QUALIFICATION.md#diagnostic-après-la-rc18), lancer `node --test portable/tests/{account,access-file,direct-sharing,links,opening,journal-index,refresh-rights}.mjs` sous Bash. Les volumes de 1 et 5 To sont des métadonnées en mémoire. Les tests de registre vérifient 20 puis 21 accès, 50 puis 51 fiches, 16 002 références, le refus de pages inversées et le maintien de la génération précédente quand les écritures sont désactivées. `direct-pairing-browser.mjs` teste une image réelle avec résultat optique simulé. `verify.mjs` contrôle également le report d’un lien hors réseau sans perte de la saisie.

Avec le serveur local sur 127.0.0.1:1420, exécuter `node portable/tests/policies-browser.mjs`, puis les suites `keyring-browser.mjs`, `password-browser.mjs` et `direct-pairing-browser.mjs` du même dossier. Le helper `validated-consent.mjs` vérifie le domaine du coffre, le choix initial désactivé pour la confirmation et la remise à zéro après décision. Ces scénarios distinguent l’enregistrement du profil du consentement local au mot de passe. Ils couvrent l’absence d’écriture avant décision, l’accord, le refus par bouton ou Échap, la rotation, l’association et le kit reçu sur un autre navigateur. Le trousseau Linux et le gestionnaire HTTPS sont simulés, y compris les refus d’écriture. Vérifier aussi la tentative silencieuse unique, le verrouillage persistant, la reprise ponctuelle sur HTTPS et la réactivation explicite avec le trousseau. Le test Linux rouvre les fenêtres dans un même contexte pour préserver le repère local v2. Exécuter `node --test portable/tests/auto-login.mjs` pour la génération, l’origine et les réponses tardives.

Avec ce même serveur et S3 simulé, `node portable/tests/settings-secrets.mjs` contrôle l’effacement des secrets à la fermeture des rubriques Stockage, Sécurité et Sauvegarde et au changement de destination entre Partages et Fichiers.

Depuis la racine, `node --test portable/tests/security.mjs` contrôle la séparation des coffres, les caches et les droits historiques v1/v2 sur une simulation partielle des politiques S3. Avec Chromium et les dépendances de `tests/browser`, lancer `node portable/tests/privacy-browser.mjs` sans serveur. Un dossier Web extrait contenant `index.html` peut être fourni en argument. Les valeurs synthétiques marquées permettent de chercher les fuites dans les traces et les stockages inspectés. Ces essais ne couvrent ni les autorisations effectives du fournisseur ni les rapports de plantage natifs.

Avec le serveur local sur 127.0.0.1:1420, `node portable/tests/profile-transfer-browser.mjs` bloque un PUT synthétique du premier profil, passe au second et vérifie que la file et le fichier restent dans le premier stockage. Une nouvelle session Chromium sans catalogue local rouvre le coffre avec les coordonnées manuelles. Elle reçoit une variante HTML de qualification qui coupe uniquement l’import des fichiers d’accès. Le scénario vérifie le sélecteur, le dépôt et l’absence de réactivation par URL ou stockage local. Il contrôle la disponibilité des champs de collage et de sauvegarde. Les scénarios dédiés valident les contenus. Ce test ne simule ni effacement à distance ni révocation chez un fournisseur réel.

Avec le serveur local sur 127.0.0.1:1420, `node portable/tests/windows-browser.mjs` simule le marqueur HTML du lanceur Windows et deux ports distincts. Chromium ferme le premier processus, puis importe le fichier chiffré sans stocker le profil dans IndexedDB. Le scénario vérifie aussi le refus d’un fichier contenant un indicateur automatique, le mauvais mot de passe avant tout accès S3 et l’oubli. Les scénarios Windows et Linux déclenchent des événements synthétiques `pagehide` et `pageshow` avec `persisted` pour vérifier le verrouillage au retour historique. Ils ne qualifient ni les caches réels des navigateurs ni Windows natif. `node --test portable/tests/local-profiles.mjs` vérifie également la fermeture et le remplacement du canal Android simulé.

Avec le serveur 1420, `node portable/tests/migration-browser.mjs` réalise une migration v2 entre deux stockages simulés. Le double S3 fournit les tailles et refuse le second PUT conditionnel (412, premier contenu conservé) avant la confirmation. Le scénario vérifie les octets, la bascule explicite, la rotation de la paire S3 et la restauration de l’enveloppe manquante depuis un kit exporté. Il ne valide ni les quotas ni le comportement d’un fournisseur réel. Compléter par `node --test portable/tests/{owner-kit,migration-engine}.mjs` sous Bash.

Avec le serveur 1420, `node portable/tests/v2-browser.mjs` vérifie l’annulation par Échap sans écriture, le consentement avant publication, le descripteur canonique, puis désactive la création v2 avant de vérifier la réparation explicite du descripteur manquant sur une copie simulée, la modification, la reprise et la récupération. `node --test portable/tests/descriptor-v2.mjs` contrôle également les interruptions, la liaison cryptographique et les invitations. La découverte couvre les deux racines, y compris si une seule est autorisée.

Sans serveur, `node portable/tests/discovery.mjs` vérifie la pagination, les références v1/v2, le refus LIST et une redirection HTTP 307 simulée. Chromium doit limiter les GET signés à l’origine approuvée et ne jamais suivre la redirection. `node --test portable/tests/account.mjs` vérifie notamment qu’un listing refusé ou en panne interdit toute écriture lors de la connexion, de la récupération, de la création et de l’activation. Les essais du client commun ne qualifient pas les moteurs des applications installées.

Avec le serveur local sur 127.0.0.1:1420, exécuter `node portable/tests/moved-browser.mjs` (copie v1 intacte, autre origine, région et accès, choix explicite, profil, refus d’un journal tronqué, téléchargement et récupération). `node --test portable/tests/journal-anchor.mjs` couvre les ajouts, la substitution et la troncature v1 et v2. Le second scénario navigateur refuse toute écriture et toute requête vers la source après la copie. `node --test portable/tests/moved-invitation.mjs` couvre les invitations déplacées sans serveur. Les trois parcours utilisent des données fictives.

Avec le serveur local ci-dessous, lancer `node portable/tests/local-browser.mjs` depuis la racine pour vérifier la création, le redémarrage réel de Chromium (profil temporaire), le refus local sans requête S3, la reprise, le verrouillage, la désactivation de la mémorisation et l’oubli. Une opération préparée dans un second onglet doit échouer après l’oubli. `mock-s3.mjs` isole les accès réseau de ce scénario et de `s3-drive.mjs`. Exécuter également `node --test portable/tests/local-profiles.mjs` pour le format local, le transfert en mémoire sans écriture avant validation du propriétaire, les conflits de génération et les contrôles cryptographiques.

Avec le serveur local 1420, `node portable/tests/password-browser.mjs` simule HTTPS et le gestionnaire de mots de passe dans Chromium. Il vérifie l’absence d’API, l’exclusion de la WebView Android, les consentements séparés à la création et sur profil existant, le refus, l’annulation, le rejet d’un identifiant étranger et les deux commandes du gestionnaire. « Remplir avec le gestionnaire » renseigne le champ sans ouvrir le Drive ni contacter le stockage. « Déverrouiller avec le gestionnaire » ouvre le Drive après validation. Si une saisie est en cours, cette seconde commande la préserve et demande de l’effacer avant de solliciter le gestionnaire. Le test recherche les secrets factices dans IndexedDB et les stockages Web. Il ne valide pas la conservation par un gestionnaire réel ni sa synchronisation. Compléter par `node --test portable/tests/browser-password.mjs`.

`node portable/tests/keyring-browser.mjs` injecte le véritable script `desktop/src/keyring.js` dans Chromium à chaque ouverture et simule le gestionnaire WebKit en mémoire. Le test vérifie l’URL exacte, les deux consentements, la confirmation du secours, la suspension, la détection et la revérification du trousseau, l’activation depuis le profil verrouillé et les réglages, la désactivation de l’automatisme, un échec de suppression suivi d’une nouvelle tentative, l’oubli et la récupération ciblée après un refus du trousseau. Il ne valide ni WebKitGTK ni le trousseau système.
`node portable/tests/form.mjs` vérifie également les modules chargés avant connexion. À 320 px, il teste les propositions Amazon S3 et IDrive e2 à partir d’une adresse par chemin. Avant accord, connexion et recherche sont refusées sans appel externe ni brouillon. Le clic dédié efface les clés, le mot de passe, le préfixe et le choix de mémorisation. Le banc contrôle la correction manuelle de la région, les propositions périmées, les chemins invalides, les domaines trompeurs, la remise à zéro et les anciennes saisies par nom d’hôte ou bucket IDrive séparé. Servir la racine sur 127.0.0.1:1420.
Le test [WebKitGTK](../../tests/native/README.md#vidéo-du-drive-sous-webkitgtk) réutilise le MKV de `remux-browser.mjs --webkit-sample` et sa variante `--ac3` pour contrôler la conversion Opus. Le test `remux-flow.mjs` simule les durées de lots répétées par WebKitGTK.
`node --test portable/tests/sort.mjs` contrôle les deux sens du tri et les lectures du même jour à la seconde près.
Depuis la racine avec Node 22.23.4, lancer `node --test portable/tests/pure.mjs`. Le test vérifie les enveloppes de compte et de récupération, le refus des données altérées ou déplacées entre contextes, un vecteur SigV4 synthétique et la convergence du journal. Aucun fournisseur contacté.

Pour l’ouverture, `node --test portable/tests/{pure,transfers}.mjs` simule les refus LIST et GET, vérifie la lecture de tous les événements et les plafonds de concurrence (16 initialement sur grand écran à pointeur fin avec réseau compatible, 8 sinon). Une synchronisation tardive doit conserver la date de lecture la plus récente, même si la position a changé.

Pour simuler une ouverture à froid sur bureau, lancer `node --test portable/tests/opening.mjs` avec Node 22. Le test crée un journal chiffré de 500 films de 4 Go répartis dans dix dossiers et ajoute 100 ms par requête simulée. Il mesure le délai de connexion jusqu’à la première vue, contrôle le plafond adaptatif de 32 lectures, les 511 GET et les deux LIST. Avec `GUUU_REOPEN_RUNS=20`, il mesure aussi la médiane et le p95 de vingt réouvertures après verrouillage avec repère. Chaque réouverture stricte contrôle les 510 objets, puis une actualisation en session ne lit que huit ajouts dispersés. Il ne crée ni ne lit les deux téraoctets de données vidéo. Les délais réels dépendent du fournisseur et du navigateur.

Pour la navigation, `node --test portable/tests/transfers.mjs` vérifie que les premières lectures du journal démarrent pendant la pagination sans publier de session si une page échoue. Il contrôle également la vue locale, les comptes d’enfants, la séparation des copies, les changements après actualisation et déplacement, ainsi que l’invalidation au verrouillage.

Pour le presse-papiers, `node --test portable/tests/{selection,transfers}.mjs` vérifie les racines imbriquées, les collisions de noms, les cycles, les déplacements concurrents, le rechiffrement des copies par blocs, l’annulation partielle, la réouverture et les mises à jour concurrentes des favoris ou de la position de lecture.

Pour la sélection, lancer `node --test portable/tests/selection.mjs`. La file conserve l’ordre et exclut les doublons, les fichiers incompatibles et les cycles. Python 3 relit le ZIP UTF-8 et vérifie chemins, CRC et contenu. Les tests exercent également les plafonds de 128 Mio et de 10 000 entrées, les collisions et l’annulation.

Pour les transferts, lancer `node --test portable/tests/transfers.mjs`. Deux fichiers virtuels de 2 Tio contrôlent le total, la lecture bornée à un bloc de 4 Mio, la pause et le verrouillage. Un fichier de 4 Mio et 37 octets traverse les reprises en import et en export, avec vérification des altérations et des collisions. `planDirectory` et l’envoi sont exercés sur des chemins invalides, des limites dépassées et une source lue par plages. Une lecture de longueur nulle vérifie aussi la disponibilité des fichiers vides avant publication. Le banc vérifie aussi la reprise des dossiers vides, les racines homonymes et le refus sans écriture après suppression distante de la destination. Les doubles en mémoire remplacent S3, le stockage local et les handles de fichiers. Ces tests ne mesurent ni le débit ni la capacité réelle du disque.

Avec le serveur local 1420, `node portable/tests/directory-picker-browser.mjs` vérifie dans Chromium le refus des fichiers à plat, la confirmation avec destination et volume, l’annulation sans envoi et le retour à l’import de fichiers. Le pont simulé couvre les dossiers vides et homonymes, une erreur de lecture, une destination modifiée sous un nom identique avant l’envoi et les réponses tardives après annulation ou verrouillage. Le sélecteur GTK et le portail Fedora exigent un essai du paquet installé.

Avec le client servi sur `http://127.0.0.1:1420/portable/`, lancer `node portable/tests/s3-drive.mjs`. Deux contextes Chromium indépendants partagent un stockage simulé en mémoire. Le premier crée le coffre, importe un texte et utilise les raccourcis de copie, déplacement et collage. Pendant une écriture simulée suspendue, le test vérifie la progression du collage et le refus de quitter le Drive avec **+ Compte**. Une fois la copie terminée, il actualise la vue et vérifie que le dossier reste ouvert. Le second se reconnecte à 320 pixels. Tant qu’une lecture du journal reste bloquée, il vérifie qu’aucun aperçu ne révèle les noms. Après déblocage, il ouvre Archives depuis la racine, vérifie le téléchargement octet par octet, retrouve la copie dans le sous-dossier et la déplace vers la racine sans écraser le fichier d’origine. Le scénario vérifie aussi le menu mobile, la sélection multiple et le nettoyage du presse-papiers au verrouillage. Le test bloque les sorties réseau et ne qualifie ni CORS ni IAM.

Avec le même serveur local, `node portable/tests/login-mobile.mjs` utilise Chromium à 320 pixels et un journal chiffré synthétique de 1 001 événements. Le test vérifie les attributs de saisie automatique, la construction de l’adresse IDrive, les espaces significatifs du mot de passe, le brouillon de session sans secrets, l’effacement du mot de passe et sa ressaisie après erreur puis après annulation, la progression et le plafond de huit lectures simultanées. Le navigateur bloque les sorties réseau. Le remplissage par le gestionnaire de mots de passe Android reste à vérifier sur appareil.

Pour la corbeille, lancer `node --test portable/tests/trash.mjs portable/tests/trash-engine.mjs` puis, avec le même serveur local, `node portable/tests/trash-browser.mjs`. À 1 366 et 320 pixels, Chromium sélectionne un dossier et son enfant dans deux vues, vérifie le décompte unique, annule puis confirme le déplacement et la restauration. Des sessions distinctes vérifient la persistance, la restauration individuelle et groupée et le contenu du téléchargement. Un invité en lecture seule n’a pas accès à ces commandes. Le stockage S3 simulé rejette toute requête DELETE et le test compare les objets d’origine après restauration.

Pour le site statique, `node portable/tests/relay-browser.mjs` intercepte toutes les requêtes à la racine de guuv.fr, sous `/portable/` et sur une autre origine avec une ancienne préférence de site guuv.fr sans relais enregistré. Les liens de kit, de partage et d’association par relais avancé exigent chacun un accord distinct pour le relais guuu.fr. Le test vérifie l’absence d’appel après refus, la conservation de la préférence, les domaines émis et les échanges d’attente et d’annulation. Le kit est chiffré localement à partir d’accès fictifs. Aucun service réel ne participe.

`node portable/tests/static-pwa.mjs` utilise OpenSSL, Chromium et un serveur HTTPS local éphémère pour contrôler le manifeste, les icônes, les plages vidéo, la révocation, la page hors ligne et la conservation d’un service worker tiers à la racine, sous `/portable/` et sous `/drive_1/app-v2/`. Une mise à jour en attente doit laisser la même page et le même worker servir une plage active. Sur chacun des trois chemins, un second scénario réduit le lecteur WAV, bloque temporairement un envoi de deux blocs vers le stockage simulé et demande la mise à jour du worker. Le banc vérifie que la piste avance avant le déblocage puis se termine sans pause, que le contrôleur reste identique et que les octets retéléchargés correspondent au fichier envoyé. Il recherche également des marqueurs privés dans les objets S3 et les requêtes vers le serveur statique, puis vérifie que Cache Storage reste vide.

Le test de migration ferme la page propriétaire avant de compter les requêtes de la page invitée. Il vérifie aussi que la découverte du catalogue après déverrouillage laisse les objets distants intacts.

Pour rejouer T19 avec les ressources livrées, lancer `node portable/tests/static-pwa.mjs /chemin/du/zip-extrait` en indiquant le dossier contenant directement `index.html`. Le serveur ajoute au worker une réponse de test qui identifie sa révision par MessageChannel. Le banc interroge le contrôleur actif avant fermeture du dernier onglet puis après réouverture du même chemin dans le même contexte. Il exige la nouvelle révision active sans mise à jour en attente, déverrouille le profil conservé par mot de passe et compare de nouveau les octets téléchargés. L’installation via le menu du navigateur reste hors de ce test.

Un second contexte Chromium sans worker simule deux origines HTTPS avec S3 en mémoire. Le test exporte un profil chiffré, refuse un indicateur d’ouverture automatique injecté, importe le profil sur la seconde origine et vérifie que le coffre ne change pas. Un lien direct sous le nouveau préfixe doit demander la phrase sans requête S3 préalable et effacer le fragment. `node --test portable/tests/link-origin.mjs` couvre les chemins réservés, encodés ou ambigus et les liens historiques. Depuis un checkout Git, `python3 packaging/test_static_zip.py` vérifie également la reproductibilité, les fichiers de HEAD et le rejet d’un ZIP modifié.

Pour l’association directe par défaut, `node portable/tests/direct-pairing-browser.mjs` simule deux appareils Chromium. Seuls les fichiers du client local et le stockage S3 fictif sont accessibles. Les appels à la passerelle ou au site de secours échouent. Le scénario vérifie le refus 403, l’annulation avec suppression conditionnelle de l’offre, le QR, le collage sur le second appareil, le consentement avant accès S3, la comparaison des codes, les deux approbations et la saisie séparée du mot de passe. Les deux consentements sont initialement décochés et réinitialisés après un échec. La reprise vérifie le profil après une connexion réussie et la sauvegarde dans un gestionnaire Web simulé. Sous Bash, compléter par `node --test portable/tests/{direct-s3,direct-pairing}.mjs` pour les signatures, les limites du transport et les échanges cryptographiques. La compatibilité CORS et les règles de purge restent à contrôler sur le fournisseur cible.

Pour l’association via le relais avancé, `node portable/tests/pairing-browser.mjs` ouvre deux contextes Chromium indépendants, intercepte tous les échanges et bloque la résolution DNS externe. Le test exige une fenêtre encore ouverte après réponse HTTP 501 et panne réseau, un accès aux réglages et un réessai. Il vérifie le dessin du QR et sépare le site de réception sous `/portable/` du relais tiers. La navigation directe et le collage doivent demander confirmation avant tout échange avec ce relais. Le scénario vérifie ensuite les deux codes, les deux approbations et la connexion manuelle sur le second appareil. Il rétablit ensuite le domaine par défaut. Le transfert utilise le lien collé, sans lecture optique du QR. `node --test portable/tests/link-origin.mjs` vérifie le choix du domaine hors navigateur. Ces essais ne qualifient pas les en-têtes CORS d’une passerelle réelle.

Les deux scénarios directs configurent uniquement le site de secours à chaud. Leur module commun `desktop-action-browser.mjs` ouvre chaque lien sur ce site simulé et vérifie « Copier et ouvrir GUUU » avec refus utilisateur puis échec du presse-papiers. `node --test portable/tests/handoff-desktop.mjs` contrôle également le succès avec une destination système simulée, sans lancer de programme. Les scénarios relais de partage et d’association renseignent le réglage avancé, le referment avant validation et vérifient son utilisation. La connexion par association sur relais laisse le profil non enregistré.

Le parcours `direct-sharing-browser.mjs` ajoute deux WAV synthétiques à une liste dans l’ordre Zulu puis Alpha, partage la liste et y ajoute Bonus après émission. Il vérifie l’ordre initial, le tri alphabétique explicite, la lecture successive et l’absence de Bonus côté invité. Un collage invalide doit produire un diagnostic sans appel externe. Après refus simulé du presse-papiers, le champ privé doit se remasquer à la perte de focus, lors de la copie, au masquage de la page ou après 15 secondes. Les événements de copie et de masquage sont synthétiques.

Le planificateur de partage est testé sur des métadonnées fictives de 100, 180 et 184 Gio, y compris les lots par racine et le refus d’un fichier hors budget. Pour le partage S3 direct par défaut, exécuter `node --test portable/tests/direct-sharing.mjs` puis `node portable/tests/direct-sharing-browser.mjs`. Chromium intercepte toutes les requêtes et bloque les API GUUU. Le scénario vérifie le téléchargement local du kit, l’absence du formulaire d’invitation et le passage à la sélection temporaire, le partage d’un dossier sur le domaine choisi, le refus avant contact S3, la phrase et les octets téléchargés. Le test compare le QR au rendu du même lien de 75 minutes et réimporte le fichier `.guuu` sur un compte ouvert. Un ajout ultérieur reste privé et le compte retrouve son dossier après fermeture de la vue invitée. Le contrôle de pixels ne qualifie pas un lecteur optique. Tester le format séparément avec `node --test portable/tests/access-file.mjs`. Après reconnexion, il vérifie que l’historique conserve le lien après un refus HTTP 412 de suppression conditionnelle, puis que la révocation indique l’échéance résiduelle et empêche une nouvelle ouverture. Le retrait local d’un second lien conserve son manifeste distant.

Pour GUUU Links, `node --test portable/tests/links.mjs` vérifie la sélection récursive, la signature SigV4 recalculée indépendamment, la phrase, la corruption, l’expiration, les origines interdites, la confirmation des fournisseurs tiers et la révocation. `node portable/tests/links-browser.mjs` intercepte toutes les requêtes HTTPS dans trois profils Chromium jetables. Le propriétaire choisit explicitement le relais et confirme la création du partage à 1 440 pixels. À 320 et 390 pixels, l’invité corrige sa phrase, ouvre Archives après actualisation et renouvellement, parcourt un dossier vide, filtre, trie et lit sa sélection. À 1 440 pixels, Python 3 vérifie les chemins, le contenu et les CRC du ZIP téléchargé avec ses dossiers. Une avance de l’horloge Chromium contrôle l’expiration en session avant la révocation. `node --test portable/tests/guest-selection.mjs` couvre les chemins non valides, le cloisonnement des sélections et la sélection globale de 10 000 éléments. Le scénario transmet directement le fragment à `/portable/` et ne teste pas le routage public de `/s/`. Aucune adresse privée n’est journalisée. La révocation ne rappelle pas un manifeste déjà récupéré. Deux domaines HTTPS simulés permettent de vérifier le domaine fixé à la création, la révocation et le rejet d’un fragment déplacé même avec empreinte modifiée. Chromium vérifie la confirmation du changement, la conservation après rechargement et la réinitialisation depuis les préférences. Le test Node vérifie aussi le chiffrement local, le verrouillage et le refus d’un historique transplanté entre comptes.

`node --test portable/tests/handoff.mjs` couvre les kits et invitations à usage unique et l’appairage ECDH sur relais simulé, y compris les refus, le rejeu, la substitution et l’expiration. Le scénario Chromium `links-browser.mjs` contrôle également le retrait explicite à 320 pixels et le blocage avant tout accès S3 si l’origine reste à confirmer ou si le rôle annoncé diffère de l’invitation chiffrée.

Pour le kit de connexion, lancer `node --test portable/tests/account.mjs`. Des clés synthétiques éphémères servent à vérifier hors réseau la réouverture, l’absence des valeurs en clair, la confirmation de l’origine et le refus des champs inattendus, phrases incorrectes et données altérées. Le contrôle de la politique IAM porte sur le préfixe et la création conditionnelle, sans appel au fournisseur. Deux copies concurrentes sont également testées avec écriture conditionnelle simulée, refus du changement d’identifiant, de la réactivation et de la recréation sur journal existant.

Pour les invitations historiques, lancer `node --test portable/tests/{invitation,delegation}.mjs`. Le générateur Node `legacy-invitation.mjs` fournit les données fictives RC17, notamment au lecteur invité de `trash-browser.mjs`. Le client distribué conserve le décodeur et interdit les nouvelles invitations. Deux clés éphémères distinctes permettent de vérifier hors réseau les rôles lecteur, déposant et contributeur. Les tests contrôlent la séparation entre enveloppes de compte et de membre et le refus des données altérées ou des champs secrets supplémentaires.

Pour le coffre V2, lancer `node --test portable/tests/vault.mjs` avec 300 Mio libres. Le test écrit sous `portable/tests/.vault-*` et supprime son dossier en fin de parcours. Il interrompt puis reprend 5 001 entrées avec un fichier de 256 Mio et 37 octets, compare les SHA-256 et contrôle le refus d’un bloc altéré ou du marqueur final absent.

Pour le repère de confiance, lancer `node --test portable/tests/trust.mjs`. Le test hors réseau accepte les ajouts et refuse les retraits, substitutions, doublons authentifiés, mauvais comptes ou clés et dépassements de 100 000 événements.

Pour T12, lancer `node --test portable/tests/archive.mjs`. Un corpus synthétique en mémoire traverse deux blocs chiffrés. Le test compare les SHA-256, le fichier vide et le manifeste avec ses tags, puis vérifie le refus des chemins et références invalides, des dépassements, du mauvais mot de passe, des modifications, des troncatures et des octets ajoutés.
Les tests de profils contrôlent les quatre champs publics, refusent les secrets et les accesseurs, puis vérifient la convergence des suppressions et réajouts entre deux comptes synthétiques.


Avec Playwright et Chromium installés selon `tests/browser/README.md`, servir les fichiers statiques de `portable/` sous `http://127.0.0.1:1420/portable/`. Exécuter `node portable/tests/form.mjs`. Le test vérifie les trois modes du formulaire à 320, 390 et 1440 pixels, le kit replié et le focus sur la clé d’accès. Une session de présentation injectée uniquement dans la page jetable exerce Nouveau, la fermeture sans création, les dossiers, la recherche, la sélection dans plusieurs vues, la lecture de la sélection, le téléchargement ZIP et les favoris sans émuler S3. Il bloque les requêtes autres que les ressources locales du client et ne soumet aucun identifiant. Le préremplissage des deux formulaires doit vider les champs secrets, réinitialiser les choix de mémorisation et laisser le navigateur sur la même page sans soumission.
Lancer aussi `node portable/tests/account-browser.mjs` sur cette même page. Le test télécharge la politique, vérifie le préfixe et les refus avant requête pour un mot de passe identique à la phrase, une origine invalide ou différente et un autre identifiant.

À 390 pixels, Playwright vérifie aussi la dérivation Argon2id et le déchiffrement WebCrypto dans Chromium avec une enveloppe éphémère.

Le journal est relu dans les deux sens pour vérifier les listes concurrentes, les préférences et l’historique, y compris les reprises anciennes sans date. À chaque largeur, Chromium génère un PNG en mémoire puis décode sa miniature JPEG de 256 × 128 pixels. Un type incohérent et un SVG doivent rester sans miniature.
La détection MediaSource est vérifiée avec les codecs WebM VP8 et Opus explicites, sans téléchargement de média.

Les tests Node vérifient aussi les pistes SRT et WebVTT voisines, le retrait des balises, le rejet des directives et les plafonds de taille UTF-8, de lignes et de répliques. Ils contrôlent les durées et dimensions à la création et à la mise à jour des fichiers, le refus sur dossier et la résolution des écritures concurrentes.

Sans serveur, `node --test portable/tests/preload.mjs` vérifie la limite de douze blocs en prélecture, leur réutilisation, la reprise au premier bloc manquant, l’exclusion des documents et l’annulation d’une lecture en cours.

Pour les pistes MP4, lancer `node --test portable/tests/mp4.mjs`, puis `node portable/tests/mp4-browser.mjs` avec le serveur local et FFmpeg incluant libvpx-vp9 et libopus. Chromium décode deux pistes synthétiques en anglais (440 Hz) et français (880 Hz). Web Audio mesure la fréquence dominante après chaque changement en pause et en lecture. Le test vérifie les libellés, la position et la source intacte à 320 pixels sur Blob et à 1440 pixels sur un MP4 virtuel de 300 Mio en Range avec préférence fr-FR. Les codecs propriétaires ne sont pas requis.

Avec le serveur local et FFmpeg incluant libvpx-vp9, lancer `node portable/tests/media-range.mjs`. Un profil Chromium jetable active le service worker de `/portable/`. Le test déplace les données d’un MP4 classique après un espace logique de 5 Gio avec des offsets `co64`. Seules les extrémités et les blocs demandés sont matérialisés. Vérifications réalisées hors S3 : HEAD sans lecture, plages ouvertes, suffixes, chevauchement de blocs, erreurs 416, refus depuis une autre fenêtre, révocation, démarrage, recherche et reprise à 63 secondes. Un second profil sans service worker vérifie le repli MediaSource avec le début d’un WebM. Les clips temporaires sont supprimés à la fin.

Avec Node 22, `node portable/tests/screen-wake.mjs` simule le verrou écran et le port Android. Il vérifie la lecture locale, la pause, la fermeture, les erreurs, la visibilité, la diffusion distante, le refus et la réponse tardive, ainsi que l’exclusion de l’audio seul.

Avec le même serveur local et FFmpeg incluant libvpx, lancer `node portable/tests/media.mjs`. Sur un WAV, le scénario simule un refus de lecture automatique (`NotAllowedError`), vérifie la pause, puis clique sur « Lire » et contrôle que le temps avance sur le même lecteur avant de remettre en pause. Un clip WebM temporaire de trois secondes est généré sous ce dossier puis effacé. Chromium en mesure la durée et les dimensions, rejette une liste déguisée et vérifie à une seconde le texte français, le passage à l’anglais et la désactivation. À 320 et 1440 pixels, des fichiers locaux synthétiques exercent la lecture audio et vidéo, J K L, les sauts au clavier, la vitesse, le plein écran si disponible, le filtrage de la file mixte, les commandes Précédent et Suivant, l’enchaînement automatique sans boucle, le mini-lecteur non modal et sa restauration, le nettoyage des commandes et métadonnées Media Session au verrouillage ou sur `pagehide`, le zoom et la navigation entre images ou documents. Pour le PDF, le test vérifie l’isolation du cadre, sans présumer de la disponibilité du moteur de rendu. Le pont GTK simulé contrôle le maintien de la vidéo hors du plein écran DOM, la sortie par Échap et par notification système, la réduction et la fermeture. Le [test WebKitGTK](../../tests/native/README.md) mesure les pixels sous Mutter. Un port WebView simulé vérifie les seuls indicateurs d’activité, le refus d’une origine tierce et les commandes pause et arrêt. Le service Android et sa durée de vie nécessitent un essai sur appareil. Aucun compte requis.

## Qualification IDrive du 16 décembre 2026

Utiliser des identifiants de qualification aléatoires dans un bucket de test. Vérifier que les préfixes sont absents au départ. Ne jamais journaliser les clés, les URL de session ou les adresses de lecture. Après l’essai, nettoyer exclusivement les objets produits et vérifier que les préfixes sont vides.

- Sur un bucket physique IDrive, deux comptes simultanés ont présenté des bibliothèques distinctes. Un profil Chromium vierge a ouvert la fiche chiffrée via une passerelle isolée. Aucun accès S3 ni mot de passe en clair dans SQLite. Vidéo distante et sélection SRT/VTT confirmées après récupération.
- Deux sessions simultanées du même espace ont conservé deux imports, un favori, une miniature, une liste, l’historique et le thème après actualisation. Un verrouillage pendant un envoi a interrompu la publication.
- Le serveur local Linux a permis la copie de quatre fichiers, récupérés depuis un autre profil. Le lanceur Windows x64 sous Wine a servi son interface à Chromium pour créer deux comptes et relire une vidéo sur IDrive.
- Les contrôles ne qualifient ni un second fournisseur, ni des permissions physiques indépendantes, ni la résistance à la suppression ou à la restauration d’un ancien état par le fournisseur.

La dernière qualification IDrive a enregistré les coordonnées d’un compte dans le journal chiffré du second. Un nouveau profil navigateur a chargé la fiche sans renseigner les champs secrets. La suppression a ensuite retiré la fiche du carnet. Sur guuu.fr, un import JSON synthétique a survécu au rechargement. L’export a restitué exactement les trois champs attendus et l’oubli a persisté au rechargement suivant.

`retry.mjs` vérifie hors réseau les délais des requêtes S3, le budget de 30 minutes des relances par bloc avec horloge simulée, les refus définitifs et l’annulation pendant l’attente.

Après démarrage du serveur de test, lancer `node portable/tests/verify.mjs`. Node crée une archive synthétique. Chromium attend la fin du préchargement local du lecteur, de la sauvegarde et de l’export ZIP avant de se déconnecter. Il vérifie cette archive puis refuse un mauvais mot de passe, une troncature et une altération. Le test exige zéro requête après déconnexion, la remise à zéro des champs et l’absence d’ouverture du coffre.

Pour T07 dans Chromium, exécuter `node portable/tests/trust-browser.mjs` avec le serveur local. WebCrypto produit un événement et un repère. Après rechargement, la même enveloppe permet de lire le repère. Le test vérifie l’acceptation d’un ajout et le refus d’un retrait, d’une substitution ou d’un autre compte. Les lectures intégrales et interruptions sur stockage réel doivent être qualifiées séparément.

Les bornes de 2 Tio par fichier et de 100 000 événements sont validées sur la structure du manifeste. Le transfert physique de qualification utilise 256 Mio et 37 octets.

Avec le serveur local, `node portable/tests/android-files.mjs` simule le port de fichiers Android dans Chromium. Il vérifie l’origine et le maintien du sélecteur Web, le refus d’autorisation, la reprise après interruption, le rejet d’un marqueur invalide et des collisions, le verrouillage et la libération des accès. Les tranches font au plus 128 Kio et les messages JSON au plus 256 Kio. Le fournisseur SAF et les autorisations du système restent à tester sur appareil.

directory.mjs utilise le disque privé du profil Chromium jetable et contrôle les accès en lecture seule, les refus de remplacement et de traversée, ainsi que l’annulation. Le bloc 262144 teste le chemin à 1 Tio sans écrire un téraoctet.

Exécuter `node --test portable/tests/iam.mjs` pour contrôler les préfixes et actions proposés par rôle. Avec le serveur local, `node portable/tests/invitation-browser.mjs` vérifie dans Chromium à 320 pixels qu’un accord absent, une origine différente ou une mauvaise phrase provoquent un refus sans requête externe. Après refus, les champs restent corrigibles et le consentement est retiré. La fermeture efface les secrets de l’invitation et du kit, également testé par `node portable/tests/account-browser.mjs`. Aucun test local ne prouve l’application effective de la politique IAM chez le fournisseur.

iam.mjs contrôle les ressources, les préfixes de liste, la condition de création exclusive et les entrées malformées. Aucun test local ne remplace la vérification des droits effectifs S3.

Après reconnexion, ajout d’un fichier et changement à chaud des adresses de réception et de relais, Chromium vérifie que le lien existant garde ses deux adresses. Il annule une première actualisation puis confirme la sélection et rouvre la même adresse côté invité. Il contrôle le refus d’un renouvellement sans phrase, l’expiration simulée, le renouvellement avec révocation de l’ancien lien et la réception Android simulée d’un ancien lien officiel `/s/`. Le test Node exclut les fichiers déplacés hors du dossier et simule deux écritures concurrentes, une panne et une révocation pendant la mise à jour. Il teste le collage, le bouton unique de lecture et la réception Android simulée sur l’origine WebView, refusée en session active. Le contrôle de l’URI constante `guuu://open` inspecte le gestionnaire du bouton sans lancer d’application native ni toucher au presse-papiers.

`node --test portable/tests/links.mjs` simule huit jours sans connexion, puis vérifie la reprise sur la même adresse, le rejet des ajouts silencieux et la révocation. `transfers.mjs` contrôle les blocs écrits séparément des événements de validation pendant le collage.

Pour la PWA, les tests de la passerelle contrôlent l’identité et les dimensions des icônes. En HTTPS sur Chromium, vérifier le manifeste sans erreur, le lancement autonome, l’absence de CacheStorage et la reprise réseau.

Avec le serveur local et Chromium, `node portable/tests/remux-browser.mjs` vérifie la lecture et le déplacement dans un AVI MJPEG/PCM et un MKV H.264/AAC (VP9/Opus si Chromium ne prend pas en charge H.264/AAC). FFmpeg génère un AVI de 24 s et un MKV de 40 s avec deux tonalités pour les langues et des sous-titres SRT. Le MKV H.264 force les images clés à 5 et 36 s pour reproduire le blocage à 5 s. `remux-probe.mjs`, partagé avec WebKitGTK, attend au moins 16 s de lecture avant la première recherche. Il compare les dimensions source (960 × 540 en Xvid, 320 × 180 sinon), le passage du bleu au rouge à 10 s et le contraste de barres alternées de quatre pixels. Web Audio mesure le passage de 440 à 880 Hz. Un élément EBML Void final porte le MKV au-delà de 2 Gio logiques, sans allouer sa partie vide. Le test refuse sa lecture intégrale. Ajouter `--fixtures` pour contrôler uniquement la génération locale des deux médias.

Les deux variantes supplémentaires nécessitent Python 3, FFprobe et FFmpeg avec libxvid, libmp3lame, dca expérimental, ac3 et eac3. FFprobe confirme les pistes générées. Chromium vérifie la lecture et le saut à 14 s dans l’AVI Xvid/MP3 et le MKV DTS/AC-3/E-AC-3. Web Audio distingue les trois pistes à 440, 880 et 660 Hz. Pour le MKV, le test attend que la vidéo avance entre 3 et 7 s après la première recherche et confirme le retour du son à 440 Hz. Un sous-titre PGS synthétique affiche un rectangle blanc, dont le test contrôle le pixel central et le retrait après désactivation. Le test lance ensuite un saut à 8 s et, dès l’événement `seeking`, un autre à 14 s. Il vérifie la reprise à 440 Hz, le maintien des trois pistes et leur sélection. L’option `--webkit-sample` émet le MKV H.264/AAC/SRT pour le contrôle natif. Ajouter `--avi` pour le MJPEG/PCM et `--avi --extra` pour le Xvid/MP3.

`node --test portable/tests/remux-flow.mjs` emploie FFmpeg avec libx264 et une simulation MediaSource pour vérifier la régulation après publication du fragment, la reprise après dépassement du quota et la fermeture pendant l’attente. Les tests de prélecture vérifient le partage entre pistes, la fin de fichier, la reprise et l’annulation.

Pour mesurer la connexion à froid, exécuter `node portable/tests/benchmark-login.mjs` depuis la racine avec Chromium et Playwright installés. Aucun serveur requis. Un profil neuf charge la page locale interceptée puis soumet le formulaire. Le chronomètre part à la soumission et s’arrête lorsque les 50 dossiers sont accessibles dans le Drive. Une recherche confirme ensuite les 500 films de 4 Go décimaux. Le test exige moins de 60 secondes, les 550 événements authentifiés et zéro bloc vidéo lu. Chaque GET ou LIST simulé attend 100 ms. Le résultat JSON indique aussi le pic de requêtes simultanées. La préparation chiffrée hors navigateur, le chargement de la page, le réseau réel et la lecture multimédia sont exclus de la mesure. Comparer les révisions sur le même poste à charge comparable.

Le même test disperse huit ajouts parmi les 510 événements déjà vérifiés en session. L’actualisation doit les récupérer en deux groupes de quatre et conserver la détection des suppressions. Le contrôle intégral relit tous les objets.

Pour instrumenter une connexion propriétaire en local, passer `onDiagnostics: stats => …` dans les options de `open`. Chaque tentative après validation de la configuration produit un résumé sans nom ni identifiant. Les temps `accountMs`, `keyReadyMs`, `indexedMs` et `totalMs` sont cumulés depuis le début de la connexion. Les temps `firstPageMs`, `listMs` et `lastGetMs` partent du début de l’inventaire et peuvent se chevaucher. `projectMs` mesure la projection seule. Les compteurs du journal indiquent pages signalées, événements, lectures logiques lancées, maximum simultané et octets reçus, hors tentatives internes du transport. Les phases non atteintes sont absentes. Aucune persistance automatique.

## Performances et qualification du transport

Avec Node 22, lancer `node --test portable/tests/{native-journal,navigation,transfers,signing,opening,screen-wake}.mjs`. Vérifier les signatures avec une dérivation indépendante, la séparation entre sessions, les refus, les annulations et le repli réseau. `node portable/tests/benchmark-login.mjs --native` injecte un port local simulé et exige 550 lectures du journal, au plus 24 simultanées. Sans option, le même test utilise le navigateur. Les deux simulations imposent une attente par lecture sans simuler la file HTTP/1.1.

Pour mesurer une connexion manuelle sur un poste de test, définir `window.guuuDiagnostics=true` dans la console avant soumission. Le diagnostic reste local jusqu’au rechargement. `firstRootMs` part du début de l’inventaire et repère le premier dossier racine authentifié, avant peinture. `nativeJournal` signale le choix du budget natif. Le délai avec rendu DOM inclut l’activation du compte. Ne jamais exporter de traces réseau contenant les autorisations.

### Relevé du 17 décembre 2026

Comparaison au code de départ `34f0b7b`. Sur un même compte IDrive e2 autorisé en lecture seule, Chromium sur ce poste a validé 1 405 événements en 22,53 s. Le test avec code portable `165926a`, profil tactile et transport Java de `0498689` exécuté sur la JVM du poste a atteint le premier dossier racine à 1,85 s et la validation complète à 9,23 s. Les 1 405 GET de journal ont réussi, avec un pic de 20. Un essai par configuration, sans mesure du rendu ni garantie sur téléphone. L’essai par signatures temporaires en URL a pris 22,44 s et a été retiré. Aucun changement de format, cache persistant ou regroupement d’événements distants. La taille et les ETag de LIST ne prouvent pas le droit de lecture.

Sur données synthétiques, quatre recherches sur 50 000 entrées ont pris 692 ms puis 99 ms, hors DOM, avec le même ordre. Pour la copie de 16 Mio, quatre blocs et 100 ms de délai sur chaque GET et PUT de données, la médiane de cinq copies est passée de 879 à 557 ms. Le test de panne interrompt le deuxième GET et vérifie l’absence de publication. Les imports restent séquentiels pour respecter la pause avant la lecture du bloc suivant. La réouverture croisée a utilisé un stockage simulé, une copie par le nouveau lecteur, une relecture et un ajout d’étiquette par le précédent, puis une recherche par le nouveau.

Le navigateur utilise toujours les en-têtes SigV4. Le retour à la version précédente ne requiert aucune migration. En cas de panne du canal natif, vérifier d’abord la connexion Web avec le même compte. Ne pas supprimer le journal ni les marqueurs de reprise.

## Index chiffré du journal

Depuis la racine, lancer `node portable/tests/list-etags.mjs`, `node --test portable/tests/journal-index.mjs` et le [scénario HTTPS](../../tests/browser/README.md). Vérifier les validations XML, le changement de clé, la corruption, les fragments multiples, la disparition d’une source, le refus de lecture, l’arrêt avant publication, le nouvel événement d’un ancien client et les deux inventaires. En QA locale, contrôler le consentement, le compteur après reconnexion et le contournement par lecture intégrale. Les tests de droits uniformes simulés ne certifient pas les politiques du fournisseur.

`node --test portable/tests/{links,retry}.mjs` contrôle les reprises par plage sur un bloc invité chiffré, avec vérification de la signature et stockage simulé. Après trois relances au maximum, le lecteur abandonne. Les refus, absences et défauts d’authentification arrêtent immédiatement la lecture. Le propriétaire utilise les reprises courtes du client S3, sans attente de transfert de masse. Ce contrôle ne qualifie ni la suspension du moteur ni un service distant.

## Ouverture et actualisation simulées

Depuis la racine, lancer `node portable/tests/fast.mjs` dans un processus dédié. Le banc remplace les méthodes S3 en mémoire sur un domaine réservé `.invalid`, interdit le réseau et active `syntheticUniformIndex` pour la seule simulation de droits uniformes. Les objets et clés sont recréés à chaque lancement. Les modes 0 et 1 ouvrent une session sans puis avec index, dans un ordre alterné. Les modes 2 et 3 actualisent ces mêmes sessions. Chaque mesure indique la médiane et le p95 par rang supérieur. Les erreurs rendent le code de sortie non nul et trois échecs interrompent le banc. Voir les [résultats et limites](../../PERFORMANCE_DRIVE.md).

Pour les parcours de compte, `settings-helper.mjs` passe par **Partages** ou **Paramètres** puis ouvre la rubrique voulue par son bouton, sans modifier directement le DOM. `login-mobile.mjs` contrôle les dix rubriques et la largeur du panneau avancé. `migration-browser.mjs` exige une vérification de la copie avant la bascule et contrôle que le profil reste absent à ce stade. Exécuter ces parcours via `bash tests/ci.sh --offline` à la racine.

## Balises audio et pochettes

Exécuter `node --test portable/tests/audio-tags.mjs`. Les échantillons synthétiques couvrent ID3v2.3 et 2.4 (APIC), FLAC (PICTURE), M4A (covr), Vorbis et Opus (METADATA_BLOCK_PICTURE). Compléter sur appareil avec des fichiers réels et des transitions rapides. Les tests de balises ne valident pas le rendu du décodeur.

Le 18 décembre 2026, l’équipe QA a évalué [music-metadata 13.6.1](https://github.com/Borewit/music-metadata/releases/tag/v13.6.1), licence MIT, compatible avec les entrées navigateur et la lecture via tokenizer. Le [registre npm](https://registry.npmjs.org/music-metadata/13.6.1) indique sept dépendances directes. Avec `npm install --ignore-scripts` en environnement isolé, neuf paquets occupaient 1 713 717 octets selon `du -sb node_modules`. Sur Linux x64, cinq processus Node 22.23.4 distincts avec `--expose-gc` et collecte avant et après import dynamique ont donné les médianes suivantes. Import en 90,2 ms, hausse de heapUsed de 2 532 144 octets et de RSS de 13 799 424 octets. Ces chiffres concernent le chargement sous Node. Le coût d’analyse et la mémoire des navigateurs restent à mesurer.

Pour ce périmètre, le module commun `audio-tags.js` évite une nouvelle chaîne de compilation et de dépendances. Pour les formats hors MP4, il traite le premier bloc déchiffré de 4 Mio au maximum. Il limite les structures à 2 048 étapes, la profondeur MP4 à six, les champs texte à 4 096 octets puis 160 caractères, et les images à 2 Mio, 4 194 304 pixels et 4 096 pixels par côté. Le budget de 60 ms est coopératif. Une opération native en cours peut le dépasser. Le décodage RGBA peut représenter 16 Mio par image, hors copies, base64 et frais du moteur. Le contrôle des en-têtes précède le décodage et la réduction par le client. Les images animées PNG et les conteneurs WebP étendus sont écartés. Les métadonnées hors préfixe des autres formats, les variantes ID3 avec options et les conteneurs non reconnus nécessitent un repli. Utiliser uniquement des nœuds texte pour les balises. Aucune adresse de pochette n’est suivie.

Pour un M4A commençant par `ftyp`, `readAudioTags` suit au plus 64 boîtes de premier niveau selon leur longueur déclarée sur 32 ou 64 bits. Il saute `mdat` et lit au plus 4 Mio de contenu de `moov`. Les fichiers locaux utilisent des tranches Blob. Le client distant lit au plus trois blocs authentifiés de 4 Mio pour la piste avec un délai de six secondes. Un fichier de deux blocs peut donc être intégralement lu. Toute longueur incohérente ou lecture excédentaire interrompt la recherche. Les métadonnées en cache portent une nouvelle version pour réexaminer les anciens résultats vides. Exécuter `node --test portable/tests/{audio-tags,artwork}.mjs` sous Bash. Le test distant simule un saut du bloc 0 au bloc 100 sans lire les blocs intermédiaires.

## Tâches de fond et annulation

Exécuter `node --test portable/tests/{integrity,reconnect,retry,transfers}.mjs` depuis la racine pour les limites de lecture, quotas, reprises et temporisations. Avec Chromium et le serveur local sur 127.0.0.1:1420, `node portable/tests/automation-browser.mjs` crée deux fichiers fictifs sur S3 simulé et vérifie le changement manuel de langue de sous-titres, la progression et le contrôle sans écriture. Une lecture suspendue permet de tester successivement l’annulation puis le verrouillage. Le banc observe les requêtes pendant 1,25 seconde après chaque arrêt, avec un événement de retour réseau après verrouillage. Il ne qualifie ni une reconnexion réelle ni la persistance des préférences sur appareil.

## Création et renouvellement des accès

`node --test portable/tests/creation-policy.mjs` contrôle les autorisations avant création et la détection de région. Avec les dépendances Chromium, `node portable/tests/policies-browser.mjs` intercepte les ressources du client et S3, injecte le pont Linux et simule le trousseau en mémoire. Chaque politique de mémorisation est relancée deux fois dans des processus distincts. Le parcours vérifie aussi la conservation du profil en cas de doublon, le refus distant puis local lors du renouvellement, le remplacement sans changement d’identité, la suspension, l’oubli et l’isolation du second compte. Il ne valide pas un trousseau système réel.

Avec le serveur local de la CI, `v2-browser.mjs` et `migration-browser.mjs` créent sans identifiant et vérifient la référence portable. `moved-browser.mjs` couvre le coffre nommé et la reprise avec de nouveaux accès. Le banc de mise à niveau conserve la création propre à la RC17.

### Concurrence et listes longues

Depuis la racine, `node --test portable/tests/{concurrent,refresh-rights}.mjs` vérifie la convergence du journal v1/v2 et le retrait des droits. Deux sessions écrivent en parallèle. L’une simule un ancien client sans publication d’index. Une interruption avant la publication de la tête laisse des fragments orphelins. La réouverture est comparée à une relecture intégrale du journal. Ce scénario ne lance aucun ancien binaire.

Avec Chromium et les dépendances de `tests/browser`, lancer `node portable/tests/entry-window-browser.mjs --measure`. Les réponses HTTPS et S3 sont locales à Playwright. Le banc chiffre les métadonnées de 300 fichiers fictifs, sans créer leur contenu. Après une connexion et un premier passage, il mesure 20 ouvertures du dossier et retours à la racine, avec 150 lignes par page. Il affiche minimum, médiane, p95 et maximum du temps synchrone du clic, du délai jusqu’au deuxième rappel de `requestAnimationFrame`, du retour, du nombre de lignes avec commandes et du nombre de descendants DOM. Les temps de démarrage et de connexion sont des observations uniques. Les temps dépendent de la machine et ne mesurent ni un réseau réel ni un appareil mobile.

La CI effectue un seul aller-retour sans seuil de temps. Elle vérifie le focus clavier et la sélection entre pages. Un refus de `Storage.removeItem` conserve le cache actif et affiche un échec. La deuxième tentative dans la même session doit supprimer ce cache. Après chaque tentative, les témoins d’un autre profil et d’un transfert fictif doivent rester intacts. Le parcours se termine par le verrouillage après un refus S3.

Exécuter `node --test portable/tests/{artwork,integrity,refresh-rights}.mjs` pour compléter ce parcours. Les tests vérifient le blocage des lectures et écritures du cache après refus, la rotation indépendante de huit fichiers par session et la détection du neuvième fichier altéré au deuxième contrôle, sans réparation. Pendant une reconnexion, l’annulation avant ou pendant un groupe de quatre lectures du journal doit empêcher tout nouveau GET. Un GET signé en vol est interrompu sans bloquer une autre lecture indépendante.

### Lecture continue et expiration

Depuis la racine, lancer `node --test portable/tests/{range-resume,playback-cycle}.mjs` puis `node portable/tests/endurance.mjs short` et `node portable/tests/endurance.mjs playlist-short`. Ces deux essais Chromium de CI utilisent des WAV générés en mémoire, sans serveur. Le premier ouvre simultanément un coffre propriétaire et un lien S3 direct dans deux contextes isolés et vérifie la progression pendant la réduction puis la restauration du lecteur propriétaire. Après restauration, le mode `short` simule vingt cycles masqué/visible avec `document.hidden` et `visibilitychange` sur le lecteur propriétaire. Il vérifie la progression du même élément audio, puis une pause volontaire maintenue pendant un cycle supplémentaire et une reprise par le bouton Lecture. À la fermeture des deux lecteurs, il vérifie que les éléments sont détachés et leurs sources retirées. Ces événements synthétiques ne suspendent pas réellement le navigateur. Le second contrôle plusieurs transitions automatiques sans double lecture. La compatibilité des invitations historiques est couverte séparément par les fixtures de `legacy-invitation.mjs`.

Pour les mesures hors CI, remplacer `short` par un seul des arguments suivants par exécution.

- `expiry` vérifie la lecture invitée et la fermeture du lecteur après une minute, à l’expiration effective du lien.
- `audio` utilise FFmpeg avec libmp3lame pour synthétiser en mémoire un MP3 de 123 minutes. Il exige plus de deux heures de progression continue des deux lecteurs et relève les positions et incidents toutes les 30 secondes.
- `playlist` lit quatre heures de pistes synthétiques de cinq minutes avec une session de lecture simulée. La restauration intervient après deux heures. Les relevés toutes les 15 secondes complètent le comptage des fins de piste, erreurs et chevauchements.

Les essais autorisent la lecture automatique et bloquent les service workers. Les deux contextes du premier scénario sont indépendants. Leur lecture simultanée est volontaire. Le contrôle des chevauchements concerne la file unique du scénario playlist. Ces bancs ne qualifient ni la lecture par plages sur un réseau réel, ni une fenêtre détachée, ni la suspension système ou un écran verrouillé.

Lancer `node portable/tests/playback-log.mjs` pour contrôler les étapes média, les états numériques et le filtrage des exceptions du journal local.

Le [modèle expérimental de pages](../../DECISION.md#pages-de-partage-expérimentales) s’exécute avec `node --test portable/tests/share-pages.mjs`. Il contrôle trois plages témoins du cinquième fichier, l’expiration en cours de lecture, les contextes incompatibles, les pages manquantes, déplacées ou altérées. Le banc ne publie pas de manifeste et n’appelle aucun fournisseur.

## Codes, consentement et grands partages

`node --test portable/tests/{access-code,access-file,link-origin,links,handoff,direct-sharing,share-pages,share-table}.mjs` vérifie les vecteurs, les historiques et les refus. Exécuter `node portable/tests/direct-sharing-browser.mjs` avec et sans `--code-only` pour ouvrir depuis un autre site en HTTPS. Ajouter `--firefox` aux deux commandes pour refaire le parcours avec le Firefox de Playwright installé via `tests/browser/node_modules/.bin/playwright install firefox`. Les seules requêtes externes autorisées par le double sont les appels au stockage simulé. `static-pwa.mjs` couvre aussi /s/ sur un port explicite.

`GUUU_TEST_TABLE_5TB=1 node --max-old-space-size=512 --test portable/tests/share-table.mjs` signe cinq fichiers synthétiques, interrompt avant publication, relit les groupes et compare six blocs. Les mesures incluent le stockage en mémoire et ne prédisent pas la latence S3.

Pour reproduire le collage du code seul dans le ZIP extrait, utiliser `GUUU_TEST_WEB_ROOT=/chemin/extrait node portable/tests/direct-pairing-browser.mjs`. Le double intercepte les origines avant la navigation et vérifie le refus, le rapprochement des deux appareils puis la reconnexion. La prévisualisation utilise le préfixe de la génération du ZIP.

Tester la montée en charge avec `node --test portable/tests/large-opening.mjs` sur 4 748 événements simulés, sans stockage externe.

`node --test portable/tests/transfer-limits.mjs` vérifie les deux sens de transfert, la rétention après 1 000 lots et les limites ZIP et fichier individuel.

Le scénario « Import suspendu » de `transfers.mjs` compare le contenu de la lecture indépendante, du ZIP de 1 Mio et des dix fichiers exportés pendant la pause. `cast.mjs` simule le pont et les départs concurrents.

Avec la prévisualisation locale active, `node portable/tests/parallel-picker-browser.mjs` bloque un PUT simulé, ajoute dix sélections dont deux homonymes, revient de la recherche et contrôle le diagnostic après connexion.

`node portable/tests/cast-range-browser.mjs` vérifie les plages au-delà de 5 Gio dans Chromium avec un pont simulé. `node --test web/cast/test.mjs` lit un MP4 H.264/AAC synthétique avec un index au-delà de 5 Gio, puis vérifie la pause et le saut temporel avec le SDK simulé.

## Media Center

Depuis la racine, lancer les commandes de [qualification V2](../../MEDIA_V2.md). `catalog-recognition.mjs` couvre les packs et dossiers mixtes. `orbite.json` alimente les contrôles de versions et de groupes de `catalog-views.mjs`. `catalog-views-bench.mjs` vérifie le partage des références. `catalog-parity.mjs` peut recevoir un module lexical externe, sans importer de médias. `catalog-v2-browser.mjs` vérifie l’unicité d’Orbite puis ses destinations Genre et Univers, intercepte les ressources locales et produit les captures dans `target/qa-v2/`, hors Git. `catalog-storage-bench.mjs` mesure la taille réelle des définitions chiffrées et `catalog-compat.mjs` relit le format de stockage du ZIP RC29. Les tests de migration et de réemploi sont dans `catalog-job.mjs` et `catalog-knowledge.mjs`.

Exécuter `node --test portable/tests/catalog-{resume,resume-integration,knowledge}.mjs` pour la file, les délais de serveur et les appareils simulés. Le scénario `catalog-browser.mjs` vérifie les écritures chiffrées de reprise avant ouverture de Médias. `node portable/tests/catalog-specialists-browser.mjs` simule les services ponctuels sans réseau réel. Le scénario accepte également CATALOG_WEB_DIR.

Pour la [recette des API](../../MEDIA_API_QUALIFICATION.md), lancer aussi les contrôles ci-dessous. Les tests supplémentaires vérifient les fournisseurs admissibles, le partage de requêtes, le cache chiffré, les réservations de deux onglets et la révocation. Les captures de la fiche et du panneau sont générées dans target/catalog.

```bash
node --test portable/tests/catalog-{additional,api,batch,knowledge,scheduler,transport}.mjs
CATALOG_SCHEDULER_BROWSER=1 node --test portable/tests/catalog-scheduler.mjs
node portable/tests/catalog-idb-browser.mjs
```

Exécuter depuis la racine du projet sous Bash avec Node 22 et les dépendances de tests/browser.

```bash
node --test portable/tests/catalog-{engine,store,job,online,art,relations,integration,corpus}.mjs
node --expose-gc portable/tests/catalog-throughput.mjs --measure
node portable/tests/catalog-render.mjs --measure
node --expose-gc portable/tests/catalog-bench.mjs --measure
# Depuis un autre terminal avec le projet servi sur 127.0.0.1:1420
node portable/tests/catalog-browser.mjs
```

Le test moteur lit les cas M01 à M20 dans MEDIA_CENTER.md. Le banc produit uniquement des entrées en mémoire. La suite Chromium utilise un coffre simulé et enregistre deux captures dans target/catalog, exclu de Git. Le témoin GET volontaire doit être intercepté avant la période pendant laquelle tout accès S3 fait échouer le scénario. La [qualification](../../MEDIA_QUALIFICATION.md) précise les limites de ces preuves.

Pour tester le ZIP Web sans serveur, extraire le paquet dans un dossier vide puis lancer `CATALOG_WEB_DIR=/chemin/absolu/du/dossier node portable/tests/catalog-browser.mjs`. Playwright sert les fichiers locaux, simule TVmaze puis autorise uniquement les objets de catalogue pendant la phase de synchronisation.

Le relevé [catalog-measures.csv](catalog-measures.csv) mesure le moteur seul. [Le débit](catalog-throughput.csv) couvre aussi le chiffrement en mémoire. [Le rendu](catalog-render.csv) utilise Chromium avec un worker et compte les tâches longues. Pour un essai court de rendu, définir CATALOG_LIMIT=10000. Pour le renouveler, conserver la sortie CSV du banc après la première ligne JSON. Une durée de premier groupe vide correspond à une abstention sur tout le jeu.

Exécuter `node --test portable/tests/catalog-backpressure.mjs` depuis la racine pour vérifier les cinq reports Wikidata, la poursuite de TVmaze et la persistance du délai. `catalog-platforms.mjs` vérifie la réception des fiches avec zéro budget réseau local de métadonnées.

Dans `catalog-parents-browser.mjs`, vérifier aussi le retour depuis le 49ᵉ épisode d’une saison de 65. `catalog-player-browser.mjs` contrôle le lecteur réel depuis la série et depuis la fiche individuelle.

### Partage permanent autonome

`node --test portable/tests/pub-destination.test.mjs` couvre l’isolation, les
conditions d’écriture, les conflits et les empreintes de reprise.
`node portable/tests/publication-store.mjs` exerce le kit, les écritures
concurrentes, les reprises réseau, les plages et la corruption. La
[recette complète](../../scripts/README.md) ajoute le relais HTTP et Chromium.
