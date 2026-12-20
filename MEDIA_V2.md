# Media Center V2 · guide et qualification

RC30, Linux 35 et Web. Point de départ RC29 `8775fc7`. Les données de recette sont synthétiques. Aucun coffre personnel n’est nécessaire.

## Utilisation et retour arrière

Dans le Drive déverrouillé, sélectionner Médias puis lancer l’analyse. Depuis RC29, ouvrir **Classement RC29 détecté → Réexaminer les anciennes fiches**. Une analyse ordinaire conserve aussi les références aux anciens segments chiffrés. Comparer les fiches et les entrées « À identifier ». Sous **Vérifier le nouveau classement**, choisir la restauration ou la validation. La validation abandonne le point de retour. Éviter la synchronisation propriétaire avant d’avoir examiné le résultat.

La restauration réapplique les classements automatiques RC29 des sources encore autorisées et inchangées. Elle préserve les choix manuels récents, retraits, refus, conflits, fiches associées et progression. Elle ne supprime pas les nouveaux imports. Une nouvelle analyse peut réappliquer les règles V2. En cas d’interruption, utiliser Reprendre ou suspendre avant la restauration.

**Organiser** donne accès aux sept préréglages et aux deux niveaux de regroupement. Les valeurs d’un même axe sont alternatives par défaut. « Exiger » impose toutes les valeurs choisies. Les axes différents doivent correspondre sur la même version. « Sauf » enlève les valeurs choisies. Dans la fiche, **Retrouver aussi dans** ajoute une appartenance ou une exclusion. « Créer un axe personnel… » permet de nommer un axe comme Ambiance, puis de saisir une valeur comme Soirée. Les valeurs sont proposées à la prochaine saisie. Enregistrer et nommer la vue pour conserver ses choix et l’ordre des catégories dans ce profil. Au-delà de 3 000 groupes, ouvrir **Explorer les groupes** pour calculer les facettes de l’accueil.

Une même source peut apparaître dans plusieurs rangées. La file dédoublonne les cibles reconnues par édition et position. Une appartenance commune ne prouve aucune identité. Une vidéo au titre incertain reste accessible sans être envoyée aux services. Les demandes en ligne exigent une autorisation. Sur une fiche Wikidata compatible, **Compléter les groupes depuis le cache** apparaît si des données valides peuvent remplir des champs absents sans requête.

## Données

Le format chiffré du catalogue reste v1. La signature de classement 8 tient compte du contexte et des collisions. Un numéro absolu, la plage attendue, l’arc, une saison et les épisodes sont des champs distincts. La plage annoncée ne crée aucune source. Le classement Animés peut provenir du dossier ou d’une hypothèse sur le lot de diffusion. Les indications du nom restent distinctes des mesures.

Le [dictionnaire des axes](portable/catalog-views.js) associe chaque valeur à des sources autorisées et à ses preuves locales, éditoriales, manuelles ou de dossier. Les champs `tags` et `exclusions` portent les décisions. Les axes privés restent dans `localAxes` sur cet appareil. Le manifeste local contient jusqu’à 100 définitions dans `savedViews` et, pendant une migration, `previousCatalog`. Les numéros internes de l’index ne sont pas synchronisés. Une révocation invalide la projection.

Les faits Wikidata conservent identifiant, propriété, rôle, libellé et langue sous la fiche source. Le lecteur maintient les champs simples RC29. [P179](https://www.wikidata.org/wiki/Property:P179) décrit la série d’œuvres, [P1080](https://www.wikidata.org/wiki/Property:P1080) l’univers et [P272](https://www.wikidata.org/wiki/Property:P272) la production. Les autres axes incluent réalisation P57, interprétation P161, artiste P175, pays P495, langue originale P364, genre P136 et piste P658. La résolution des libellés est plafonnée à 48 identifiants liés par fiche. Les champs autrefois rejetés ne sont récupérables que si une réponse autorisée les contient encore. Sources consultées le 20 décembre 2026, [accès Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) et [API TVmaze](https://www.tvmaze.com/api).

## Recette reproductible

Depuis la racine avec Node 22.23.4, Chromium et les dépendances des [tests](portable/tests/README.md#media-center).

```bash
node --test --test-concurrency=2 $(grep -lE 'from .node:test' portable/tests/catalog-*.mjs)
node portable/tests/catalog-v2-browser.mjs
node portable/tests/catalog-views-bench.mjs
node portable/tests/catalog-storage-bench.mjs
python3 -m zipfile -e releases/v0.1.0-rc29/guuu-web.zip target/media-v2/rc29
node portable/tests/catalog-compat.mjs target/media-v2/rc29
node portable/tests/catalog-parity.mjs
```

Pour la comparaison facultative, définir UMC sur la racine locale de la référence et compiler ses seules dépendances lexicales en dehors des sources distribuées.

```bash
ui/node_modules/.bin/tsc --noCheck --module es2022 --target es2022 --outDir target/media-v2/reference "$UMC/backend/src/watcher/pipeline/lexicalParser.ts"
node portable/tests/catalog-parity.mjs target/media-v2/reference/pipeline/lexicalParser.js
```

- G01–08, G16–18 et G22–23. Six rangées, treize apparitions, filtrage sur une version unique, refus et valeurs secondaires. Cinq cartes partagent une lecture d’illustration et une URL libérée à la fermeture.
- G09–15 et G24. Dix fichiers produisaient dix films sur RC29. BrowserOS Neo retrouve une série et dix positions présentes. Le corpus de 532 fichiers contient 148 épisodes et huit familles de 48 voisins. Le résultat reste identique après inversion et découpage en lots de treize.
- G19. Sur cet hôte, 100 000 fiches synthétiques, index en 596 ms, 100 définitions pour 4 401 octets JSON et 1,60 ms en moyenne par sélection de 1 000 fiches. Maximum RSS du processus Node de 192 640 Kio. Les vues réutilisent les références. Cette mesure exclut le DOM et le stockage chiffré. Mesure séparée du catalogue en mémoire avec chiffrement réel, 2 918 ms à froid puis 1 364 ms à chaud. Après 1 % de changements, 99 000 analyses réutilisées en 1 805 ms. Les 100 vues enregistrées puis relues ajoutent 8 505 octets chiffrés sans augmenter les 603 enregistrements locaux.
- G20–21. Une ambiguïté laisse les 100 épisodes fiables admissibles. Reprise hors ligne, consentement retiré, changement de profil, migration et synchronisation simulée couverts séparément. Aller-retour RC29 → V2 → RC29 → V2 vérifié avec le module de stockage du ZIP original. Les opérations ajoutent les changements d’appartenance dans `membership` pour respecter la liste fermée de champs de RC29.
- Comparaison lexicale avec la copie locale UniversalMediaCenter. Les deux moteurs obtiennent 4/4 films, 12/12 épisodes saisonniers multilingues et 148/148 numéros absolus sur titre, année et position. La révision de la copie locale n’est pas attestée. Ces résultats ne qualifient ni sa pile complète ni la parité éditoriale.
- Chromium à 390 et 1 366 px, vues enregistrées puis rouvertes hors ligne et aucune demande externe. Captures locales sous `target/qa-v2/` avec les préfixes `orbite-`, `categories-` et `axes-`. Le parcours Drive à cinq largeurs surveille aussi les lectures de blocs.

## Couverture des clients

| Client | Détection et organisation | Ouverture et lecture | Enrichissement |
|---|---|---|---|
| Web Chromium | Tests réels du moteur, du worker et des vues | Navigation et transfert au lecteur existant, codecs selon navigateur | Réponses simulées et cache chiffré |
| PWA | Même code Web, ZIP contrôlé | Installation et lecture hors connexion sur téléphone à confirmer | Reprise en contexte Chromium hors ligne |
| Fedora WebKitGTK | Test isolé du catalogue embarqué | Fenêtre de test, lecture physique des formats non requalifiée | Identification native contrôlée, MusicBrainz et Cover Art Archive testés |
| EPUB, CBZ et CBR sur ces clients | Classement par nom, tome et chapitre | Aucun lecteur ajouté | Aucun envoi automatique |

Les langues de pistes inconnues, les relations d’adaptation non documentées et les saisons indéterminées restent à confirmer. Les catégories personnalisées acceptent des axes nommés, sans éditeur de grammaire. Les tests ne couvrent pas toutes les arborescences, ni la latence des groupes de 100 000 membres sur téléphone. La qualification physique et la parité complète demeurent ouvertes.

## Essais RC30

Le 20 décembre 2026, sur des titres publics, le parcours automatique Chromium a associé trois fichiers de Dark (2017) à une fiche [TVmaze](https://www.tvmaze.com/api) de 26 épisodes. [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) a fourni Christopher Nolan pour Interstellar (2014) et The Beatles pour Abbey Road (1969). Les libellés multilingues sont utilisés après le français et l’anglais. Une réponse non réutilisable ne doit pas devenir une entrée de cache partagée. Le contrôle des homonymes précède la limitation des suggestions visibles. Les films sans année et les albums sans artiste suffisamment étayé restent locaux.

Les recherches complémentaires ont trouvé cinq notices BnF pour Germinal, dont Germinal (Lormont), cinq résultats [Open Library](https://openlibrary.org/developers/api) pour Dune, Claude Debussy sur Open Opus et une page Wikipédia en français. Aucune attribution automatique au premier résultat. Sur Linux, la recherche et les pistes d’Abbey Road via [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API) ainsi que l’index Cover Art Archive ont répondu. Une autre demande MusicBrainz avait renvoyé 503. iTunes France a renvoyé cinq liens pour Mozart. Ces observations ponctuelles ne garantissent pas la disponibilité.

Pour la comparaison, compiler séparément `backend/src/watcher/folderGrouper.ts` et `backend/src/watcher/pipeline/lexicalParser.ts` de la copie locale UniversalMediaCenter avec tsc, options `--noCheck --target es2022 --module es2022 --outDir target/rc30/reference`. Exécuter `node portable/tests/catalog-families.mjs target/rc30/reference`. Sur huit titres inventés, 24 films, 120 épisodes saisonniers et 288 fichiers de lots, le résultat Endmii passe de 240 à 432 cas corrects sur 432, comme la référence. Les plages entre crochets et les tirets longs expliquaient les écarts. Ce banc mesure la structure locale, sans serveur de référence.

BrowserOS Neo et Chromium ont affiché 13 cartes et zéro ligne du Drive sur 16 000 entrées simulées. Le test Chromium tolère moins de cinq pixels de déplacement pendant la progression. Une mise à jour différée peut être ouverte avec Afficher les nouveautés. Les 478 tests Node passent avec `node --test --test-concurrency=2 $(grep -lE "from .node:test" portable/tests/*.mjs)`. WebKitGTK sous Xvfb, la migration RC17, les 13 tests Python d’emballage et la vérification des quatre [distributions](releases/v0.1.0-rc30/) sont passés.
