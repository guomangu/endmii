# Roadmap — endmii

_Dernière mise à jour : 2026-12-17T17:58:48+01:00_

Cette page contient uniquement les objectifs ouverts. L'historique détaillé se consulte dans Git.

- [-] **6b · Qualification externe** (`BLOCKED` — 2026-12-16T22:09:14+01:00)
  - PUT et DELETE de politique refusés (403). Reprendre T02/T03 sur le seul bucket autorisé avec des identités par préfixe et un audit indépendant.
- [-] **22 · Essai Android sur téléphone** (`BLOCKED` — 2026-12-16T21:47:12+01:00)
  - APK signée et vérifiée remise à l’utilisateur pour essai manuel. Reprendre au retour du test sur téléphone.
- [-] **23 · Qualification Windows native** (`BLOCKED` — 2026-12-16T21:47:34+01:00)
  - Après retour du téléphone Android, reprendre avec Windows x64 et Edge. Poste actuel Linux uniquement.
- [-] **71 · Lecture MKV et AVI, ouverture du Drive et qualification multiplateforme** (`BLOCKED` — 2026-12-17T17:48:47+01:00)
  - Code intégré. 65 tests Node réussis, WebKitGTK et Chromium autonome OK sur MKV synthétique. Qualification complète en attente d’un film réel et d’un stockage représentatif, de Windows et Debian natifs et d’un Android stable (émulateur bloqué). Couverture DivX/Xvid, DTS et sous-titres graphiques encore dépendante du moteur.
- [ ] **73 · Ouverture froide sous une minute pour 500 films de 4 Go** (`IN_PROGRESS` — 2026-12-17T17:58:48+01:00)
  - Optimiser la signature et l’index du journal, mesurer la première ouverture authentifiée sur 500 films sans cache.
