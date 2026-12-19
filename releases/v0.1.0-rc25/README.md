# GUUU v0.1.0-rc25

Préversion unifiant la vérification différentielle du journal directement dans **Se connecter** (en complément de tous les correctifs de la RC24) :

- **Parcours unifié dans « Se connecter »** (`portable/engine.js`, `portable/app.js`, `portable/index.html`) :
  - Suppression du bouton séparé « Vérifier le journal » sur l’écran verrouillé.
  - **Vérification différentielle `O(Δ)`** : avec le repère local v2 et l’index local chiffré, seuls les nouveaux événements sont téléchargés et déchiffrés lors d’une reconnexion multiappareil, puis le repère v2 est mis à jour automatiquement.
  - **Repli ciblé `O(k)`** : en cas de désaccord sur quelques événements connus, seuls ces IDs suspects sont relus sur S3 avant de conclure.
  - **Auto-sauvetage cryptographique v1 → v2** : si un profil v1 diverge mais que `local-index` reconstitue exactement l’empreinte v1 enregistrée, l’inclusion est prouvée automatiquement et la connexion aboutit sans blocage.
  - **Diagnostic intégré sans double saisie** : en cas de vrai blocage sécurité (événement absent/remplacé, repère v2 manquant ou v1 incertain sans preuve), le panneau de résolution contextuel (`.guuutrust` ou rebaseline explicite avec sauvegarde préalable) s’affiche automatiquement à la suite de **Se connecter**.

## Fichiers vérifiés (Linux révision 23 + Web)

- `guuu-0.1.0-23.fc44.x86_64.rpm`
- `guuu_0.1.0-23_amd64.deb`
- `guuu-0.1.0-linux-x86_64.tar.gz`
- `guuu-web.zip`
- `SHA256SUMS`

> Windows x64 reste sur la RC22 et Android signé sur la RC17 en l’absence de leurs chaînes de signature sur ce poste.
