# GUUU v0.1.0-rc26

Correctif critique pour la connexion simultanée pendant un upload parallèle actif sur une autre instance du même compte :

- **Pont natif Linux `local_state.rs`** : autorisation du préfixe `guuu.anchor.v2.` pour la persistance du repère local chiffré v2 sur le bureau Linux (`guuu-desktop --drive`), et attente bornée du verrou fichier `flock` (jusqu’à 2 s) entre deux instances concurrentes au lieu d’un échec instantané.
- **Compatibilité upload parallèle actif (`portable/local-profiles.js`, `portable/local-anchor.js`, `portable/engine.js`)** :
  - Adoption immédiate de l’ancre v2 plus récente déjà écrite par l’instance en cours d’upload au lieu de bloquer `monitorJournal` / `updateAnchor` sur un conflit CAS, avec jusqu’à 5 réconciliations CAS automatiques.
  - Reprise transparente d’une génération v2 plus récente (strictement superset et authentifiée par `masterKey`) si l’instance en upload a fait tourner les générations pendant l’ouverture, avec relecture ciblée `O(k)` des nouveaux IDs.
  - Conservation de l’unification dans **Se connecter** (`O(Δ)`, auto-sauvetage v1 → v2).

## Fichiers vérifiés (Linux révision 24 + Web)

- `guuu-0.1.0-24.fc44.x86_64.rpm`
- `guuu_0.1.0-24_amd64.deb`
- `guuu-0.1.0-linux-x86_64.tar.gz`
- `guuu-web.zip`
- `SHA256SUMS`

> Windows x64 reste sur la RC22 et Android signé sur la RC17 en l’absence de leurs chaînes de signature sur ce poste.
