# Écarts avec GUUU v1.0 au 16 décembre 2026

[Aperçu](README.md) · [Spécification](GUUU_Architecture_Rust_S3_E2EE.md) · [Décisions](DECISION.md) · [Travail ouvert](ROADMAP.md)

Revue du code, des essais et des livrables. Une capacité du moteur Rust ne prouve pas sa disponibilité dans le client portable. « Partiel » inclut les cas où le code existe mais où la preuve demandée manque.

## Fonctions et écarts

| Partie | Disponible | Limites et suites |
|---|---|---|
| Extensions | Connexion directe à plusieurs comptes S3, carnet, thèmes, dossiers, catégories, import automatique, lecteur, reprise, listes et filtres. Site statique sur 8888. | La sélection mixte dépend du sélecteur système. Pistes, sous-titres, codecs et cast varient selon le lecteur. Les six sources et l’analyse FFprobe du bureau ne sont pas toutes disponibles hors du bureau. DLNA essayé sur récepteur logiciel. Android TV et Apple TV physiques à qualifier. |
| 1–2 | Espace privé sans service central obligatoire. Le kit chiffré est remis directement au titulaire. Voir les alternatives dans DECISION. | Les clients historiques et portables ont deux formats. Migration par copie, sans transfert des invitations. Pas de preuve de parité complète avec les outils comparés. |
| 3–4 | Cœur Rust, trousseau, SQLite, Tauri, lecteur par plages. Client autonome avec Argon2id, WebCrypto et requêtes S3 signées. | Le client portable ne repose pas sur le même moteur Rust. Isolation en worker, identifiants temporaires généralisés et vecteurs croisés entre les deux formats manquent. Un appareil ou du JavaScript compromis peut lire les données ouvertes. Le fournisseur observe volumes et horaires. |
| 5, 7A–D | Le cœur natif traite identités, invitations, propositions, décisions et changements d’époque. Voir src/{identity,invitation,proposal,sharing,exchange}.rs. | Pas de garantie IAM entre amis avec une clé partagée. Révocation physique, rôles bruts, notifications et imputation des coûts à qualifier. Le client portable gère les invitations et les boîtes privées par membre. La rotation automatique et le transfert du rôle de publication restent ouverts. Changer le mot de passe ne révoque pas une clé déjà copiée. |
| 6, 7E | Publication conditionnelle native et journal chiffré portable à objets immuables. Kit de récupération et archive indépendante. | Un kit seul ne recrée pas les objets supprimés. Pas de file hors ligne portable persistante ni de fusion universelle des modifications concurrentes. |
| 8 | Pages authentifiées, plages et reprise multipart natives. Sur le client portable, envoi par blocs chiffrés de 4 Mio et reprise de requête. | Reprise V2 des sauvegardes. Import ordinaire sans reprise durable après fermeture. Au-delà de 256 Mio, lecture portable limitée aux formats compatibles avec le flux séquentiel. Les sauts natifs ne prouvent pas les performances mobiles. |
| 9 | Interface Web directe ou pilotée, paquets Linux, lanceur Windows et APK de test. | Signature de production et mise à jour vérifiée à finaliser. Extensions tierces et visionnage collectif reportés, davantage de surface de confiance pour un gain secondaire. |
| 10–12 | Tests, CI et verrous de dépendances dans le dépôt. Références et séquence de démarrage utilisées pour contrôler les choix. | Restent la qualification fournisseur, les coûts réels, la vérification exhaustive des licences et des vecteurs indépendants, les mesures à froid et à chaud et la revue cryptographique externe. |

## Priorités

Notes sur dix. Le score vaut impact × alignement / effort. L’effort inclut la validation. Un prérequis externe reste bloquant même si le score est élevé.

| Fonction | I | A | E | Score | Décision |
|---|---:|---:|---:|---:|---|
| Reprises réseau | 9 | 10 | 3 | 30 | Intégrées. Évite de recommencer un transfert après une coupure brève. |
| Sauvegarde hors S3 | 10 | 10 | 5 | 20 | Intégrée en V2 par blocs sur disque ou sur S3. Seule copie indépendante en cas de perte du bucket. |
| Contrôle d’intégrité | 9 | 10 | 5 | 18 | Intégré avec un repère chiffré à conserver séparément. |
| IAM et audit | 10 | 10 | 7 | 14,3 | Indispensables avant partage sensible. Nécessitent des identités indépendantes et un examinateur externe. |
| Gros volumes hors ligne | 9 | 10 | 9 | 10 | V2 par blocs de 4 Mio. Mesure à 1 To et reprise sur téléphone physique à qualifier. |
| Lecture collective | 4 | 5 | 8 | 2,5 | Reportée. Signalisation et compatibilité récepteurs à maintenir. |

## Couverture de la matrice

| Essais | Preuve et portée |
|---|---|
| T01, T14 | Chiffrement et séparation de deux comptes sur IDrive. Copie hostile et recherche exhaustive de collisions de caches non qualifiées. |
| T02, T03 | Invitations et politiques IAM générées et contrôlées hors connexion. Tester les refus directs avec des clés lecteur et déposant distinctes. |
| T04, T05 | Conflits de publication natifs et écritures concurrentes portables. Une réponse de PUT perdue a été récupérée sur IDrive. La matrice de crash autour du head reste partielle. |
| T07 | Sur IDrive, ajout accepté puis retrait d’un événement détecté après réouverture avec le repère récent. Un bloc absent a fait échouer le contrôle, la création et la comparaison du repère. Aucun contrôle automatique en l’absence du fichier de confiance. |
| T06, T08, T09 | Contrôles de pages, époque, signature et rejeu dans le cœur. Le retrait des droits S3 doit être contrôlé séparément. |
| T10, T11 | Cent plages et vingt sauts sur corpus synthétique. Le film de 50 Go et le budget mémoire sur réseau étalonné restent à mesurer. |
| T12 | Archive hors connexion, empreintes et rejets testés dans portable/tests. Restauration réelle de contenu et tags vers un autre compte du même bucket. Autre fournisseur et perte complète du site non reproduits. |
| T13 | Coupure GET et réponse PUT perdue sur IDrive, puis 412 et comparaison du chiffré. Délais et statuts testés localement. Quotas, expiration réelle et panne DNS non provoqués. |
| T15 | Vérifications ciblées des kits et des exports. Inspection exhaustive WAL, caches, mémoire et rapports sur chaque OS à faire. |

Les [conditions d’écriture S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) et [principes de reprise AWS](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html) ont été consultés le 16 décembre 2026 pour S3 SigV4. Les seuils de reprise relèvent du client GUUU. Essais distants sur IDrive e2 eu-west-4 uniquement, sans simulateur. Pour estimer le coût mensuel, additionner stockage moyen avec versions, trafic sortant par spectateur, opérations par classe, réplication et récupération aux tarifs du contrat. Deux heures à 40 Mbit/s représentent environ 36 Go par lecteur.

## Vérifications complémentaires de la RC6

- T12 couvre aussi 5 001 éléments et 256 Mio + 37 octets sur disque, avec interruption, reprise et comparaison SHA-256. Un manifeste synthétique valide la borne de 2 Tio par fichier. Le journal de destination accepte 100 000 événements et le manifeste 128 Mio. Aucun transfert physique de 1 To ne peut être déduit de ces essais.
- Deux comptes synthétiques et une archive séparée sur IDrive ont permis un export S3 et un export vers le dossier privé Chromium. Après interruption de la restauration depuis S3, la reprise depuis le dossier local de même nom et contenu a retrouvé les octets et les tags. Les trois préfixes ont été vidés. Le sélecteur Android 15 émulé a servi à tester le port natif avec un bloc de 4 194 333 octets et un fragment de journal sur disque.
- T02 et T03 restent à qualifier sur les clés réelles. Les tests contrôlent la séparation des clés dans les invitations, les autorisations générées et les refus avant connexion. Aucune permission n’a été appliquée sur le bucket. Les droits du premier compte connecté restent ceux de son identité S3.

### Références de mise en œuvre

Le 16 décembre 2026, consultation de la documentation [IDrive e2](https://www.idrive.com/s3-storage-e2/developer-guide), des [conditions de création AWS S3](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html) et des [restrictions de préfixes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/amazon-s3-policy-keys.html). La politique produite utilise le format IAM 2012-10-17. Vérifier les conditions disponibles chez le prestataire avant usage. Pour les dossiers locaux, voir [showDirectoryPicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker), [Android Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files) et [WebMessagePort](https://developer.android.com/reference/android/webkit/WebMessagePort).

## Reproduire les contrôles de la RC5

Les suites de [tests portables](portable/tests/README.md) fonctionnent sans identifiants. Pour les vérifications distantes complémentaires, réserver deux comptes de test neufs et des préfixes vides. Limiter le nettoyage aux objets créés pour cet essai.

1. Importer un fichier témoin. Depuis le navigateur, interrompre un GET puis masquer la réponse du premier PUT de contenu accepté par le stockage. La nouvelle tentative doit récupérer le contenu original malgré le 412. Vérifier les octets et les tags après reconnexion.
2. Exporter une archive. Verrouiller le compte, couper le réseau en restant sur la page chargée et contrôler l’archive. Reconnecter le navigateur et restaurer sur le deuxième compte neuf. Comparer les octets. Vérifier les refus après troncature et sur compte déjà rempli.
3. Dans un préfixe jetable dédié, importer un fichier de 4 Mio + 17 octets, exporter un repère A, ajouter un tag et exporter B. Après retrait du seul événement de tag, rouvrir le compte. A doit passer et B signaler le recul. Retirer un bloc du témoin et contrôler le refus des trois actions.
4. Sur un compte sain, verrouiller pendant la lecture du premier bloc. La vue doit se fermer et aucun succès ne doit apparaître.

Ces scénarios ont réussi sur IDrive. L’essai des boutons a couvert export, comparaison sur un nouveau profil Chromium, vérification hors réseau et restauration. Les préfixes synthétiques étaient vides après nettoyage. Les mesures ne qualifient ni les téléphones physiques ni un basculement entre deux fournisseurs.

## Provisionnement direct et contrôle de préfixe

Le gestionnaire prépare un kit chiffré avec les coordonnées et les droits S3 dédiés. Le titulaire choisit un mot de passe indépendant, génère ses clés privées localement et valide sa récupération. Le kit n’atteste pas à lui seul l’identité du premier titulaire. Échanger le fichier et sa phrase séparément, vérifier l’origine et refuser un compte déjà activé sans explication. Une personne contrôlant le stockage peut supprimer les objets ou empêcher l’activation.

Le 16 décembre 2026, sur IDrive e2 eu-west-4, GET de politique indique NoSuchBucketPolicy avant et après essai. PUT avec refus de LIST limité dans le temps sur préfixe aléatoire vide et DELETE de politique absente renvoient 403 AccessDenied. Aucune politique installée, aucun objet existant touché. Le contrôle Chromium de la clé large a refusé le kit après trois LIST et aucune écriture. La prise en charge effective des conditions reste indéterminée avec cette identité. Voir la [référence API IDrive](https://learn.idrive.com/s3-storage-e2/s3-compatible-api). Ne pas transmettre une clé de bucket aux membres. Les tests de droits complets T02 et T03 restent à faire avec des identités séparées.
