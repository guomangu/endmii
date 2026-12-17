# Compagnon de lecture GUUU

Le serveur Rust embarque directement `index.html`, `app.js` et `style.css`. Le navigateur reçoit une liste à plat des fichiers copiés sur S3 et les données de lecture depuis le bureau. Aucun accès direct au fournisseur. Les contrôles natifs audio et vidéo dépendent des codecs du navigateur.

Utiliser le lien temporaire fourni par le bureau. Le script retire immédiatement le fragment de l’adresse et conserve le jeton en mémoire. Les requêtes de bibliothèque, d’aperçu et de ticket utilisent un en-tête Bearer. Le média utilise un ticket propre au fichier. Ne pas journaliser ni partager ces URL. Le client ne crée aucun stockage persistant. **Quitter** demande l’arrêt du serveur par `POST /end` authentifié avec `keepalive`, puis efface la vue locale. En l’absence de confirmation, fermer la session depuis le bureau. Quitter l’onglet sans ce bouton efface uniquement la vue locale. Un rechargement exige un nouveau lien. La limite locale est de dix minutes après ouverture, la session du serveur peut se terminer plus tôt.

Depuis ce dossier, vérifier la syntaxe avec `node --check app.js`. Sur une session de test dédiée, contrôler la recherche sans accents, les catégories et le tri sur écran étroit. Ouvrir un texte contenant du balisage littéral, un document bureautique en texte seul, une image et un PDF de deux pages. Tester le saut dans un média puis Échap et la fermeture. Vérifier la suppression du fragment, l’expiration et le refus après verrouillage du bureau. Ne conserver ni captures ni journaux contenant de jeton ou de ticket.

**Clair** et **Sombre** changent la bibliothèque et les lecteurs. Sur une session valide, le bureau conserve uniquement ce choix dans `companion-theme` dans le dossier de configuration de l’application. Les ports changent entre ouvertures. Le navigateur n’a donc pas à conserver la préférence. Le serveur lit le choix sur `GET /theme` et accepte uniquement `POST /theme/light` ou `POST /theme/dark` avec origine locale exacte, jeton valide et corps vide. Le coffre reste en lecture seule. Sans session, le thème s’applique seulement à la page ouverte.

Déplier **Filtrer les métadonnées** pour combiner plusieurs critères de clé et de valeur sur la sélection. **Réinitialiser** retire ces critères. Ouvrir un fichier puis **Métadonnées** pour consulter les champs par source, y compris les éléments répétés. Le compagnon lit uniquement les fiches du bureau et n’interroge aucun fournisseur.

Le lecteur présente les pistes FFprobe et les sous-titres SRT/VTT de la bibliothèque S3. Les commandes de lecture des pistes nécessitent le jeton de session. Le compagnon n’envoie ni média ni URL à un service de conversion. Le bureau exécute FFmpeg. Pour les sources dépassant 256 Mio, `windows.js` partage l’horloge du média avec une piste audio secondaire et précharge la fenêtre suivante. Le bureau réutilise ce module via la déclaration TypeScript `windows.d.ts`. Vérifier **Source originale**, le changement de langue après déplacement et **Désactivés** pour les sous-titres.

## Contrôles de session et limites

Le compagnon vérifie la disponibilité du bureau par une lecture authentifiée de `/ping` à l’ouverture, toutes les 15 secondes et au retour au premier plan. La réponse indique les secondes restantes et raccourcit le compte à rebours local si nécessaire. Deux échecs consécutifs (délai de 8 secondes chacun) ferment la vue. Une réponse 401 ou 403 la ferme immédiatement. Les navigateurs peuvent suspendre les minuteurs en arrière-plan. Un bureau saturé peut provoquer une fermeture anticipée. Le délai local ne prolonge jamais celui du serveur.

Vérifier sur une session jetable les bascules de thème, le tri, la soumission par Entrée des filtres, la réinitialisation, les erreurs de lecture avec **Réessayer** et la navigation PDF sur petit écran. Après un saut pendant le chargement des sous-titres internes longs, le compagnon écarte la fenêtre devenue obsolète et demande la position courante. Une latence reste possible pendant cette nouvelle demande. La disponibilité des pistes internes dépend de l’analyse FFprobe du bureau. Les sous-titres externes restent proposés sans analyse.

Pour les pistes audio par fenêtres, la vidéo originale reste muette. Utiliser **Couper le son de la piste** et **Volume de la piste audio** sous la vidéo. Un saut peut imposer d’attendre la fin de l’extraction précédente.

Dans **Mon Drive**, les catégories sont placées à gauche dès 900 px et passent au-dessus de la liste sur les écrans étroits. Vérifier la visibilité de **Lecture seule** et du temps restant à chaque largeur.

## Lecteur

La file parcourt tous les formats prévisualisables des résultats filtrés et triés au moment de l’ouverture. Les flèches autour de la liste changent de fichier. Les boutons sous un PDF changent de page. Les images, pages PDF et textes acceptent les touches `+`, `-` et `0` pour zoomer ou ajuster.

Sur un média, tester `J` et `L` pour reculer ou avancer de dix secondes, `K` pour lire ou suspendre, puis la vitesse et le plein écran vidéo si disponible. Ces raccourcis laissent la priorité aux sélecteurs. La position des médias reste en mémoire pour la session et disparaît à la fin de la piste ou de la session. À 320 px et sur bureau, vérifier la file, la reprise après fermeture, puis l’effacement après verrouillage.

**Réduire le lecteur** laisse la bibliothèque accessible sans recréer le média. Tester recherche, restauration et fin de session en cours de lecture. Dans `windows.js`, le compagnon et Vue partagent les commandes Media Session (lecture, pause, arrêt, déplacement), avec « GUUU » comme seul titre système, et le sélecteur natif **Diffuser**. La disponibilité du récepteur et la prise en charge des sources locales dépendent du moteur. Aucun lien à copier. Les commandes disparaissent à la fermeture ou à la révocation de la session.
