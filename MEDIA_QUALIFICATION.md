# Media Center · qualification de la version de test

Base `a62b861`, code et scénarios `57ec4f1`, 20 décembre 2026. Pour l’inventaire exact, exécuter `git diff --name-status a62b861 HEAD`. La [spécification V1](MEDIA_CENTER.md) fixe le périmètre. La procédure de désactivation est dans le [guide utilisateur](README.md#médiathèque-virtuelle--version-de-test).

## Trajet des données

La session de `portable/engine.js` expose les entrées projetées du journal autorisé. Le travail part uniquement de l’action dans Fichiers. Le moteur reçoit les champs filtrés et la sélection par identifiants. Il suit les parents, utilise les indices explicites des voisins et conserve les ambiguïtés. Les suggestions ne votent pas. Les fichiers annexes sont repérés par nom. Le moteur ne dépend ni de la session ni du lecteur. La vue recoupe les sources avec les identifiants actifs. Lire et Afficher dans Fichiers redélèguent au Drive. Le verrouillage termine le travail, libère les illustrations et vide la vue.

La structure de dossiers, les passes de regroupement et l’ordre proviennent de l’étude de [bootScanner](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/backend/src/watcher/bootScanner.ts), [folderGrouper](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/backend/src/watcher/folderGrouper.ts) et [mediaHierarchy](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/frontend/src/utils/mediaHierarchy.ts). Aucun code importé. Licence non confirmée pour cette révision.

## Format et reprise

- La tête locale v1 contient une génération, les identifiants de pages, ceux déjà envoyés et un état privé avec point de reprise et exclusions. Le profil, l’origine, le préfixe et les droits cloisonnent la tête. Le backend est IndexedDB ou le pont local GTK. Le repli mémoire sans ces deux services est volatil.
- Chaque lot immuable contient au plus 256 opérations avec ligne de source et références aux versions remplacées. Une ligne peut référencer plusieurs épisodes. Les versions partagent un groupe virtuel. Les segments sont chiffrés avec le mécanisme du coffre et un contexte dédié. La synchronisation du propriétaire liste uniquement `catalog/v1/` et échange les segments sous identifiants opaques. Le curseur et les exclusions restent locaux. Deux décisions concurrentes sont proposées à la résolution.
- Les lots sont écrits avant publication de la tête. Si une génération est illisible, la précédente est essayée en lecture seule. Les versions inconnues sont refusées. Aucune migration antérieure à v1. Une version ultérieure devra écrire dans un espace distinct et valider sa génération avant bascule. Désactiver le module conserve v1. Ne pas effacer le stockage local avant synchronisation.
- La reprise rejoue le périmètre et évite de réécrire les lignes identiques. Les documents modifiés sont recalculés à la demande. Les conflits et retraits sont conservés. Une modification du journal peut suspendre le travail. La compaction et la reprise directement à la page interrompue restent à faire.

## Fournisseurs

Le mode local est immédiat. L’autorisation vaut pour une recherche explicite et ne déclenche aucun envoi à l’ouverture suivante. Une exclusion persistante bloque les recherches du dossier. Les résultats restent des propositions jusqu’au choix de l’utilisateur. Le titre choisi, le résumé, l’identifiant, l’année disponible et le fournisseur sont alors enregistrés. Les affiches de séries sont temporaires et chargées séparément.

Contrats publics consultés le 20 décembre 2026, sans numéro de version publié. [TVmaze](https://www.tvmaze.com/api) autorise les appels navigateur et demande le crédit CC BY-SA. Le fournisseur annonce au moins 20 requêtes par tranche de 10 secondes. [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) publie les données structurées sous CC0. La recherche MediaWiki utilise le format JSON et un identifiant applicatif. Contrôles HTTP sur données publiques uniquement, dont le prévol Api-User-Agent. Les tests applicatifs remplacent les fournisseurs par des réponses déterministes. [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) exige une identification par User-Agent et [TMDB](https://developer.themoviedb.org/docs/faq) une configuration distincte. Ces deux intégrations sont désactivées.

## Recette reproductible

Depuis la racine du projet, suivre les [instructions des tests](portable/tests/README.md). Pour le contrôle conjoint sous Bash et Node 22.23.4, exécuter la commande suivante.

```bash
node --test portable/tests/{account,access-file,direct-sharing,links,opening,journal-index,refresh-rights,catalog-engine,catalog-store,catalog-job,catalog-online}.mjs
```

| Vérification | Preuve et portée |
|---|---|
| M01 à M20 | Cas du document en ordre normal, inverse, mélangé et par lots de deux. Tests supplémentaires sur les voisins, annexes et conflits de pistes. |
| T01, T03 et T07 | Chromium détecte le GET témoin. Zéro tentative vers S3 pendant le classement, le survol et la navigation testés. Les cinq originaux restent visibles. Les accesseurs interdits des doubles locaux ne sont jamais invoqués. Le scénario bloque les service workers et ne mesure pas tous les transferts concurrents. |
| T02 et T06 | Recherche après accord, retrait, réponse invalide, 403, 429, 503, dimensions et octets d’image, quota simulé. Le ZIP vérifie le crédit film et la restauration du synopsis série. |
| T04, T05, T08 à T10 | Pause et reprise sur 601 entrées, conflits simulés, écriture périmée, verrouillage, réouverture, correction collective et annulation. Aucun test de retrait réel de politique S3 pendant une requête. |
| T11 | Chromium à 360, 390, 768, 1366 et 1920 px, clavier et retour de focus. BrowserOS Neo sur une page synthétique locale, correction de deux épisodes, annulation, À suivre et versions du film. Zoom 200 %, tactile physique et lecteur d’écran non qualifiés. |
| T12 | Cycles, orphelins, noms de 10 000 caractères, collisions et charge synthétique. |

Les 92 tests Node sont passés. La vérification BrowserOS inclut aussi le retrait du bouton de recherche après exclusion du dossier.

## Mesures du moteur

Le [CSV brut](portable/tests/catalog-measures.csv) contient 72 observations locales. Entrées synthétiques déclarant au total 100 Go ou 100 To, en dossier plat à noms identiques, chaîne de 10 000 dossiers au maximum ou répertoire mixte. Les deux premières passes utilisent les mêmes données et vérifient le condensat de sortie, la troisième renomme 1 % des fichiers. Les passes recalculent toutes les entrées. Chaque série commence dans le même processus Node. La compilation du bureau s’est déroulée en partie en parallèle. Il s’agit d’observations ponctuelles, sans garantie de débit.

| Fichiers | Première passe, durée min–max (ms) | Hausse maximale observée du tas (Mio) |
|---:|---:|---:|
| 1 000 | 6–11 | 5 |
| 10 000 | 48–81 | 17 |
| 100 000 | 495–643 | 26 |
| 500 000 | 3 124–7 388 | 65 |

Le chronomètre inclut la sérialisation des lots et leur contrôle. La mémoire est échantillonnée après chaque lot, hors index initial. La colonne first_ms indique le premier lot avec classement probable. Une cellule vide indique qu’aucun groupe n’a été retenu automatiquement, notamment en cas de numéros tous identiques. json_bytes mesure le JSON avant chiffrement. Ces chiffres ne mesurent ni la première peinture, ni le coût de la synchronisation, ni le pic du navigateur avec le catalogue complet et les vues en mémoire.

Le [corpus complémentaire](portable/tests/catalog-bench.mjs) compte quatre exemples par famille. Pour chacune des familles film, série et musique, trois décisions correctes, une abstention et aucune fusion erronée observée. La couverture est donc de 75 %. Une décision initialement trop optimiste pour un épisode sans saison a été rétrogradée. Le corpus a servi à ajuster cette règle. Il faut un échantillon indépendant plus large pour estimer les erreurs pour 1 000 sources et vérifier le seuil de 99 %.

## Clients et limites restantes

| Client | Vérification |
|---|---|
| Web bureau et mobile | ZIP et parcours Chromium sur ordinateur. Affichage mobile simulé. |
| PWA installée et Android réel | À qualifier sur appareil, notamment fermeture hors ligne et reprise après déverrouillage. |
| Fedora 44 | RPM de test révision 28 non signé, contenu extrait et contrôlé. Aucun remplacement du logiciel installé. |
| Windows et application Android native | Aucun nouveau paquet natif pour ces deux clients. |

Les sources restent dans le Drive. Les ajouts récents nécessitent une date d’import fiable, actuellement absente de la projection. La vue ne déduit pas de date d’import à partir de la date de modification. Les collections, sagas, biographies, crédits détaillés, podcasts, livres audio, éditions multiples et cache persistant d’illustrations ne sont pas couverts intégralement. La synchronisation conserve les choix par ligne et les conflits explicites. Elle ne constitue pas encore une fusion champ par champ. La montée en charge du catalogue chiffré complet, la synchronisation sur deux appareils réels et les limites du stockage GTK restent à qualifier.

Les dossiers générés par Cargo, les scénarios, les mesures et les outils d’assemblage sont sous `target/`, exclus de Git. Les captures Chromium sont dans `target/catalog/`. Vérifier les paquets avec `bash packaging/verify.sh target/media-final` selon le [guide d’assemblage](packaging/README.md).

Le binaire du RPM final extrait a affiché l’écran de connexion sous Xvfb et WebKitGTK avec un profil et un bus de session isolés. Capture locale dans `target/media-measure/final-desktop.png`. Cette vérification exclut l’installation système, le chargement d’un coffre et la lecture sur matériel Fedora. Les quatre empreintes de `target/media-final/SHA256SUMS` ont été contrôlées. Le ZIP vérifié et celui testé dans Chromium ont la même empreinte SHA-256 `5599a3a3b27a629e4747a5c8d03ead14aaa09c49d1aea49b741e6fbc97bddf26`.

Les 32 contrôles complémentaires de non-régression passent avec `node --test portable/tests/{artwork,security,parallel-upload,share-pages,share-table,transfer-limits,transfers}.mjs`. Revue documentaire effectuée sur les guides racine, portable, tests et packaging. La spécification et le rapport restent distincts des instructions de reprise.
