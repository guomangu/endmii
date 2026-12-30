# Aller-retour signé

Le test de reprise appelle le [signataire du navigateur](../../../portable/team/web-signatures.mjs) avec Node.js 22 et une paire Ed25519 éphémère. Le message synthétique atteint 900 000 caractères en Base64. Après reprise du journal, le même module vérifie la signature avec la clé publique relue et refuse un changement de canal. La clé privée reste en mémoire du premier processus Node. Exécuter `bash collaboration/check.sh` depuis la racine.
