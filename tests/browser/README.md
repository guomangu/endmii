# Aperçu web

Depuis `ui/`, lancer `npm ci && npm run build && npx vite preview --host 127.0.0.1 --port 1420 --strictPort`. Dans un autre terminal sous `tests/browser/`, lancer `npm ci`, puis `npx playwright install chromium --only-shell` si Chromium manque, et `npm test`. npm génère `node_modules/`, ignoré par Git.

`preview.mjs` utilise Chromium à 1440 × 900 et 390 × 844. Il contrôle la largeur, la recherche, les filtres et la fermeture du dialogue de création. L’aperçu doit signaler les limites natives et empêcher la création. Aucun fichier ni appel Tauri n’est simulé. Le stockage, l’import et le coffre exigent une validation native séparée.
