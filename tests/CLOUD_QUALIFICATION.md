# Qualification des pilotes locaux

**Décision.** Les essais permettent de continuer le laboratoire sur données synthétiques. L’activation sur des comptes réels reste exclue. [Lancement et reprise](CLOUD_PILOTES.md).

## Charge mixte du Drive

[Exécution du banc](browser/README.md#charge-mixte) sous Linux x86-64, Node 22.23.4 et Chromium 160.0.8195.19. Un navigateur neuf par passe. Les deux profils Équipe échangent des insertions simultanées en tête et en fin de note Yjs via le relais SQLite local. À chaque tour les deux textes doivent correspondre exactement au contenu attendu. Les durées incluent le pilotage Playwright depuis la commande de saisie jusqu’à la lecture locale ou distante du champ. Le p95 correspond au rang supérieur des 95 %.

Les sources synthétiques sur disque sont creuses avec un marqueur distinct par Mio. Le moteur Drive lit, chiffre et envoie tous les octets. Le débit utile divise les 2 048 Mio par la durée depuis le lancement multimédia jusqu’à la fin des imports, fermeture et reprise comprises. La reprise va de la demande de fermeture au premier progrès du second onglet au-delà du bloc sauvegardé. Après les mesures, une nouvelle session ouvre le journal sans index et compare chaque fichier octet par octet, avec contrôle des doublons et de la taille.

Le simulateur de stockage et les POST du relais ajoutent 25 ms dans chaque sens sur la boucle locale, sans plafond de débit. Les mesures de stockage vont de la réception des en-têtes au début de l’envoi de la réponse, sans préparation ni vérification finale. Les unités de comparaison du [lot 0](CLOUD_LOT_0.md) valent 1 par GET et 10 par PUT, LIST comptés à part. Aucun tarif réel, coût du relais ou frais de trafic n’est déduit. Le pic RSS additionne toutes les résidences Chromium visibles dans /proc toutes les 500 ms. Les pages partagées peuvent être comptées plusieurs fois, les serveurs, le système de fichiers et les pics entre relevés sont exclus.

Le WebM VP8 320 × 180 de 20 secondes est lu depuis le Drive puis bouclé en mémoire. Le compteur regroupe les événements waiting et stalled après démarrage, y compris lors du bouclage. Un téléchargement distinct de 4 Mio + 64 Kio est répété et contrôlé par SHA-256 pendant les imports. Ce test ne mesure ni un flux vidéo long à débit contraint ni la récupération après arrêt de tout le navigateur. Le transport simulé remplace les requêtes S3 signées. Le parcours teste la file et le moteur du Drive, sans automatiser les gestes de son interface. Les essais sur fournisseur réel, PWA installée, WebKitGTK et appareils physiques restent ouverts.

### Résultats du 31 décembre 2026

Une passe complète par condition sur la même machine. La référence sans éditeur provient de `0571759`. Le premier essai avec éditeurs a échoué au contrôle des publications. Un essai ciblé a reproduit 13 refus HTTP 409 de création d’instantané pour 45 publications acquittées. Le relais refuse les instantanés concurrents de même frontière ou déjà dépassés. Le banc compte séparément ces seuls refus sur `/snapshot`, impose un acquittement par ajout et vérifie le texte avec un troisième profil lecteur. La passe avec éditeurs a ensuite été exécutée intégralement avec `--full --team-only` sur `ef0488d`. Les mesures du Drive restent identiques dans les deux versions du banc.

| Mesure | Sans éditeur | Avec deux éditeurs |
|---|---:|---:|
| Durée en secondes | 328,841 | 345,963 |
| Débit utile en Mio/s | 6,23 | 5,92 |
| Reprise après pause à 4 Mio, en ms | 1 287 | 1 283 |
| Pic RSS cumulé en Mio | 865 | 1 204 |
| GET / PUT / LIST | 1 134 / 2 305 / 2 | 1 134 / 2 305 / 2 |
| p95 GET / PUT / LIST en ms | 52,8 / 64,7 / 51,1 | 53,6 / 66,4 / 52,1 |
| Erreurs de stockage | 0 | 0 |
| Unités fictives hors LIST | 24 184 | 24 184 |
| Téléchargements intègres | 566 | 566 |
| Épisodes d’attente vidéo | 16 | 17 |
| Images décodées / perdues | 7 864 / 0 | 8 254 / 0 |
| Fichiers relus sans différence | 1 025 | 1 025 |

Chaque passe a restitué les 2 147 483 648 octets sans doublon. Les attentes correspondent en nombre aux boucles de 20 s. Le compteur ne permet pas de les attribuer à une panne réseau. Le pic mesuré augmente de 339 Mio et le débit baisse d’environ 5 %. Ces mesures isolées ne suffisent pas à prouver une causalité. Un premier seuil de surveillance de 1 500 Mio pour cette somme RSS sur ce poste laisse environ 25 % de marge. Il ne s’applique pas au mobile.

**Latence hors cible.** Pour 146 tours, les 292 insertions et le texte initial donnent 293 publications acquittées, avec 74 conflits d’instantanés et aucune perte à la relecture indépendante. Les p95 de 954 ms en local et 4 342 ms à distance dépassent les objectifs de 50 et 500 ms. La mesure locale inclut le pilotage interprocessus et la lecture du champ, sans isoler le rendu graphique. L’interface interroge normalement le relais toutes les 750 ms. Ces résultats ne permettent donc pas de qualifier la réactivité du client sous charge.

## Charge de coédition

Essai du 30 décembre 2026 sur Linux x86-64, Node 22.23.4, Yjs 13.6.33, SQLite intégré à Node. Révision mesurée `283cecac16dd6434c973b93e8e11024f6fffed32c741de7b260de3739bb70681`. Chaque scénario du [banc](team/load.mjs) crée un nouveau document sur un relais HTTP de boucle locale et une nouvelle base temporaire. Les éditeurs et le relais partagent un processus. Le lecteur final repart de zéro.

À chaque requête, 25 ms d’attente sont ajoutées dans chaque sens. Le débit de la boucle locale n’est pas plafonné. La coupure avance une horloge de 600 000 ms sans attendre dix minutes. Chaque éditeur insère une marque au milieu du document hors ligne. Après reconnexion, une écriture est répétée. Le lecteur reçoit d’abord une page inversée, refuse de progresser puis redemande la page ordonnée.

| Texte initial | Éditeurs | p95 insertion (ms) | p95 reprise (ms) | Requêtes | JSON envoyé + reçu (octets) | Pic RSS observé (Mio) | Séquences relues |
|---|---:|---:|---:|---:|---:|---:|---:|
| 100 Kio | 1 | 2 | 207 | 7 | 550 136 | 98 | 2/2 |
| 100 Kio | 5 | 5 | 207 | 19 | 1 112 928 | 94 | 6/6 |
| 100 Kio | 20 | 11 | 263 | 64 | 3 335 646 | 120 | 21/21 |
| 2 Mio | 1 | 2 | 203 | 10 | 11 193 384 | 168 | 5/5 |
| 2 Mio | 5 | 10 | 215 | 22 | 22 399 424 | 234 | 9/9 |
| 2 Mio | 20 | 41 | 270 | 67 | 64 534 391 | 350 | 24/24 |

Les clients convergent, les 67 séquences acquittées sont reconstituées, chaque ajout apparaît une fois. Les mesures JSON excluent les en-têtes. La RSS échantillonnée toutes les 20 ms couvre l’ensemble du processus, y compris les allocations retenues après les scénarios précédents. Le p95 utilise seulement 1, 5 ou 20 échantillons par ligne. Il inclut la contention de la boucle Node. L’insertion mesure le modèle, le chiffrement, la signature et une file en mémoire. La reprise mesure la réception de toutes les séquences depuis la reconnexion. La latence entre deux écrans et celle de la file SQLite durable restent à mesurer.

Avant optimisation, sur `2e774ed15734c2ebab3de71fb06bcdcef36faca61c0306b51c6cae5e24158fd2`, les 20 éditeurs et 2 Mio nécessitaient 97 ms au p95 local, 305 ms en reprise et 303 Mio de RSS. Le maintien d’une réplique de préparation réduit le coût de sérialisation au prix d’une mémoire accrue. La seconde exécution après changement donne 37 ms, 336 ms et 365 Mio pour ce cas. Les cibles exploratoires de 50 ms et 500 ms sont respectées sur ces deux passages. Aucun budget par appareil ne découle de ces résultats. En cas d’échec de la file, le texte confirmé reste intact et la réplique est reconstruite avant la prochaine saisie.

## Restauration, confidentialité et compatibilité

- **Documents personnels.** Chromium 160.0.8195.19, profils temporaires sur deux largeurs (1 280 et 375 px). Deux versions d’un Markdown fictif conservées dans une archive de 1 021 octets, identifiants et titre contrôlés. Restauration en 250 ms entre sélection du fichier et confirmation, profil vierge déjà ouvert après fermeture du profil source. Aucune perte sur les deux versions vérifiées. Une destination peuplée et une archive tronquée sont refusées. La nouvelle version de la destination survit à la réouverture. Deux onglets récupèrent les deux branches. Les témoins de titre, texte et mot de passe sont absents des clés et valeurs IndexedDB inspectées. Ces recherches ne constituent pas un audit de sécurité.
- **Équipe.** Les tests vérifient le rejet des champs inattendus et dupliqués, les droits, les invitations à usage unique, la révocation hors ligne, le rejeu d’une file SQLite après arrêt brutal du client et le redémarrage du relais. Une restauration déclarée impose la quarantaine. Une restauration silencieuse, la remise de clés et la réconciliation des droits restent hors périmètre.
- **Studio.** Chromium vérifie le JSON riche, le texte inerte, la copie PDF réimportée avec une note sur la bonne page, l’original intact, une tâche dans trois vues, le clavier, les rôles simulés et la réouverture JSON et ICS. Ces exports en clair ne constituent pas une sauvegarde globale. Aucune pièce jointe d’entreprise ni aucune archive multi-projet réelle n’a été testée.
- **Régressions.** 24 tests Node de concurrence, transfert, destination et ancre, 10 tests Python du registre de publication et 15 tests Python de prévol, publication synthétique et ZIP réussis. Le contrôle Chromium de publication autonome et celui de confidentialité du ZIP passent. Les 146 ressources Web ont été contrôlées. SHA-256 du ZIP d’essai `d1519abbe279e14482835d71f6e2fe19cbc29dcfc6f332f8146eb4abd071a6da`.

- **PWA HTTPS.** Un premier passage a dépassé les 20 secondes d’attente de la fin du son synthétique sur le quatrième chemin. La relance isolée, sur le même ZIP et sans changement de délai, réussit les quatre chemins, la migration, la révocation, les plages, le mode hors ligne et le worker tiers. Surveiller cette variabilité à la prochaine exécution.
- **Suites du pilote.** Les 41 tests Node locaux et les trois parcours Playwright ciblés passent. La CI native complète reste hors périmètre.

## Conditions de reprise

Rejouer sur PWA installée et ancienne, Fedora WebKitGTK, Windows avec changement de port et Android physique. Mesurer charge mixte réelle, consommation par appareil, coupure prolongée, restauration complète et refus de publication sur des destinations de qualification autorisées. Conserver les pilotes désactivés en production tant que l’identité, les clés et la restauration des droits n’ont pas de validation indépendante. Aucun serveur public, paquet signé, compte ou stockage personnel utilisé. BrowserOS Neo indisponible, revue exploratoire non exécutée.
