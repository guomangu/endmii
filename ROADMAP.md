# Roadmap — endmii

_Dernière mise à jour : 2026-12-18T02:08:14+01:00_

Cette page contient uniquement les objectifs ouverts. L'historique détaillé se consulte dans Git.

- [-] **6b · Qualification externe** (`BLOCKED` — 2026-12-16T22:09:14+01:00)
  - PUT et DELETE de politique refusés (403). Reprendre T02/T03 sur le seul bucket autorisé avec des identités par préfixe et un audit indépendant.
- [-] **22 · Essai Android sur téléphone** (`BLOCKED` — 2026-12-16T21:47:12+01:00)
  - APK signée et vérifiée remise à l’utilisateur pour essai manuel. Reprendre au retour du test sur téléphone.
- [-] **23 · Qualification Windows native** (`BLOCKED` — 2026-12-16T21:47:34+01:00)
  - Après retour du téléphone Android, reprendre avec Windows x64 et Edge. Poste actuel Linux uniquement.
- [-] **71 · Lecture MKV et AVI, ouverture du Drive et qualification multiplateforme** (`BLOCKED` — 2026-12-17T18:04:05+01:00)
  - Les nouveaux décodeurs sont en place. Qualification du film réel et de Debian, Windows, Android en attente de matériel et de médias représentatifs. Reprendre en cas de retour de test.
- [ ] **88 · Séparer interface Web de secours et relais auto-hébergé** (`IN_PROGRESS` — 2026-12-18T02:03:06+01:00)
  - Domaine Web de réception modifiable à chaud, relais indépendant configurable, compatibilité anciens liens, réception sur tous les clients et audit de parité.
- [ ] **89 · Association directe par S3 sans relais applicatif** (`PENDING` — 2026-12-18T02:08:14+01:00)
  - Association sans API GUUU avec confirmation des deux appareils et durée limitée. Vérifier la connexion finale et les refus sur S3 simulé en bloquant le Web.
- [ ] **90 · Partage S3 direct et accès hors passerelle** (`PENDING` — 2026-12-18T02:08:14+01:00)
  - Lecture des partages par S3 uniquement, accès directs sans relais obligatoire. Conserver les liens historiques et garanties spécifiques des modes optionnels.
- [ ] **91 · Réception native, parité et validation des distributions** (`PENDING` — 2026-12-18T02:08:14+01:00)
  - Tester le même Drive et les liens sur toutes les cibles, qualifier les limites du lancement natif, publier et mettre à jour le développement uniquement.
