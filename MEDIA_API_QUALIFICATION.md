# Métadonnées et quotas · recette du Drive

La [spécification API](MEDIA_API.md) complète le [Media Center](MEDIA_CENTER.md). Le [rapport du catalogue](MEDIA_QUALIFICATION.md) couvre le moteur, le stockage, la charge et la recette antérieure à ces contrôles. Les fonctions décrites ici concernent le Drive partagé par le Web, la PWA et la fenêtre GTK Linux. Les outils de recherche du bureau hors Drive ont leur propre politique.

## Parcours et retour au mode local

1. Dans Médias, **Plan et suivi** calcule l’estimation localement sur la vue sélectionnée. L’estimation est un plafond avant consultation du cache et des dépenses précédentes.
2. Dans **Sur cet appareil**, choisir **Proposer les recherches en ligne**. TVmaze et Wikidata sont alors proposés. Ouvrir **Fiches et illustrations en ligne** pour réduire les limites ou modifier les services. Chaque envoi exige encore une confirmation.
3. Vérifier les termes et cocher les demandes voulues. La sélection est présentée par pages de 20 groupes au plus. Les réponses demandent un choix explicite. Une association modifie la vue et ferme le panneau. Le cache autorisé évite de répéter une recherche récente. Les illustrations se demandent individuellement. Les dossiers exclus et les choix protégés priment.
4. **Actualiser le bilan** affiche les compteurs de session. **Nouvelle sélection** change le budget de tâche après confirmation. Les dépenses glissantes de l’appareil persistent.
5. Pour couper les sorties, sélectionner **Sur cet appareil uniquement**. Le retrait annule les opérations en cours. Les informations déjà transmises ne peuvent pas être rappelées. Dans **Plan et suivi**, chaque service activable permet de vider ses réponses locales. Retirer séparément les fiches acceptées. Pour masquer tout Médias, voir le [guide utilisateur](README.md#médiathèque-virtuelle--version-de-test).

## Compatibilité et conditions

Références primaires consultées le 20 décembre 2026. Les cadences indiquées sont des limites internes de la politique v1. Un service activable reste silencieux sans consentement. Les trois colonnes concernent le code partagé, sans certification d’un appareil physique.

| Source et contrat | Web | PWA | GTK | Usage et limite |
|---|---|---|---|---|
| [TVmaze](https://www.tvmaze.com/api) | Option | Option | Option | Séries, épisodes, distribution et aperçu. Crédit CC BY-SA. Une opération à la fois, au moins 1 s entre départs et 10 sur 10 s. |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) | Option | Option | Option | Identités et relations CC0 via Action API. Alternative explicite pour une série. |
| [Wikipédia FR](https://www.mediawiki.org/wiki/Extension:TextExtracts) | Option | Option | Option | Sur identité Wikidata confirmée, autoriser les deux services et prévoir deux détails. L’extrait abrégé requiert le lien vers les auteurs et la [licence CC BY-SA](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use). |
| [iTunes](https://performance-partners.apple.com/search-api) | Inactif | Inactif | Inactif | Usage promotionnel à valider avant intégration. |
| [MusicBrainz WS/2](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) | Inactif | Inactif | Inactif | Le Drive ne garantit pas le User-Agent applicatif requis. Simulation du 503 uniquement. |
| [Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive/API) | Inactif | Inactif | Inactif | Édition, droits des images et redirections à valider. |
| [Open Opus](https://github.com/openopus-org/openopus_api/blob/master/USAGE.md) | Inactif | Inactif | Inactif | Le catalogue ne vérifie pas encore la correspondance entre composition et interprétation. |
| [AniList](https://docs.anilist.co/guide/terms-of-use) | Inactif | Inactif | Inactif | Exclu de la collecte et du stockage en lots. |
| [Open Library](https://openlibrary.org/developers/api) | Inactif | Inactif | Inactif | Pas de collecte interactive de masse ni de résolution d’édition automatique. |
| [BnF SRU](https://api.bnf.fr/fr/api-sru-catalogue-general) | Inactif | Inactif | Inactif | Pas de recherche de tome ni d’import XML sans validation de la notice. |

[Wikimedia](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits) partage une seule fenêtre pour Wikidata, Wikipédia et les [illustrations Commons](https://www.mediawiki.org/wiki/API:Imageinfo). Une opération en vol, 7,5 s minimum entre départs et 8 sur 60 s. Une indisponibilité ne déclenche aucun envoi à un autre fournisseur. L’alternative pour une série est choisie par l’utilisateur. Les connecteurs inactifs ne sont pas des solutions de secours. Aucun index externe en masse n’est installé. Avant d’en proposer un, il faudrait chiffrer le volume, valider la licence, le mécanisme de mise à jour et l’effacement.

## Stockage et limites

- Le registre local v1 enregistre la réservation avant le départ et son résultat après traitement. Une réservation sans résultat garde son coût. Les identifiants de tâche et groupe sont opaques. Aucun titre ou chemin dans ce registre. IndexedDB coordonne les onglets d’une même origine. GTK utilise un fichier privé avec comparaison sous verrou. Les appareils et les origines distinctes ne partagent pas ce registre.
- Les fenêtres de l’appareil sont glissantes sur 24 h, avec un plafond initial de 1 000 requêtes éditoriales et 25 Mio d’images. Les tâches inactives sont conservées jusqu’au balayage après 90 jours. Les plafonds par groupe et sélection sont respectivement 2 et 100 en Économe, 3 et 500 en Standard, 5 et 5 pour une fiche. Un manque de budget peut empêcher le chargement de crédits supplémentaires. Les compteurs mesurent les corps visibles par le client. Les octets de transport réels, prévols CORS et redirections invisibles restent inconnus.
- Le cache chiffré par contexte garde des projections JSON autorisées et leurs validateurs. Les directives de fraîcheur peuvent réduire le délai local de 24 h. Une réponse no-store ne doit pas être enregistrée. Une correction du parseur peut réutiliser les champs conservés. Une nouvelle donnée absente de la projection exige une nouvelle demande. Les suggestions et compteurs restent locaux. Les décisions acceptées sont synchronisables avec le catalogue du propriétaire. La réutilisation interappareils dépend donc des champs déjà associés. Une liste d’épisodes complète non liée demeure dans le cache de l’appareil.
- Les vues sont reconstruites depuis les lignes autorisées. Le modèle garde certains champs par source. La normalisation en base d’entités indépendante, la couverture de toutes les langues et une reprise automatique de file après fermeture restent partielles. Les opérations différées exigent une nouvelle action. Les listes incomplètes ne prouvent pas l’absence d’un épisode.

## Reproduction

Depuis la racine du projet sous Bash, avec les dépendances de tests/browser et un ZIP extrait dans WEB.

```bash
node --test portable/tests/{account,access-file,direct-sharing,links,opening,journal-index,refresh-rights,artwork,security,parallel-upload,share-pages,share-table,transfer-limits,transfers,catalog-job,catalog-integration,catalog-art,catalog-relations,catalog-online,catalog-store,catalog-engine,catalog-corpus,catalog-additional,catalog-api,catalog-batch,catalog-transport,catalog-knowledge,catalog-scheduler}.mjs desktop/src/local_state.test.mjs
CATALOG_SCHEDULER_BROWSER=1 node --test portable/tests/catalog-scheduler.mjs
CATALOG_WEB_DIR="$WEB" node portable/tests/catalog-browser.mjs
CATALOG_WEB_DIR="$WEB" node portable/tests/catalog-idb-browser.mjs
python3 -B -m unittest discover -s packaging -p 'test_*.py'
```

Le [test WebKitGTK](desktop/src/README.md) nécessite un affichage et un bus de session isolés. Les tests de fournisseurs utilisent des réponses synthétiques. Aucun coffre personnel ni identifiant externe nécessaire.

## Résultats de la révision 30

Code de production `71cb0fa`, scénarios `9cdd995`, arbre portable après revue documentaire `6de4438`. Inventaire depuis la révision 28 avec `git diff --name-status 82fd6d3 HEAD`. Guides relus pour la racine, portable, tests, bureau, adaptateur natif et assemblage.

| Essai | Résultat et limites |
|---|---|
| A01, A11, A14, A17 | BrowserOS Neo sur une page locale de neuf fichiers et sept groupes. Zéro départ en mode local et après activation sans confirmation, six groupes admissibles. Chromium intercepte le témoin et ne détecte aucune lecture de média pendant l’analyse avec import. Retrait de l’autorisation et réponses non conservables simulés. |
| A02 à A06 | 80 abonnés sur le transport simulé donnent une recherche et un chargement de liste, puis zéro départ supplémentaire après réouverture sur le même appareil. Deux onglets partagent une recherche. Les éditions et filtres corrélés sont vérifiés séparément. Les 11 000 fichiers du test de planification ne mesurent pas du trafic réel. |
| A07, A10, A15, A16 | Contrôles de réponses incomplètes, d’erreurs métier, de revalidation 304 avec et sans corps, et de retraitement local. GraphQL et SRU restent désactivés. Aucune preuve de couverture exhaustive des pages d’un fournisseur. |
| A08, A09, A12, A13 | Horloge injectée pour les 429 et 503, quota insuffisant et interruptions simulés. 100 réservations dans deux onglets Chromium sous IndexedDB sans dépassement de cadence observé. |
| A18 | Plan sur 100 000 entrées. Mesures du rendu dans le rapport précédent. Lecture, transfert et défilement intensif n’ont pas été mesurés ensemble sur téléphone. |

194 tests Node réussis. L’exécution complémentaire de huit tests d’ordonnancement inclut Chromium. Les deux parcours du ZIP final passent, dont cinq largeurs et le zoom tactile simulé à 200 %. Captures locales dans `target/catalog/fiche.png`, `plan.png`, `media-360.png` et `media-1366.png`. L’affiche noire est un JPEG synthétique.

Les 13 contrôles d’assemblage Python passent. Rust donne 81 succès et 7 tests ignorés par défaut. Le test FFmpeg `bridge::window_over_authenticated_ranges` a échoué une fois sans diagnostic détaillé puis réussi avec la suite en série et trois répétitions parallèles. Le test isolé de réouverture du catalogue sous WebKitGTK vérifie aussi deux mises à jour concurrentes du registre natif.

Les quatre empreintes de `target/media-30/SHA256SUMS` sont validées. Le ZIP vérifié contient 106 ressources. SHA-256 `a81418996bcbad269d15d26725595274711a5a95410b6b48e0d74cddbda599bc`. Les fichiers RPM, DEB et archive Linux ont été comparés aux sources de construction. Le RPM non signé extrait affiche la connexion dans Xvfb avec un profil temporaire. Aucun paquet installé ou publié. Les fournisseurs réels n’ont pas été sollicités par la recette automatisée.
