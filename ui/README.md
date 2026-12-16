# Interface de bureau

Depuis ce dossier, utiliser Node.js 22.12+ et npm. Exécuter `npm ci`, puis `npm run build` pour contrôler TypeScript et produire les ressources locales de Tauri. Les dossiers `node_modules/` généré par npm et `dist/` généré par Vite sont exclus de Git. La police Manrope et les icônes sont intégrées à la compilation.

`npm run dev` ouvre le service Vite sur http://127.0.0.1:1420 uniquement. Dans un navigateur, vérifier la recherche, les filtres et le dialogue de création. Cet aperçu ne charge ni ne simule les fichiers. Arrêter Vite après la revue.

`main.ts` initialise Vue. `App.vue` limite les commandes au coffre local et filtre les entrées en mémoire. `style.css` adapte le bureau aux petites fenêtres. Dans Tauri, vérifier le déverrouillage, la création de dossiers, l’import, l’actualisation, la lecture vidéo puis le verrouillage sur un profil de test. La lecture utilise le protocole guuu-media avec un identifiant opaque et dépend des codecs de la WebView. Aucun accès S3 dans cette interface.
