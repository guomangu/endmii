# GUUU v0.1.0-rc24

Préversion intégrant toutes les améliorations de l’audit du 19 décembre 2026 (Lots A à D) :

- **Reconnexion multiappareil fiable (J1–J4)** :
  - Repère local chiffré **v2** (`portable/local-anchor.js`), indépendant de l’index local effaçable, stockant l’ensemble des couples `(id, hash)` vérifiés avec bascule atomique de génération et conservation de la génération précédente.
  - Écran verrouillé enrichi (**Vérifier le journal** en lecture seule, **Réessayer**, validation `.guuutrust`, rebaseline explicite séparée avec sauvegarde du profil).
  - Réconciliation CAS entre onglets d’un même profil (`portable/local-profiles.js`), synchronisation bornée entre groupes et en fin de lot (`portable/sync.js`), et `verifyFullJournal` forçant `verifySources=true`.
- **Import rapide de petits fichiers et arborescences massives (T1–T6, J5)** :
  - Parallélisme inter-fichiers borné pour les fichiers ≤ 256 Kio (4 sur bureau, 2 sur mobile, mode séquentiel de secours, plafond global d’octets en vol) avec publication ordonnée et métriques anonymisées par étape.
  - Suppression du plafond de 10 000 fichiers par sélection dans `portable/engine.js`, `portable/transfers.js` et le sélecteur natif Fedora (`desktop/src/directory.rs`), avec découpage en groupes internes de 256.
  - Arrêt propre des écritures en vol (`AbortController` de lot + `Promise.allSettled` + `saveQueue` dans `finally`) avant rejet du lot.
  - Compteurs de réussite stricts (`confirmedBytes`, `transferredBytes`, `reusedBytes`, `publishedBytes`, `blocks` à 0 sur HTTP 403).
  - Index privé O(1) `(parent, nom normalisé)` dans `portable/engine.js` éliminant le coût quadratique.
  - Coordinateur global de saturation réseau `ConcurrencyCoordinator` (`portable/s3.js`) signalé avant attente sur 429/503/`Retry-After`.
  - Capacité de journal étendue au-delà de 100 000 événements (`GUUUTR02`, `journalCapacity()`, projection 250 000 entrées validée).

## Fichiers vérifiés (Linux révision 22 + Web)

- `guuu-0.1.0-22.fc44.x86_64.rpm`
- `guuu_0.1.0-22_amd64.deb`
- `guuu-0.1.0-linux-x86_64.tar.gz`
- `guuu-web.zip`
- `SHA256SUMS`

> Windows x64 reste sur la RC22 et Android signé sur la RC17 en l’absence de leurs chaînes de signature sur ce poste.
