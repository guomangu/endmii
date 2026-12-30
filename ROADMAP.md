# Roadmap — endmii

_Dernière mise à jour : 2026-12-30T20:25:24+01:00_

Cette page contient uniquement les objectifs ouverts. L'historique détaillé se consulte dans Git.

- [-] **6b · Qualification externe** (`BLOCKED` — 2026-12-16T22:09:14+01:00)
  - PUT et DELETE de politique refusés (403). Reprendre T02/T03 sur le seul bucket autorisé avec des identités par préfixe et un audit indépendant.
- [-] **22 · Essai Android sur téléphone** (`BLOCKED` — 2026-12-25T14:54:07+01:00)
  - RC58 signée et vérifiée statiquement, émulateur Android 15 déjà validé. Aucun téléphone disponible. Reprendre sur Android physique autorisé pour mise à jour, lecture, veille et réouverture.
- [-] **71 · Lecture MKV et AVI, ouverture du Drive et qualification multiplateforme** (`BLOCKED` — 2026-12-17T18:04:05+01:00)
  - Les nouveaux décodeurs sont en place. Qualification du film réel et de Debian, Windows, Android en attente de matériel et de médias représentatifs. Reprendre en cas de retour de test.
- [ ] **94 · Référence RC17 et compatibilité** (`IN_PROGRESS` — 2026-12-18T14:30:57+01:00)
  - c50cbe4, 6 tests ciblés réussis. Compléter BASE-04 T01–T24 et BASE-06 avec exports Windows natifs et coffres peuplés.
- [ ] **96 · Comptes et autonomie** (`IN_PROGRESS` — 2026-12-18T15:39:37+01:00)
  - bb4ffa6, 58 tests Node, 20 suites Chromium et upgrade RC17 réussis, deux ports simulés. Reste la qualification native AUTH-13 et 16, trousseaux et copies déléguées.
- [ ] **97 · Drive rapide et synchronisation** (`IN_PROGRESS` — 2026-12-18T15:57:21+01:00)
  - bd55d5e, 480 comparaisons moteur sans divergence, 20 navigations sur 300 entrées, 89 tests Node et 15 parcours Chromium. Restent mesures réelles et retrait ciblé hors sondage, pas d’index global.
- [ ] **98 · Partage commun** (`IN_PROGRESS` — 2026-12-18T15:48:19+01:00)
  - 5bdfb1a. T10–T15 simulés, délégation non prouvée bloquée sur portable et bureau. Reste la qualification IAM et des associations natives. Ne pas activer les dossiers évolutifs sans preuve.
- [-] **101 · Migrations, qualification et publication** (`BLOCKED` — 2026-12-18T19:16:26+01:00)
  - Préversion partielle RC18 de cinq distributions et SHA256SUMS autorisée et vérifiée sur 303efdb. Le lot complet requiert la clé de signature Android déverrouillée et les qualifications externes. Reprendre la validation complète avec ces moyens.
- [ ] **95 · Lecture détachée et permissions** (`IN_PROGRESS` — 2026-12-18T17:34:20+01:00)
  - Mesures reprises après saturation de la mémoire. Écoutes propriétaire et invité et playlist Chromium ca2f4af, WebView 874d3eb Android 15 isolé. Aucune durée incomplète ne vaut réussite.
- [-] **99c · Distribution Web unique** (`BLOCKED` — 2026-12-18T17:34:20+01:00)
  - 6546552, T19 et T22 locaux, Linux reproductible et Windows vérifié. Le certificat de distribution RC17 nécessite le mot de passe externe indisponible. Reprendre dès accès protégé au trousseau, signer puis vérifier la continuité et la mise à niveau.
- [ ] **100c · Extensions P2** (`PENDING` — 2026-12-18T15:11:47+01:00)
  - AUTO-07 à 10 après isolation des comptes, restauration testée, politique de mise à jour et mesures réseau, batterie et stockage. AppImage et MSIX après qualification des distributions existantes et signature.
- [-] **102 · Diagnostic RC18 — lecture, journal et fiabilisation multiplateforme** (`BLOCKED` — 2026-12-18T21:56:02+01:00)
  - Correctifs locaux intégrés. Qualification acoustique, récepteurs physiques, Windows, téléphone, gestionnaire HTTPS et IAM à reprendre sur appareils et environnement de qualification disponibles.
- [-] **103 · Import Fedora et codes indépendants du site** (`BLOCKED` — 2026-12-18T22:30:02+01:00)
  - 741207d, DNF neuf et mise à jour validés en conteneurs Fedora 44 et 45, arbre et empreintes validés avec pont GTK sur hôte. Bubblewrap imbriqué indisponible. Reprendre le dialogue depuis le menu Wayland physique et les essais sur Windows, téléphone et stockage de qualification dès disponibilité.
- [-] **Audit RC27 · Qualification Android, TV et livraison** (`BLOCKED` — 2026-12-20T19:20:31+01:00)
  - Pas d’ID ni de TV ou téléphone de qualification disponibles. Héberger le récepteur GUUU HTTPS, enregistrer son ID Google Cast, configurer séparément le RPM 27 et le site Web. Vérifier association, débit, confidentialité LAN et arrêt sur TV réelle, depuis Chrome Android, PWA et Fedora. Aucun repli en clair.
- [-] **105 · Media Center V2, qualification sur appareils et parité complète** (`BLOCKED` — 2026-12-21T00:22:06+01:00)
  - Comparer le serveur UniversalMediaCenter complet une fois configuré sur corpus commun, puis tester un téléphone et une installation Fedora. Déjà vérifiés en RC31 : API publiques, trois modules de référence hors base, six racines, 108 positions et 24 bonus. Voir MEDIA_V2.md.
- [-] **106 · RC32 — Catalogue V3, connexion et Cast** (`BLOCKED` — 2026-12-21T01:11:58+01:00)
  - RC32 locale c845696. Reprendre sur TV avec ID Cast enregistré, PWA installée, téléphone et trousseaux réels. Site public inaccessible lors du contrôle. Vérifier les codecs, l’autonomie et les deux profils sur ces cibles. Voir MEDIA_V2.md.
- [ ] **107 · Écarts techniques de l’audit V3** (`PENDING` — 2026-12-21T01:11:58+01:00)
  - Prévoir la conversion vidéo progressive côté émetteur quand la TV refuse le codec, avec générations de segments et reprise à une image clé. Étudier la mutualisation persistante des fiches, la couverture Commons automatique et la migration simultanée de deux appareils. Isoler les neuf ouvertures IndexedDB du lanceur Windows simulé, reproductibles sur RC31.
- [-] **112b · Recette V5 sur installation et corpus d’origine** (`BLOCKED` — 2026-12-21T03:11:33+01:00)
  - Corpus ZIP de l’audit absent et aucune installation personnelle de test disponible dans cette recette isolée. Reprendre avec le kit original et un profil de qualification autorisé pour la PWA installée, le RPM installé et les métadonnées réelles. Comparatif synthétique et limites dans MEDIA_V2.md.
- [-] **RC39 · Qualification sur bibliothèque représentative et appareils** (`BLOCKED` — 2026-12-21T15:47:28+01:00)
  - Aucune copie de test représentative autorisée ni téléphone Android connecté. Reprendre avec une copie restaurable, un stockage de test et trois installations Web, Fedora et Android. Vérifier les fournisseurs, les visuels, les conflits et le retour arrière décrits dans MEDIA_V2.md.
- [-] **Partage autonome · qualification externe avant activation** (`BLOCKED` — 2026-12-21T22:30:48+01:00)
  - Aucun bucket jetable ni couple de droits réels provisionné pour cette mission hors production. Reprendre avec ressources isolées expressément autorisées, témoin répliqué et proxy HTTPS de laboratoire, puis vérifier restauration et clients installés. Garder la création désactivée. Voir PARTAGE_RECETTE.md.
- [-] **Cloud 7 · Option DOCX** (`BLOCKED` — 2026-12-30T18:56:48+01:00)
  - Prévol sur 32 archives synthétiques. Édition suspendue faute de corpus réel, Word, LibreOffice et décision de licence. Reprendre selon tests/docx/README.md.
- [-] **Cloud · Qualification du service réel** (`BLOCKED` — 2026-12-30T18:42:07+01:00)
  - Aucun environnement OIDC/MFA, PostgreSQL et S3 de qualification fourni. Reprendre avec identités fictives et infrastructure isolée autorisée, vérifier distribution des clés et réconciliation des droits avant activation.
- [-] **Cloud · Qualification des distributions** (`BLOCKED` — 2026-12-30T18:54:12+01:00)
  - Appareils Windows et Android, BrowserOS et chaîne de signature non disponibles. Reprendre sur installations autorisées avec la recette tests/CLOUD_QUALIFICATION.md et une revue indépendante.
- [ ] **Cloud · Intégration du client collaboratif portable** (`PENDING` — 2026-12-30T20:25:24+01:00)
  - Extraire les modules navigateur réutilisables de tests/team vers le client portable. Partager les parcours Documents et équipe derrière une option locale désactivée par défaut, sans fuite de session ni activation distante. Préserver les contrôles de distribution.
