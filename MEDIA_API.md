# Endmii • Métadonnées gratuites, quotas et rotation des API

**Spécification d’implémentation pour l’agent autonome · v1.0 · 20 décembre 2026**
Cible [Endmii](https://github.com/guomangu/endmii) · RPM Fedora, Web, PWA, smartphone et ordinateur · Complément au cahier des charges du Media Center

## 1. Décision d’architecture

**Effectuer le moins de recherches possible, puis demander uniquement les champs manquants à une source autorisée.** L’unité de travail est une œuvre, une saison, une édition musicale ou un tome identifiable. La taille en téraoctets ne détermine pas le nombre de requêtes.

L’utilisateur lance **Récupérer les métadonnées** depuis Fichiers. Le classement local récursif reste disponible sans Internet. Les fiches s’enrichissent dans Médias selon le consentement, le budget et la disponibilité des sources. L’interface indique ce qui a été récupéré, différé ou laissé à vérifier. Aucun refus réseau ne fait disparaître un fichier.

### Invariants à tester

- Zéro ouverture de fichier source, y compris les annexes. Aucune lecture de blocs, requête S3 HEAD/GET de média, empreinte ou extraction de tags pour l’identification. Le chargement de l’index autorisé et la synchronisation du catalogue chiffré sont comptés séparément.
- Zéro appel éditorial ou chargement distant d’image en mode local. En ligne, n’envoyer que les champs nécessaires et autorisés. Les noms personnels, chemins, clés, URL signées et identifiants internes restent privés.
- Aucun compte fournisseur ni secret intégré au client requis pour les parcours de base. Si les conditions d’un service ne peuvent être respectées sur une plateforme, le désactiver pour cette plateforme.
- Aucun scan externe au démarrage. Aucun appel réseau déclenché directement par le rendu d’une ligne. Utiliser une file commune et des demandes annulables pour les images visibles.
- Aucune multiplication de comptes, de clés, de proxies ou d’identités pour augmenter le quota. Une rotation change de source éditoriale indépendante lorsque celle-ci convient. Une restriction de service reste applicable à tous ses endpoints concernés.
- Une correction manuelle, un refus d’association et une exclusion de dossier priment sur une suggestion distante. Aucun enrichissement automatique ne déplace ni ne supprime les originaux.

### Ce que signifie « économiser des tokens »

| Terme | Sens pratique |
|---|---|
| Clé ou jeton d’accès | Identifie ou autorise un client. Ce n’est généralement pas une unité à dépenser par recherche publique. |
| Quota | Plafond de requêtes, de coût, de concurrence ou de volume sur une période et une portée données. Il existe même sans clé. |
| Jeton local de débit | Permission interne de lancer une opération. Endmii peut distribuer moins de jetons que le fournisseur ne tolère. |
| Crédit de tâche | Budget choisi par Endmii pour plafonner le travail d’une sélection, reprises comprises. Aucun rapport avec la facturation d’un modèle d’IA. |
| Données mobiles | Nombre d’octets effectivement transférés. Une requête groupée peut réduire les appels tout en augmentant les octets. Mesurer les deux. |

Un code 304 réduit le corps de la réponse, mais constitue une requête. Une annulation après envoi, une erreur et un délai dépassé peuvent avoir consommé du quota. Débiter au départ et ne pas rembourser sur une simple supposition.

## 2. Inventaire des dix connecteurs

Les valeurs publiées sont des repères documentaires à revérifier à chaque livraison. Les cadences Endmii sont des **propositions de démarrage**. Un intervalle prudent ne rend pas un usage de masse admissible. Tous les connecteurs démarrent désactivés jusqu’à validation de l’usage, de la plateforme et des permissions. « Lot ciblé » signifie des requêtes mutualisées sur la sélection autorisée, jamais une copie générale du catalogue fournisseur.

| Source et rôle | Accès et limites documentées | Politique initiale Endmii |
|---|---|---|
| [TVmaze](https://www.tvmaze.com/api) · séries et épisodes | Public, CORS annoncé. Au moins 20 appels par 10 s et par IP. Licence CC BY-SA avec attribution et partage dans les mêmes conditions à respecter. | Lot ciblé. 1 départ/s, 1 en vol, fenêtre glissante de 10 départs/10 s. Favoriser une liste d’épisodes par série. |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access) · identités et relations | API Action de Wikimedia. Limites de famille détaillées ci-dessous. Les identifiants externes ne donnent pas accès aux services correspondants. | Recherche et lecture groupée des entités connues. Limiteur partagé avec Wikipédia. |
| [Wikipédia](https://www.mediawiki.org/wiki/API:Main_page) · descriptions en français | API Action, politique Wikimedia commune. Séparer droits des textes, images et données. | Complément à la demande sur une page déjà désambiguïsée. Pas de biographie pour tous les acteurs à l’import. |
| [iTunes Search](https://performance-partners.apple.com/search-api) · musique, cinéma et TV | Environ 20 appels/min, valeur modifiable. Restrictions sur les contenus promotionnels, illustrations et extraits. | Maximum interne 12/min, 1 départ/5 s. Usage ponctuel après validation des conditions. Images et extraits Apple désactivés par défaut. |
| [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API) · musique | Consultations publiques, usage non commercial gratuit, identification significative obligatoire. Maximum 1 appel/s par client. Un contrôle par IP existe également. | 1 départ/1,25 s, 1 en vol. Lot ciblé si usage et identification conformes. Désactiver sur le Web si l’identification requise n’est pas assurée. |
| [Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive/API) · pochettes | Lecture par identifiant MusicBrainz. Redirections possibles, droits propres aux images. Aucun chiffre universel retenu ici. | 1 départ/2 s, 1 en vol, uniquement pour une édition visible. Pas de téléchargement général. |
| [Open Opus](https://github.com/openopus-org/openopus_api/blob/master/USAGE.md) · musique classique | Recherche publique par compositeur et œuvre. Quota numérique non établi dans les références consultées. | 1 départ/3 s, 1 en vol, requêtes ciblées. Distinguer composition et enregistrement interprété. |
| [AniList](https://docs.anilist.co/guide/terms-of-use) · manga et animation | Données publiques sans OAuth. Limite nominale annoncée de 90/min, avertissement de mode dégradé à 30/min. Collecte massive et usage comme stockage interdits. Restrictions sur les services concurrents. | **Hors rotation automatique et hors lots.** Désactivé jusqu’à validation de compatibilité, puis consultation ponctuelle volontaire au maximum 6/min, sans import persistant par défaut. |
| [Open Library](https://openlibrary.org/developers/api) · livres et mangas | 1 requête/s par défaut, 3/s pour client correctement identifié. L’API interactive ne doit pas servir de backend de masse. | Consultation humaine ponctuelle, 1 départ/2 s. Utiliser les exports autorisés pour les gros volumes. |
| [BnF SRU](https://api.bnf.fr/fr/api-sru-catalogue-general) · éditions françaises | Sans authentification, SRU 1.2 et réponses XML. Quota numérique non confirmé ici. | Recherche ponctuelle de notice, 1 départ/3 s, résultat limité. Pas de lot tant que la politique d’usage intensif n’est pas validée. |

**Wikimedia.** La [politique de limitation](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits) décrit notamment 10 requêtes/min pour le trafic identifié par IP seule et 200/min pour certaines catégories dont navigateurs anonymes et robots conformes identifiés. Le déploiement et les limites opérationnelles peuvent évoluer. Ne pas présumer la catégorie du client. Régler initialement la famille à **8/min, un départ toutes les 7,5 s, une opération en vol**, langues comprises. Respecter les consignes d’identification et réduire en cas de signal de surcharge. Ne jamais distribuer les appels entre domaines linguistiques pour accélérer une file bloquée.

**Autres vérifications.** Consulter [la limitation MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting), [l’authentification AniList](https://docs.anilist.co/guide/auth/), [sa limite courante](https://docs.anilist.co/guide/rate-limiting) et les conditions propres aux images. Le [service public Jikan a annoncé sa fermeture au 1er octobre 2026](https://github.com/jikan-me/jikan-rest/issues/613). Ne pas l’inclure dans les bascules. Les services demandant une clé, notamment TMDB, restent hors du profil gratuit sans compte.

## 3. Trois pistes par fonction et conditions de bascule

Lire chaque ligne de gauche à droite. Les alternatives servent parfois à confirmer une identité, sans fournir tous les mêmes champs. Si un fournisseur est réservé à une demande manuelle, proposer son bouton sur la fiche. Une tâche de fond ne peut pas se transformer en demande manuelle.

| Besoin | Premier choix | Deuxième piste | Troisième piste | Arrêt ou limite |
|---|---|---|---|---|
| Film et année | Wikidata | iTunes film | Wikipédia FR | Année + type compatibles. Deux remakes possibles → revue. |
| Saga | Wikidata | Wikipédia | BnF pour édition de coffret | Un coffret commercial ne prouve pas l’ordre narratif. |
| Série | TVmaze | Wikidata | iTunes TV | Titre, année de début, pays ou chaîne si connus. |
| Saison et épisodes | TVmaze | iTunes TV | Wikipédia, vérification humaine | Ordre de diffusion et ordre DVD distincts. Aucune liste inventée. |
| Interprètes et distribution | TVmaze pour série | Wikidata | Wikipédia | Charger les rôles nécessaires seulement sur demande. |
| Album et liste des pistes | MusicBrainz | iTunes | Wikidata | Distinguer groupe d’albums, édition et piste. |
| Biographie d’artiste | Wikipédia | Wikidata | MusicBrainz pour identité et relations | Une fiche d’identité peut rester sans biographie. |
| Compositeur et œuvre | Open Opus | MusicBrainz | Wikidata | Le compositeur ne détermine pas l’interprète. |
| Pochette | Cover Art Archive | Image référencée par Wikidata si licence compatible | iTunes seulement si conditions remplies | Repli typographique local si droits ou édition incertains. |
| Anime | TVmaze si référencé | Wikidata | AniList sur demande admissible | Ne pas convertir arbitrairement un numéro absolu. |
| Manga, série | Wikidata | BnF | AniList sur demande admissible | Distinguer manga, anime et adaptation cinéma. |
| Manga, tome français | BnF | Open Library | Wikidata | ISBN et langue de l’édition prioritaires. |

**Trois pistes ne garantissent pas trois quotas indépendants ni trois fiches complètes.** Wikipédia et Wikidata appartiennent à la même famille opérationnelle dans Endmii. Cover Art Archive suppose un identifiant exploitable. Pour le cinéma en particulier, le profil sans clé peut laisser des affiches, résumés ou listes de casting incomplets. Une carte sobre avec titre et année reste un résultat utilisable.

## 4. Construire un plan d’appels avant toute sortie

1. Réutiliser la classification de l’index. Regrouper les variantes vidéo, épisodes, disques et pistes. Un dossier chaotique peut contenir plusieurs œuvres. Un nom opaque sans contexte fiable reste local.
2. Calculer les champs utiles de la vue. Une carte a besoin du titre, du type, de l’année si connue et d’une référence d’image autorisée. Une fiche ouverte peut demander résumé, distribution ou discographie. Les détails invisibles sont différés.
3. Enlever les champs verrouillés, les valeurs locales suffisantes, les refus et les résultats valides. Une fiche déjà identifiée doit utiliser son identifiant externe avant toute recherche textuelle.
4. Regrouper par identité vérifiée. Pour une hypothèse non confirmée, mutualiser seulement la recherche de candidats. Évaluer les résultats séparément pour chaque contexte. Deux « Live » de deux artistes ne sont pas un même album.
5. Écarter les connecteurs incompatibles avec la finalité, le client, le consentement, la licence, le quota ou le format. Construire une liste ordonnée de fournisseurs admissibles avec les champs qu’ils peuvent fournir.
6. Estimer les départs minimum et maximum, y compris pages et requêtes de détails. Afficher un bilan avant un gros lot. Exemple d’interface « 18 000 fichiers · 180 séries possibles · jusqu’à 360 appels initiaux · images à la demande ».
7. Programmer la première source seulement. Un résultat suffisant annule les alternatives non commencées. Un champ facultatif manquant ne justifie pas le lancement de deux autres recherches.
8. Répartir le résultat sur les membres compatibles du groupe, vérifier leurs révisions et compter les associations distinctes. Les nouveaux indices ne doivent pas contredire un choix humain.

### Profils proposés

| Profil | Dépenses autorisées |
|---|---|
| Local | 0 appel et 0 image distante. |
| Économe | 1 recherche et 1 détail par groupe au maximum, 100 départs au total par sélection, aucune image sur réseau limité sauf action explicite. |
| Standard | Jusqu’à 3 départs automatiques par groupe, 500 par sélection, 2 fournisseurs admissibles au maximum. Images visibles avec budget séparé. |
| Compléter cette fiche | Une seule fiche choisie, jusqu’à 3 sources admissibles et 5 départs avec aperçu des fournisseurs. Ne débloque aucune licence. |

Les plafonds incluent les reprises et la pagination. Une page supplémentaire consomme une unité. Une recherche de détail peut être inutile si la première réponse suffit. Un groupe dépassant le plafond passe à « À compléter ». Rendre les budgets éditables à la baisse. Une reprise conserve la dépense de la sélection. Bloquer les relances automatiques en boucle. Le budget quotidien de métadonnées est facultatif. Le mode automatique remplace l’ancien plafond de 1 000 départs. Les cadences, plafonds de sélection, consentements et budgets d’images restent actifs. Un plafond manuel compte les départs sur 24 heures glissantes, tous comptes de ce client confondus. Le registre conserve les horodatages après compactage.

Les réponses HTTP 429 et les erreurs MediaWiki `ratelimited` et `maxlag` sous HTTP 200 suspendent la famille concernée avant mise en cache. Respecter `Retry-After` en secondes ou date HTTP quand il est accessible, sinon appliquer le délai progressif local. Le registre partagé du client maintient la pause entre sessions. Voir [MediaWiki, maxlag](https://www.mediawiki.org/wiki/Manual:Maxlag_parameter) et [API Etiquette](https://www.mediawiki.org/wiki/API:Etiquette).

## 5. Conserver la valeur de chaque appel

**Exigence centrale.** Avant chaque départ, Endmii doit pouvoir répondre à trois questions. Quelle information utile manque ? Pourquoi aucune donnée déjà recueillie ne suffit-elle ? Où le résultat sera-t-il réutilisé ? Sans réponse précise, refuser le départ. Une même information acquise une fois doit servir aux fiches, cartes, filtres, regroupements et appareils autorisés.

### 5.1. Quatre niveaux de conservation

| Niveau | Contenu | Rôle |
|---|---|---|
| Registre des tentatives | Identifiant opaque, famille, opération, motif, tâche, statut, date, coût, latence, version de politique et lien vers le résultat si permis | Expliquer chaque dépense et éviter les relances après interruption. Jamais de texte sensible dans les diagnostics. |
| Réponse réutilisable | Corps autorisé compressé, format, validateur, date, expiration, version du parseur, empreinte du corps éditorial et portée | Retraiter hors réseau après évolution du schéma. Stocker une seule copie par contenu et portée. |
| Base de connaissances | Entités normalisées, identifiants croisés, alias, valeurs par langue, relations, provenance et couverture des champs | Répondre à une autre question sans répéter la recherche. Indépendante des chemins. |
| Vues locales | Index de recherche, filtres, agrégats, ordre et projections de cartes reconstruisibles | Affichage instantané et hors ligne. Éviter de recopier le synopsis dans chaque variante. |

Conserver tout champ éditorial utile et autorisé reçu, y compris les informations supplémentaires d’une réponse groupée. Ne pas demander des champs inutiles pour remplir le cache. Une réponse de saison peut servir aux épisodes ajoutés plus tard. Une liste de candidats n’équivaut pas à une série de fiches confirmées. Ne pas transformer les candidats en éléments de la bibliothèque.

**Politique de conservation par connecteur et par champ.** Déclarer séparément les droits de conserver le corps, d’en extraire des valeurs, de synchroniser les valeurs, d’afficher les images, de les télécharger et de les partager. Par défaut, une permission inconnue ne donne pas lieu à une persistance. Exclure cookies, secrets, en-têtes personnels, données de suivi et champs hors finalité. Une interdiction de stockage s’applique aussi aux copies dérivées qui la contourneraient. Pour une consultation non persistable, garder seulement un événement technique minimal autorisé et informer l’utilisateur qu’une nouvelle consultation nécessitera le réseau.

### 5.2. Schéma logique à implémenter

| Table ou collection | Identité et données principales |
|---|---|
| request_intent | scope, operationId, reason, targetId, missingFields, policyVersion, budgetReservation, phase |
| attempt | attemptId, operationId, provider, startedAt, finishedAt, statusClass, bytesKnown, retryAt, resultRef |
| request_result | requestKey, payloadRef, fieldMask, locale, fetchedAt, freshUntil, retainUntil, ETag, Last-Modified, Vary, nextPage, completeness |
| payload | identifiant opaque de portée, contenu éditorial compressé et chiffré si permis, schéma, type MIME, taille, références |
| entity | UUID interne stable, type, titre de tri, état d’identification et révision |
| external_id | fournisseur, type, identifiant externe, entityId, état de vérification, provenance |
| alias | titre original, localisé, ancien ou alternatif, langue, contexte, entityId, fiabilité |
| fact | entityId, champ, langue, valeur typée, source, sourceRef, date, autorité, verrou, expiration et attribution |
| relation | sujet, prédicat, objet, ordre, rôle, édition, saison, numéro, provenance et couverture |
| binding | coffre, sourceId stable, révision, entityId, édition, rang, statut, éléments de preuve, décision humaine |
| dependency | entrée ou révision à l’origine du calcul → groupes et vues nécessitant une mise à jour |
| negative_result | clé de recherche exacte, motif, date limite, version de normalisation et portée |
| artwork | propriétaire logique, source, variante, dimensions, droits, état du cache, dernière utilisation |
| provider_state | famille, fenêtre, départs, date du prochain essai, état du circuit et politiques |
| facet_index | index inversé local par champ, entité, relation et portée, version reconstructible |

Utiliser les primitives de stockage disponibles dans le projet. Ce schéma ne nécessite ni serveur SQL ni objet S3 par ligne. Stocker des segments chiffrés versionnés, séparés du journal critique du coffre. Une lecture de fiche ne doit pas nécessiter le chargement de toutes les réponses originales.

### 5.3. Trois clés différentes

1. **Clé de requête.** Construire une représentation canonique de la portée de confidentialité, du fournisseur, de la version d’API, de la méthode, de l’opération, des paramètres effectifs, des variables GraphQL, du pays, de la langue, du type, de la pagination et des variantes de réponse. Inclure les dimensions pertinentes de Vary. Exclure chemin, horodatage d’interface, ordre visuel et identifiant de tâche. Ne jamais placer un secret en clair dans la clé. Ne pas modifier l’ordre des listes quand il a un sens.
2. **Identité éditoriale.** Utiliser le triplet fournisseur + type + identifiant vérifié comme ancrage externe rattaché à un UUID interne. Un titre normalisé est un index de candidats, jamais un identifiant unique. Un identifiant de série ne désigne pas un épisode. Un enregistrement n’est pas une édition.
3. **Lien au Drive.** Utiliser coffre + sourceId et suivre sa révision. Si un déplacement change l’identifiant, utiliser la correspondance explicite du journal ou une confirmation. Même nom et même taille ne prouvent pas le même contenu.

Les clés persistées et index de recherche restent chiffrés. Une simple empreinte d’un titre prévisible ne protège pas sa confidentialité. Aucun identifiant de requête dérivable d’un nom en clair dans les clés S3.

### 5.4. Ordre obligatoire de résolution

1. Consulter les décisions manuelles et les éléments masqués ou exclus.
2. Chercher dans les faits et relations déjà liés, les identifiants croisés et les éditions connues.
3. Chercher les alias et anciennes recherches compatibles. Comparer les candidats avec les nouveaux indices, même si le nom du dossier a changé.
4. Vérifier si une réponse plus large couvre la demande. Exemple, un détail incluant les pistes peut répondre à une recherche de numéro de piste sur la même édition. L’inverse est faux. Une première page ne prouve pas l’absence sur les pages suivantes.
5. Retraiter les réponses brutes autorisées avec le parseur courant, sans réseau. Utiliser une table de compatibilité des versions. Une évolution de l’interface, d’un filtre ou d’un parseur ne vide jamais tout le cache.
6. Appliquer le cache négatif exact et les temporisations. Rejoindre une demande identique déjà en vol au lieu de créer un second départ.
7. Justifier un appel uniquement pour les lacunes restantes. Enregistrer une intention durable et le budget avant l’envoi. Vérifier une dernière fois le cache et le consentement au moment de sortir de la file.
8. Enregistrer ensemble le résultat autorisé, ses références, le bilan de tentative et le point de reprise. Si le lien au fichier est devenu périmé, écarter cette association. Conserver seulement la partie éditoriale encore autorisée dans la bonne portée.

**Fiabilité.** Une panne entre la réception HTTP et la transaction locale peut rendre l’issue inconnue. Ne pas promettre exactement un appel réseau en toute circonstance. À la reprise, vérifier les résultats locaux et synchronisés, conserver le débit de la tentative, marquer « issue inconnue » puis ne relancer qu’une lecture idempotente encore utile. Si le journal local ne peut plus enregistrer l’intention, suspendre les nouveaux appels automatiques pour éviter de perdre leurs résultats.

## 6. Évolution du système de fichiers et réemploi

| Événement | Action locale et filtrage | Appels attendus si les données nécessaires sont valides et disponibles |
|---|---|---:|
| Renommer un fichier sans modifier l’identité | Mettre à jour son alias et les indices de nom. Préserver la référence stable. | 0 |
| Déplacer un dossier de 5 000 fichiers | Mettre à jour parents et vues descendantes par dépendances. Vérifier les contradictions localement. | 0 |
| Ajouter un nouvel encodage d’un film confirmé | Lier la nouvelle source à la même fiche après corroboration. Ne pas copier les caractéristiques du premier fichier. | 0 |
| Ajouter S02E07 déjà présent dans la liste de saison | Créer le lien local, mettre à jour « disponible » et le prochain épisode. | 0 |
| Ajouter un morceau déjà décrit dans l’édition | Utiliser disque, piste, titre et durée connue si présents. | 0 |
| Ajouter une saison jamais récupérée | Chercher les relations déjà connues puis demander la liste ou le détail manquant. | Une opération ciblée si l’API la permet, sinon pagination budgétée |
| Changer la langue en français | Utiliser les titres et résumés FR déjà stockés. Garder les autres langues. | 0 si couvert, sinon texte FR manquant seulement sur demande |
| Renommer « Film 2020 » en « Film 1997 » | Suspendre la correspondance en conflit, conserver les deux candidats et demander confirmation. | 0 automatique tant que le conflit persiste |
| Remplacer un fichier à chemin identique | Invalider les faits techniques de l’ancienne révision. Examiner l’identité éditoriale séparément. | 0 si résolution locale suffisante |
| Retirer la dernière copie d’un film | Retirer de la vue disponible. Respecter les durées autorisées et le choix d’effacement. | 0 |
| Restaurer un dossier ou ouvrir un second appareil | Lire d’abord les segments chiffrés autorisés et rattacher les UUID. | 0 appel éditorial si catalogue synchronisé et complet |
| Mettre à jour les règles de classement | Rejouer les règles sur les faits et corps disponibles. Ne pas changer les décisions verrouillées. | 0 pour la migration elle-même |
| Trier, filtrer, rechercher, changer de page | Interroger les index locaux. Aucune requête de recherche éditoriale. | 0 hors images visibles explicitement autorisées |

En cas d’index incomplet, différencier « hors de la page » et « supprimé ». Après révocation de droits, masquer immédiatement les données concernées, annuler les demandes, purger les dérivés non autorisés et empêcher tout rattachement intercompte.

### Exemple complet de réutilisation

Le lundi, TVmaze renvoie le détail et la liste de 62 épisodes d’une série. Le coffre contient 12 épisodes. Si la conservation est permise, enregistrer les 62 notices une fois et seulement 12 liaisons de disponibilité. Le mardi, 10 épisodes présents dans cette liste arrivent dans un dossier renommé. Après validation de la série et de l’ordre, afficher 22 épisodes disponibles avec **zéro nouvelle recherche TVmaze**. Les autres notices restent masquées dans « Disponibles » et peuvent apparaître dans « Épisodes absents connus » si la liste est complète et la portée suffisante. Sans couverture complète, afficher « Total inconnu ».

## 7. Filtres de travail et affichage de toutes les données utiles

### Avant l’appel

Proposer des filtres combinables dans « Récupérer les métadonnées » avec aperçu local des groupes concernés, des résultats réutilisés et du coût maximal. Par défaut, cibler les nouveaux éléments et les informations essentielles manquantes.

| Filtre | Effet |
|---|---|
| Dossier, descendants, sélection ou exclusions | Restreindre les sources modifiables. Retirer les exclusions avant toute requête. |
| Films, séries, albums, animés, mangas, autres | Ne retenir que les connecteurs pertinents pour le type. |
| Nouveaux depuis la dernière analyse | Utiliser le journal de modifications et le dernier point validé. |
| Sans identité / sans résumé FR / sans illustration | Demander uniquement le champ utile, avec l’identifiant connu. |
| Métadonnées périmées | Limiter aux champs réellement arrivés à échéance et autorisés. |
| Échecs récupérables | Exclure les refus humains, les erreurs définitives et les délais non écoulés. |
| Ambigus | Ouvrir la revue locale. Aucune fuite de noms douteux par défaut. |
| Source, langue, âge, budget ou réseau | Réduire les appels admissibles sans réinitialiser les limites. |
| Ne jamais actualiser / épingler | Empêcher les demandes futures pour l’entité ou les champs verrouillés, sous réserve d’une rétention autorisée. |

### Après collecte

Créer des facettes locales combinables, avec OU dans une même facette et ET entre facettes. État inconnu distinct de faux. Les compteurs portent sur les œuvres ou éditions distinctes, avec option « Par fichier ». Les filtres techniques multiples doivent concerner **la même version**. Une copie 4K en anglais et une copie 1080p en français ne constituent pas une copie 4K en français.

- **Accueil et cartes** — affiche ou repli local, titre localisé, année, nombre d’éléments disponibles, progression et deux badges utiles au maximum.
- **Films, sagas et séries** — titres originaux, alias, synopsis, genres, pays, distribution, rôles, studios, dates, saisons, ordre de diffusion, versions et relations. Mentionner la source des notes et leur échelle.
- **Musique** — artiste, discographie, albums, éditions, disques, pistes, collaborations, compositeur, durée et pochette. Un album commun à plusieurs crédits ne doit pas être dupliqué.
- **Mangas et animés** — distinguer œuvre, adaptation, édition linguistique, volume, chapitre, statut et numérotation absolue. Un tome et un épisode ne partagent jamais le même compteur.
- **Panneau « Informations et sources »** — tous les champs éditoriaux utiles autorisés, même secondaires, avec source, date, langue, précision, éventuel conflit et option de correction. Afficher les attributions et liens nécessaires. Les champs techniques internes et réponses brutes ne sont pas un écran utilisateur.
- **Collections dynamiques** — vues enregistrées telles que « Films français sans affiche », « Albums incomplets », « Séries à reprendre », « Épisodes sans titre français » et « Identités à vérifier ». Enregistrer la requête locale, recalculer uniquement ses dépendances.
- **Gestion de l’enrichissement** — afficher les groupes résolus localement, les appels envoyés, regroupés ou différés, le nombre de nouveaux champs et l’utilisation du budget. Un clic sur un fournisseur permet de voir ce qui attend et pourquoi.

Ne pas charger tous les corps JSON pour afficher une grille. Utiliser des projections paginées, des index inversés et des miniatures bornées. L’écriture d’un fait invalide seulement les facettes, agrégats et cartes dépendants.

## 8. Rotation, file et maîtrise du débit

### Organisation des responsabilités

Prévoir un moteur commun aux clients avec modules de politique, planification, stockage, adaptateurs HTTP, normalisation et affichage. Inspecter le rôle de portable/app.js, portable/local-index.js, portable/metadata.js, desktop/src/providers.rs et desktop/src/metadata.rs dans la version effectivement livrée. Ne pas élargir silencieusement le format historique des trois mesures du journal. N’appeler aucune sonde de fichier.

Interface indicative d’un connecteur à adapter au langage du dépôt.

```ts
type ProviderPolicy = {
  id: string
  quotaFamily: string
  purposes: ("interactive" | "targetedBatch" | "visibleImage")[]
  mediaTypes: string[]
  minGapMs: number
  windowMs: number
  maxStarts: number
  maxInFlight: number
  capabilities: string[]
  platforms: ("rpm" | "web" | "pwa")[]
  retention: "none" | "session" | "permittedFields" | "permittedBody"
  policyCheckedAt: string
}
```

La configuration réelle complète ces valeurs avec les droits par champ, l’attribution, la langue, les tailles maximales et les origines autorisées. Valider chaque profil sur un cas permis et un cas refusé. Versionner les politiques, invalider une permission retirée et rendre possible la désactivation d’un fournisseur sans migration du Drive.

### Débit, fenêtres et équité

- Départ autorisé seulement si tous les plafonds sont satisfaits simultanément. Concurrence globale indicative de 2 sur mobile et 4 sur ordinateur, puis plafond de famille, de fournisseur, d’opération et de tâche. La concurrence seule ne protège pas un quota par minute.
- Utiliser une horloge monotone pour les intervalles en cours, une date persistante pour les suspensions, une fenêtre glissante de départs et un espacement minimum. Si un seau à jetons est utilisé, capacité initiale de 1 pour éviter les rafales. Après veille, ne pas rattraper les départs manqués.
- Calculer le prochain instant admissible comme le maximum entre disponibilité de la famille, fin de fenêtre si pleine, dernier départ + intervalle, suspension serveur et prochaine tentative. Ne pas occuper une place réseau pendant l’attente.
- Partager les compteurs entre onglets de même origine via un ordonnanceur unique ou une réservation transactionnelle locale avec bail et génération. Un message de diffusion seul ne garantit pas l’exclusion. Pour plusieurs appareils, partager les résultats chiffrés avant d’enrichir. Sans arbitre commun fiable, impossible de garantir un quota global par IP. Limiter les lots simultanés et prévoir un appareil principal facultatif.
- Mettre en premier les demandes directes, puis les groupes sans titre, les champs essentiels et enfin les compléments. Faire progresser les tâches anciennes par équité. Les transferts et la lecture priment sur l’enrichissement.
- Si plusieurs groupes attendent des renseignements équivalents, sélectionner le fournisseur admissible qui couvre les champs avec le moins d’appels, puis départager par qualité, langue et prochain créneau. Entre fournisseurs équivalents, alterner selon leur capacité restante. Aucune diffusion parallèle systématique.
- Si la requête cible l’identifiant propre d’une source suspendue, la différer. Une autre source ne peut la remplacer que via une identité croisée fiable. Une demande de synopsis générique et une demande de fiche TVmaze exacte sont deux intentions différentes.

### Algorithme de départ

```text
pour chaque besoin autorisé
  résoudre localement et ôter les champs couverts
  si plus rien ne manque, terminer sans dépense
  établir les sources admissibles et le budget restant
  si aucune n’est admissible, expliquer et différer
  choisir un candidat et former la clé canonique
  si une opération identique existe, s’y abonner sans nouvelle dépense
  attendre le premier créneau sans immobiliser de connexion
  sous réservation atomique courte
    relire droits, génération, cache, demandes en vol et compteurs
    si changement, recalculer au lieu de lancer
    réserver le coût et sauvegarder l’intention
  hors transaction, effectuer la requête bornée et annulable
  valider le schéma, la portée, la licence et les erreurs métier
  enregistrer état, données permises et prochaine échéance
  réévaluer les seuls champs restants avant toute bascule
```

Une requête partagée n’est débitée qu’une fois au niveau réseau. Le désabonnement d’une vue ne l’annule pas si une autre demande autorisée persiste. Après retrait du consentement commun, annuler les appels et invalider les résultats en vol.

## 9. Réponses, temporisations et cache HTTP

| Événement | Traitement |
|---|---|
| 200 complet | Vérifier le type, les champs, l’identité et les droits. Enregistrer et arrêter les alternatives devenues inutiles. |
| 200 partiel, GraphQL errors ou diagnostic SRU | Conserver seulement les champs valides permis. Marquer les manques. Ne pas transformer une erreur métier en résultat négatif. |
| 200 vide confirmé | Cache négatif exact et court. Une seule variante justifiée ou une source complémentaire, dans la limite du budget. |
| 304 | Réutiliser le corps autorisé présent et actualiser les métadonnées HTTP. Si le corps manque, abandonner le validateur et replanifier au plus une lecture complète utile. |
| 400, 405, 422 | Erreur de paramètres ou de contrat. Stopper la requête identique et corriger le connecteur. |
| 401, 403 | Suspendre le connecteur ou la capacité refusée. Ne pas basculer une demande interdite vers une autre identité. |
| 404, 410 | Distinguer une fiche absente, une image absente et un endpoint supprimé. Ne jamais effacer les autres champs. |
| 429 | Bloquer la portée concernée. Respecter Retry-After, réduire le débit et conserver le travail. Ne pas mettre en cache le corps du 429 comme résultat de recherche. |
| 500, 502, 503, 504 | Respecter toute indication serveur. MusicBrainz peut limiter avec 503. Reprise bornée si la lecture est idempotente et encore nécessaire. |
| Coupure, DNS, timeout, CORS indéterminé | Préserver le cache. Distinguer hors ligne et défaut persistant par tests de plateforme. Aucun enchaînement automatique sur dix fournisseurs. |
| Arrêt volontaire | Ne pas relancer. Libérer les abonnements, préserver les lots validés et conserver le coût déjà engagé. |

**Politique proposée.** Maximum deux reprises après le départ initial, toujours sous les plafonds globaux. Pour un 429 sans délai lisible, attendre au moins 60 s puis 120 s, ou davantage si le fournisseur l’exige. Pour une panne transitoire ordinaire, attendre 5 s puis 10 s. Ajouter une dispersion aléatoire positive de 0 à 20 %. Interpréter Retry-After en secondes ou date HTTP. Prendre le maximum des délais applicables. Une longue attente devient une tâche différée persistante, jamais un réveil anticipé. En cas de série de trois échecs transitoires, ouvrir le circuit pour au moins cinq minutes, puis laisser passer une seule demande réellement utile. Ne pas envoyer de ping payant juste pour tester.

En cas de 429, doubler l’intervalle minimal local. Après une série de succès, revenir progressivement vers la configuration normale sans jamais dépasser le plafond. Un en-tête de quota disponible peut réduire le débit. Il ne justifie pas d’accélérer au-delà de la politique validée.

### Fraîcheur et rétention

Appliquer les instructions du service et les règles HTTP avant toute durée choisie par Endmii. No-store exclut le stockage de la réponse. No-cache impose la revalidation avant réemploi HTTP. Respecter Vary et must-revalidate. Une copie périmée ne peut être présentée comme actuelle. Réutiliser un historique éditorial uniquement si sa conservation et son affichage restent permis. Distinguer expiration de fraîcheur et date de suppression obligatoire.

| Donnée autorisée sans échéance plus stricte | Horizon de fraîcheur initial proposé |
|---|---|
| Identifiant validé et relation stable | Conserver tant qu’applicable, réexaminer sur conflit ou retrait. |
| Film sorti, album publié, saison terminée | 90 jours, vérification à la prochaine demande utile. |
| Série en cours ou liste de publication en évolution | 24 h à 7 jours selon fréquence, seulement si visible ou sélectionnée. |
| Biographie et fiche artiste | 30 jours. |
| Aucun candidat pour une recherche valide | 24 h. Une correction de titre ou d’année change la clé. |
| Illustration absente | 7 jours pour la variante concernée. |
| Erreur réseau ou quota | État de reprise seulement, aucune absence éditoriale déduite. |

Utiliser If-None-Match ou If-Modified-Since quand le service le permet et que le corps est récupérable. Sur Web, ces en-têtes peuvent ajouter une requête OPTIONS. Ne pas revalider à chaque rendu. Si le quota local est plein, évincer d’abord les miniatures régénérables et les anciennes réponses permises, jamais les décisions et la progression. Indiquer clairement l’impact d’une purge. Permettre l’effacement complet des données d’un fournisseur avec reconstruction des vues.

Références techniques — [RFC 9111, cache HTTP](https://www.rfc-editor.org/rfc/rfc9111.html), [RFC 6585, statut 429](https://www.rfc-editor.org/rfc/rfc6585.html#section-4), [Retry-After](https://developer.mozilla.org/fr/docs/Web/HTTP/Reference/Headers/Retry-After), [exposition des en-têtes CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Expose-Headers).

## 10. Recettes de requêtes pour les connecteurs

Exemples de construction à valider sur chaque client avant activation. Les identifiants entre accolades sont des variables internes à remplacer. Utiliser URL et URLSearchParams ou un constructeur équivalent. Échapper séparément les caractères spéciaux des langages de recherche Lucene et CQL. Ne jamais concaténer directement un nom de fichier dans une expression distante.

### Séries et identité audiovisuelle

```http
GET https://api.tvmaze.com/search/shows?q=the%20office
GET https://api.tvmaze.com/shows/{showId}/episodes?specials=1
GET https://api.tvmaze.com/shows/{showId}?embed=episodes
```

Deuxième et troisième lignes sont des alternatives selon le besoin. Comparer les adaptations avant de sélectionner l’identifiant. Si la série est déjà identifiée et la liste complète disponible, aucune des trois requêtes. Préférer une réponse de saison ciblée si son identifiant est connu et que le corps de la série entière serait disproportionné.

```http
GET https://www.wikidata.org/w/api.php?action=wbsearchentities&search=Interstellar&language=fr&type=item&limit=5&format=json&origin=*
GET https://www.wikidata.org/w/api.php?action=wbgetentities&ids={QID1}%7C{QID2}&props=labels%7Cdescriptions%7Csitelinks&languages=fr%7Cen&sitefilter=frwiki&format=json&origin=*
GET https://fr.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&pageids={pageId}&format=json&origin=*
```

Pour une page connue seulement par titre, utiliser titles à la place de pageids. Une entité Wikidata Q n’est pas un identifiant de page Wikipédia. Ajouter les déclarations uniquement si les relations ou identifiants sont nécessaires. Grouper les IDs compatibles dans les limites publiées. Pour le texte Wikipédia, conserver l’URL source et l’attribution applicable.

### Musique et catalogues mixtes

```http
GET https://musicbrainz.org/ws/2/release/?query=release%3A%22Discovery%22%20AND%20artist%3A%22Daft%20Punk%22&fmt=json&limit=5
GET https://musicbrainz.org/ws/2/release/{releaseMBID}?inc=recordings%2Bartist-credits&fmt=json
GET https://coverartarchive.org/release/{releaseMBID}/front-250
GET https://api.openopus.org/composer/list/search/Beethoven.json
GET https://itunes.apple.com/search?term=Interstellar&media=movie&country=FR&limit=5
GET https://itunes.apple.com/lookup?id={collectionId}&entity=song&country=FR
```

Une édition MusicBrainz peut remplir les pistes de plusieurs disques. Pour sa pochette, préférer directement la variante utile si disponible, sans HEAD préalable. Contrôler les redirections autorisées et le type de réponse. Un identifiant Apple ne remplace jamais un MBID. Adapter la boutique au pays choisi. Les pistes de la réponse Apple et la ligne de collection ont des types distincts.

### Livres, mangas et animation

```http
GET https://openlibrary.org/search.json?title=One%20Piece&fields=key,title,author_name,first_publish_year&limit=5
GET https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query=bib.title%20all%20%22One%20Piece%22&maximumRecords=5
```

Pour la BnF, utiliser un parseur XML borné avec entités externes et DTD désactivées. Reconnaître les espaces de noms et les diagnostics SRU. Vérifier la langue, l’auteur, le numéro du tome et l’édition.

AniList, uniquement pour une consultation individuelle éligible. Envoyer un POST JSON à https://graphql.anilist.co avec query et variables. Exemple de requête de lecture seule.

```graphql
query Lookup($search: String!, $type: MediaType!) {
  Page(page: 1, perPage: 3) {
    media(search: $search, type: $type) {
      id
      title { romaji native english }
      format
      startDate { year }
    }
  }
}
```

Variables d’exemple — `{"search":"Monster","type":"MANGA"}`. Vérifier data et errors, même sur HTTP 200. Ne pas agréger plusieurs œuvres dans un appel pour contourner les règles de collecte.

### Contraintes Web, PWA et RPM

- Tester GET et POST depuis l’origine réellement distribuée, navigateur Android, PWA installée et RPM. Une URL ouvrable dans un onglet ne garantit pas sa lecture par fetch. Vérifier CSP, CORS, prévol, redirections, type MIME et visibilité des en-têtes.
- Un navigateur peut cacher Retry-After, ETag et les compteurs si le serveur ne les expose pas. Appliquer alors les délais prudents. Ne jamais interpréter une valeur absente comme un quota illimité.
- Identifier honnêtement le client natif avec l’application, la version et un contact de projet valide selon les consignes du service. Ne pas falsifier le navigateur. Exclure les connecteurs qui exigent un en-tête impossible à garantir.
- Utiliser HTTPS, origines approuvées, requêtes anonymes sans cookies lorsque possible et politique de référent restrictive. Ne pas utiliser de proxy public, JSONP, mode opaque ou contournement de CORS. Ne pas laisser un service worker copier les réponses éditoriales en clair dans son cache générique.
- Afficher un écran de confidentialité par coffre avec fournisseurs, exemples des termes transmis, persistance, partage multiappareil et bouton de retrait. Les titres seuls peuvent révéler une préférence privée. Ne pas transmettre de noms de vidéos personnelles.

## 11. Mesurer les économies réellement obtenues

### Simulation reproductible sans réseau

Hypothèses pédagogiques. 100 séries de 50 épisodes et 500 albums de 12 pistes, deux appels par groupe au premier passage, réponses complètes et persistables. Une recherche par fichier sert de référence théorique. Les illustrations, pages supplémentaires et reprises sont exclues. Les budgets fractionnent le travail sur plusieurs sélections ou sessions admissibles. Ce calcul ne prédit pas la durée réelle.

```python
from math import ceil
series, episodes = 100, 50
albums, pistes = 500, 12
reference = series * episodes + albums * pistes
initial = 2 * (series + albums)
economie = round(100 * (1 - initial / reference), 2)
assert (reference, initial, economie) == (11000, 1200, 89.09)
# Tous les groupes sont déjà connus, 40 albums changent de dossier.
connus = {f"album-{i}" for i in range(albums)}
deplaces = {f"album-{i}" for i in range(40)}
nouveaux = {f"nouveau-{i}" for i in range(5)}
assert 2 * len(deplaces - connus) == 0
assert 2 * len((deplaces | nouveaux) - connus) == 10
assert ceil(initial / 500) == 3
```

| Scénario simulé | Départs éditoriaux |
|---|---:|
| Un par fichier, référence théorique | 11 000 |
| Deux par groupe au premier passage | 1 200 |
| Deuxième passage inchangé, cache frais | 0 |
| Déplacement de 40 albums déjà connus | 0 |
| Déplacement de 40 albums et ajout de 5 éditions inconnues | 10 |

**Lecture du résultat.** Dans cette hypothèse, économie initiale de 89,09 %. Le programme vérifie l’arithmétique. Le produit doit encore démontrer ses propres compteurs par instrumentation réelle. Les plafonds ne sont jamais réinitialisés automatiquement pour terminer plus vite.

### Indicateurs à exposer

- Groupes distincts, fichiers liés et répartition par type. Mesurer aussi les associations erronées, les éléments ambigus et les données manquantes.
- Départs réels par fournisseur, tentatives de reprise, 304, 429, 503, temporisations, redirections et prévols observables. Distinguer opérations logiques, appels HTTP et octets transférés. Une mesure non disponible est indiquée comme inconnue.
- Besoins résolus localement, abonnements mutualisés, résultats négatifs réutilisés, réponses retraitées, nouveaux champs, liens créés et révalidations utiles. Éviter les doubles comptes en affectant un motif principal par besoin.
- Taux de résolution locale = besoins entièrement satisfaits sans appel / besoins admissibles. Coût par groupe enrichi = départs éditoriaux / groupes effectivement enrichis. Si dénominateur nul, afficher « non applicable ».
- Séparer l’économie simulée du nombre d’appels réellement observés. Ne pas compter une requête interdite ou une fiche abandonnée comme une économie réussie. Surveiller les opérations qui n’ajoutent régulièrement aucun champ et les désactiver après examen.

## 12. Recette et livraison

Injecter une horloge contrôlable, un transport simulé, une fausse base chiffrée de test et des réponses synthétiques. Interdire tout appel réel en intégration continue par défaut. Les essais ponctuels sur service réel restent limités et effectués seulement dans un contexte autorisé.

| ID | Situation | Résultat bloquant |
|---|---|---|
| A01 | Mode privé, fiches, filtres et images | Zéro réseau éditorial, zéro accès aux fichiers sources. |
| A02 | 80 épisodes demandent la même série simultanément | Une seule recherche en vol, une seule récupération de liste si nécessaire. |
| A03 | Relance après fermeture, dossier renommé et second appareil synchronisé | Zéro appel éditorial si faits complets, frais et autorisés. |
| A04 | Nouvel épisode présent dans la liste déjà conservée | Un lien local supplémentaire, aucun départ. |
| A05 | Album avec deux éditions, requête identique | Candidats partagés, choix séparés, aucun écrasement du verrou. |
| A06 | Changement de langue ou filtre combiné | Réutilisation des traductions présentes. Filtres 4K et français satisfaits par une même version. |
| A07 | Réponse JSON partielle, GraphQL errors, diagnostic XML | Champs valides préservés, aucune absence fictive. |
| A08 | 429 avec secondes, date HTTP puis en-tête invisible | Aucun départ prématuré, temporisation familiale persistante et autres tâches indépendantes. |
| A09 | 503 MusicBrainz, récupération après veille | Pas de rafale. Une seule sonde utile à la reprise. |
| A10 | 304 avec et sans corps local | Réutilisation ou récupération complète unique si justifiée. Le 304 reste compté. |
| A11 | No-store, service restreint, consentement retiré | Aucune persistance interdite, aucune rotation automatique vers AniList ou Open Library. |
| A12 | Quota local plein, arrêt entre réception et écriture | Budget conservé, résultat inconnu explicite, suspension des départs non enregistrables. |
| A13 | Deux onglets, 100 demandes simultanées | Réservations sans doublon et fenêtres respectées, même au changement de minute. |
| A14 | Import massif, fermeture du coffre ou révocation en vol | Aucun résultat tardif visible, aucune fuite de titre et aucune mutation intercompte. |
| A15 | Migration de parseur avec réponse réutilisable | Réextraction locale et mise à jour des vues sans réseau. |
| A16 | Couverture paginée incomplète | Aucun épisode déclaré absent sur la seule première page. |
| A17 | Dossier personnel, extension inconnue, titre opaque | Aucun envoi automatique de termes sensibles ou inutiles. |
| A18 | 100 000 entrées, défilement rapide, lecture et transfert | Mémoire bornée, images hors écran annulées, aucun appel de métadonnées par montage de carte. |

### Ordre d’implémentation

1. **P0** — instrumenter les sorties, isoler la projection locale, intégrer les droits et la politique de chaque service. Vérifier le zéro accès source.
2. **P0** — créer le registre, les faits, les liens stables, la synchronisation chiffrée, les filtres locaux et le retraitement sans réseau. Prouver A02 à A06 et A15.
3. **P0** — ajouter ordonnanceur, budgets, temporisations, concurrence interonglets, reprise et annulation. Valider A08 à A14 avant toute activation réelle.
4. **P1** — activer un connecteur à la fois sur les plateformes compatibles. Prioriser TVmaze, Wikidata et MusicBrainz selon les contraintes du client. Vérifier les licences et tester les connecteurs ponctuels séparément.
5. **P1** — compléter cartes, fiches, crédits, langues, collections dynamiques et tableau de consommation. Contrôler l’affichage hors ligne, la pagination et le coût des images.
6. **P2** — évaluer des index hors ligne issus d’exports explicitement autorisés. Prévoir version, attribution, taille, mise à jour différentielle et désinstallation. Aucune aspiration massive des endpoints interactifs.

**Preuves à remettre.** Révision réellement modifiée, tableau de compatibilité par client et fournisseur, date de vérification des politiques, tests reproductibles, compteurs avant/après, captures d’une fiche et du panneau de suivi, limites connues et procédure de désactivation. Séparer résultats de simulation, essais réseau ponctuels et comportement vérifié sur matériel réel.

**Condition finale de livraison.** À catalogue valide et périmètre inchangé, une nouvelle analyse n’effectue aucune requête éditoriale inutile. Un changement de rangement réutilise les connaissances existantes. Une nouvelle donnée autorisée est sauvegardée une fois, liée aux bons éléments, disponible dans les filtres et présentée à l’endroit où elle aide l’utilisateur.
