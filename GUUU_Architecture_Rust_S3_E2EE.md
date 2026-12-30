# GUUU — Drive chiffré multi-bucket en Rust

Le scan du dossier depuis Fichiers déclenche les appels autorisés et leur progression dans la barre des transferts, même avant d’ouvrir Médias. Les changements du journal depuis une autre instance doivent conserver la carte ou la ligne en cours de lecture. La médiathèque doit proposer une navigation par œuvres, distincte du tableau des fichiers, sans déplacement pendant les actualisations. Les dossiers donnent le premier classement. Les sources autorisées le précisent automatiquement sans écraser un choix explicite. Les règles doivent fonctionner sur des titres inconnus sans correction manuelle obligatoire. Voir [Media Center V2](MEDIA_V2.md).

**Cahier d’architecture et de réalisation pour agents autonomes · v1.0 · 16 décembre 2026**

Statut — Proposition à prototyper. Les contrats et seuils ci-dessous sont des choix de conception. Aucun résultat de performance, audit de sécurité ou test fournisseur n’est présumé acquis.

## Fiabilisation des clients après la RC18

Préserver les profils et les formats existants. Fiabiliser la lecture, les contrôles du journal, les transferts, la diffusion, la reprise des comptes et la gestion des accès sur les clients existants. Qualifier les changements sur des données jetables. Une nouvelle capacité expérimentale doit pouvoir être désactivée sans perdre les lecteurs.

L’import Fedora choisit une vraie racine, en conserve l’arbre et refuse toute perte silencieuse. Les codes portables s’ouvrent dans un client de confiance sans contacter le site de présentation. Le partage direct doit fonctionner sans adresse Web ni relais implicite. Vérifier les destinations avant contact et préserver les droits des tickets historiques.

## Objectif de livraison après la RC17 · 18 décembre 2026

Les applications installées doivent ouvrir un profil protégé, afficher rapidement le Drive et lire ou partager une sélection directement sur S3, sans dépendance au site public. Conserver les anciens accès valides et les choix explicites de mémorisation. Le même partage doit fonctionner par lien, fichier ou QR. Simplifier la navigation et les paramètres, unifier l’archive Web, préserver les pistes et les pochettes, tester les migrations et le retour arrière. Les [critères de qualification des clients](QUALIFICATION.md) complètent les objectifs d’architecture ci-dessous.

## Portabilité et réouverture · 17 décembre 2026

La priorité est la réouverture propriétaire des coffres existants après arrêt complet. Les accès S3 sont mémorisés sous protection locale sur consentement. Sur consentement distinct, déléguer la conservation du mot de passe au trousseau du bureau ou au gestionnaire du navigateur compatible. Le verrouillage suspend la reprise, l’oubli reste local. Une invitation ou une récupération ne vaut jamais consentement.

Une copie v1 doit rester lisible sous son préfixe exact sans connaître l’ancien hébergeur. Pour v2, utiliser une identité aléatoire permanente indépendante du transport. Séparer les copies, les droits et les reprises. Vérifier la copie intégralement avant tout changement de destination, préserver la source et séparer le kit propriétaire des secrets. Tester les échecs et le retour arrière sur données synthétiques avant toute diffusion.

## Lecture et sélection multiple

Sous Fedora, garantir que la vidéo et les sous-titres restent visibles en passant en plein écran depuis le lecteur, puis en revenant en fenêtre. Proposer la suppression groupée des fichiers et dossiers sélectionnés au propriétaire du Drive, avec confirmation, décompte sans doublons et restauration. Conserver les droits de lecture seule.

## Navigation invitée par lien · 18 décembre 2026

À l’ouverture d’un lien, présenter les dossiers partagés par défaut et permettre de parcourir leurs niveaux. Proposer les vues Musique, Vidéos, Images et Documents, le tri, la recherche, les filtres et la sélection multiple sur les clients compatibles. Conserver les anciens liens en exploitant leurs chemins, sans exposer de dossiers parents ni d’éléments hors sélection. Un lien de lecture ne donne aucun droit d’écriture.

## Application et stockage S3 · 18 décembre 2026

L’application installée et le stockage S3 suffisent pour ouvrir le coffre, associer un autre appareil et partager une sélection temporaire. Aucune passerelle GUUU obligatoire. Un destinataire sans application peut ouvrir une copie Web statique. Le domaine de cette interface est configurable à chaud par chaque utilisateur, indépendamment du stockage et d’un éventuel relais. Préserver la même interface et les mêmes parcours sur toutes les cibles. Expliquer les restrictions des plateformes.

Isoler les droits invités. Ne jamais distribuer les accès du propriétaire à un invité. Maintenir les anciens liens. Réserver le relais aux options explicites qui le nécessitent, notamment la consommation atomique d’un kit à usage unique. Conserver la transmission de fichiers chiffrés sans relais. Vérifier la révocation, l’expiration et leurs limites.

## Interface commune · 17 décembre 2026

Sur Web, Fedora et Android, ouvrir le même Drive depuis les coordonnées S3 de l’utilisateur. Conserver le déchiffrement local, les kits, la récupération et les anciens coffres. Adopter les repères familiers de Google Drive avec une identité GUUU, une recherche visible, la navigation Mon Drive, Favoris et Récents, une commande Nouveau et des actions par fichier. Adapter la densité au tactile et au clavier. Vérifier qu’un fichier chiffré sur ordinateur se retrouve sur mobile après une nouvelle connexion.

S’inspirer de YouTube et YouTube Music pour les lecteurs. Garder le contenu au centre, regrouper navigation et commandes de lecture, adapter le zoom et la consultation aux images et documents. Conserver les protections des aperçus et les fonctions propres à chaque appareil.

Lire en priorité les films de 5 Go par accès aléatoire sans charger le fichier entier. Unifier la file de lecture, les commandes précédent et suivant, le filtre par type et le plein écran. Permettre une sélection multiple de dossiers et fichiers pour lire, télécharger, copier ou déplacer la sélection. Préserver les données existantes en cas de conflit. Faciliter le préremplissage et les nouvelles tentatives de connexion Android. Sur Fedora et Debian, privilégier une fenêtre intégrée.

## Exécution en arrière-plan · 17 décembre 2026

Traiter plusieurs téraoctets par lot en import et en téléchargement. Borner la mémoire, rendre les opérations observables, interruptibles et récupérables sans exposer de secrets ni écraser une destination. Permettre l’usage simultané du Drive et de l’appareil, la lecture audio et vidéo sans interface au premier plan et le contrôle de la diffusion. Documenter séparément les garanties en fenêtre réduite, après fermeture et après redémarrage, par plateforme.

## Extensions demandées le 16 décembre 2026

Ajouter des paramètres avec connexion et sélection S3 à chaud et thèmes clair et sombre. Permettre le cast contrôlé de chaque famille depuis le bureau ou le navigateur local, en privilégiant Android TV, DLNA et Apple TV quand compatibles. Cette demande remplace l’exclusion initiale du cast. Enrichir les vidéos et la musique avec les données techniques locales et six sources gratuites sans clé. Afficher tous les tags reconnus par groupe et permettre leur filtrage sans réorganisation des dossiers ni tri automatique par tag.

Le lecteur doit proposer la langue des pistes audio, sélectionner et désactiver les sous-titres, et maintenir la position de lecture. La version web doit reprendre les fonctions du bureau, en priorité le lecteur et le choix des destinations S3.

Qualification demandée avant production. Contrôler les boutons et parcours de chaque interface, corriger les défauts et construire les livrables Fedora, web et plateformes supplémentaires accessibles avec les outils disponibles.
Après qualification des distributions actuelles, porter le client sous Windows puis Android. Servir la version web sur 0.0.0.0:8888 derrière le relais HTTPS local de guuu.fr.

### Portabilité multicomptes

Ouvrir plusieurs espaces S3 indépendants sur Linux, Windows, Android et web, sans exiger un bureau actif. Prévoir connexion directe et connexion simplifiée facultative par URL, identifiant et mot de passe. Chiffrer avant transfert les clés, les fichiers, l’index et les préférences. Préserver les données historiques pendant la migration, gérer la récupération et les écritures concurrentes. Synchroniser aussi favoris, listes, miniatures, métadonnées et positions de lecture.

## 1. Mission et périmètre

Construire un client qui réunit plusieurs espaces S3 dans une seule interface. Chaque espace a une autorité de publication et un emplacement de stockage. Le propriétaire du bucket fournit des octets et décide des accès physiques. Le propriétaire de l’espace choisit qui peut déchiffrer et publier. Ces deux personnes peuvent être différentes.

**Scénario de référence.** Guillaume héberge un bucket. Thomas y possède un espace privé dont il génère les clés sur son ordinateur. Guillaume héberge aussi un espace Cinéma, lisible par Thomas et Sarah. Thomas dépose un film. Guillaume le valide. Sarah lit directement la vidéo depuis S3, même lorsque Guillaume éteint son ordinateur. Thomas ne peut pas remplacer le catalogue de Guillaume. L’interface de Thomas réunit cet ensemble et son propre bucket sans copier les fichiers.

**Contraintes de départ**

- Aucun service applicatif GUUU permanent. Site statique pour télécharger l’application signée, puis client web facultatif. Le stockage, l’identité du fournisseur et le réseau restent des dépendances.
- Priorité au client de bureau, au partage entre personnes connues et au streaming. Le gestionnaire du bucket configure initialement les droits via la console du fournisseur.
- Un seul appareil publie le catalogue par espace en première version. Plusieurs appareils peuvent lire et plusieurs contributeurs peuvent déposer. Les dépôts attendent la validation du propriétaire lorsqu’il est hors ligne.
- Une frontière de confidentialité correspond à un espace. Un sous-dossier plus privé devient un espace distinct présenté dans l’arborescence. Aucun secret parent ne doit ouvrir un espace privé hébergé pour un tiers.
- Hors première version — édition simultanée d’un document, partage anonyme, paiement, quotas stricts par utilisateur, plugins tiers, transcodage distant, VPN, Cast et Watch Party temps réel.

**Règle de réduction du code.** Commencer par le lot 0. Si un outil maintenu couvre le scénario retenu et ses tests, l’intégrer. Toute nouvelle couche doit répondre à un échec documenté. Ne jamais développer une primitive cryptographique, une signature AWS, un lecteur de codecs ou un moteur de base de données.

## 2. Décider avant de construire

| Option | Essai sur données jetables | Critère de décision |
|---|---|---|
| rclone crypt sur S3, un coffre par groupe | Monter localement, lire une vidéo, comparer deux comptes, restaurer sur poste vierge | Solution économique si le partage d’un secret de groupe et la gestion manuelle suffisent. Ne pas présumer une révocation individuelle ni une intégration web. |
| Peergos existant | Rejouer lecture et partage avec le même média | Référence fonctionnelle et solution de repli si le serveur reste acceptable. Aucun couplage avec ses clés. |
| Rust + S3 + formats standards | Tester une plage chiffrée, une invitation, deux dépôts et une révocation | Choix proposé pour l’accès direct, les identités séparées et l’interface unifiée. Coût principal dans le protocole de publication et de récupération. |

Créer un compte rendu de décision court indiquant versions, licences, environnements, preuves, limites et solution écartée. Si seul un montage local est nécessaire, s’arrêter à la solution intégrée la plus simple. Si le besoin multi-utilisateur reste entier, exécuter les lots suivants.

## 3. Architecture minimale

```mermaid
flowchart TD
    UI["Vue 3 dans Tauri"] --> API["Commandes Rust limitées"]
    API --> CORE["Espaces, droits et versions"]
    CORE --> KEY["Coffre du système"]
    CORE --> DB["Cache local SQLite"]
    CORE --> CR["Formats age et COSE"]
    CR --> IO["Adaptateur S3"]
    IO --> A["Bucket personnel"]
    IO --> B["Bucket hébergé chez un ami"]
    CORE --> MEDIA["Lecture locale par plages"]
    MEDIA --> UI
```

| Besoin | Premier choix | Limite et validation |
|---|---|---|
| Bureau | Tauri 2, Vue 3, TypeScript, Vite | Interface embarquée localement. Rust assure le traitement sensible. Une interface entièrement Rust avec Leptos reste une option si l’équipe la maîtrise. Choisir une seule interface. |
| Réseau natif | aws-sdk-s3, aws-config, Tokio | Réutiliser signature, pagination, reprise réseau et multipart du SDK. Tester endpoint personnalisé, région et adressage par chemin. |
| Chiffrement | crate age, destinataires X25519, format binaire | Le format réalise le chiffrement authentifié du contenu. Valider Seek sur une source distante. Les signatures d’auteur sont séparées. |
| Signatures | coset pour COSE_Sign1, ed25519-dalek pour Ed25519 | coset encode la structure. Vérifier la signature avec la clé de confiance et un algorithme imposé. |
| Empreintes | sha2, SHA-256 | Empreintes de manifestes et plages chiffrées. Ne jamais assimiler ETag à une empreinte de sécurité. |
| Secrets locaux | keyring avec coffre natif vérifié, secrecy, zeroize | Tester verrouillage, redémarrage, absence de trousseau et restauration. Aucun repli en clair. |
| Données locales | rusqlite et migrations simples | Cache reconstructible. Stocker les blobs chiffrés et identifiants opaques. Déchiffrer les noms en mémoire. Éviter les index en clair. |
| Lecture | HTMLVideoElement, pont local avec HTTP Range | Valider chaque WebView. Ajouter des contrôles Vidstack uniquement si utile. |
| Web futur | wasm-bindgen, Worker, IndexedDB, SDK AWS JS v3 | Réutiliser le code portable. Ne pas supposer que le SDK natif, Seek synchrone ou le coffre système fonctionnent en WASM. |
| Qualité | cargo test, fmt, clippy, cargo-deny, cargo-audit, Playwright | Playwright couvre le web. Tester aussi l’application empaquetée dans sa WebView réelle. |

Commencer par un workspace Cargo avec deux crates, `guuu-core` pour règles et formats, `guuu-desktop` pour adaptateurs et Tauri. Organiser en modules internes. Extraire une crate web au premier besoin confirmé. Pas de microservices, bus, ORM distant, CRDT ou serveur d’autorisation en V1.

### Contrat entre interface et cœur

| Commande conceptuelle | Données acceptées | Retour |
|---|---|---|
| list_spaces | session locale | identifiants locaux, rôle et état de synchronisation |
| list_folder | espace, dossier, curseur | entrées autorisées paginées |
| import_file | espace, référence issue du sélecteur natif | opération et progression |
| propose / approve | espace, identifiant opaque de proposition | état, conflit ou nouvelle révision |
| open_media | espace, fichier, version | référence de lecture locale éphémère |
| invite / revoke | espace, identité vérifiée, rôle | état séparé des droits S3 et cryptographiques |
| sync / lock | espace ou session | résultat, cache invalidé si verrouillage |

Le cœur déduit l’appelant de la fenêtre enregistrée et de la session. Il ne fait confiance ni au rôle annoncé par JavaScript ni à un chemin, une URL ou une commande shell arbitraire. Il renvoie uniquement les données nécessaires. Le lecteur reçoit forcément des octets en clair. Aucun identifiant S3, clé privée ou catalogue contenant des secrets ne traverse le pont graphique natif.

## 4. Sécurité et limites à afficher

| Situation | Garantie recherchée | Limite |
|---|---|---|
| Hébergeur curieux | Chiffrement local des noms, médias, miniatures, événements et catalogues | Volumes, horaires, adresses réseau et motifs d’accès restent observables. |
| Hébergeur malveillant | Refus d’une signature étrangère, d’un bloc substitué et d’une régression déjà connue | L’hébergeur peut supprimer, masquer, rejouer ou présenter des vues divergentes. Un appareil neuf a besoin d’un point de confiance externe. |
| Ami lecteur | Accès au seul espace choisi | Un lecteur peut conserver, copier ou retransmettre les données déchiffrées. |
| Contributeur | Dépôt sous son préfixe et validation des publications | Un dépôt peut être volumineux ou dangereux. Fixer limites, alertes de coût et validation explicite. |
| Appareil perdu | Retrait des droits réseau et renouvellement pour l’avenir | Les secrets déjà extraits et copies locales restent utilisables. |
| Interface web compromise | Réduire les dépendances et isoler les origines | Un site malveillant chargé au déverrouillage peut lire les données. Préférer le client signé pour les secrets sensibles. |

Un bucket par propriétaire est suffisant. Un bucket par domaine sensible peut simplifier l’isolation. Ne promettre ni anonymat, ni disponibilité garantie, ni révocation rétroactive, ni restriction technique « regarder sans copier ».

## 5. Identité, clés et droits

### 5.1 Hiérarchie proposée

1. Chaque appareil génère localement une identité age et une clé de signature différente. Aucun secret commun à tous les utilisateurs. Génération via les bibliothèques et l’aléa du système.
2. Chaque espace possède une autorité de signature épinglée lors de l’invitation. Les identités de lecture figurent parmi les destinataires du catalogue chiffré avec age. Le catalogue joue le rôle d’enveloppe collective. Aucun besoin d’une clé maîtresse du bucket.
3. Chaque version de fichier reçoit une identité age indépendante créée pour cette version. Chiffrer le flux vers sa partie publique. Placer l’identité privée de déchiffrement uniquement dans le catalogue chiffré de l’espace ou une fiche chiffrée référencée. L’identité de fichier est distincte de la clé interne générée par age.
4. Signer le contenu logique du catalogue avec COSE_Sign1 puis chiffrer le résultat pour les lecteurs autorisés et la récupération du propriétaire. La signature lie espace, génération, objets, tailles, empreintes et destinataires attendus. La liste nominative des membres peut rester dans un registre privé du propriétaire.
5. Pour partager un fichier isolé, créer un espace distinct avec sa propre enveloppe et ses droits S3. En V1, réimporter le fichier lorsque le partage des objets entre préfixes rendrait les politiques ambiguës.

Ce montage est une proposition applicative à faire examiner. age ne fournit pas la politique de groupe, la preuve de publication ni la fraîcheur. Une signature de catalogue ne suffit pas à authentifier des plages si un tiers peut remplacer les objets. Appliquer le contrôle des empreintes de la section 8.

### 5.2 Droits physiques et droits logiques

| Rôle | Lecture S3 | Écriture S3 | Signature reconnue |
|---|---|---|---|
| Lecteur | catalogue courant, révisions et objets de son espace | aucune | aucune publication |
| Déposant seul | ses propres dépôts si nécessaire | créations dans sa boîte uniquement | propositions personnelles |
| Contributeur | lecteur et ses propres dépôts | créations dans sa boîte uniquement | propositions personnelles |
| Propriétaire de l’espace | espace et boîtes autorisées | publication des objets, catalogue et pointeur | décisions d’accès et publications |
| Gestionnaire du bucket | potentiellement tout le stockage | administration physique | aucun droit logique implicite |

Le gestionnaire doit pouvoir provisionner un espace sans obtenir son secret. Configurer une identité par utilisateur ou appareil. Préférer des sessions temporaires fournies par le prestataire. Pour un petit groupe sans service d’identité, une clé d’accès dédiée, restreinte et renouvelable manuellement peut être conservée dans le coffre natif. Aucun secret administrateur dans GUUU. Ne jamais livrer une clé durable dans le bundle web.

Sur AWS, limiter `s3:ListBucket` au préfixe nécessaire, et `s3:GetObject`, `s3:PutObject` aux ressources exactes. Accorder séparément les droits multipart utiles. Refuser aux membres suppression, lecture des versions historiques, modification des politiques et ACL. Interdire les écritures non conditionnelles sur les zones immuables si le fournisseur le permet. Tester avec le véritable rôle, y compris les tentatives hors préfixe et les copies côté fournisseur. Si ces garanties manquent, isoler les dépôts ailleurs ou désactiver la contribution.

Les URL présignées sont des droits transmissibles de courte durée. Éviter leur présence dans les historiques et journaux. Une URL expirée peut bloquer la prochaine requête vidéo. Prévoir son renouvellement ou annoncer l’interruption. Le renouvellement autonome exige une identité autorisée ou un service de délégation.

## 6. Agencement des objets et publication

Tous les noms variables sont opaques et générés localement. Aucun nom de film, identifiant civil, secret, type de média précis ou chemin local dans les clés S3, tags et métadonnées.

```text
v1/{space_id}/head
v1/{space_id}/history/{head_sha256}
v1/{space_id}/catalogs/{revision_id}.age
v1/{space_id}/objects/{object_id}.age
v1/{space_id}/proofs/{proof_id}.age
v1/{space_id}/inbox/{device_id}/{proposal_id}/{part_id}
```

| Enregistrement | Champs logiques minimaux |
|---|---|
| head signé | version du protocole, espace, séquence, époque des droits, identifiant et SHA-256 du catalogue chiffré, empreinte du head précédent, identifiant du signataire |
| Catalogue signé puis chiffré | espace, révision, séquence, époque, racine, entrées, références aux preuves, secrets de lecture des versions autorisées |
| Entrée de fichier | identifiant stable, parent, nom, version, objet, tailles claire et chiffrée, type contrôlé, référence de preuve, identité privée de fichier protégée |
| Preuve | identifiant de version, longueur exacte, taille de plage chiffrée et tableau ordonné de SHA-256 des plages. Lier la preuve au catalogue par son empreinte. |
| Proposition signée puis chiffrée pour le propriétaire | espace, auteur, identifiant unique, époque, révision de base, opération, références et empreintes des objets du dépôt, enveloppe nécessaire à l’import |

Encoder en CBOR versionné. Signer les octets exacts et vérifier avant interprétation métier. Imposer type de message, version, algorithme et espace attendus. Rejeter doublons de champs, tailles excessives, cycles de dossiers, références hors espace et versions inconnues. Limiter aussi les tailles après déchiffrement. Le head public minimal révèle le rythme des mises à jour. Pour plus de confidentialité, étudier son enveloppement après validation du modèle.

**Publication atomique au niveau logique**

1. Lire le head et son ETag. Vérifier signature, séquence, contexte et continuité depuis le dernier état fiable.
2. Créer de nouveaux objets immuables avec des identifiants uniques. Utiliser `If-None-Match: *` lorsque pris en charge, y compris à la finalisation multipart.
3. Écrire la preuve puis le catalogue chiffré immuable. Contrôler leur disponibilité avant publication.
4. Créer le premier head avec `If-None-Match: *`. Pour le remplacer, utiliser `If-Match` avec l’ETag lu. Le head est le seul pointeur mutable.
5. Sur 412, relire et revalider. Rejouer uniquement les opérations indépendantes. Sur 409, examiner l’état de l’objet et du multipart avant nouvelle tentative. Si la réponse finale est perdue, rechercher la révision déjà publiée.
6. Conserver localement le head signé et la séquence maximale par espace. Pour vérifier la chaîne après plusieurs publications, conserver aussi chaque head signé sous un nom immuable dérivé de son empreinte avant de basculer le pointeur.
7. Si la signature, la preuve ou la continuité manque, conserver le dernier état sain et signaler le problème. Ne pas publier de réparation automatique.

S3 ne fournit pas ici de transaction globale. Les objets non référencés peuvent subsister après un échec. Aucun nettoyage automatique avant inventaire des références, délai de grâce, vérification des versions conservées et test de restauration.

## 7. Workflows de bout en bout

### A. Créer un espace privé sur le bucket d’un ami

1. Guillaume crée un préfixe vide et réserve l’accès courant à l’identité S3 de Thomas. Il définit une alerte de budget. Une alerte ne bloque pas la consommation.
2. Thomas configure endpoint HTTPS, région, bucket, préfixe et profil local. L’interface montre la destination réelle avant l’envoi. Ne jamais suivre une redirection vers une origine non approuvée avec des identifiants.
3. Thomas génère ses clés, sauvegarde son kit de récupération et écrit la première révision. Guillaume ne reçoit ni la clé de signature ni celle de récupération.
4. Thomas vérifie la restauration sur un profil vierge. Guillaume vérifie qu’une copie des objets ne révèle ni le nom ni le contenu.
5. Les deux conviennent du délai de conservation et de la procédure de départ. Thomas garde une réplique dans un autre domaine administratif.

### B. Inviter Sarah dans Cinéma

1. Sarah communique ses clés publiques. Vérifier leurs empreintes par un canal indépendant, par exemple un QR code en personne. En cas de changement inattendu de clé, afficher une erreur et suspendre l’invitation.
2. Guillaume choisit « lecteur », montre la liste des fichiers qui seront accessibles et demande au gestionnaire du bucket les droits physiques correspondants si ce n’est pas lui.
3. Publier un nouveau catalogue pour les destinataires actuels et Sarah. Tous les fichiers présents dans ce catalogue deviennent lisibles. Pour les seuls ajouts futurs, créer un espace distinct.
4. Transmettre une invitation signée contenant endpoint, espace, empreinte du propriétaire, révision de référence et rôle. Provisionner séparément les identifiants S3. Ne placer aucun secret dans le lien.
5. Sarah valide l’origine, la clé épinglée et le head. Afficher « actif » seulement lorsque la lecture et le déchiffrement réussissent. Distinguer « accès S3 manquant », « clé absente » et « état non vérifiable ».

### C. Déposer puis accepter un fichier

1. Thomas chiffre une nouvelle version, place le contenu dans sa boîte et publie la proposition en dernier. Sa signature prouve l’origine du dépôt. Le rôle est vérifié par Guillaume dans son propre registre.
2. Le client de Guillaume relève les propositions avec pagination, au démarrage puis à intervalle configurable. Dédupliquer par espace, auteur et identifiant. Ne jamais exécuter un contenu reçu.
3. Contrôler époque, identité, taille, chemin logique, empreintes et destination. Afficher une proposition avec coût estimé. Une décision de refus ne modifie pas le catalogue.
4. Après acceptation, importer sous un identifiant contrôlé par le propriétaire. Pour le prototype, relire et rechiffrer en flux avec une nouvelle identité de fichier. Cela coûte un transfert supplémentaire mais élimine la dépendance au dépôt modifiable. Étudier une copie serveur liée à une version vérifiée seulement si les preuves restent fiables.
5. Publier le nouveau head, conserver l’identifiant traité dans l’état signé et informer Thomas à la synchronisation suivante. Un dépôt accepté deux fois ne crée qu’une entrée.

### D. Révoquer un ami ou un appareil

1. Suspendre les publications, retirer l’identité des admissions et solliciter le retrait S3. Distinguer « demandé » et « confirmé » tant que des sessions ou liens restent valables.
2. Augmenter l’époque, vérifier qu’aucune clé de secours partagée avec l’ancien membre ne subsiste et republier le catalogue aux seuls appareils conservés. Refuser les propositions de l’ancienne époque. Les membres conservés peuvent les soumettre de nouveau.
3. Créer une identité de fichier neuve pour chaque future version. Ne jamais réutiliser celle d’un ancien contenu pour une mise à jour.
4. Afficher la portée exacte. Le membre peut avoir déjà extrait toutes les clés du catalogue qu’il détenait. Pour renouveler la protection des objets encore hébergés, réimporter les contenus concernés et contrôler les anciennes versions et sauvegardes. Les copies déjà obtenues restent lisibles.
5. Si la clé de signature du propriétaire est compromise, arrêter les publications, vérifier une nouvelle autorité hors bande et reconstruire depuis un état indépendant fiable. Une simple hausse d’époque ne résout pas cette compromission.

### E. Hors connexion, conflits et restauration

- Mettre en file les intentions locales avec identifiant, révision de base et empreinte de la source. À la reconnexion, vérifier d’abord les droits et la chaîne. Une écriture refusée reste exportable localement par son auteur.
- Deux ajouts indépendants peuvent être réappliqués. Deux mises à jour du même fichier créent un conflit visible. Préserver les deux versions. Suppression contre modification demande une décision explicite.
- Le passage d’un appareil éditeur à un autre exige une transmission vérifiée du dernier head et le retrait de l’ancien éditeur. Une divergence de signatures valides au même rang déclenche une alerte.
- Prévoir un kit hors ligne contenant identités de récupération, sauvegarde chiffrée des secrets indispensables, clés publiques de confiance, dernières empreintes connues et mode d’emploi. Utiliser un outil éprouvé de chiffrement par phrase secrète, par exemple le mode dédié d’age. Stocker le secret séparément.
- Conserver une copie indépendante chiffrée de tous les objets référencés, preuves et historiques nécessaires. Activer le versionnement si disponible. Tester une restauration complète dans un autre bucket. Un ETag change potentiellement à la migration. Ne jamais l’inclure comme identité cryptographique permanente.

## 8. Streaming et gros transferts

**Bibliothèque multimédia.** Priorité aux films de 5 Go sans chargement intégral, avec accès par plages et positionnement. Permettre de sélectionner fichiers et dossiers pour télécharger le lot ou lire une file mixte filtrable, avec précédent, suivant et plein écran pour tous les aperçus. Fiabiliser la connexion Android et conserver les saisies lors des corrections sans persister les secrets. Proposer le Drive dans la fenêtre Linux quand l’intégration peut rester isolée du profil local.

**Usage en arrière-plan.** Pouvoir travailler dans une autre application pendant un envoi ou un téléchargement de plusieurs téraoctets, écouter un média et commander une diffusion sans conserver le lecteur à l’écran. Rendre visibles la progression, les interruptions et les limites de chaque plateforme. Préserver la reprise après coupure sans stocker les identifiants en clair ni écraser un fichier existant. Pour le Drive portable, conserver le format par objets chiffrés indépendants. Les propositions multipart ci-dessous concernent les flux monolithiques.

**Démonstrateur prioritaire.** Utiliser un MP4 avec index en tête et codecs décodables sur la machine. Ajouter un fichier dont l’index est en fin, un autre non supporté et un média de 50 Go. Documenter codec, débit de pointe, matériel, latence, WebView et réseau. Un succès sur MP4 ne valide pas MKV, pistes multiples, HDR ou HEVC.

### Chemin de lecture natif

1. Tester d’abord une lecture locale aléatoire sur fichier age avec `Read + Seek`. Comparer chaque plage déchiffrée à l’original. L’API asynchrone n’implique pas automatiquement un Seek distant.
2. Créer une source chiffrée paginée. Proposition initiale de 1 Mio par page avec un cache borné de 32 Mio par lecture. Une plage non alignée couvre toutes les pages entières nécessaires, dernière page incluse. Charger les preuves depuis le catalogue de confiance.
3. Envoyer un GET Range par plage contiguë, lié à la version d’objet si disponible ou à une précondition. Vérifier statut 206, Content-Range, quantité d’octets, longueur totale et SHA-256 de chaque page chiffrée avant utilisation. Interrompre si un serveur renvoie le fichier entier à une requête partielle volumineuse.
4. Fournir les pages vérifiées à StreamReader. Utiliser un thread de travail borné pour le lecteur synchrone et un canal vers les tâches réseau. Ne pas bloquer la boucle UI ni imbriquer les runtimes Tokio. Laisser age traiter les limites de ses blocs internes.
5. Exposer au lecteur une ressource locale dont les offsets et tailles sont ceux du clair. Tester d’abord un protocole Tauri compatible avec Range sur les plateformes visées. En repli, HTTP sur boucle locale uniquement, port éphémère, secret de session imprévisible, contrôle Host et origine quand disponible, aucune route de fichiers arbitraires. Interdire le cache persistant, les journaux d’URL et révoquer à la fermeture.
6. Gérer HEAD, GET, plages ouvertes, suffixes, 206 et 416 pour plage impossible. Définir explicitement la réaction aux requêtes multi-plages. Annuler les requêtes obsolètes à chaque saut. Refuser de livrer une page invalide au décodeur.
7. Mesurer premier affichage, délai de saut, volume réseau, pic mémoire, coût des requêtes et débit soutenu. Séparer le budget du moteur de celui du décodeur GPU.

**Exemple de taille.** Pour 50 Gio, 51 200 pages de 1 Mio donnent environ 1,56 Mio d’empreintes SHA-256 brutes. Éviter de charger celles de toute la vidéothèque à chaque ouverture. Regrouper les GET contigus pour réduire les coûts, puis mesurer l’impact sur les sauts.

### Import multipart

- Lire par flux, chiffrer une seule fois par version publiée et calculer les empreintes des pages chiffrées. Distinguer bloc age, page de vérification, partie multipart et segment vidéo.
- Commencer avec des parties de 16 Mio et deux envois concurrents, puis dimensionner selon le plafond de parties et la taille maximale du fournisseur. Conserver upload ID, numéros, ETag et données de reprise dans l’état local protégé.
- Pendant la session, réessayer les mêmes octets chiffrés. Après fermeture, reprendre uniquement si le flux chiffré exact reste disponible, par exemple dans un spool local chiffré complet avec quota. Sinon abandonner le multipart et recommencer avec une nouvelle identité et un nouvel objet. Ne jamais assembler des fragments issus de deux chiffrages indépendants.
- Prévoir annulation, nettoyage des multiparts incomplets et contrôle de la source modifiée pendant l’import. Aucun head tant que taille, publication et preuves ne sont pas cohérentes.

## 9. Client web, extensions et fonctions entre amis

**V1.** Une page statique fournit les paquets signés, empreintes, instructions et éventuellement un lien profond vers une invitation sans secret. Aucun JavaScript distant dans la fenêtre privilégiée Tauri. Les mises à jour doivent être signées et vérifiées. Séparer la clé de publication logicielle des clés utilisateur.

**V2 web.** Valider la compilation WASM avec un petit vecteur produit par le client natif. Utiliser un Worker pour le calcul, un SDK web pour SigV4 et une identité temporaire. Configurer CORS sur les origines exactes, méthodes et en-têtes réellement utilisés. Exposer ETag et Content-Range si nécessaires. CORS ne constitue pas un contrôle d’identité. Sans renouvellement fiable, maintenir le site en mode téléchargement.

Comparer un Service Worker fournissant les plages à HTMLVideoElement à MediaSource pour les conteneurs compatibles. Mesurer la mémoire sous Android, la suspension en arrière-plan et le redémarrage du Worker. Aucune promesse de compatibilité tant que ces tests n’ont pas réussi.

**Modules communautaires.** Commencer avec des fonctions internes. Une extension future reçoit une capacité locale temporaire attachée à un module, une action, un espace, une ressource et une session. Contrôler chaque appel dans le cœur. Fenêtre isolée sans accès système, réseau ou IPC transversal par défaut. Ne pas charger une bibliothèque native tierce dans le processus qui détient les clés. Une extension qui lit le clair requiert la confiance de l’utilisateur.

**Exemple social.** Séparer droits sur le film et commandes de session. Un lecteur peut déchiffrer le film. Un modérateur peut en plus signer pause et reprise. Les clients vérifient session, auteur, rôle, époque et compteur. Un participant peut toujours piloter sa propre lecture. Pour une playlist partagée, réutiliser les propositions. Pour le temps réel, mesurer la latence puis étudier un canal distinct et ses dépendances de signalisation. Éviter le polling S3 intensif.

## 10. Plan d’exécution des agents

Chaque lot livre un changement réversible, des tests reproductibles et une décision de poursuite. Les agents travaillent sur des données synthétiques, des comptes de test et des préfixes réservés. Ne toucher à aucun bucket contenant des données personnelles pour les essais.

| Lot | Mission | Condition de passage |
|---|---|---|
| 0 · Faisabilité | Comparer les solutions existantes, licences et limites. Créer un corpus reproductible. | Note de choix et coût de maintenance. |
| 1 · Lecture | CLI Rust locale puis S3 avec age, empreintes et Seek. | Plages identiques au clair, altération détectée, mémoire bornée. |
| 2 · Identité | Coffre natif, signature, invitation, restauration sur profil vierge. | Aucun secret dans logs ou fichiers temporaires en clair. Restauration prouvée. |
| 3 · Stockage | Objets immuables, catalogue, head conditionnel, historique et reprise. | Deux publications concurrentes ne perdent aucun état sans alerte. |
| 4 · Partage | Deux utilisateurs, trois appareils, espace privé hébergé et espace commun. | Tests de refus, dépôt, publication, révocation et rejeu réussis. |
| 5 · Bureau | Vue et Tauri, dossiers, import, lecture vidéo, cache et verrouillage. | Démonstration sur OS cible avec mesures de lecture. |
| 6 · Fiabilité | Sauvegarde, restauration indépendante, second fournisseur et audit. | Rapport de compatibilité et limites publiées. |
| 7 · Web et extensions | Uniquement après validation des fondations. | Parité des vecteurs, isolation et renouvellement démontrés. |

### Matrice de tests obligatoires

| ID | Manipulation | Résultat attendu |
|---|---|---|
| T01 | Guillaume copie l’espace privé de Thomas sans ses secrets | Noms et contenus illisibles. |
| T02 | Lecteur tente PUT, DELETE et accès hors préfixe avec le SDK brut | Refus du stockage sur toutes les opérations interdites. |
| T03 | Déposant tente de remplacer un dépôt ou de publier le head | Refus. Une proposition hors rôle est aussi rejetée par le client. |
| T04 | Deux appareils partent du même ETag | Un seul basculement réussit. L’autre détecte le conflit. |
| T05 | Couper la connexion avant et après publication du head | Ancien ou nouvel état complet, aucune publication doublée. |
| T06 | Modifier un octet du média, tronquer la fin, permuter deux pages | Erreur d’intégrité avant restitution des octets concernés. |
| T07 | Présenter un ancien head signé puis un head d’un autre espace | Refus sur appareil disposant du dernier état de confiance. |
| T08 | Révoquer Thomas, lui fournir une copie du futur objet et du nouveau catalogue | Déchiffrement impossible avec ses anciennes clés. Vérifier séparément le retrait S3. |
| T09 | Rejouer une proposition, changer son auteur ou conserver une ancienne époque | Aucune seconde application, refus des opérations invalides. |
| T10 | Sélectionner 100 plages déterministes, début, fin et frontières | Correspondance exacte avec la source et volume réseau mesuré. |
| T11 | Film de 50 Go, lecture puis 20 sauts, arrêt et verrouillage | Aucun téléchargement complet préalable. Flux fermé et mémoire bornée. |
| T12 | Restauration hors du bucket initial, poste vierge et kit hors ligne | Ouverture et empreintes des fichiers identiques. |
| T13 | Identifiant expiré, quota, 403, 429, 5xx, perte DNS | Erreur exploitable, reprise bornée avec temporisation et aléa. Aucun effacement local. |
| T14 | Espace privé et espace commun avec noms identiques | Aucune collision, fuite de cache ou confusion d’identité. |
| T15 | Vérifier cache SQLite, WAL, fichiers temporaires, rapports et logs | Absence de clés, noms sensibles, liens signés et fragments en clair non consentis. |

Objectifs initiaux à confirmer sur une machine documentée, réseau stable de 200 Mbit/s, latence inférieure à 50 ms et média compatible de 40 Mbit/s. Viser premier affichage en moins de 5 s, délai de saut p95 sous 3 s sur 20 sauts et mémoire supplémentaire du moteur sous 256 Mio pour un flux. Présenter mesures à froid et à chaud. Ce sont des budgets de conception.

### Compatibilité et coût

Pour chaque fournisseur, enregistrer version, région, date, identité, preuve et statut de chaque test. Couvrir Range, 206, 416, préconditions PUT et multipart, pagination, droits par préfixe, révocation, versionnement, CORS, expiration et frais. Un émulateur local accélère la CI. Il ne valide pas à lui seul un fournisseur réel.

Calcul mensuel à documenter — stockage moyen avec versions et dépôts, trafic sortant par spectateur, GET, HEAD, PUT, LIST, réplication et récupération. À 40 Mbit/s pendant deux heures, un spectateur consomme environ 36 Go décimaux hors surcoûts. Cinq lectures indépendantes représentent environ 180 Go. Vérifier le tarif du fournisseur au moment du choix.

### Critères de livraison

- Épingler la toolchain stable validée et les dépendances, conserver Cargo.lock et le verrou du frontend. Exécuter build, tests et analyse des dépendances en CI. Vérifier les licences de redistribution.
- Tester les parseurs sur des entrées invalides et volumineuses. Définir limites de mémoire, files, récursion et concurrence. Journaliser des codes d’erreur et identifiants éphémères.
- Conserver des vecteurs interopérables sans secrets réels pour signature, lecture aléatoire, changement d’époque et rotation. Vérifier le déchiffrement d’un fichier témoin age avec un second outil compatible.
- Documenter migration et retour arrière avant tout changement de format. Refuser l’écriture sur une version inconnue. Préserver les données existantes.
- Avant données irremplaçables, faire examiner la composition cryptographique, les politiques et la récupération par une personne indépendante. Ne jamais qualifier la solution d’auditée sur la seule foi des tests.
- Rendre pour chaque lot les fichiers modifiés, commandes exactes, versions, résultats, tests non exécutés, coûts observés, risques résiduels et prochaine décision. En cas d’échec, désactiver la fonction concernée et poursuivre les tâches indépendantes. Ne jamais affaiblir une vérification pour faire passer un test.

## 11. Références techniques

Les références documentent les composants. Leur combinaison dans GUUU reste à éprouver.

- [rclone crypt](https://rclone.org/crypt/) et [backend S3](https://rclone.org/s3/) pour le prototype de référence.
- [Chiffrement par enveloppe](https://docs.aws.amazon.com/kms/latest/developerguide/kms-cryptography.html) pour le concept. Aucune dépendance KMS requise.
- [API Rust age](https://docs.rs/age/latest/age/), [StreamReader et Seek](https://docs.rs/age/latest/age/stream/struct.StreamReader.html) et [format age](https://age-encryption.org/v1).
- [COSE, RFC 9052](https://www.rfc-editor.org/rfc/rfc9052.html), [coset](https://docs.rs/coset/latest/coset/) et [ed25519-dalek](https://docs.rs/ed25519-dalek/latest/ed25519_dalek/).
- [SDK Rust S3](https://docs.rs/aws-sdk-s3/latest/aws_sdk_s3/), [GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html), [écritures conditionnelles](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) et [politiques imposant les préconditions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html).
- [Arrêt du multipart](https://docs.aws.amazon.com/AmazonS3/latest/userguide/abort-mpu.html), [versionnement](https://docs.aws.amazon.com/AmazonS3/latest/userguide/versioning-workflows.html), [URL présignées](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) et [CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/cors.html).
- [Identifiants temporaires R2](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/) et [identités Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/getting-credentials.html) pour les variantes gérées.
- [Capacités Tauri](https://v2.tauri.app/reference/acl/capability/), [mise à jour Tauri](https://v2.tauri.app/plugin/updater/), [HTTP Range](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests) et [MediaSource](https://developer.mozilla.org/en-US/docs/Web/API/MediaSource).

## 12. Consigne de démarrage à transmettre à l’agent

> Commence par les lots 0 et 1. Lis les contraintes du dépôt et inventorie les composants réutilisables. Livre d’abord une preuve de lecture aléatoire avec un fichier généré localement, puis un espace S3 de test explicitement configuré. Si le fournisseur est absent, termine les tests locaux et marque les essais distants non exécutés. Compare simplicité, charge mémoire, octets transférés, latence et récupération. Ne commence pas les extensions avant d’avoir établi le chemin de lecture et les garanties de partage. Maintiens un journal des décisions et des tests afin qu’un autre agent puisse reprendre sans dépendre de l’historique de conversation.

## Media Center

L’onglet Médias V4 présente d’abord les œuvres du profil actif. Le sommaire rejoint une famille et les filtres réduisent le catalogue. Une œuvre apparaît une seule fois par page, toutes catégories confondues. Maximiser les rangées avec aperçu et conserver toutes les appartenances sur les pages de groupe. Images, Musique et Vidéos ouvrent trois vues spécialisées du Media Center. Conserver le menu latéral du Drive, afficher la distribution et proposer des rangées horizontales pour les saisons et épisodes. Le dossier parent relie ses contenus sans effacer les identifications distinctes. La navigation doit préserver la recherche, la position et le focus, sans déclencher de lecture des originaux. Les outils de gestion restent accessibles en retrait. Fichiers conserve son fonctionnement propre.

L’analyse des noms et des dossiers doit préserver les arcs, les numéros absolus et les titres locaux sans déduire une saison officielle. Les fiches et illustrations en ligne exigent un consentement distinct. La reprise des anciens résultats doit rester réversible et protéger les choix humains.

La connexion automatique exige un profil validé et un accord explicite. Le verrouillage suspend les ouvertures silencieuses jusqu’à réactivation. La diffusion TV doit examiner les pistes des conteneurs courants par plages bornées, préserver le canal chiffré et laisser la lecture locale disponible en cas d’incompatibilité. La [recette V2](MEDIA_V2.md) distingue les résultats établis des limites de qualification.

La [spécification V1](MEDIA_CENTER.md) complète les exigences du Drive pour la médiathèque virtuelle.

Les [recommandations sur les fournisseurs et les quotas](MEDIA_API.md) précisent la confidentialité, le réemploi des réponses et les limites des recherches facultatives.

## Partage autonome facultatif

Publier explicitement une sélection en lecture seule sur une destination privée distincte. Le même lien doit fonctionner à J+30 propriétaire hors ligne, sans identifiant S3 chez le proche. Exiger zéro mutation source, une activation atomique vérifiée, une révocation définitive et la restauration du kit sur un profil vierge du même compte. Garder le mode direct par défaut et les anciens liens. Aucun déploiement ni migration automatique. Voir le [guide](PARTAGE_AUTONOME.md) et la [recette](PARTAGE_RECETTE.md).

## Extension facultative de cloud collaboratif

Après la première version, permettre au propriétaire de conserver des révisions de TXT et Markdown et de les retrouver sur ses appareils sans serveur applicatif. Ne jamais remplacer le fichier source. Préserver les deux contributions après conflit et restaurer sur un profil vierge. Désactiver les écritures sur les cibles dont les préconditions ne sont pas qualifiées.

L’extension d’équipe peut utiliser un service auto-hébergé distinct. Son indisponibilité doit laisser fonctionner le coffre personnel. Séparer strictement invitations nominatives, copies de lecture et accès au stockage. Contrôler les droits par appareil et opération, y compris après reconnexion. Le stockage et le relais ne reçoivent aucun contenu en clair. Ne pas modifier le journal historique pour y inscrire les opérations d’édition.

Qualifier ensuite documents riches et annotations PDF, tâches, projets et agenda, puis la restauration et le fonctionnement en charge. Conditionner DOCX à la licence, à la confidentialité et à la fidélité sur corpus. Toute activation exige des preuves sur la cible concernée. Aucun déploiement, changement de droits ou transfert automatique des données existantes.
