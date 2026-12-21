# Media Center · qualification de la version de test

Suite de la révision 28 (`82fd6d3`), code et scénarios `ca3894f`, 20 décembre 2026. Pour l’inventaire exact, exécuter `git diff --name-status 82fd6d3 HEAD`. La [spécification V1](MEDIA_CENTER.md) fixe le périmètre. La procédure de désactivation est dans le [guide utilisateur](README.md#médiathèque-virtuelle--version-de-test).

La [recette API de la révision 30](MEDIA_API_QUALIFICATION.md) complète cette référence. Les commandes de reconstruction de la révision 29 nécessitent son arbre Git.

## Trajet des données

La session de `portable/engine.js` expose les entrées projetées du journal autorisé. Le travail part uniquement de l’action dans Fichiers. Le moteur reçoit les champs filtrés et la sélection par identifiants. Il suit les parents, utilise les indices explicites des voisins et conserve les ambiguïtés. Les suggestions ne votent pas. Les fichiers annexes sont repérés par nom. Le moteur ne dépend ni de la session ni du lecteur. La vue recoupe les sources avec les identifiants actifs. Lire et Afficher dans Fichiers redélèguent au Drive. Le verrouillage termine le travail, libère les illustrations et vide la vue.

La structure de dossiers, les passes de regroupement et l’ordre proviennent de l’étude de [bootScanner](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/backend/src/watcher/bootScanner.ts), [folderGrouper](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/backend/src/watcher/folderGrouper.ts) et [mediaHierarchy](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/frontend/src/utils/mediaHierarchy.ts). Aucun code importé. Licence non confirmée pour cette révision.

## Format et reprise

- La tête locale v1 contient une génération, les identifiants de pages, ceux déjà envoyés et un état privé avec point de reprise et exclusions. Le profil, l’origine, le préfixe et les droits cloisonnent la tête. Le backend est IndexedDB ou le pont local GTK. Le repli mémoire sans ces deux services est volatil.
- Chaque lot immuable contient au plus 256 opérations avec ligne de source et références aux versions remplacées. Une ligne peut référencer plusieurs épisodes. Les versions partagent un groupe virtuel. Les segments sont chiffrés avec le mécanisme du coffre et un contexte dédié. La synchronisation du propriétaire liste uniquement `catalog/v1/` et échange les segments sous identifiants opaques. Le curseur et les exclusions restent locaux. Deux décisions concurrentes sont proposées à la résolution.
- Les lots sont écrits avant publication de la tête. Si une génération est illisible, la précédente est essayée en lecture seule. Les versions inconnues sont refusées. Aucune migration antérieure à v1. Une version ultérieure devra écrire dans un espace distinct et valider sa génération avant bascule. Désactiver le module conserve v1. Ne pas effacer le stockage local avant synchronisation.
- La reprise rejoue le périmètre et évite de réécrire les lignes identiques. Les documents modifiés sont recalculés à la demande. Les conflits et retraits sont conservés. Une modification du journal peut suspendre le travail. La reprise reconstruit le contexte local et compare les signatures avec les lots validés. Elle reparcourt donc l’index. La synchronisation compacte les segments locaux en préservant les dépendances et la génération de secours. Les objets distants restent immuables.
- Un segment est borné à 4 Mio. GTK lit aussi les anciens enregistrements du registre de la révision 28 et écrit dans des fichiers privés par profil. La comparaison de génération est doublée d’une publication conditionnelle sous verrou GTK ou dans une transaction IndexedDB. Deux modifications de champs distincts issues du même parent peuvent se combiner. Une divergence sur le même champ reste explicite.

## Fournisseurs

Le mode local est immédiat. L’autorisation vaut pour une recherche explicite et ne déclenche aucun envoi à l’ouverture suivante. Une exclusion persistante bloque les recherches du dossier. Les résultats restent des propositions jusqu’au choix de l’utilisateur. Le titre choisi, le résumé, l’identifiant, l’année disponible et le fournisseur sont alors enregistrés. Les détails sont demandés séparément par identifiant public. Les vignettes autorisées sont chiffrées localement dans un cache distinct de 48 emplacements natifs ou 192 sur le Web depuis la RC32. Les cartes proches de l’écran relisent le cache via [IntersectionObserver](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API). En RC32, le consentement aux fiches automatiques permet aussi de charger les affiches TVmaze visibles. Le délai reçu après un HTTP 429 persiste entre fiches dans la page. Pour Commons, [Imageinfo](https://www.mediawiki.org/wiki/API:Imageinfo) sert à contrôler les miniatures et les licences admises. La disponibilité des notices, des crédits, des photos et des biographies varie selon l’œuvre. Les images proposées sont des aperçus de taille limitée.

Contrats publics consultés le 20 décembre 2026, sans numéro de version publié. [TVmaze](https://www.tvmaze.com/api) autorise les appels navigateur et demande le crédit CC BY-SA. Le fournisseur annonce au moins 20 requêtes par tranche de 10 secondes. [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) publie les données structurées sous CC0. La recherche MediaWiki utilise le format JSON et un identifiant applicatif. Contrôles HTTP sur données publiques uniquement, dont le prévol Api-User-Agent. Les tests applicatifs remplacent les fournisseurs par des réponses déterministes. [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) exige une identification par User-Agent et [TMDB](https://developer.themoviedb.org/docs/faq) une configuration distincte. Le [bilan des API](MEDIA_API_QUALIFICATION.md) décrit les essais réels du Drive GTK identifié avec MusicBrainz. TMDB demeure hors du profil sans clé.

## Recette reproductible

Depuis la racine du projet, suivre les [instructions des tests](portable/tests/README.md). Pour le contrôle conjoint sous Bash et Node 22.23.4, exécuter la commande suivante.

```bash
node --test portable/tests/{account,access-file,direct-sharing,links,opening,journal-index,refresh-rights,artwork,security,parallel-upload,share-pages,share-table,transfer-limits,transfers,catalog-job,catalog-integration,catalog-art,catalog-relations,catalog-online,catalog-store,catalog-engine,catalog-corpus}.mjs desktop/src/local_state.test.mjs
node portable/tests/catalog-idb-browser.mjs
cargo test --locked --manifest-path desktop/Cargo.toml
python3 -B -m unittest discover -s packaging -p 'test_*.py'
```

| Vérification | Preuve et portée |
|---|---|
| M01 à M20 | Cas du document en ordre normal, inverse, mélangé et par lots de deux. Tests supplémentaires sur les voisins, annexes et conflits de pistes. |
| T01, T03 et T07 | Chromium détecte le GET témoin. Zéro tentative vers S3 pendant le classement, le survol et la navigation testés. Un import synthétique progresse pendant l’analyse. Les écritures et lectures du journal de fin d’import sont comptées séparément. Les accesseurs interdits des doubles locaux ne sont jamais invoqués. Le scénario bloque les service workers et ne mesure pas tous les transferts concurrents. |
| T02 et T06 | Recherche après accord, retrait, réponse invalide, 403, 429, 503, dimensions et octets d’image, quota simulé. Le ZIP vérifie le crédit film et la restauration du synopsis série. |
| T04, T05, T08 à T10 | Pause et reprise sur 601 entrées, conflits simulés, écriture périmée, verrouillage, réouverture, correction collective et annulation. Aucun test de retrait réel de politique S3 pendant une requête. |
| T11 | Chromium à 360, 390, 768, 1366 et 1920 px, clavier et retour de focus. BrowserOS Neo sur une page synthétique locale, correction de deux épisodes, annulation, À suivre et versions du film. Zoom visuel 200 % et événements tactiles simulés. Le tactile physique et le lecteur d’écran restent à qualifier. |
| T12 | Cycles, orphelins, noms de 10 000 caractères, collisions et charge synthétique. |

167 tests Node réussis. Les deux onglets Chromium concurrents sans Web Locks vérifient la publication IndexedDB. Le test isolé `private_webkit_media_center` démarre WebKitGTK, classe une saison et recharge ses deux épisodes après fermeture du catalogue. Voir [le protocole GTK](desktop/src/README.md). La suite Rust standard compte 81 succès et 7 tests ignorés. Les 13 contrôles Python de packaging passent.

## Corpus et charge

Le [corpus synthétique](portable/tests/catalog-corpus.mjs) distinct de M01 à M20 contient 1 000 sources par famille pour les films, séries, morceaux, podcasts et livres audio. Dans chacune, 800 décisions automatiques correctes, 200 abstentions et aucune mauvaise fusion observée, soit 80 % de couverture, 100 % de précision sur les décisions et 0 correction erronée à effectuer pour 1 000 sources. Ces variantes générées à partir de modèles ne démontrent pas le seuil de 99 % sur des collections réelles.

Les [72 passages du moteur](portable/tests/catalog-measures.csv) couvrent les volumes déclarés de 100 Go et 100 To, les noms identiques, les chaînes de dossiers et les répertoires mixtes. Les colonnes de mémoire décrivent le tas échantillonné hors index initial. Les passes du moteur seul recalculent tout. Les deux autres bancs utilisent un stockage chiffré en mémoire. Les temps sont ponctuels sur un poste partagé avec la compilation et les tests, sans garantie de débit.

| Sources | Moteur à froid (ms) | Catalogue chiffré à froid (ms) | Inchangé (ms) | Après 1 % de changements (ms) | Première carte à 390 / 1 366 px (ms) |
|---:|---:|---:|---:|---:|---:|
| 1000 | 24–59 | 64 | 19 | 25 | 120 / 141 |
| 10000 | 215–496 | 350 | 144 | 171 | 471 / 477 |
| 100000 | 1177–1694 | 3410 | 1363 | 1941 | 474 / 630 |
| 500000 | 4548–17293 | 43032 | 12406 | 15567 | 1863 / 1797 |

À 500 000 sources, le [banc chiffré](portable/tests/catalog-throughput.csv) réutilise 495 000 décisions après modification. Le pic résident du processus Node atteint 787 Mio, index compris. La cible de mémoire supplémentaire de 32 à 128 Mio reste à démontrer. Le [banc Chromium](portable/tests/catalog-render.csv) relève au plus 24 cartes et zéro requête externe sur ces huit essais. À 390 px, le traitement complet des 500 000 sources prend 19177 ms. Les tâches longues sont consignées dans le CSV. Le navigateur tourne sur ordinateur.

## Clients et reprise

| Client | Vérification |
|---|---|
| Web | ZIP, Chromium, stockage local concurrent et parcours simulés. Captures dans `target/catalog/media-360.png` et `media-1366.png`. |
| Fedora | RPM de test révision 29 non signé, extraction et démarrage sous Xvfb. Aucune installation système. |
| Debian | Structure du DEB et fichiers vérifiés, sans démarrage natif Debian. |
| PWA installée, téléphone, Windows | Aucune qualification physique dans cette passe. Pas de nouvel APK ni de paquet Windows. |

Les deux appareils réels, la révocation distante pendant un transfert, les quotas réels et une collection personnelle indépendante restent à qualifier. Les contrôles locaux utilisent un coffre simulé. La revue documentaire couvre les README racine, portable, tests, bureau, adaptateur natif et assemblage. Les essais, outils et paquets générés restent sous `target/`, exclu de Git. Voir le [guide des paquets](packaging/README.md) et lancer `bash packaging/verify.sh target/media-29` avec les outils d’assemblage disponibles.
