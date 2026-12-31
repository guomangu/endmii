# Cloud facultatif · Décision du lot 0

**Poursuivre les essais locaux sur données synthétiques. Garder les écritures collaboratives distantes désactivées sur toutes les plateformes.** Aucun fournisseur n’a été qualifié. Le coffre personnel, son journal et ses droits restent inchangés.

Banc intégré à la révision `d1a98e67ff8fd6bddb6f8f3e43fc4b655d5cf5a235e8b82428681050da229da7`. Depuis la RC58 `b9dd131`, seuls le cadrage, la roadmap et les trois tests ont changé à cette révision. Depuis la racine avec Bash et Node 22.23.4, les lignes JSON détaillent les mesures.

```bash
node --test tests/cloud-{conditions,mixed,storage}.mjs
node --test portable/tests/{concurrent,transfers,pub-destination.test,journal-anchor}.mjs
(cd gateway && python3 -B -m unittest test_publications)
```

Les 10 simulations, 24 tests Node existants et 10 tests Python passent localement. Aucune migration, connexion à un bucket ou installation de service.

## Publication concurrente

[Deux clients en mémoire](cloud-conditions.mjs) tentent de créer un pointeur avec `If-None-Match: *`, puis de le remplacer à partir du même ETag avec `If-Match`. Les deux ordres sont rejoués. Le modèle conforme donne 200 et 412 avec confirmation du gagnant. Deux 200 signalent une défaillance. Après perte de réponse, une relecture confirme l’identifiant et le changement d’ETag sans rejouer le PUT. Le modèle CORS reproduit uniquement la visibilité du champ.

| Cible et client | Création | Remplacement | ETag brut | CORS | Reprise |
|---|---|---|---|---|---|
| Simulation conforme A/B | vérifié | vérifié | vérifié | vérifié | vérifié |
| Création ignorée A/B | échec | vérifié | vérifié | vérifié | non testé |
| Remplacement ignoré A/B | vérifié | échec | vérifié | vérifié | non testé |
| Deux conditions ignorées A/B | échec | échec | vérifié | vérifié | non testé |
| ETag masqué A/B | vérifié | non testé | vérifié | échec | non testé |
| ETag absent A/B | vérifié | non testé | échec | non testé | non testé |

La matrice suivante s’applique séparément à **iDrive e2**, **AWS S3** et à chaque autre destination S3 compatible. Les simulations ne valident ni signature réelle ni prévol HTTP.

| Client réel | Création | Remplacement | ETag | CORS | Reprise |
|---|---|---|---|---|---|
| Chromium Web | non testé | non testé | non testé | non testé | non testé |
| PWA installée, ancienne version et retour arrière | non testé | non testé | non testé | non testé | non testé |
| Fedora WebKitGTK | non testé | non testé | non testé | non testé | non testé |
| Windows avec changement de port | non testé | non testé | non testé | non testé | non testé |
| Android physique | non testé | non testé | non testé | non testé | non testé |

Avant activation, rejouer ces épreuves sur un préfixe de test autorisé par cible, avec deux sessions indépendantes. En cas de doute ou de conflit, préserver les deux contributions, suspendre la publication et permettre un export distinct.

## Charge mixte et coût de référence

[La file du client](../portable/transfers.js) tourne sous [horloge virtuelle](cloud-mixed.mjs) par pas de 5 ms. Un lien FIFO de 32 Mio/s et 50 ms aller-retour dessert une vidéo de 120 segments de 1 Mio à 1 Hz, un envoi et un téléchargement de 1 Gio chacun par blocs de 4 Mio. Pendant la pause de l’envoi, un lot de 1 024 fichiers logiques de 1 Mio rejoint la file. Le banc ferme la file, attend les requêtes engagées puis resoumet les curseurs conservés en mémoire. La seconde passe ajoute 240 écritures de 100 Kio à 2 Hz.

| Mesure simulée | Référence | Avec écritures |
|---|---:|---:|
| Durée (ms) | 189 720 | 189 725 |
| GET / PUT | 376 / 1 280 | 376 / 1 520 |
| Unités fictives (GET = 1, PUT = 10) | 13 176 | 15 576 |
| Pic logique en vol (octets) | 9 437 184 | 9 539 584 |
| p95 envoi / téléchargement / vidéo (ms) | 175 / 210 / 175 | 175 / 210 / 175 |
| p95 écriture (ms) | sans objet | 175 |
| Segments au-delà de 500 ms | 0 | 0 |

Le surcoût de 2 400 unités exclut trafic, stockage et métadonnées. Aucun tarif fournisseur n’est supposé. Le tas Node est un instantané variable. Les mesures ne représentent ni la mémoire d’un appareil ni une frappe réelle. Le [banc Chromium](CLOUD_QUALIFICATION.md#charge-mixte-du-drive) mesure séparément le décodage, la fermeture d’un onglet, la reprise et les interruptions sous Linux. Les autres plateformes restent à vérifier.

## Stockage local

[Deux profils synthétiques](cloud-storage.mjs) partagent une capacité simulée. Pour remplacer une entrée par 65 536 octets, les deux profils réunis exigent 66 425 octets de données chiffrées en mémoire ou 117 988 octets via le pont Base64. Le premier décompte inclut la génération précédente, le second encode la seule génération active. Les clés de stockage et les frais du système sont exclus. Avec un octet de moins, les deux profils conservent leur état antérieur. Après relèvement du seuil, relecture et isolation réussissent.

Ce test emploie [l’index local](../portable/local-index.js), un cache effaçable. Il ne qualifie aucun quota physique ni la durabilité d’un brouillon. Avant toute édition, séparer le journal persistant du cache, tester saturation, éviction, fermeture forcée et récupération sur appareil vierge. Ne confirmer une sauvegarde locale qu’après validation de la transaction.
