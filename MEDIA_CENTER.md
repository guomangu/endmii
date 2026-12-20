# Endmii • Cahier des charges du Media Center

**Version 1.0 · 20 décembre 2026 · Mission pour l’agent de développement autonome**  
Projet cible [guomangu/endmii](https://github.com/guomangu/endmii) · Référence fonctionnelle [UniversalMediaCenter](https://github.com/guomangu/UniversalMediaCenter/tree/92499693458f7cadd087430ae1e9fb4bc1ad5574)

## 1. Mission et définition du résultat

Depuis Fichiers, l’utilisateur ouvre un dossier et choisit **Récupérer les métadonnées**. Il continue à travailler. Dans Médias, les premiers groupes apparaissent progressivement. Il retrouve une seule fiche par œuvre identifiée, des saisons ordonnées, des albums multidisques, les artistes associés et une liste courte de décisions à prendre. Il peut revenir au fichier d’origine depuis chaque version. Aucun renommage préalable.

Exemple de réussite. L’utilisateur sélectionne « Archives », contenant des films en vrac, une série dans trois répertoires et des compilations. Les deux versions techniques d’un film confirmé apparaissent sur la même fiche. Deux séries ayant chacune un fichier « 01 » restent séparées. Une compilation conserve son unité et crédite chaque interprète. Un fichier opaque reste visible avec son chemin et une action pour l’identifier. Une panne du fournisseur d’affiches ne bloque aucune de ces actions.

### Contrat impératif

1. **Zéro octet de contenu source lu par l’indexeur**, même localement, même depuis un cache. Aucune ouverture, sonde, lecture Range, prélecture, URL signée, HEAD par fichier, génération de vignette, extraction de tags, empreinte ou déchiffrement de contenu. Cette règle couvre aussi les NFO, sous-titres, pochettes, playlists et autres fichiers voisins.
2. **L’index autorisé déjà chargé est la source de l’analyse.** Si une branche manque, signaler la couverture partielle. Ne jamais compenser par un parcours du bucket. Séparer explicitement le chargement normal de l’index, la synchronisation du catalogue chiffré et les appels éditoriaux.
3. **Fichiers reste un Drive.** Conserver présentation, ordre, permissions, recherche, transfert, partage et lecteur. Ajouter l’action au menu existant et à la sélection. Aucune modification physique depuis les outils de classement.
4. **Médias est une vue virtuelle indépendante.** Un retrait du catalogue, une fusion ou une correction n’effacent jamais les originaux. Conserver les liens vers les identifiants de fichiers, même après renommage lorsque l’identité est stable.
5. **Application autonome** sur RPM Fedora, Web mobile et bureau, PWA installée. Aucun serveur applicatif obligatoire. Aucun scan intégral au démarrage ou à l’ouverture de Médias.
6. **Protection de la vie privée.** Recherche locale par défaut. Autorisation claire avant tout transfert éditorial externe, images comprises. Toute persistance personnelle suit le cloisonnement et le chiffrement du coffre.
7. **Droit à l’incertitude.** Une association erronée coûte plus cher à corriger qu’un élément isolé. Conserver les fichiers ambigus, les contradictions et les corrections manuelles.

Les seuils, budgets et noms de modules proposés ci-dessous sont des hypothèses d’implémentation à mesurer. Les invariants ci-dessus constituent les critères de livraison.

## 2. Reconnaissance du dépôt avant modification

La lecture préalable porte sur la base RC27. Relever le commit cible, les instructions du dépôt, les clients réellement distribués et les tests existants. Tracer le chemin d’une entrée depuis le journal jusqu’au rendu, à la lecture et à la révocation. Confirmer les noms de champs et les sémantiques de version sur la branche de travail.

| Point d’entrée observé | Décision d’intégration |
|---|---|
| [portable/app.js](https://github.com/guomangu/endmii/blob/main/portable/app.js) | Repérer la session active, les entrées, la sélection, la navigation et la fermeture. Isoler les nouveaux composants dans des modules dédiés. |
| [portable/metadata.js](https://github.com/guomangu/endmii/blob/main/portable/metadata.js) | Le validateur observé attend exactement duration, width et height. Lire les valeurs présentes. Ne pas ajouter de champs à cette structure ni appeler la sonde. |
| [portable/play-queue.js](https://github.com/guomangu/endmii/blob/main/portable/play-queue.js) | Réutiliser les catégories compatibles et la lecture à la demande. Distinguer « reconnu par extension » et « lisible ici ». Aucun préchargement au montage des cartes. |
| [portable/audio-tags.js](https://github.com/guomangu/endmii/blob/main/portable/audio-tags.js) et [artwork.js](https://github.com/guomangu/endmii/blob/main/portable/artwork.js) | Consommer uniquement les données déjà disponibles par un accès garanti sans relecture source. Vérifier tout mécanisme de repli qui ouvrirait un fichier. |
| portable/local-index.js, journal-index.js, entry-window.js | Examiner pagination, fenêtre visible, droits et instantanés. Ne jamais confondre page affichée et ensemble des descendants. |
| [desktop/src/providers.rs](https://github.com/guomangu/endmii/blob/main/desktop/src/providers.rs) et desktop/src/metadata.rs | Vérifier les clients qui embarquent ces commandes. Réutiliser les contrats compatibles, sans dépendre d’un pont Rust absent du navigateur. Tester le paquet RPM livré. |

**Référence UniversalMediaCenter.** Étudier [le scanner](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/backend/src/watcher/bootScanner.ts), [la résolution des groupes](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/backend/src/watcher/folderGrouper.ts) et [le tri des épisodes](https://github.com/guomangu/UniversalMediaCenter/blob/92499693458f7cadd087430ae1e9fb4bc1ad5574/frontend/src/utils/mediaHierarchy.ts). Reprendre le contexte des voisins, les passes successives, la priorité aux conteneurs et la navigation. Écarter les lectures locales, l’analyse des sous-titres, FFprobe, les empreintes, les règles propres à un titre et le backend. Centraliser l’ordre dans le moteur commun. Une empreinte disponible ou un identifiant écrit dans un nom ne prouve aucune correspondance.

## 3. Commande, portée et déroulement

### Actions

| Action | Effet attendu |
|---|---|
| Récupérer les métadonnées | Mode différentiel par défaut. Inclure tous les descendants accessibles, identifier les nouveautés, recalculer les contextes modifiés, compléter les lacunes. |
| Actualiser les fiches | Réviser les champs automatiques périmés et les illustrations autorisées. Conserver les associations valides et les champs verrouillés. |
| Réidentifier | Refaire les hypothèses automatiques de la sélection. Présenter un aperçu avant de remplacer des liens établis. |
| Reprendre les échecs | Cibler les tâches à relancer, conserver les succès. Séparer absence de résultat et panne. |
| Corriger le classement | Choisir le type, l’œuvre, la série, l’édition ou les numéros. Prévisualiser les effets avant validation. |

Accessible depuis le dossier courant, sa ligne, un fichier, une sélection multiple ou la racine. En première utilisation, proposer « Sur cet appareil » et « Compléter en ligne » avec les informations transmises. Mémoriser le choix par coffre et permettre de le modifier. Un seul geste aux utilisations suivantes.

### Délimitation stricte

- Construire une union de racines sélectionnées par identifiant. Éliminer les doublons parent/enfant. Parcourir itérativement avec ensemble de visites et détection de cycles. Ne pas utiliser un préfixe de chemin textuel.
- Si l’utilisateur choisit une piste seule, les ancêtres et voisins accessibles peuvent éclairer la décision localement. Seule la piste sélectionnée reçoit une mutation. Aucune recherche externe pour un voisin non sélectionné. Ne pas révéler l’existence d’un fichier interdit.
- Pour une œuvre globale déjà connue, ajouter une relation compatible et recalculer les agrégats dérivés. Ne pas réassigner les autres fichiers ni écraser leurs choix. Classer les branches incomplètes comme partielles.
- Ignorer la corbeille, les transferts non validés et fichiers temporaires. Distinguer les éléments écartés, auxiliaires repérés, formats inconnus et erreurs. Un fichier de taille nulle reste signalé. Une taille absente reste inconnue.
- Un arrêt conserve les lots validés, abandonne le travail non validé et fournit un récapitulatif. Une pause libère les ressources. À la reprise, vérifier droits, compte, coffre, révisions et choix de confidentialité.

**Exemple de progression.** « Séries · 4 120 fichiers examinés sur 5 000 · 63 séries regroupées · 17 éléments à vérifier ». Tant que le périmètre est incomplet, afficher le compteur sans pourcentage fictif. Distinguer la progression locale des fiches en ligne et des images. Proposer Suspendre, Reprendre, Annuler, Réduire et Voir dans Médias.

## 4. Architecture recommandée

| Module logique | Entrées et sorties |
|---|---|
| Adaptateur d’index | Fournit des pages d’entrées autorisées, les parents et la couverture. Exclut toutes les fonctions de lecture de fichiers. |
| Analyseur déterministe | Produit des indices sourcés, positions dans le nom et hypothèses alternatives. Exécutable hors réseau. |
| Analyse de contexte | Construit les sous-groupes cohérents, compte les contradictions et repère les lacunes. |
| Résolveur | Compare les candidats, choisit une décision et explique les raisons. Les corrections humaines ont priorité. |
| Fournisseurs | Reçoivent une requête minimale autorisée. Retournent des candidats structurés, jamais une écriture directe du catalogue. |
| Catalogue | Persiste les relations, preuves, révisions et décisions. Fournit des vues paginées et des agrégats. |
| Ordonnanceur | Gère budgets, interruptions, reprises, quotas et priorités. |
| Interface Médias | Affiche les vues, gère les corrections et délègue une lecture explicite au lecteur existant. |

**Frontière à imposer par construction.** Le worker d’analyse reçoit des objets sérialisables sur liste blanche. Aucun objet Session, File, Blob, accès S3, flux, URL de lecture ou fournisseur réseau. Les échanges externes passent par une file séparée après validation. Les tests interdisent les dépendances directes et transitives vers le lecteur ou les extracteurs.

### Projection minimale proposée

```ts
type CatalogInput = {
  id: string
  parent: string | null
  folder: boolean
  name: string
  revision?: string
  size?: number
  mime?: string
  importedAt?: string
  modifiedAt?: string
  media?: { duration: number, width: number, height: number }
  knownTags?: Record<string, string | number | string[]>
}
```

Adapter les champs à l’existant. Refuser les nombres invalides, limiter les longueurs et filtrer les tags autorisés. Garder la distinction entre zéro, inconnu et absent. Si la révision manque, utiliser un marqueur local de changement calculé sur les champs d’index pertinents. Ce marqueur ne démontre jamais l’égalité du contenu.

### Pipeline reproductible

1. Prendre un instantané logique autorisé. Créer une tâche par portée avec identifiant de session éphémère, génération d’index et versions des règles.
2. Construire ou réutiliser les index parent → enfants, noms normalisés, références externes et corrections. Lire les pages progressivement.
3. Extraire les indices sans tenir compte de l’ordre d’arrivée. Accumuler les statistiques par sous-groupe. Publier des cartes provisoires clairement identifiées.
4. Finaliser les groupes après couverture suffisante. Les hypothèses faibles ne deviennent jamais la preuve des suivantes.
5. Réutiliser les correspondances valides. Si autorisé, mutualiser les requêtes par œuvre, saison ou édition. Réévaluer les candidats.
6. Valider chaque lot contre l’état courant. Publier atomiquement les relations et le point de reprise. Mettre à jour uniquement les rangées concernées.
7. Afficher les résultats, incertitudes et erreurs. Une relance à données et règles identiques ne crée ni doublon ni nouvelle requête pour une fiche fraîche.

## 5. Reconnaissance des noms abîmés et des dossiers chaotiques

### 5.1. Conserver plusieurs représentations

Conserver le nom brut pour l’affichage et la correction, une version lisible, une clé de comparaison prudente et des variantes de recherche. Chaque suppression de texte doit pouvoir être expliquée et annulée. Les transformations ne modifient jamais le Drive.

| Étape | Règle et exemple |
|---|---|
| Extension | Utiliser le dernier suffixe plausible, sans tenir compte de la casse. Garder les points internes. Signaler les doubles extensions suspectes. Une extension ne valide aucun contenu. |
| Unicode | Normaliser la comparaison en NFC, unifier les espaces, garder les alphabets et accents dans l’affichage. Une variante sans diacritiques ou translittérée sert à rechercher uniquement. Isoler les contrôles bidirectionnels lors du rendu. |
| Séparateurs | Tester points, espaces, tirets, soulignements et crochets. Préserver les apostrophes, traits d’union significatifs et décimales. « Mr.Robot » et « 5.1 » ne suivent pas la même règle. |
| Bruit | Repérer les suffixes de diffusion, groupes, domaines publicitaires et marques de copie. Garder une variante avec le texte ambigu. Ne jamais effacer tous les crochets. |
| Jetons techniques | Extraire 2160p, WEB-DL, HEVC, AV1, HDR10+, VOSTFR, MULTi, DTS, 7.1, FLAC et 320kbps sur frontières. Un sigle inclus dans un mot reste intact. |
| Titres numériques | Protéger « 1917 », « 1984 », « 2001 A Space Odyssey », « 24 », « 3 Body Problem », « 2Pac ». Conserver au moins un titre plausible. |
| Année | Préférer une année terminale ou entre parenthèses accompagnant un titre. Garder les hypothèses concurrentes si plusieurs dates. Un millésime d’import ne vaut pas une sortie. |
| Versions | Isoler édition longue, montage cinéma, remaster, live, reprise, remix, instrumental, version explicite et acoustique. Ne jamais les effacer de l’identité sans preuve. |
| Encodages dégradés | Tester une réparation réversible de « AmÃ©lie » si elle améliore une correspondance, sans remplacer le brut. Ne pas décoder en boucle les séquences échappées. |
| Noms opaques | Repérer UUID, chaînes aléatoires, IMG_0001, download, track01 et vidéo sans titre. Chercher le contexte. Éviter les requêtes externes sans indice utile. |

Conserver des positions et une fiabilité par jeton. Limiter le nombre de variantes, par exemple quatre par fichier. Préférer des tokenizeurs bornés. Tester les chaînes très longues, les suites de parenthèses et les séparateurs répétés. Sur dépassement, signaler « Nom trop complexe » et continuer.

### 5.2. Lire l’arborescence comme un ensemble d’indices

**Un dossier peut contenir plusieurs œuvres et une œuvre peut occuper plusieurs dossiers.** La proximité physique contribue à une hypothèse. Elle ne crée aucune obligation de regroupement.

1. Remonter les ancêtres accessibles. Pondérer la proximité et la valeur informative. Les noms « Downloads », « À trier », « Vidéos », « Divers », « backup », « 4K », « CD1 », « Saison 02 » fournissent rarement un titre. Certains fournissent en revanche une catégorie ou un numéro.
2. Repérer le premier ancêtre significatif et conserver une autre hypothèse si son parent est également informatif. Ne pas révéler un ancêtre hors partage. Gérer les cycles, orphelins et profondeurs extrêmes sans récursion de pile.
3. Séparer audio, vidéo, auxiliaires, bonus et indéterminés. Dans chaque famille, créer des noyaux à partir des titres explicites, numéros, identifiants cohérents et tags déjà présents. Extraire les motifs communs **par noyau**.
4. Mesurer les supports sur les entrées informatives seulement. Exemple de seuil initial pour proposer un modèle de nommage, au moins trois noms explicites et 80 % de concordance. À deux fichiers ou en présence de deux groupes concurrents, conserver l’hypothèse comme suggestion.
5. Pour chaque nom faible, demander quel groupe explique son chemin, son format de numérotation et ses voisins sans collision. Exclure ce fichier du calcul de sa propre preuve. Un conflit non résolu impose une revue.
6. Rechercher les rapprochements entre branches à partir d’identifiants vérifiés ou d’indices discriminants supplémentaires. Ne jamais joindre globalement tous les « Saison 1 », « Greatest Hits », « Live » ou « Various Artists ».
7. Réexaminer les groupes affectés par une modification du parent. Borner la propagation aux dépendances réelles. Deux liens faibles A–B et B–C ne justifient pas de fusion A–C.

**Exemple de tri dans un même dossier.** « Nord.S01E01 », « Nord.S01E03 », « Sud.S01E01 » et « 02.mkv » donnent deux séries locales et un fichier ambigu. Le trou dans Nord ne prouve pas l’appartenance de 02. Si l’utilisateur choisit Nord et saison 1 pour ce fichier, mémoriser uniquement cette décision. Proposer séparément une règle pour une sélection future.

### 5.3. Statistiques utiles et pièges

| Famille | Calcul permis sur l’index | Limite |
|---|---|---|
| Structure | Nombre de descendants, profondeur, extensions, parents communs, distribution des catégories | Une branche incomplète donne des bornes partielles. |
| Séquences | Préfixes, suffixes, format des zéros, nombres distincts, trous et collisions | Les trous signalent une discontinuité, jamais une absence certaine. |
| Tailles | Somme, médiane, dispersion robuste, valeurs atypiques par groupe comparable | Un petit fichier peut être un épisode court. Aucun rejet automatique. |
| Temporalité | Vagues d’import, dates enregistrées, proximité des dates | Un import massif mélange souvent plusieurs œuvres. |
| Durées connues | Médiane, dispersion, compatibilité avec une fiche et débit global estimé en bits/s, soit 8 × octets / secondes | Ne donne ni débit vidéo seul, ni qualité, ni langue. Exclure les durées nulles. |
| Mesures connues | Dimensions, tags, années, langues, identifiants déjà enregistrés | Une valeur absente reste inconnue. Une mesure et une indication du nom gardent deux provenances. |

Pour les gros ensembles, accumuler les décomptes en flux et estimer les quantiles avec une mémoire bornée. Éviter de recopier la chaîne de tous les ancêtres de chaque entrée. Les statistiques faibles aident à ordonner une revue. Elles ne suffisent jamais à établir une identité.

### 5.4. Vidéo, séries et animés

- Reconnaître S02E03, 2x03, Saison 2 Épisode 3, S2 E3, Staffel, Season, Temporada, EP03, E003 et les dates de diffusion. Conserver le format détecté. « 1920x1080 » ne devient pas une saison.
- Admettre la saison 0 comme valeur explicite. Ne pas convertir une saison inconnue en saison 1. Distinguer spéciaux, OVA, OAD, bonus, courts, génériques, bandes-annonces et extraits. Les présenter dans une section accessible.
- Pour S01E01E02 ou S01E01-E03, lier un fichier à plusieurs épisodes. Borner les plages et rejeter celles inversées ou absurdes. Sans minutage, indiquer « fichier commun » et lancer le fichier depuis sa position connue. Ne pas inventer de points de coupe.
- Pour les animés, conserver le numéro absolu, l’arc éventuel, la saison et l’ordre de diffusion comme axes distincts. « 112 » ne signifie pas automatiquement S01E12. N’effectuer de conversion qu’avec une table de correspondance vérifiée et l’ordre choisi.
- Différencier CD1/CD2 ou Part A/B d’un film, deux suites « Film 1 » et « Film 2 », et deux encodages. Exiger une base commune et un contexte compatible avant de proposer un enchaînement. Ne pas lire automatiquement les fragments DVD ou Blu-ray comme des films distincts.
- Relier les sagas via des identifiants de collection cohérents ou une décision manuelle. Une ressemblance de titre produit une suggestion. Distinguer œuvre, montage et fichier. Des remakes homonymes restent séparés.
- Trier numériquement les saisons puis les épisodes, avec ordre explicite prioritaire et identifiant stable pour départager. Afficher les inconnus dans « Saison à préciser ». Une date de diffusion n’est pas un numéro d’épisode.

### 5.5. Musique, podcasts et livres audio

- Tester « 01 - Titre », « Artiste - Album - 03 - Titre », « 1-03 », « CD2/04 », « Disc 01 », « 03 sur 12 ». Inférer le modèle sur les voisins. Un « 101 » peut désigner une piste 101 ou disque 1 piste 01. Ne trancher qu’avec des indices indépendants.
- Utiliser en priorité l’édition MusicBrainz vérifiée, puis artiste d’album, album, date, disques et concordance de la liste des titres. Distinguer l’enregistrement de sa présence dans une édition. Une chanson peut appartenir à plusieurs albums.
- Préserver les crédits feat., featuring, duos et collectifs. Ne pas scinder aveuglément « AC/DC » ou « Earth, Wind & Fire ». Distinguer artiste d’album et interprètes de piste. Une compilation reste un album et chaque piste reste accessible depuis son interprète.
- Comparer les éditions standard, deluxe, remaster et réédition par ordre et titres réellement présents. Sur plusieurs éditions compatibles, afficher le groupe d’albums, laisser l’édition incertaine et désactiver le calcul de complétude.
- Un dossier avec uniquement 01.mp3 à 12.mp3 et aucune autre indication reste un groupe local neutre. Un parent artiste/album peut produire une proposition collective. Ne pas attribuer douze titres officiels sur la seule égalité des comptes.
- Ne pas fusionner live, studio, remix, reprise, démo et version instrumentale. Autoriser des variantes techniques MP3/FLAC pour le même enregistrement confirmé. Afficher les pistes dans l’ordre disque puis numéro puis titre naturel.
- Podcasts et livres audio suivent respectivement émission → épisode daté et livre → partie → chapitre. Conserver les auteurs et narrateurs séparés. Un long MP3 isolé reste de type incertain sans contexte. Prévoir un choix manuel par dossier.

### 5.6. Fichiers annexes

Associer un fichier adjacent par base complète avant et après retrait prudent des suffixes de langue, forced, SDH ou commentaire. « Film.fr.srt » près de « Film.mkv » devient un sous-titre potentiel. En présence de plusieurs montages, demander lequel est concerné. « poster.jpg » dans un dossier de 300 films ne devient jamais l’affiche de tous. Enregistrer seulement les références. Ne pas charger ces images pendant le classement ou la simple navigation automatique. Conserver la lecture des annexes dans les fonctions explicitement déclenchées par l’utilisateur.

## 6. Décider, expliquer et corriger

### Règles de décision

Évaluer séparément le type, l’identité de l’œuvre, le groupe parent, l’édition et le rang. Un film peut être certain avec un montage inconnu. Un album probable peut contenir des pistes non identifiées.

| État | Condition | Présentation |
|---|---|---|
| Verrouillé | Choix explicite encore applicable | Conserver jusqu’au déverrouillage. En cas de remplacement de contenu, demander confirmation. |
| Confirmé | Identité vérifiée et compatible ou validation de l’utilisateur | Fiche complète avec provenance. |
| Probable | Indices convergents, candidat distinct et aucun veto | Regroupement virtuel réversible. Ne pas masquer les alternatives. |
| À vérifier | Candidats proches, collision de rang ou contradiction | Comparaison ciblée et explication. |
| Non identifié | Indices insuffisants | Carte locale lisible, accessible depuis Médias. |

Pour classer les candidats, partir de poids indicatifs sur 100. Prévoir 35 pour le titre, 25 pour le parent ou l’artiste, 20 pour le rang ou le millésime, 15 pour les voisins indépendants et 5 pour les mesures compatibles. Adapter les poids par type. Un indice absent vaut zéro, sans renormalisation des seuls champs présents. Un même texte hérité d’un dossier et répété dans les noms ne compte qu’une fois. Ne pas compter une seconde fois la recherche fournisseur qui reprend la requête.

Point de départ à calibrer sur corpus étiqueté. Autoriser un regroupement probable à partir de 80 avec au moins deux familles indépendantes, une identité discriminante et 15 points d’avance sur le deuxième candidat plausible. Si le fournisseur retourne un seul résultat, ne pas inventer une marge. Exiger une corroboration locale indépendante. Sous le seuil, conserver les propositions. Le score n’est pas une probabilité. Les groupes locaux explicites peuvent apparaître sans correspondance externe.

**Veto prioritaires** — correction incompatible, identifiants fiables contradictoires dans le même référentiel, œuvre ou type incompatible, saison explicite contradictoire, collision inexpliquée de disque/piste ou version artistique divergente. Ne pas trancher par ordre d’arrivée, taille ou premier résultat d’API. Ne jamais dédupliquer physiquement.

### Parcours de correction

Depuis « À vérifier », afficher le nom original, le chemin autorisé, les indices retenus, la contradiction et jusqu’à trois propositions avec année, artiste, édition ou saison. Proposer « Choisir », « Rechercher autrement », « Garder séparé », « Aucun résultat » et « Ignorer dans Médias ».

Permettre de corriger un ensemble en une fois. Exemple, sélectionner 23 fichiers, choisir une série et la saison 3, conserver les numéros extraits et prévisualiser les 23 correspondances. Montrer collisions et exceptions. Exclure les cas ambigus de la validation collective par défaut. Autoriser un décalage explicite avec contrôle des bornes et aperçu avant/après. Une règle de dossier est limitée à son identifiant, à un motif précis et à un périmètre visible.

Enregistrer les décisions positives et négatives, les champs verrouillés et une opération inverse. « Garder séparé » interdit la même fusion à l’actualisation. Une annulation restaure les relations antérieures sans écraser une correction postérieure. Si le contexte a changé, afficher le conflit. Une action sur le catalogue ne change ni le nom ni l’emplacement du fichier.

## 7. Catalogue, synchronisation et confidentialité

### Entités et relations minimales

| Entité | Identité et attributs |
|---|---|
| Source | Coffre, périmètre d’accès, identifiant stable de fichier, révision, parent, état de disponibilité. Aucune duplication du contenu. |
| Œuvre | Identifiant interne stable, type, titres, année, références externes par fournisseur et type. Ne pas utiliser un titre normalisé comme clé primaire. |
| Groupe | Saga, série, saison, arc, groupe d’albums, édition, disque, podcast ou livre. Ordre indépendant de la structure physique. |
| Personne / formation | Identifiant, nom affiché, variantes, portrait et rôle via les relations. |
| Relation | Origine, destination, rôle, ordre, saison, épisode, disque, piste, partie, montage, statut et provenance. Unicité par lien sémantique. |
| Valeur éditoriale | Champ, valeur, source, langue, date, confiance, révision, verrou et attribution éventuelle. |
| Décision | Action, portée, règle, version précédente, refus, exceptions et identifiant d’opération. |
| État personnel | Profil, progression, version lue, favoris, historique et playlists. Indépendant de la réindexation. |
| Tâche | Portée, mode, génération, phase, derniers lots confirmés, erreurs récupérables et version des règles. |

Relations plusieurs-à-plusieurs requises. Une source peut servir deux épisodes, une œuvre peut avoir plusieurs sources et un enregistrement plusieurs éditions. Compter la taille une seule fois par source distincte. Calculer séparément durée de lecture d’une œuvre et durée cumulée des variantes. Si la durée d’un fichier commun ne peut être répartie, la compter une fois au niveau du groupe et laisser celles des épisodes inconnues.

**Champs éditoriaux à prendre en charge** selon disponibilité. Titres localisés et originaux, synonymes, synopsis, dates, pays, langue originale, genres, classification d’âge, distribution et rôles, réalisation, production, studios, statut de série, ordres, identifiants, notes avec source et nombre de votes, affiches, arrière-plans et portraits. En musique, ajouter artiste d’album, interprètes, auteurs, compositeurs, invités, édition, label, date originale, type de publication, numéros et totaux, ISRC, identifiants de groupe, édition et enregistrement, pochette et biographie.

**Champs techniques facultatifs** déjà connus ou déclarés. Durée, dimensions, format, codec, profil, fréquence d’images, HDR, profondeur, pistes audio, canaux, fréquence d’échantillonnage, débit, langues, sous-titres et chapitres. Distinguer « mesuré », « indiqué dans le nom », « déduit », « source éditoriale » et « choisi par vous ». Une fiche de film ne renseigne pas les pistes de la copie locale. Une durée éditoriale ne sert pas au calcul du débit du fichier.

### Persistance

- Isoler le catalogue du journal critique d’ouverture. Préférer un manifeste versionné et des segments chiffrés paginés, réutilisant les mécanismes éprouvés d’Endmii. Pas de JSON monolithique à télécharger ou réécrire à chaque changement. Éviter un objet S3 par piste.
- Garder des identifiants opaques côté stockage. Aucune fuite de titre dans les noms d’objets, paramètres de diagnostic, caches publics ou journaux. Séparer données personnelles et catalogue partagé. Ne jamais transmettre un catalogue complet avec un lien vers un seul fichier.
- Cache local chiffré et borné par compte, coffre, profil et version. À la fermeture, invalider les tâches, vider les vues et références en clair, supprimer les URL temporaires et refuser les résultats tardifs. Revalider les droits avant rendu, recherche, correction, synchronisation et lecture.
- Valider les segments avant publication de la génération. Conserver la génération précédente jusqu’à validation. En cas d’écriture concurrente, relire la tête, fusionner les opérations compatibles par identifiant et réessayer avec une limite. Ne pas supposer que tous les fournisseurs S3 offrent les mêmes garanties. Si la publication sûre est indisponible, garder le travail local et signaler « Synchronisation en attente ».
- Priorité par champ aux décisions humaines, puis aux valeurs applicables les plus fiables. Deux choix humains divergents sur le même champ ouvrent un conflit. Ne jamais appliquer aveuglément « dernier horodatage gagné ». Propager les retraits explicites sans ressusciter des relations anciennes.
- Conserver les décisions et la progression indépendamment du cache reconstructible. Tester migration, restauration et retour à la version précédente. Un client ancien doit rester capable d’ouvrir le Drive. Un catalogue illisible laisse Fichiers opérationnel.

### Invalidation différentielle

| Changement | Traitement |
|---|---|
| Nom modifié | Recalculer les indices et les dépendances du groupe. Préserver les choix compatibles. |
| Dossier renommé ou déplacé | Marquer les descendants contextuellement concernés pour la prochaine demande. Ne pas déclencher un scan général. |
| Contenu remplacé | Marquer les mesures et identifications liées à l’ancienne version comme périmées. Demander confirmation pour tout verrou devenu suspect. |
| Fichier absent d’une page | Ne rien supprimer. Attendre une preuve de retrait ou une vue complète autorisée. |
| Suppression ou révocation confirmée | Retirer immédiatement la visibilité et les accès. Recalculer les agrégats autorisés. |
| Fournisseur ou langue changé | Actualiser uniquement les champs concernés. |
| Règles mises à jour | Marquer les résultats dépendants et proposer un recalcul différentiel. |

## 8. Enrichissement externe facultatif

Mode local entièrement fonctionnel avec titres nettoyés, groupes, tri et corrections. Expliquer qu’une affiche officielle, une biographie ou la liste canonique d’une saison peuvent manquer. Aucun appel de fournisseur, d’image distante, de police distante liée aux fiches ou de suivi en mode local.

En mode autorisé, montrer une requête type avant activation. Envoyer seulement le titre nettoyé, l’année, l’artiste, l’album ou l’identifiant nécessaire. Écarter chemins, noms de compte, URL S3, empreintes, historiques et chaînes opaques. Un titre personnel peut être sensible. Prévoir « Exclure ce dossier des recherches en ligne ». Couper les requêtes en cours et en attente au retrait de l’autorisation. Signaler que les données déjà transmises ne peuvent être rappelées.

| Besoin | Pistes à valider avant activation |
|---|---|
| Films, sagas, casting | [TMDB](https://developer.themoviedb.org/docs/getting-started), avec configuration et attribution adaptées |
| Séries, saisons, épisodes | [TVmaze](https://www.tvmaze.com/api) ou fournisseur cinéma compatible |
| Musique, artistes, éditions | [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API), [Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive) |
| Compléments | Connecteurs existants iTunes ou Open Opus selon disponibilité et adéquation |

Confirmer pour chaque client les conditions d’usage, quotas, attribution, cache, accès navigateur, origine et politique réseau. Aucun secret d’application embarqué dans le bundle public. Désactiver proprement les intégrations incompatibles avec une architecture sans backend. La recherche d’empreintes et l’analyse acoustique sont exclues.

Dédupliquer les recherches simultanées par fournisseur, type, langue, titre, discriminants et portée de confidentialité. Charger d’abord le parent puis la liste d’épisodes ou de pistes en bloc si disponible. Réutiliser les identifiants vérifiés. Les épisodes restants sont résolus localement. Un résultat vide confirmé peut avoir un cache négatif court. Une panne ne devient jamais une absence définitive.

Illustrations en ligne différées aux cartes proches de l’écran, taille adaptée à l’affichage, haute définition sur la fiche seulement. Prévoir un cache indépendant plafonné avec éviction par ancienneté, repli typographique et désactivation sur réseau limité. Valider les origines, redirections, formats, octets et dimensions. Rendre les textes comme texte. Ne jamais charger une URL arbitraire issue d’un tag ou d’un nom.

## 9. Robustesse et fonctionnement sur smartphone

### Budget initial à mesurer

| Paramètre | Mobile / PWA | Laptop / RPM |
|---|---:|---:|
| Entrées par lot initial | 100 | 500 |
| Travailleurs locaux initiaux | 1 | 2 |
| Requêtes éditoriales concurrentes au maximum | 2 | 4 |
| Images en parallèle au maximum | 2 | 4 |
| Mémoire supplémentaire visée hors index existant | 32–64 Mio | 64–128 Mio |

Les limites plus strictes des fournisseurs priment. Adapter les lots à la latence et à la mémoire. Recycler les buffers, limiter les messages de progression et virtualiser les rangées. Viser un parcours linéaire et des tris par groupe en O(n log n). Indexer les candidats par clés discriminantes et borner les comparaisons floues. Tester spécifiquement un dossier contenant 100 000 noms identiques ou presque. Interdire les comparaisons toutes paires.

Les lectures et transferts utilisateur priment. File et annulation indépendantes. À la suspension du navigateur, sauvegarder les lots déjà validés. Une fermeture brutale peut survenir sans événement préalable. Reprendre depuis le dernier commit après déverrouillage du bon coffre, sans exiger d’exécution continue en arrière-plan. Si les workers sont indisponibles, fractionner sur le fil principal avec restitution fréquente de la main.

### Matrice d’erreurs

| Incident | Réponse observable et conservation |
|---|---|
| Nom illisible, extension inconnue, champ malformé | Isoler l’entrée, donner une raison, continuer le lot. |
| Boucle de parents, orphelin, profondeur excessive | Couper la branche problématique, signaler la couverture partielle, préserver les autres branches. |
| Deux demandes qui se chevauchent | Mutualiser le travail compatible. Annuler une demande ne supprime pas les résultats attendus par l’autre. |
| 401/403 fournisseur | Suspendre ce fournisseur, expliquer la configuration ou le refus. Ne pas boucler. |
| 429 | Respecter Retry-After si présent, mettre en pause la file du fournisseur, continuer hors ligne. |
| Délai dépassé, 5xx, coupure | Délai borné, au plus trois reprises espacées avec dispersion, puis reprise manuelle. Préserver l’ancien résultat. |
| Réponse vide, tronquée ou incohérente | Valider le schéma par champ. Éviter tout écrasement par du vide. Distinguer absence, réponse invalide et requête refusée. |
| Image absente ou corrompue | Substitut local immédiat. La fiche reste utilisable. |
| Quota local atteint | Évacuer d’abord les images régénérables, réduire les lots, suspendre les écritures si nécessaire. Ne pas annoncer une sauvegarde réussie. |
| Worker interrompu, onglet fermé, RPM arrêté | Reprendre les lots non confirmés de façon idempotente. Aucune double relation. |
| Source modifiée pendant l’analyse | Rejeter le résultat périmé, remettre uniquement cette dépendance en attente. |
| Coffre verrouillé ou compte changé | Invalider les résultats en vol, vider l’affichage, ne jamais écrire dans la nouvelle session. |
| Version de catalogue inconnue ou corrompue | Isoler, revenir au dernier état validé, proposer une reconstruction locale. Protéger les corrections. |
| Conflit de synchronisation | Conserver les deux choix divergents et proposer une résolution explicite. |

Erreurs structurées avec phase, code stable, possibilité de reprise et message compréhensible. Les diagnostics exportables ne contiennent ni chemin, titre, identifiant externe personnel, URL, jeton ou corps de réponse. Présenter un bilan « classés / à vérifier / non identifiés / écartés / erreurs » où chaque fichier source reçoit un seul état final. Compter les relations et groupes séparément.

## 10. Interface finale inspirée de Jellyfin et Netflix

### Direction et navigation

L’utilisateur doit pouvoir reprendre une lecture, découvrir ses ajouts ou retrouver un artiste dès l’arrivée sur Médias. Conserver la typographie, les commandes et les préférences d’Endmii. Privilégier les visuels des œuvres, une hiérarchie discrète et un fond sobre. Éviter les tableaux techniques sur l’accueil, les badges envahissants et les éléments qui se déplacent lors du chargement.

**Premier lancement.** « Votre médiathèque est vide. Choisissez un dossier dans Fichiers et sélectionnez Récupérer les métadonnées. » Bouton Choisir un dossier, retour avec le contexte conservé. Si la tâche démarre, montrer les groupes au fur et à mesure et un accès discret à la progression. Ne pas imposer de catalogue de démonstration.

**Accueil alimenté.** Navigation Fichiers / Médias conservée. Dans Médias, recherche immédiatement accessible, puis Accueil, Films, Séries, Musique et Bibliothèque. Placer les catégories secondaires dans Bibliothèque, accessibles aussi par filtres. Masquer les sections vides. Préserver la position et le focus au retour d’une fiche.

| Ordre | Rangée | Interaction principale |
|---|---|---|
| 1 | Reprendre | Cartes paysage avec progression, épisode ou piste, temps restant si connu. Relancer la bonne version. |
| 2 | À suivre | Prochain épisode fiable, sans inclure les bonus ni franchir un trou silencieusement. |
| 3 | Ajouts récents | Trier par date d’import connue. Une actualisation de métadonnées ne remonte pas une œuvre. |
| 4 | Films, sagas, séries | Affiches verticales, titre, année ou nombre de saisons. Une fiche par identité. |
| 5 | Albums et artistes | Pochettes carrées, nom, artiste, accès à la discographie et lecture ordonnée. |
| 6 | Collections, favoris et playlists | Sélections personnelles et groupes disponibles. Suggestions locales facultatives et explicables. |
| 7 | À identifier | Accès au tri par dossier ou motif, compteur et corrections collectives. Accessible aussi depuis Bibliothèque. |

Sur écran large, un bandeau éditorial facultatif présente une œuvre réellement disponible, avec fond atténué, titre, deux lignes de résumé et actions Lire / Détails. Sur smartphone, privilégier la reprise et un en-tête compact. Pas de vidéo ni de lecture automatique au survol. Une carte ouvre une fiche. Une commande de lecture distincte démarre le lecteur existant.

### Composants et fiches

- Affiches 2:3, épisodes 16:9, albums 1:1, portraits d’artistes cohérents. Réserver les dimensions avant chargement. Sans image, générer localement un fond simple et un titre lisible. Deux informations secondaires au maximum par carte.
- Rangées horizontales tactiles avec aperçu de la carte suivante, flèches sur bureau, action « Tout voir » ouvrant une grille paginée. À 360 px, viser deux affiches entières et une amorce si la taille du texte le permet. Ne jamais provoquer de défilement horizontal du document entier.
- Film — synopsis, année, durée sourcée, casting navigable, saga, autres montages, variantes et bonus. Sélecteur de version avec taille, indications techniques et origine. Ne pas promettre la lisibilité d’après l’extension.
- Série — affiche, synopsis, progression, sélecteur de saison ou d’arc, épisodes triés avec miniature, numéro, titre et date. Compter les épisodes distincts. Marquer « disponibles ici » lorsque le total officiel ou les droits sont incomplets.
- Artiste — portrait, biographie si disponible, albums, EP, singles, collaborations, compilations et morceaux disponibles. Distinguer interprète, compositeur et artiste principal.
- Album — pochette, édition, artiste, année, durée connue, disques repliables, pistes numérotées et artistes invités. Lire dans l’ordre, mélanger, ajouter à la file et sélectionner une version. Une piste commune à plusieurs éditions garde ses relations.
- Toute fiche — « Afficher dans Fichiers », « Corriger l’identification », « Actualiser », « Versions » si utile, « Retirer de Médias » avec explication explicite que l’original reste dans le Drive. Si plusieurs sources, choisir laquelle révéler.
- Recherche locale tolérante aux accents et aux fautes légères par titre, titre original, personne, album, année et alias. Filtres par type, dossier, genre, langue, qualité, progression, disponibilité et fiabilité. Distinguer les filtres techniques vérifiés des indications du nom.

**Accessibilité et fluidité.** Cibles tactiles d’au moins 44 px visées, contraste lisible, focus visible, clavier, lecteur d’écran, titres longs, zoom 200 %, mouvement réduit et aucune information portée seulement par la couleur. Au clavier, parcourir les cartes, ouvrir, fermer puis retrouver la carte d’origine. Conserver l’ancrage visuel quand le classement évolue. Si l’utilisateur navigue, différer le réordonnancement de la rangée active.

## 11. Recette exécutable à intégrer au dépôt

Créer un adaptateur de tests à partir du bloc JSON suivant. Chaque cas est un coffre indépendant, avec des identifiants synthétiques distincts par chemin, sans contenu binaire. Les codes attendus décrivent des assertions à implémenter. Tester l’ordre normal, inversé, aléatoire et paginé. Les titres fictifs n’exigent aucun appel réel. Injecter les réponses des fournisseurs dans les tests qui en ont besoin.

```json
[
  {"id":"M01","paths":["Vrac/Nord.S01E01.mkv","Vrac/Nord.S01E03.mkv","Vrac/Sud.S01E01.mkv","Vrac/02.mkv"],"expect":["twoLocalShows","lastUnassigned"]},
  {"id":"M02","paths":["Nord/Saison 02/01.mkv","Nord/Saison 02/02.mkv","Nord/Saison 02/10.mkv"],"expect":["season2","order1_2_10","noInventedTitles"]},
  {"id":"M03","paths":["Nord/S01E01-E03.mkv"],"expect":["threeEpisodeLinks","oneSource","noInventedOffsets"]},
  {"id":"M04","paths":["Nord/S00E01.mkv","Nord/S01E01.mkv","Nord/S01E01.trailer.mp4"],"expect":["seasonZeroPreserved","trailerSeparate"]},
  {"id":"M05","paths":["Films/1917.2019.2160p.mkv","Films/1984.1984.mkv"],"expect":["numericTitlesPreserved","resolutionDeclaredOnly"]},
  {"id":"M06","paths":["Films/Dune.1984.mkv","Films/Dune.2021.mkv"],"expect":["twoWorks"]},
  {"id":"M07","paths":["Films/Orbite.2020.720p.mkv","Films/Orbite.2020.2160p.mkv","Films/Orbite.2020.Directors.Cut.mkv"],"expect":["threeSources","cutDistinct","noPhysicalMerge"]},
  {"id":"M08","paths":["A/Album/CD1/01 - Matin.flac","A/Album/CD2/01 - Soir.flac"],"expect":["twoDiscs","noTrackCollision"]},
  {"id":"M09","paths":["Vrac/01.mp3","Vrac/02.mp3","Vrac/03.mp3"],"expect":["noOfficialAlbum","noExternalQuery"]},
  {"id":"M10","paths":["A/Live/01 - Soleil.mp3","B/Live/01 - Soleil.mp3"],"expect":["noCrossArtistMerge"]},
  {"id":"M11","paths":["Mix/01 - A - Un.mp3","Mix/02 - B - Deux.mp3"],"tags":{"album":"Mix","albumArtist":"Various Artists"},"expect":["oneCompilation","twoCredits"]},
  {"id":"M12","paths":["Film/Orbite.mkv","Film/Orbite.fr.forced.srt","Film/poster.jpg","Film/movie.nfo"],"expect":["oneVideo","sidecarsByNameOnly"]},
  {"id":"M13","paths":["Photos/IMG_0001.mp4","Photos/IMG_0002.mp4"],"expect":["noShow","noExternalQuery"]},
  {"id":"M14","paths":["Anime/112.mkv","Anime/113.mkv"],"expect":["noSeasonConversion"]},
  {"id":"M15","paths":["Vrac/Mr.Robot.S02E03.1920x1080.mkv"],"expect":["season2","episode3","noResolutionAsSeason"]},
  {"id":"M16","paths":["Audio/2Pac/01 - Titre.mp3","Audio/2Pac/01 - Titre (Live).mp3"],"expect":["artistDigitPreserved","liveDistinct"]},
  {"id":"M17","paths":["Téléchargements/Amélie.2001.mkv","Téléchargements/Ame\u0301lie.2001.mkv"],"expect":["sameComparisonKey","twoSourceIds"]},
  {"id":"M18","paths":["Nord/Saison 2/Nord.S03E01.mkv"],"expect":["seasonConflictReview"]},
  {"id":"M19","paths":["A/Film.2020.mkv","AB/Film.2020.mkv"],"selection":["A"],"expect":["onlyFirstTouched"]},
  {"id":"M20","paths":["Archives/Serie.S01E99-E01.mkv","Archives/Serie.S01E01-E99999999.mkv"],"expect":["noUnboundedExpansion","reviewRanges"]}
]
```

### Essais d’intégration bloquants

| Test | Mise en situation | Critère de réussite |
|---|---|---|
| T01 · Zéro lecture | Doubles de test qui échouent sur toute ouverture source, sonde, URL, HEAD, GET, Range, lecteur, service worker ou déchiffrement de blocs. Capturer aussi les accès locaux. | Zéro tentative et zéro octet, y compris annexes, erreurs, cache vide et survol. Identifier séparément le trafic permis de catalogue. |
| T02 · Confidentialité | Mode local, puis mode en ligne simulé et retrait du consentement. | Aucune sortie éditoriale en local. Requêtes minimales autorisées uniquement. Aucun chemin ou secret. |
| T03 · Portée | Dossiers imbriqués sélectionnés deux fois, partage partiel, homonymes, pagination et branche absente. | Chaque source autorisée une fois. Aucune mutation hors portée. Aucune suppression sur vue partielle. |
| T04 · Reprise | Interrompre avant et après publication du lot, fermer la PWA, reprendre sur le même compte. | Même catalogue logique qu’en continu, aucun doublon et aucune opération portée sur un autre coffre. |
| T05 · Concurrence | Deux appareils corrigent une fiche pendant un enrichissement lent. | Verrous préservés, conflit visible, réponses périmées écartées. |
| T06 · Défaillances | Simuler 429, 403, 5xx, réponse vide, JSON invalide, image énorme, quota plein, cache corrompu. | Bilan précis, ancien résultat intact, aucun blocage du Drive. |
| T07 · Régression | Pendant l’analyse, ajouter un upload, suspendre une file, télécharger, lire et naviguer. | Aucune opération bloquée par le scan. Annulations indépendantes. |
| T08 · Révocation | Retirer un droit, verrouiller et changer de compte pendant la réception d’une affiche. | Aucun résidu visible, aucun résultat tardif, aucun titre interdit dans les agrégats. |
| T09 · Idempotence | Relancer deux fois, renommer puis déplacer un dossier, modifier un tag connu. | Deuxième passe sans nouvelle association ni appel inutile. Dépendances locales recalculées. |
| T10 · Corrections | Refuser une fusion, changer de saison en lot, annuler, actualiser. | Les refus persistent. Les verrous sont respectés. Aucun original modifié. |
| T11 · Ergonomie | Tester 360, 390, 768, 1366 et 1920 px, clavier, tactile, zoom, hors ligne et absence d’images. | Aucun contrôle inaccessible, retour à la bonne carte, lecture explicite uniquement. |
| T12 · Cas dégénérés | Cycle de parents, dossier profond, noms de 10 000 caractères, 100 000 préfixes similaires, collision des numéros. | Aucune boucle, aucun arrêt global, mémoire et candidats bornés. |

### Mesures et seuils de sortie

Générer des index synthétiques de 1 000, 10 000, 100 000 puis 500 000 entrées, sans générer les médias. À nombre constant, faire varier les tailles déclarées de 100 Go à 100 To. Comparer un grand dossier plat, une arborescence profonde et une bibliothèque mixte. Mesurer à froid, à chaud et après 1 % de modifications. Relever temps jusqu’au premier groupe visible, durée totale, mémoire supplémentaire maximale, temps de blocage UI, appels par origine, octets par catégorie et volume de catalogue.

Sur un corpus étiqueté distinct des exemples de développement, mesurer par type la précision des associations automatiques, la proportion couverte, les mauvaises fusions et les corrections nécessaires pour 1 000 sources. Une abstention n’est pas un succès d’identification. Viser initialement au moins 99 % de précision des associations automatiques sur le corpus indépendant et publier la couverture, le nombre d’exemples et les écarts. Si la précision est insuffisante, rétrograder la règle fautive en suggestion. Zéro fusion interdite sur les cas bloquants, zéro lecture source et zéro fuite intercompte exigés.

Vérifier sur navigateur Android, PWA installée, navigateur de laptop et RPM Fedora réel. Signaler chaque essai non exécuté et les limites des émulateurs. Ne pas présenter les budgets comme mesurés tant que les résultats manquent.

## 12. Ordre de réalisation et livraison

| Lot | Développement | Condition de passage |
|---|---|---|
| 0 | Repérage, tests de référence du Drive et instrumentation d’accès | Les compteurs détectent une lecture volontaire dans un test témoin isolé. |
| 1 | Action récursive, projection, file, pause et reprise | T01, T03, T04 et T07 sur données locales. |
| 2 | Parseurs, contexte, groupes, ambiguïtés et corrections | M01 à M20 exécutés, résultats déterministes et refus persistants. |
| 3 | Catalogue chiffré, migrations, synchronisation et permissions | T05, T08, T09 et T10. Ouverture du Drive indépendante. |
| 4 | Accueil, fiches, artistes, recherche, lecteur et navigation retour | T11 et parcours local complet sans fournisseur. |
| 5 | Enrichissement autorisé, illustrations et actualisation | T01, T02 et T06 en ligne simulée, puis intégrations compatibles vérifiées. |
| 6 | Charge, corpus indépendant, accessibilité et parité des clients | T12, mesures publiées et rapport de non-régression. |

Activer progressivement par option réversible. En cas de retour arrière, masquer la fonctionnalité, arrêter les tâches et conserver catalogue et décisions dans leur format versionné. Ne jamais exiger de recréer le coffre ni de réimporter les données.

**À remettre avec le développement** — liste des fichiers modifiés et révision testée, schéma du catalogue et stratégie de migration, commandes de tests reproductibles, corpus et résultats, tableau des capacités par client, preuves des compteurs à zéro, mesures de performance, captures mobile et bureau, limites connues et procédure de retour arrière. Distinguer ce qui est livré, simulé, non testé ou dépend d’une configuration externe.

**Critère final.** Un utilisateur peut choisir un dossier chaotique, obtenir une médiathèque navigable, corriger une erreur collective, quitter puis retrouver ses choix sur un appareil autorisé. Ses originaux demeurent inchangés et son Drive fonctionne même si le Media Center est indisponible.

