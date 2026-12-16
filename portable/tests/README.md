# Vérification du client portable

Depuis la racine avec Node 22.23.4, lancer `node --test portable/tests/pure.mjs`. Le test vérifie les enveloppes de compte et de récupération, le refus des données altérées ou déplacées entre contextes, un vecteur SigV4 synthétique et la convergence du journal. Aucun fournisseur contacté.

Avec Playwright et Chromium installés selon `tests/browser/README.md`, servir les fichiers statiques de `portable/` sous `http://127.0.0.1:1420/portable/`. Exécuter `node portable/tests/form.mjs`. Le test vérifie les trois modes du formulaire à 320, 390 et 1440 pixels. Il bloque les requêtes autres que les ressources locales du client et ne soumet aucun identifiant.

À 390 pixels, Playwright vérifie aussi la dérivation Argon2id et le déchiffrement WebCrypto dans Chromium avec une enveloppe éphémère.

Le journal est relu dans les deux sens pour vérifier les listes concurrentes, les préférences et l’historique, y compris les reprises anciennes sans date. À chaque largeur, Chromium génère un PNG en mémoire puis décode sa miniature JPEG de 256 × 128 pixels. Un type incohérent et un SVG doivent rester sans miniature.
La détection MediaSource est vérifiée avec les codecs WebM VP8 et Opus explicites, sans téléchargement de média.

Les tests Node vérifient aussi les pistes SRT et WebVTT voisines, le retrait des balises, le rejet des directives et les plafonds de taille UTF-8, de lignes et de répliques. Ils contrôlent les durées et dimensions à la création et à la mise à jour des fichiers, le refus sur dossier et la résolution des écritures concurrentes.

Avec le même serveur local et FFmpeg incluant libvpx, lancer `node portable/tests/media.mjs`. Un clip WebM temporaire de trois secondes est généré sous ce dossier puis effacé. Chromium en mesure la durée et les dimensions, rejette une liste déguisée et vérifie à une seconde le texte français, le passage à l’anglais et la désactivation. Le test appelle les composants du lecteur sur un véritable élément vidéo sans ouvrir de compte.
