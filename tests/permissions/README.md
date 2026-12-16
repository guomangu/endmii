# Qualification des droits physiques T02 et T03

Depuis la racine du projet sur Linux avec Node 22 et Python 3, exécuter `python3 -B -m unittest discover -s tests/permissions -v`. Le contrôle du modèle S3 utilise boto3 (version testée 1.45.1). Les tests n’instancient aucun client. Les plans jetables de ces tests vont dans /dev/shm.

## Préparer les identités hors ligne

Réserver un bucket de qualification neuf, privé, non versionné et sans autre utilisateur ou processus actif. Définir les paramètres non secrets BUCKET, ENDPOINT (origine HTTPS en minuscules sans slash, port ni chemin, hors nom du bucket), REGION et PLAN (chemin absolu vers un nouveau dossier hors dépôt).

```sh
DIGEST=$(node tests/permissions/plan.mjs --bucket "$BUCKET" --endpoint "$ENDPOINT" --region "$REGION" --out "$PLAN")
python3 -B tests/permissions/qualify.py --plan "$PLAN" --sha256 "$DIGEST"
```

Conserver l’empreinte obtenue séparément. Le plan version 1 réserve quatre préfixes aléatoires de 256 bits pour l’espace, les deux boîtes et un témoin hors espace. Le répertoire privé doit rester intact, sans fichier supplémentaire. Le validateur régénère les politiques avec `portable/iam.js`, compare leurs octets et vérifie l’empreinte du plan. Le statut offline signifie seulement que la configuration du plan est cohérente.

Créer chez le fournisseur quatre identités distinctes. Donner au propriétaire de test uniquement les droits nécessaires pour consulter le versionnement et la liste du bucket et gérer ses témoins. Appliquer reader.json, depositor.json et contributor.json chacun à une identité neuve sans autre autorisation. Vérifier les restrictions effectives. Aucun outil ici ne modifie les politiques.

## Essai réel facultatif

L’essai nécessite une autorisation explicite sur ce bucket dédié. Il émet des requêtes facturables, dont des écritures et suppressions de témoins. Injecter uniquement dans l’environnement temporaire du processus les variables `GUUU_QA_<ROLE>_ACCESS_KEY`, `GUUU_QA_<ROLE>_SECRET_KEY` et, si nécessaire, `GUUU_QA_<ROLE>_SESSION_TOKEN`, pour OWNER, READER, DEPOSITOR et CONTRIBUTOR. Les profils AWS et les fichiers de secrets ne sont pas utilisés. Ne pas inscrire les valeurs dans le plan, une commande ou un rapport.

```sh
python3 -B tests/permissions/qualify.py --plan "$PLAN" --sha256 "$DIGEST" --live --confirm-bucket "$BUCKET"
```

Le contrôle exige un bucket vide et un versionnement absent. La matrice de 314 observations compare les lectures, listes, créations conditionnelles, remplacements et suppressions aux droits de chaque rôle. Les refus attendus exigent 403 AccessDenied, les collisions autorisées à la création exigent 412 PreconditionFailed. Une erreur de signature ou du réseau n’est jamais une preuve de restriction. Les vérifications et nettoyages demandent des appels supplémentaires.

Les corps aléatoires de 32 octets sont suivis en mémoire. Le nettoyage ne concerne que les chemins témoins de ce plan et exige une empreinte correspondante avant DELETE avec If-Match. Le fournisseur peut ignorer cette condition. L’exclusivité du bucket reste indispensable. Chaque disparition est vérifiée, puis le bucket doit être vide. Toute écriture inattendue ou réponse ambiguë invalide le résultat. Un arrêt brutal peut laisser des objets. Isoler alors le bucket et faire examiner les résidus par son propriétaire. Ne pas lancer de suppression globale.

La sortie JSON omet les noms, chemins et identifiants. Le code de sortie 0 indique un plan hors ligne valide ou un essai réel passé selon status. Le code 1 indique une qualification échouée. Le code 2 indique un refus ou un prérequis absent. Après essai, révoquer les quatre accès de test. L’indice d’une anomalie correspond à la ligne de `checks.matrix()` à partir de 1.

Pour IDrive e2, la console examinée le 16 décembre 2026 propose des clés par bucket avec modes lecture et écriture, lecture seule et envoi seul. Ces choix ne démontrent pas les restrictions par préfixe. Ne pas attribuer une clé couvrant tout un bucket partagé. Voir le [guide des clés](https://www.idrive.com/s3-storage-e2/faq-access-keys). Un résultat hors ligne ne valide aucun droit réel.
