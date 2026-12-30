# Métadonnées et quotas · recette du Drive

Pour la RC31, consulter [le parcours Drive](MEDIA_V2.md). Les réglages détaillés et les validations manuelles décrits ci-dessous documentent les versions antérieures et les tests de connecteurs.

Pour la RC30, voir [les essais réels et leurs limites](MEDIA_V2.md#essais-rc30). Les consignes antérieures de confirmation individuelle concernent les recherches manuelles. Le propriétaire peut aussi autoriser une fois les fiches automatiques TVmaze et Wikidata sur son appareil.

La [spécification API](MEDIA_API.md) complète le [Media Center](MEDIA_CENTER.md). Le [rapport du catalogue](MEDIA_QUALIFICATION.md) couvre le moteur, le stockage, la charge et la recette antérieure à ces contrôles. Les fonctions décrites ici concernent le Drive partagé par le Web, la PWA et la fenêtre GTK Linux. Les outils de recherche du bureau hors Drive ont leur propre politique.

## Parcours et retour au mode local

1. Dans Médias, **Plan et suivi** calcule l’estimation localement sur la vue sélectionnée. L’estimation est un plafond avant consultation du cache et des dépenses précédentes.
2. Dans **Sur cet appareil**, choisir **Proposer les recherches en ligne**. TVmaze et Wikidata sont alors proposés. Ouvrir **Fiches et illustrations en ligne** pour réduire les limites ou modifier les services. Confirmez la demande ponctuelle ou autorisez explicitement sa reprise pendant 24 h.
3. Vérifier les termes et cocher les demandes voulues. La sélection est présentée par pages de 20 groupes au plus. Les réponses demandent un choix explicite. Une association modifie la vue et ferme le panneau. Le cache autorisé évite de répéter une recherche récente. Les illustrations se demandent individuellement. Les dossiers exclus et les choix protégés priment.
4. **Actualiser le bilan** affiche les compteurs de session. **Nouvelle sélection** change le budget de tâche après confirmation. Les dépenses glissantes de l’appareil persistent.
5. Pour couper les sorties, sélectionner **Sur cet appareil uniquement**. Le retrait annule les opérations en cours. Les informations déjà transmises ne peuvent pas être rappelées. Dans **Plan et suivi**, chaque service activable permet de vider ses réponses locales. Retirer séparément les fiches acceptées. Pour masquer tout Médias, voir le [guide utilisateur](README.md#médiathèque-virtuelle--version-de-test).

## Reprise automatique et second appareil

**Autoriser avec reprise automatique** enregistre la recherche sur cet appareil, pour la sélection et les termes affichés. Dans le plan, utiliser **Autoriser les demandes cochées avec reprise pendant 24 h**. Les demandes différées concernent TVmaze et Wikidata pour les séries, films et albums. Les services ponctuels, images et extraits ne partent pas automatiquement.

Le coffre conserve séparément une file chiffrée de 20 demandes maximum. Un départ, puis deux reprises au plus, sous les limites de la tâche. Une interruption en vol garde le coût déjà engagé. Le cache est vérifié avant tout nouvel envoi. Un délai serveur au-delà des 24 h expire avec le consentement. Les demandes reprennent au retour du réseau et après déverrouillage du même coffre, même dans Fichiers. L’application doit être ouverte. Un refus, une exclusion, un rattachement incompatible, un changement de droits ou une erreur d’écriture peuvent interrompre la reprise. Dans **Plan et suivi → Recherches différées**, vérifier les propositions puis les associer ou les effacer. Annuler les demandes avant de quitter pour révoquer durablement la reprise.

Le propriétaire utilise **Synchroniser** pour les décisions et **Synchroniser les réponses** pour les notices temporaires. Sur l’appareil source, lancer les deux actions, puis les répéter sur le destinataire du même coffre. Les réponses déjà reçues sont réutilisables avant une nouvelle recherche. Pour éviter une course avec une demande préexistante sur le destinataire, annuler cette demande avant le changement d’appareil. Les autorisations, les files et les budgets ne sont jamais transférés.

Les segments authentifiés de `catalog/knowledge-v1/` portent des identifiants aléatoires. Le cache local est limité à 256 projections et 16 Mio. Les réponses privées, expirées, no-store, no-cache ou dépendantes d’une variante incompatible ne sont pas exportées. Les images et validateurs HTTP restent locaux. Les anciennes projections de la révision 30 sans provenance portable restent réutilisables localement. Les réponses partagées ont une validité maximale de 24 h. Le lecteur examine deux jours UTC pour couvrir le changement de date, avec au plus 512 objets et 32 Mio par échange. L’effacement se propage à la prochaine synchronisation des réponses par une marque de purge. Les anciens objets chiffrés restent physiquement dans le stockage S3.

## Compatibilité et conditions

Références primaires consultées le 20 décembre 2026. Les cadences indiquées sont des limites internes de la politique v1. Un service activable reste silencieux sans consentement. Les trois colonnes concernent le code partagé, sans certification d’un appareil physique.

| Source et contrat | Web | PWA | GTK | Usage et limite |
|---|---|---|---|---|
| [TVmaze](https://www.tvmaze.com/api) | Option | Option | Option | Séries, épisodes, distribution et aperçu. Crédit CC BY-SA. Une opération à la fois, au moins 1 s entre départs et 10 sur 10 s. |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) | Option | Option | Option | Identités et relations CC0 via Action API. Alternative explicite pour une série. |
| [Wikipédia FR](https://www.mediawiki.org/wiki/Extension:TextExtracts) | Option | Option | Option | Sur identité Wikidata confirmée, autoriser les deux services et prévoir deux détails. L’extrait abrégé requiert le lien vers les auteurs et la [licence CC BY-SA](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use). |
| [iTunes](https://performance-partners.apple.com/search-api) | Option | Option | Option | Liens texte vers la boutique française sur confirmation, cinq au plus, sans cache ni extrait. 5 s entre départs et 12 par minute. |
| [MusicBrainz WS/2](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) | Inactif | Inactif | Option | Éditions et pistes par identifiant sur GTK identifié. Usage non commercial. Intervalle de 1,25 s. |
| [Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive/API) | Lien | Lien | Index | Édition confirmée. GTK contrôle les redirections, trois étapes maximum, intervalle 2,25 s. Aucun téléchargement d’image. |
| [Open Opus](https://github.com/openopus-org/openopus_api/blob/master/USAGE.md) | Option | Option | Option | Recherche manuelle du compositeur, distinct de l’interprète. Une demande toutes les 3 s. |
| [AniList](https://docs.anilist.co/guide/terms-of-use) | Inactif | Inactif | Inactif | Compatibilité du suivi des séries à confirmer au regard des restrictions sur les services concurrents, le stockage et la collecte. |
| [Open Library](https://openlibrary.org/developers/api) | Option | Option | Option | Notice de l’œuvre par titre ou ISBN-13 sur demande. Intervalle de 2 s. |
| [BnF SRU](https://api.bnf.fr/fr/api-sru-catalogue-general) | Option | Option | Option | Requête SRU 1.2 par titre ou ISBN-13, cinq notices Dublin Core au plus, intervalle de 3 s. [Mention de source BnF](https://www.bnf.fr/fr/conditions-de-reutilisations-des-donnees-de-la-bnf). |

[Wikimedia](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits) partage une seule fenêtre pour Wikidata, Wikipédia et les [illustrations Commons](https://www.mediawiki.org/wiki/API:Imageinfo). Une opération en vol, 7,5 s minimum entre départs et 8 sur 60 s. Une indisponibilité ne déclenche aucun envoi à un autre fournisseur. L’alternative pour une série est choisie par l’utilisateur. Les connecteurs inactifs ne sont pas des solutions de secours. Aucun index externe en masse n’est installé. Avant d’en proposer un, il faudrait chiffrer le volume, valider la licence, le mécanisme de mise à jour et l’effacement.

Des requêtes HTTP ponctuelles sur des exemples publics ont confirmé le format XML de la BnF, les notices JSON d’Open Library et d’Open Opus 1.20.6 et l’extrait Wikipédia FR. La fenêtre privée GTK complète son User-Agent avec le nom, la version et le contact du projet pour toutes ses requêtes. Les clients Web ordinaires n’activent pas MusicBrainz.

## Stockage et limites

- Le registre local v1 enregistre la réservation avant le départ et son résultat après traitement. Une réservation sans résultat garde son coût. Les identifiants de tâche et groupe sont opaques. Aucun titre ou chemin dans ce registre. IndexedDB coordonne les onglets d’une même origine. GTK utilise un fichier privé avec comparaison sous verrou. Les appareils et les origines distinctes ne partagent pas ce registre.
- Les fenêtres de l’appareil sont glissantes sur 24 h, avec un plafond initial de 1 000 requêtes éditoriales et 25 Mio d’images. Les tâches inactives sont conservées jusqu’au balayage après 90 jours. Les plafonds par groupe et sélection sont respectivement 2 et 100 en Économe, 3 et 500 en Standard, 5 et 5 pour une fiche. Un manque de budget peut empêcher le chargement de crédits supplémentaires. Les compteurs mesurent les corps visibles par le client. Les octets de transport réels, prévols CORS et redirections invisibles restent inconnus.
- Le cache chiffré par contexte garde des projections JSON autorisées et leurs validateurs. Les directives de fraîcheur peuvent réduire le délai local de 24 h. Une réponse no-store ne doit pas être enregistrée. Une correction du parseur peut réutiliser les champs conservés. Une nouvelle donnée absente de la projection exige une nouvelle demande. Seules les projections admissibles sont exportées sur demande.
- Les vues sont reconstruites depuis les lignes autorisées. Le modèle garde certains champs par source. La normalisation en base d’entités indépendante et la couverture de toutes les langues restent partielles. Les listes incomplètes ne prouvent pas l’absence d’un épisode.

## Reproduction

Depuis la racine du projet sous Bash, avec les dépendances de tests/browser et un ZIP extrait dans WEB.

```bash
node --test portable/tests/{account,access-file,direct-sharing,links,opening,journal-index,refresh-rights,artwork,security,parallel-upload,share-pages,share-table,transfer-limits,transfers,catalog-job,catalog-integration,catalog-art,catalog-relations,catalog-online,catalog-store,catalog-engine,catalog-corpus,catalog-additional,catalog-api,catalog-batch,catalog-resume,catalog-resume-integration,catalog-shop,catalog-cover-metadata,catalog-transport,catalog-knowledge,catalog-scheduler}.mjs desktop/src/local_state.test.mjs
CATALOG_SCHEDULER_BROWSER=1 node --test portable/tests/catalog-scheduler.mjs
CATALOG_WEB_DIR="$WEB" node portable/tests/catalog-browser.mjs
CATALOG_WEB_DIR="$WEB" node portable/tests/catalog-idb-browser.mjs
CATALOG_WEB_DIR="$WEB" node portable/tests/catalog-specialists-browser.mjs
CATALOG_WEB_DIR="$WEB" node portable/tests/catalog-shop-browser.mjs
python3 -B -m unittest discover -s packaging -p 'test_*.py'
```

Le [test WebKitGTK](desktop/src/README.md) nécessite un affichage et un bus de session isolés. Les tests ci-dessus utilisent des réponses synthétiques. Les essais réels sont séparés et nécessitent une activation explicite dans les [tests portables](portable/tests/README.md) et les [tests natifs](desktop/src/README.md). Aucun coffre personnel ni identifiant externe nécessaire.

## Résultats de la révision 32

Inventaire avec `git diff --name-status 3cb55e1 HEAD`. Guides relus pour la racine, portable, tests, bureau, adaptateur natif et assemblage.

- Après verrouillage et rechargement, Chromium observe deux écritures chiffrées de file avant l’ouverture de Médias. La proposition déjà en cache est récupérée sans nouvel appel. BrowserOS Neo confirme la mise en attente hors ligne et le retour à zéro après annulation. Les tests injectent les délais 429 et 503, une interruption, un retrait de droit et un échec du stockage.
- Deux appareils simulés, avec des stockages locaux et des origines distincts, échangent deux projections chiffrées, dont une liste d’épisodes. Zéro appel éditorial sur le second appareil, zéro republication des entrées reçues et deux projections purgées au prochain échange. Le lecteur invité est refusé.
- Le test Chromium des connecteurs simule quatre services, dont le contexte identifié de GTK pour MusicBrainz. Aucun appel au rendu. La seconde consultation BnF est locale. Le test séparé de WebKitGTK vérifie le véritable User-Agent dans un profil temporaire.

### Services réels le 20 décembre 2026

- MusicBrainz WS/2, WebKitGTK identifié et profil temporaire. Recherche Abbey Road HTTP 200 puis détails HTTP 503. Deux recherches ultérieures ont renvoyé 503, sans délai Retry-After visible. Après plus de cinq minutes de repos, un appel direct à l’édition de référence ci-dessous a renvoyé HTTP 200, 11 pistes et 3 856 octets comptabilisés. Le test complet recherche puis pistes reste à reconfirmer. En cas de refus sur les détails, réessayer depuis la même édition après le délai du service.
- Cover Art Archive, édition publique `76df3287-6cda-33eb-8e9a-044b5e15ffdd`. Le parcours GTK a comptabilisé trois requêtes pour l’index, avec six images approuvées dont recto et verso. Aucune image chargée. Prévoir le profil **Compléter une fiche** si les deux premiers appels ont servi à sélectionner une édition et ses pistes.
- iTunes France, Chromium. Une consultation de Mozart après confirmation, HTTP 200, cinq liens texte. BrowserOS Neo a également vérifié le consentement, le retrait et le lien de couverture sur données témoins.

### Contrôles de livraison

211 tests Node, huit contrôles supplémentaires de l’ordonnanceur et 13 tests Python réussis. Rust donne 82 succès et neuf tests ignorés par défaut. Réouverture GTK testée séparément sous Xvfb. Le contrôle rustfmt est ciblé sur les quatre fichiers Rust modifiés, des écarts antérieurs subsistent ailleurs dans le bureau.

Les quatre empreintes de `target/media-32/SHA256SUMS` ont été contrôlées. Les 111 ressources du ZIP sont comparées à la reconstruction Git. Quatre parcours Chromium sur ce ZIP couvrent la réservation entre onglets, les connecteurs, la boutique et le catalogue à cinq largeurs avec zoom tactile simulé à 200 %. Aucune lecture des originaux pendant l’analyse et la navigation. L’exécutable extrait du RPM affiche la connexion sous Xvfb. DEB et archive Linux contrôlés par comparaison de fichiers. Aucun paquet installé ou publié. Les appareils physiques, la PWA installée et les politiques d’un bucket réel restent à qualifier séparément.

## Livraison RC28

Le lot publié de référence se trouve dans [releases/v0.1.0-rc28](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc28). Les quatre fichiers ont été reconstruits après correction de la reprise Linux, avec 111 ressources Web et contrôle des empreintes. Le nouveau ZIP passe les quatre scénarios Chromium du catalogue. Le RPM extrait ouvre le Drive sous Xvfb. La CI ajoute les tests du catalogue et ces quatre scénarios sans consultation réelle de fournisseur.

Le banc de compatibilité entre RC17 (`20e72f0`) et `e6270a0` passe pour les coffres v1 et v2 sur S3 simulé. RC17 refuse le profil migré sans accès distant, puis le candidat rouvre ce profil et compare le contenu téléchargé. RC17 relit la copie de profil antérieure. Les sauvegardes, invitations, liens directs et kits passent aussi. Les scénarios physiques et l’audit de sécurité indépendant restent hors de cette qualification.

## RC29 · Sources et compatibilité

La [RC29](https://github.com/guomangu/endmii/releases/tag/v0.1.0-rc29) remplace le libellé générique « désactivé » dans le bilan. Les autorisations restent locales. Le parcours Chromium du ZIP ouvre **Gérer les sources**, active TVmaze et Wikidata, ajoute la BnF sans requête, puis vérifie la persistance après verrouillage et rechargement. BrowserOS Neo a confirmé les statuts et le bouton sur une session témoin. Le clic est validé par Chromium.

Pour les deux formats de coffre, les ZIP RC28 et RC29 ont été alternés dans Chromium avec le même profil temporaire. Après la création dans la RC28, chaque client a téléchargé le fichier de 4 194 381 octets pour comparaison intégrale. Aucune écriture distante lors des réouvertures. Un contrôle direct du moteur a relu cinq blocs par fichier de 16 777 253 octets créés avec chacune des RC17, RC27 et RC28, en v1 puis v2, avec comparaison du contenu et des objets inchangés. Le banc RC17 complet passe également sur `acceede`.

Un catalogue simulé de 2 500 films de 1 Go a été classé et rouvert hors réseau. Ce volume de 2,5 To correspond aux tailles déclarées. Ces essais n’accèdent à aucun stockage personnel et ne garantissent pas la disponibilité des objets ou des clés d’un coffre réel. La limite existante de 2 Tio par fichier reste inchangée.
