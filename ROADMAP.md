# Roadmap — endmii

_Dernière mise à jour : 2026-12-18T15:11:47+01:00_

Cette page contient uniquement les objectifs ouverts. L'historique détaillé se consulte dans Git.

- [-] **6b · Qualification externe** (`BLOCKED` — 2026-12-16T22:09:14+01:00)
  - PUT et DELETE de politique refusés (403). Reprendre T02/T03 sur le seul bucket autorisé avec des identités par préfixe et un audit indépendant.
- [-] **22 · Essai Android sur téléphone** (`BLOCKED` — 2026-12-16T21:47:12+01:00)
  - APK signée et vérifiée remise à l’utilisateur pour essai manuel. Reprendre au retour du test sur téléphone.
- [-] **23 · Qualification Windows native** (`BLOCKED` — 2026-12-16T21:47:34+01:00)
  - Après retour du téléphone Android, reprendre avec Windows x64 et Edge. Poste actuel Linux uniquement.
- [-] **71 · Lecture MKV et AVI, ouverture du Drive et qualification multiplateforme** (`BLOCKED` — 2026-12-17T18:04:05+01:00)
  - Les nouveaux décodeurs sont en place. Qualification du film réel et de Debian, Windows, Android en attente de matériel et de médias représentatifs. Reprendre en cas de retour de test.
- [ ] **94 · Référence RC17 et compatibilité** (`IN_PROGRESS` — 2026-12-18T14:30:57+01:00)
  - c50cbe4, 6 tests ciblés réussis. Compléter BASE-04 T01–T24 et BASE-06 avec exports Windows natifs et coffres peuplés.
- [ ] **96 · Comptes et autonomie** (`IN_PROGRESS` — 2026-12-18T14:41:38+01:00)
  - a786c68. Pont Windows et parcours intégrés. Restent Edge natif, format automatique, transferts délégués et autonomie AUTH-16.
- [ ] **97 · Drive rapide et synchronisation** (`IN_PROGRESS` — 2026-12-18T14:45:17+01:00)
  - dd42efc. 240 contrôles simulés sans divergence. Index global exclu sans preuve des droits. Reste à qualifier cache, quotas, révocation, échelle et performances réelles.
- [ ] **98 · Partage commun** (`IN_PROGRESS` — 2026-12-18T14:50:52+01:00)
  - 180c653, 32 tests Node, 25 passerelle, sept suites Chromium et ZIP. Qualifier IAM réel, révocation en cours de lecture et ouverture native.
- [ ] **100 · Pochettes et automatismes** (`IN_PROGRESS` — 2026-12-18T15:11:47+01:00)
  - Lot 7 ART-01 à 08. Métadonnées bornées, pochettes privées, affichage et tests multimédia.
- [ ] **101 · Migrations, qualification et publication** (`PENDING` — 2026-12-18T14:30:57+01:00)
  - Lot 9 MIG SEC T01–T24 FIN puis main et releases
- [ ] **95 · Lecture détachée et permissions** (`IN_PROGRESS` — 2026-12-18T14:35:24+01:00)
  - 291068b, tests ciblés réussis. Comparaison Android 260 s et playlist Chromium en cours. Restent Media3, appareils, pertes réseau et fin de session.
- [ ] **99c · Distribution Web unique** (`IN_PROGRESS` — 2026-12-18T15:11:47+01:00)
  - 51c984f, ZIP reproductible, trois chemins, migration et plage média vérifiés. Restent transfert et lecture complets pendant mise à jour, paquets Linux, signature Android stable et mise à niveau.
- [ ] **100b · Automatismes** (`PENDING` — 2026-12-18T15:11:47+01:00)
  - Lot 8 AUTO-01 à 06 et 11–12 après ART. Priorité à la lecture.
- [ ] **100c · Extensions P2** (`PENDING` — 2026-12-18T15:11:47+01:00)
  - AUTO-07 à 10 après isolation des comptes, restauration testée, politique de mise à jour et mesures réseau, batterie et stockage. AppImage et MSIX après qualification des distributions existantes et signature.
