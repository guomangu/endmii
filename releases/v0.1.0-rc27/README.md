# GUUU v0.1.0-rc27

Préversion livrant l’ensemble du cahier de fiabilisation autonome (P0-A, P0-B, P0-C, P1-A, P1-B, P1-C) :

- **P0-A · Lectures Linux, pause et annulation (`desktop/src/directory.js`, `portable/transfers.js`)** :
  - File FIFO par sélection dans `directory.js` (`askOnce` + `enqueue`) éliminant « Une lecture est déjà en cours » pendant les imports parallèles Fedora tout en gardant un pic natif = 1, avec nettoyage sur erreur synchrone `postMessage` et révocation/fermeture propre.
  - Cycle de pause par promesse partagée dans `TransferQueue` réveillant l’ensemble des travailleurs concurrents ; statut d’annulation strict (jamais `complete` après `cancel()`) et isolation des erreurs `release()`/`update()`.
- **P0-B · Repère local et multi-instance (`portable/local-anchor.js`, `portable/local-profiles.js`, `desktop/src/local_state.rs`)** :
  - Instantané immuable capturé avant le premier `await` (B1), clés de génération immuables `guuu.anchor.v2.<scope>.<gen>` coordonnées par verrou (B2), comparaison stricte par **inclusion d’ensembles** `isSubsetAnchor` et union validée sur divergence (B3), erreurs typées et reprises temporisées avec jitter (B5).
- **P0-C · Transferts de masse récupérables (`portable/export-files.js`, `portable/engine.js`, `portable/app.js`)** :
  - Préservation de la hiérarchie relative pour les sélections multi-parents (homonymes sans collision), marqueur écrit **après** `writer.close()`, isolation des conflits par fichier (B en conflit n’empêche plus C), `ExportError('quota')` distinct sur `QuotaExceededError`, et bilan calculé exact (`envoyés · déjà présents · à reprendre`) au lieu du générique « Import potentiellement partiel ».
- **P1-A · Recharger et synchroniser (`portable/sync.js`, `portable/reconnect.js`, `portable/app.js`, `portable/engine.js`)** :
  - Rechargement différentiel unifié via `pollJournal(signal)`, fusion des rafales en 1 passage actif + au plus 1 rattrapage final, reprise manuelle autorisée après suspension 403, `onBatchGroup` raccordé et filtrage `BroadcastChannel` par coffre sans boucle d’écho.
- **P1-B · Mon compte → Changer le mot de passe (`portable/crypto.js`, `portable/s3.js`, `portable/engine.js`, `portable/local-profiles.js`, `portable/index.html`, `portable/app.js`)** :
  - Rotation atomique de `account.key` via `PUT If-Match` (conserve la clé maîtresse, 0 bloc de contenu réécrit), nouvelle clé de récupération confirmée avant bascule, vérification par relecture après PUT/412/timeout, et rotation du profil local (`rotateProfilePassword`).
- **P1-C · Cohérence des plafonds et qualification (`portable/s3.js`, `portable/engine.js`, `portable/trust.js`, `portable/tests/audit-rc27.mjs`)** :
  - Alignement des plafonds `journal/` (2 M lecture / 1 M écriture), copie/restauration alignées sur `MAX_WRITE_EVENTS`, reconnaissance `GUUUTR01` + `GUUUTR02` via `isTrustFileHeader`, et suite complète `audit-rc27.mjs`.

## Fichiers vérifiés (Linux révision 25 + Web)

- `guuu-0.1.0-25.fc44.x86_64.rpm`
- `guuu_0.1.0-25_amd64.deb`
- `guuu-0.1.0-linux-x86_64.tar.gz`
- `guuu-web.zip`
- `SHA256SUMS`

> Windows x64 reste sur la RC22 et Android signé sur la RC17 en l’absence de leurs chaînes de signature sur ce poste.
