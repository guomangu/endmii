# Couverture des commandes GUUU

Les [commandes de validation](README.md) distinguent trois niveaux. **Isolé** signifie que `full.sh` pilote le binaire et Chromium avec un coffre jetable sans configuration S3. **Aperçu** signifie que `npm test` exécute la vue sans coffre à quatre largeurs, ou teste le compagnon sans lien valide à deux largeurs. **Revue** indique une lecture du code sans exécution de l’action dans ce parcours. Les boutons répétés par ligne ou libellé sont regroupés.

| Surface et action | Niveau | Ce qui est vérifié ou reste à faire |
|---|---|---|
| Bureau · déverrouiller, actualiser, verrouiller | Isolé | Profil neuf, dossiers créés depuis Chromium visibles après actualisation, retour à l’écran verrouillé |
| Bureau · consentement, activer et arrêter le web | Isolé | Activation initialement bloquée, lien privé retiré du navigateur, refus après arrêt et disparition des lignes affichées |
| Web complet · Quitter | Isolé | Nouvelle session distincte, message de fin maintenu et retrait du lien côté bureau |
| Bureau · activer le compagnon, retirer le lien | Isolé | Activation et retrait après arrêt demandé par le compagnon. Bouton Arrêter du bureau en revue uniquement |
| Compagnon · actualiser, rechercher, catégories, tri, ajouter et réinitialiser les critères | Isolé | Interactions sur bibliothèque vide, aucune assertion sur le classement de vrais fichiers |
| Compagnon · thèmes et Quitter | Isolé | Vue mobile, thème clair et sombre, réponse 204 et bibliothèque masquée |
| Diffusion locale · 30 min, 3 h, 12 h | Tauri simulé | Consentement, commandes rapides, pause système et expiration simulées à 320 et 1440 pixels. |
| Vue · Réglages, clair, sombre, fermer, Échap | Aperçu et isolé | Persistance en aperçu et réponses Rust du web complet, absence de débordement horizontal de la page |
| Vue · Mon Drive, Récents, S3, catégories, Partage, retours, Racine S3 | Aperçu | États vides et navigation. Ouverture d’une ligne, fil des sous-dossiers et navigation entre copies distantes en revue |
| Vue · tri par nom, recherche, type, effacer, ajouter, retirer et réinitialiser les critères | Aperçu | Bascule du tri, puces cumulées, liste vide. Le tri d’un corpus réel reste à vérifier |
| Vue · nouveau dossier, annuler, créer | Aperçu et isolé | Annulation, création dans les deux sens et erreur visible sur un nom invalide dans le web complet |
| Vue · connexion manuelle, fichier de connexion, sélectionner, déconnecter | Revue | Vérifier le formulaire natif, la destination manquante et la reconnexion avec deux configurations autorisées |
| Vue · importer, masquer le bilan, copier, confirmer, réessayer et exporter | Revue | En aperçu, actions absentes ou bloquées. Vérifier annulation native, destination et conflits sur profil autorisé |
| Vue · fiche, analyser, rechercher, associer, fermer | Revue | Aucune requête à un fournisseur pendant ces tests |
| Partage · créer, rejoindre, actualiser, lire, déposer du texte ou un fichier, accepter | Revue | L’aperçu vérifie seulement l’absence de formulaires. Nécessite trois profils et un stockage dédié |
| Partage · afficher l’empreinte, rejoindre, révoquer ou annuler | Revue | Vérifier le refus d’une mauvaise empreinte, l’absence de création d’invitation et le bouton Ouvrir Mon Drive sur Linux |
| Diffusion · ouvrir et fermer | Aperçu | Deux thèmes, contrôles inactifs et consentement décoché |
| Diffusion · source, page, découverte, appareil, durée, consentement, démarrer, lecture, pause, arrêt, position, volume | Revue | Pas de découverte réseau. Vérifier sur récepteur isolé |
| Lecteurs · ouvrir, fermer, lecture, pause, position, page précédente et suivante, pistes, volume et sourdine | Revue | Tests unitaires de sélection et extraction séparés. Vérifier le son réel, les sauts et les jonctions de fenêtres sur média long |

Le parcours force une coupure, sans attendre dix minutes ou trois heures. Les largeurs Chromium ne constituent pas une qualification tactile sur appareil physique. Les essais réels du fournisseur et de la diffusion sont documentés séparément dans [DECISION.md](../../DECISION.md).

## Essais complémentaires du 16 décembre 2026

Ces contrôles s’ajoutent aux niveaux de la matrice. Ils utilisent des profils jetables et des fichiers synthétiques sur le vrai stockage de développement. Aucun secret n’est nécessaire aux tests de CI.

| Surface | Parcours constaté |
|---|---|
| Web complet, Chromium | Dossier, réglages sombres, connexion par fichier GTK, sélection de la nouvelle destination, import de quatre fichiers, tri inversé, recherche, filtres dossiers, fichiers, vidéos et codec VP8. Ouverture des métadonnées et du dialogue de diffusion. |
| Lecteur web | WebM sur S3, position à cinq secondes, sélection des pistes françaises et anglaises, mesure de 880 Hz sur la seconde piste, SRT externe, désactivation et reprise. Annulation de l’export puis export comparé octet par octet. Déconnexion et révocation. |
| Compagnon | Avec six chiffrés locaux indisponibles, contrôle du dossier vide dans le bureau, analyse FFprobe sur S3, contrôles des thèmes et filtres du compagnon, tags WAV, lecture audio et vidéo, saut, image, PDF et affichage mobile. Inventaire S3 initial rétabli, aucun multipart en attente. |
| Bureau optimisé | MP4 synthétique de 30 s porté à 257 Mio par ajout de remplissage MP4 pour forcer le traitement par fenêtres. Répliques française et anglaise déjà commencées récupérées à cinq secondes. Piste 2, sourdine, réactivation, volume à 37 % puis lecture au clic, position passée de 5 à 7,1 s. Ce test ne mesure pas la dérive sur un film entier. |
| DLNA | Rygel Playbin isolé, piloté depuis le navigateur et depuis le bureau. Commandes et limites détaillées dans [DECISION.md](../../DECISION.md). |

Absence de validation exhaustive sur les téléviseurs physiques, la saisie manuelle de véritables secrets, les pannes de chaque fournisseur, le partage depuis chaque client et les téléphones physiques. Les essais ne remplacent pas un audit de sécurité.
