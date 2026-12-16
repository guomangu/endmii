# Entrée privée guuu.fr

Servir ces trois fichiers à la racine HTTPS, séparément du site public de téléchargement. Charger `gate.js` avant tout autre script. Sans fragment valide, aucune API n’est appelée. La passerelle vérifie la session puis sélectionne uniquement les ressources Vite attendues dans la réponse de `/client`. Les fichiers `/assets/` doivent être accessibles sans jeton.

Configurer la CSP sur le serveur avec les scripts et styles de même origine et les URL blob pour images et médias. Désactiver les journaux de requêtes sensibles et la mise en cache des réponses privées. Vérifier `node --check gateway/gate.js`, puis le refus d’un accès révoqué.
