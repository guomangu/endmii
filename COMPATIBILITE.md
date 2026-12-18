# Compatibilité et reprise du client portable

Ce guide concerne le Web et les applications qui embarquent le moteur [portable](portable/README.md). Le coffre Tauri historique a un format distinct. Garder son client de confiance et exporter les fichiers vers une zone protégée avant réimport et comparaison. La RC17 est une référence de qualification, sans garantie pour toute version antérieure. Consulter les [résultats effectivement obtenus](QUALIFICATION.md).

**Avant tout essai**, conserver une sauvegarde indépendante vérifiée, une copie de la version qui l’a créée et les moyens de déverrouillage séparés. Utiliser des données synthétiques pour provoquer des pannes. Ne jamais tester sur la seule copie. Ne transmettre ni clés ni liens complets dans les rapports.

## Matrice de lecture et d’écriture

L’écriture désigne le parcours du client actuel avec les droits nécessaires. Pour un lecteur ancien ou de version inconnue, appliquer la règle de blocage ci-dessous dès qu’une opération est incomprise.

| Objet | Lecture | Écriture | Migration et réouverture | Limite d’un ancien client |
|---|---|---|---|---|
| Coffre v1 nommé | Origine et nom d’origine ou référence exacte, enveloppe et mot de passe | Création nommée, journal et blocs chiffrés | Copier sous le même préfixe. Après changement d’origine ouvrir avec la référence conservée | Recalculer le préfixe avec la nouvelle origine peut viser un autre compte |
| Coffre v2 | Référence aléatoire et descripteur canonique `vault.json` | Création sans nom sur espace vierge, enveloppe liée au descripteur | Préserver le préfixe et les octets. Vérifier la référence avant réparation explicite du descripteur absent | Un lecteur v1 seul ne sait pas le retrouver. Aucune conversion par renommage |
| Journal, déplacements et corbeille | Rejeu des événements, y compris les extensions | Ajouts chiffrés, restauration des suppressions observées | La copie intégrale garde la corbeille. Restaurer les éléments souhaités avant une sauvegarde de la vue active | Les extensions ignorées peuvent faire réapparaître des fichiers ou leurs anciennes positions |
| Profil propriétaire local | Déverrouillage sur l’appareil avec le trousseau ou stockage d’origine et le secret requis | Enveloppe locale sur consentement, renouvellement après vérification | Conserver le profil initial. Rouvrir par accès S3 et référence sur le nouvel appareil puis recréer le profil | Catalogue et trousseau non interchangeables. Ne pas écraser un catalogue inconnu |
| Anciens exports et profil Windows | Une liste d’adresses ne rend pas les secrets. Import manuel du format `GUUU-windows-profile-v1` avec déverrouillage | Export Windows d’une enveloppe, conservation DPAPI si disponible | Réexporter après rotation et tester séparément. Garder l’original protégé jusqu’au contrôle | Un ancien export peut conserver une clé périmée. Le retrait local laisse les fichiers téléchargés |
| Index chiffré | Ignoré sur stockage réel, relecture du journal | Publication bloquée hors simulation admissible | Repartir du journal source. Contrôler aussi les droits des copies préexistantes | Certaines versions peuvent encore publier ou consulter une copie globale |
| Partage direct temporaire | Manifeste S3 et blocs autorisés de la sélection figée | Création limitée dans le temps, retrait du manifeste si autorisé | Après changement de stockage, retirer puis recréer et essayer comme invité | Conserver le chemin Web compatible. Un manifeste ou une signature déjà obtenus peuvent survivre au retrait |
| Lien avec relais, liens historiques | Origine et route historiques, relais disponible | Relais choisi explicitement, retrait via son historique | Maintenir le domaine initial et le service. Réémettre si nécessaire et tester le refus de l’ancien lien | Les anciennes routes ne sont pas portables par remplacement du domaine. Une adresse permanente peut avoir été renouvelée ailleurs |
| Fichier d’accès `.guuu` | `GUUU-ACCESS` v1 par le parcours d’ouverture de lien | Fichier porteur d’un accès, sans copie des médias | Garder le lien d’origine ou rouvrir le fichier intact avec l’import actif | Un lecteur d’archive seul ne sait pas ouvrir cet accès |
| Association d’appareils | Offre temporaire directe ou parcours historique avec relais | Échange après confirmation sur les appareils | Terminer avant migration. Après expiration, vérifier les profils présents avant de lancer une nouvelle association | Copier les objets temporaires ne prolonge aucune signature. Ne pas présumer que les anciens clients comprennent le parcours direct |
| Kit d’activation `.guuuaccount` | Phrase de transport et accès dédiés | Préparation historique v1, activation par le bénéficiaire | Vérifier si le compte existe déjà avant de reprendre. Rouvrir ensuite avec le secret personnel | Réservation logique, aucune exclusion d’un autre détenteur des droits |
| Kit propriétaire et référence publique | `GUUU-owner-kit-v1` et empreinte indépendante de `account.key` | Export du kit protégé, restauration conditionnelle si enveloppe absente | Confirmer la référence, rouvrir et contrôler le journal et les fichiers | Une ancienne enveloppe peut réactiver un secret. Le kit seul ne restaure aucun bloc |
| Invitation historique `.guuuinvite` | Phrase et droits S3 dédiés, selon rôle | Nouvelle invitation durable bloquée si la portée ne peut être démontrée | Retirer les autorisations chez le fournisseur et tester depuis une session neuve | Une clé historique de lecture peut couvrir tout le compte, ajouts futurs compris |
| Sauvegarde par blocs v2 | Vérification intégrale du manifeste et des blocs | Export indépendant local ou S3, restauration rechiffrée | Après coupure reprendre avec les mêmes archive, nom et cible réservée, sans autre écriture | Un lecteur limité au format unique ne sait pas assembler ces blocs |
| Archive unique `.guuu` | `GUUUARC1`, phrase de sauvegarde, contrôle intégral | Export de la vue active, restauration sur compte neuf | Après interruption suivant `restore.claim`, isoler la cible partielle et recommencer sur un autre compte neuf | Utiliser un lecteur compatible avec le manifeste. Aucun accès S3 ni profil local inclus |
| Listes de lecture, favoris et positions | Rejeu des associations du compte | Ajout progressif par élément, préférences et positions du propriétaire | Comparer les membres et positions après réouverture. Compléter uniquement les associations manquantes | Une file en mémoire n’est pas une liste enregistrée. Un client ignorant les associations ne doit pas servir à réexporter |
| Reprises et historique local des liens | Portée liée à la connexion, dont l’identifiant de clé S3 | Repères locaux distincts par connexion | Terminer les transferts et retirer les liens avant changement de portée. Vérifier les fichiers déjà publiés avant reprise | Les anciens marqueurs sans stockage identifié ne sont pas repris automatiquement. Ne pas renommer les clés locales |

## Migration avec interruption contrôlée

Dans la même fenêtre, verrouiller toute session ouverte sur l’adresse de destination et le même préfixe, même si les clés S3 diffèrent. L’assistant contrôle les sessions de cette fenêtre pendant la comparaison, avant chaque envoi et à la confirmation. Il ne détecte pas les autres fenêtres, les autres appareils ni deux adresses différentes desservant le même stockage.

Pour chaque ligne, faire un essai séparé sur deux espaces isolés. Interrompre au point indiqué, fermer le client, le rouvrir puis vérifier le résultat attendu. Garder la source et les autres appareils sans écriture pendant tout l’essai. Vérifier la prise en charge des créations conditionnelles sur la cible, la capacité et le coût des relectures.

| Interruption simulée | Reprise et critère de passage |
|---|---|
| Avant ou pendant les inventaires | Refaire les deux inventaires sur les mêmes préfixes. Toute erreur de liste bloque la suite. Aucun coffre de remplacement automatique |
| Pendant la copie ou après un envoi sans accusé | Relancer vers la même cible. Le compteur local est indicatif. Comparer les octets existants avant de compléter les manquants. Un objet différent ou étranger impose l’arrêt et l’examen de la cible |
| Pendant la relecture ou le test d’ouverture | Relancer le contrôle intégral. Ouvrir la copie sans index et comparer identifiants, parents, tailles, contenus, journal, listes et corbeille. Aucune bascule sur contrôle incomplet |
| Après ouverture, avant confirmation | Annuler ou fermer la source. Vérifier que la copie en attente est aussi verrouillée. Recommencer le contrôle et provoquer une divergence sur la cible de test pour vérifier le refus de confirmation |
| Pendant la confirmation ou au redémarrage | Vérifier quel stockage est réellement ouvert, sa référence et son contenu avant toute écriture. Conserver les deux accès. Ne jamais supposer que le changement local a abouti |
| Après une première écriture sur la destination | Suspendre les deux côtés. Sauvegarder les deux états, comparer les différences et réconcilier sur une copie isolée avec un client compatible avant de choisir la source définitive |

Comparer les inventaires et les empreintes des fichiers témoins avant et après deux reprises. Exiger zéro doublon, aucune perte et aucun remplacement de la source. Les lectures successives ne constituent pas une transaction distribuée. Voir [le moteur de migration](portable/migration.js).

## Retour arrière et fonctions indépendantes

Avant toute écriture incompatible, **interdire l’écriture aux anciens clients**. Suspendre les appareils, retirer chez le fournisseur les droits de modification et de suppression des anciennes identités, vérifier le refus sur un objet synthétique. Si des clés sont partagées, les remplacer et isoler la copie de test. L’application ne peut pas bloquer à distance tous les anciens binaires. Sans isolation vérifiée, ne pas les reconnecter.

- **Index** — Laisser la politique de production sans index. Ne jamais activer le transport fictif de qualification sur les données réelles. Les sources restent nécessaires.
- **Android** — Le prototype Media3 réside dans [un laboratoire séparé](android/media3-lab/README.md). Conserver le lecteur de l’application normale. Arrêter le laboratoire indépendamment, sans effacer les données de l’application.
- **Import d’accès** — Dans le HTML de qualification, régler l’unique balise `<meta name="guuu-access-import" content="disabled">`, reconstruire et relancer. Tester sélection et dépôt refusés, lien ou QR encore utilisables et restauration d’archive indépendante. Pour réactiver, remettre `enabled` puis reconstruire. L’absence ou la duplication de la balise bloque l’import.
- **Assistant et création** — Régler séparément `guuu-migration` ou `guuu-create-v2` à `disabled` pour retirer l’assistant ou bloquer les nouvelles créations v2. Conserver un lecteur compatible avec les coffres existants.

Sans écriture sur la copie, revenir au stockage source vérifié. Terminer lectures et transferts avant de remplacer une génération Web complète. Fermer tous les onglets, conserver l’origine et les données locales. Si l’ancien client ne comprend pas l’état publié, reprendre avec le dernier lecteur compatible. Ne pas supprimer un événement, un descripteur ou une réservation pour forcer le retour.

## Rotation, perte d’appareil et contrôle de restauration

1. Sur un compte de test, changer de profil pendant un transfert. Contrôler les tâches déléguées au système séparément. Vérifier que la destination et les reprises restent celles du compte initial. Reprendre uniquement les éléments absents après contrôle du contenu.
2. Pour une rotation prévue, tester les nouveaux accès sur la même référence et vérifier l’empreinte de l’enveloppe avant de retirer les anciens. En cas de perte ou de compromission, révoquer sans délai les clés exposées et les sessions associées chez le fournisseur depuis un appareil sûr. Contrôler les politiques du bucket, les index, les sauvegardes et les autres espaces accessibles.
3. Retirer les liens et invitations concernés. Tester avec l’ancienne identité sur un environnement dédié le refus de liste, de lecture et des écritures auparavant autorisées. Vérifier la nouvelle identité et les accès indépendants. Oublier un profil ou retirer un historique ne révoque aucun droit distant. Les copies téléchargées restent utilisables. Si la clé maîtresse a pu fuiter, restaurer avec de nouvelles clés dans un nouveau coffre et protéger les anciennes sauvegardes.
4. Avant diffusion, exporter un jeu connu avec dossiers, fichiers, listes et positions. Restaurer chaque format dans sa propre cible vierge. Depuis un appareil vierge, sans profil ni cache antérieur, rouvrir avec les seuls moyens de récupération prévus. Comparer chemins, tailles, SHA-256 de chaque fichier déchiffré et associations attendues. Relever versions, nombre de fichiers, écarts et erreurs sans contenu privé. Une session navigateur vierge ne qualifie pas à elle seule un autre appareil physique.

Bancs à rejouer sur la révision candidate depuis la racine, avec les prérequis des [tests navigateur](tests/browser/README.md) et [tests portables](portable/tests/README.md).

```sh
node portable/tests/migration-engine.mjs
node portable/tests/relaunch.mjs
node portable/tests/profile-transfer-browser.mjs
node tests/browser/backups.mjs
```

Ces contrôles locaux ne certifient ni les politiques du fournisseur ni tous les anciens appareils. Consigner séparément chaque interruption et chaque essai réel dans la qualification avant de conclure.
