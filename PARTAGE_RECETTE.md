# Recette locale du partage autonome

21 décembre 2026. Le dépôt local utilise des identifiants Git SHA-256. Départ RC55 `b00323638cb29ce3488945f10e7e7ee7afe43b262f5d1a601d96c22cacc550c5`. Code livré et mesures sur `b39282f480b418b96ff71b44b89faaba8e26259b809fdfc6f991de7ab0dbbca1`. Dernier renforcement de la recette sur `bc1e138d54de58bda1171b620473fec788236c981c1e2b8ecf2de7fc3944ec6b`. Les modifications documentaires suivantes ne changent pas les clients. Aucun push, service public, vrai profil ou stockage distant.

## Reproduction

Depuis la racine avec Node 22.23.4 et Playwright 1.66.0, suivre [la préparation](scripts/README.md). La commande complète est `python -B scripts/test_permanent_sharing.py --sdk --bench --volume`. Python 3.12.16 pour boto3 et botocore 1.45.6, Python système 3.14.11 pour les tests de passerelle. Les sorties JSON n’affichent aucun lien. Références de travail locales sous `target/pub-base/` exclues de Git. Le fichier final contient les mesures, packed le contrôle invité sur ZIP. Les fichiers temporaires de chaque scénario sont propres à son exécution.

La recette renforcée passe avec 35 tests de passerelle dont les 25 historiques, quatre tests de destination, les profils Chromium, le kit et la rotation TLS locale. Les tests de non-régression complémentaires passent avec `node --test portable/tests/{direct-sharing,links,share-pages,share-table,link-origin,range-resume,playback-cycle,security}.mjs tests/{rc17-compat,native-boundaries}.mjs` (50), `node windows/profiles-test.mjs`, `node portable/tests/direct-sharing-browser.mjs`, `node portable/tests/links-browser.mjs`, `python3 -B packaging/test_static_zip.py` (3) et `python3 -B packaging/test_preflight.py` (6). Il s’agit des suites ciblées, pas de la totalité de la CI.

## Matrice

| ID | Preuve et limite |
|---|---|
| R01 | Deux comptes RC55 créés dans un autre processus. Même contexte Chromium, ancien moteur, nouveau sans activation, contexte de publication, ancien moteur. Identité des octets, arborescence et versions des bases historiques. 63 lectures, aucune mutation tentée. |
| R02 | Liens directs et relayés, mot de passe, expiration, renouvellement, révocation, invitation, kit et signatures simulés. Matrice QR, associations et dépôts historiques non exhaustive. |
| R03 | Le client historique ignore le nouveau service et le mode direct reste disponible. Le panneau exige une réponse compatible avant la sonde. Pas de répétition complète avec chaque ancienne passerelle. |
| R04 | Accents, dossier et enfant sélectionnés ensemble, fichier vide, 10 000 fichiers et flux binaire de 4 Gio + 173 octets comparés par SHA-256. Le clip décodable est distinct du grand flux. |
| R05 | Même fragment, processus propriétaire terminé, Chromium vierge et nouvelle instance du relais à J+8, J+30 et J+365. Vidéo WebM décodée avec pause, avance et reprise. Horloge du registre simulée. |
| R06 | Refus de secrets incorrects, empreintes, rôle lecture sur gestion, identifiant tiers et objet étranger. Phrase et kit contrôlés localement. |
| R07 | Sur ZIP, aucune requête invitée S3, accord avant relais, fragment effacé, DOM sans lien, CacheStorage vide. Contrôle des en-têtes sans cache. Pas d’audit du proxy réel. |
| R08 | Interruption et vérification des objets complets, nouvelle clé pour un fichier incomplet, erreur réseau, quota, 412, 429 et réponse de commit perdue. Pas de panne disque physique ni de campagne exhaustive à chaque instruction. |
| R09 | Deux auteurs sur la même version donnent un succès et un conflit. Révocation pendant lecture et tentative en cours, réessai idempotent, ancien registre refusé face au témoin courant. Réplication indépendante à qualifier. |
| R10 | Contrôle du journal par empreinte avant publication et bascule. Changement simulé avant commit, accès initial préservé, confirmation et actualisation sans relire les fichiers inchangés. Pas de répétition de chaque opération de renommage en navigateur. |
| R11 | Plage à cheval sur deux blocs, ancienne version refusée, téléchargement exact, lecture et seek WebM, révocation à J+365 et refus à J+366. Le test PWA des plages HTTP est distinct du parcours pub1. |
| R12 | Identité ou bucket identique, alias, région et preuve de sonde contrôlés. Droits minimaux à attester indépendamment. IDrive e2 non qualifié. |
| R13 | Kit sur registre vierge du même compte, refus de doublon et mauvaise phrase. Deux identités fictives via SDK et HTTPS local. Suspension et réouverture au niveau du registre. |
| R14 | Corruption de bloc, longueur incorrecte, version obsolète, contrôle de l’empreinte du catalogue et du manifeste. Pas d’injection exhaustive de chaque défaut de page. |
| R15 | Retour RC55 du moteur et tests PWA HTTPS sur quatre chemins. Aucun remplacement de logiciel installé. |
| R16 | Verrouillage, deux comptes, concurrence de deux registres locaux et deux tentatives serveur. Lecture de la version précédente pendant une tentative. Charge mixte longue du Drive et multi-instance native non qualifiées. |

Les inventaires de la recette ZIP portent sur clés, tailles et SHA-256 des octets. Les objets simulés n’ont pas de versions fournisseur ni métadonnées S3 externes. Les empreintes varient entre créations aléatoires. Sur ce passage, elles restent identiques avant et après lecture et retour arrière.

| Compte | Objets | Empreinte globale | SHA-256 du fichier clair |
|---|---:|---|---|
| v1 | 5 | `f8ecb70108945b0bf1f97cbc730ccb837b0cbd27c0c3cdf82f6cfd0d684d1d72` | `83a6f8071b3315854cb8edfea48b967b8015ff850fca710d24331e0054dd3f60` |
| v2 | 6 | `76f45a317f01251df9ff4a4113cb4b04113bf5d7d0386a845fbd33acd9f7f5b4` | `e0c14496151c5f9ba3adcc9ce315d18b5831a265e8232abd9a0e669e73b69a08` |

## Mesures et périmètre

Dix ouvertures alternées par moteur sur ce poste. Médiane v1 de 218,5 à 220 ms (+0,7 %), v2 de 196,5 à 204,5 ms (+4,1 %). Six et sept lectures simulées, sans appel au nouveau service quand il n’est pas utilisé. Le seuil de régression de 10 % concerne ces ouvertures.

| Octets synthétiques | PUT | Requêtes relais simulées | Pic RSS Kio | Premier bloc ms | Lecture Mio/s |
|---:|---:|---:|---:|---:|---:|
| 429 496 747 | 106 | 117 | 143 320 | 28 | 197,8 |
| 4 294 967 469 | 1 029 | 1 042 | 169 304 | 1 676 | 151,3 |

Le pic du processus augmente de 18 % pour dix fois plus de données. La latence du premier bloc varie fortement avec la charge du disque. Un autre passage a donné 678 puis 131 ms. Ces chiffres mesurent WebCrypto et des fichiers locaux, sans S3 réel. Ils ne constituent pas une comparaison du débit vidéo historique en production. Les 10 000 fichiers occupent 150 904 Kio au pic avec 10 006 créations et 10 030 appels simulés. Les pages de noms sont toutes lues à l’ouverture pour la recherche et le tri. Seuls les index de blocs et le contenu sont chargés à la demande. La reprise réutilise les fichiers complets aux points enregistrés, pas les morceaux d’un fichier interrompu.

## Livrables et plateformes

Le [guide](PARTAGE_AUTONOME.md) documente coûts, droits, repli et incident. Pour le détail par fichier, exécuter `git diff --stat b003236 bc1e138`. Le moteur et les trois modules pub1 portent les changements du client. La passerelle, le témoin, l’inventaire, la sauvegarde et le service sont dans [gateway](gateway/README.md). Les tests de profil et charge sont dans [tests](tests/README.md), les démonstrations dans [scripts](scripts/README.md). Les index des dossiers concernés ont été relus.

Le ZIP Web de 123 ressources passe le prévol et la PWA Chromium HTTPS sur /, /s/, /portable/ et /drive_1/app-v2/. BrowserOS Neo a seulement vérifié le rejet d’un fragment invalide et son effacement. Android a passé la compilation, la signature de test éphémère, la vérification statique et AppLink (262 144 cas canoniques et vérifications pub1). Le lanceur Windows x64 est compilé en mode développement avec Rust 1.100.1 et MinGW. Aucun essai sur appareil Windows, Android ou TV. Sur un client dont le port ou l’origine change, le registre IndexedDB peut devenir inaccessible. Exporter le kit avant fermeture et vérifier la restauration.

La validation locale autorise les essais isolés. Garder la création désactivée en exploitation tant que les permissions réelles, les répertoires du témoin, le proxy TLS et les restaurations indépendantes ne sont pas qualifiés. Les paquets de test conservent le numéro RC55. Ne pas les diffuser comme une nouvelle version.

Le contrôle complémentaire `node --test portable/tests/{native-journal,direct-pairing,invitation,concurrent,handoff}.mjs` passe 26 tests. L’association directe du Drive avec le ZIP extrait et l’association relayée avec QR, refus et reprise passent dans Chromium. Le pont de journal est simulé.

Le bureau Linux optimisé a été recompilé hors ligne. `packaging/build.sh` et `packaging/verify.sh` ont validé le RPM Fedora, le DEB, l’archive Linux et le ZIP sans installation. Les octets des cinq modules app, engine, pub-ui, publication et pub-destination ont été comparés aux sources dans le binaire Linux, le lanceur Windows et l’APK. Les tests du lecteur sur le poste installé et les droits de stockage natifs restent ouverts. Le ZIP de référence porte le SHA-256 `838870beb4d4a0e60eb9ae3bedd720d2d38d3f3de508c780f0a725c9b010f4e5`.
