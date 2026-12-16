# Vérification du client portable

Depuis la racine avec Node 22.23.4, lancer `node --test portable/tests/pure.mjs`. Le test vérifie les enveloppes de compte et de récupération, le refus des données altérées ou déplacées entre contextes, un vecteur SigV4 synthétique et la convergence du journal. Aucun fournisseur contacté.

Avec Playwright et Chromium installés selon `tests/browser/README.md`, servir les fichiers statiques de `portable/` sous `http://127.0.0.1:1420/portable/`. Exécuter `node portable/tests/form.mjs`. Le test vérifie les trois modes du formulaire à 320, 390 et 1440 pixels. Il bloque les requêtes autres que les ressources locales du client et ne soumet aucun identifiant.

À 390 pixels, Playwright vérifie aussi la dérivation Argon2id et le déchiffrement WebCrypto dans Chromium avec une enveloppe éphémère.
