# Interface de bureau

Depuis ce dossier, utiliser Node.js 22.12+ et npm. Exécuter `npm ci`, puis `npm run build` pour contrôler TypeScript et produire les ressources locales de Tauri. Les dossiers `node_modules/` généré par npm et `dist/` généré par Vite sont exclus de Git. La police Manrope et les icônes sont intégrées à la compilation.

`npm run dev` ouvre le service Vite sur http://127.0.0.1:1420 uniquement. Dans un navigateur, vérifier la recherche, les filtres et le dialogue de création. Cet aperçu ne charge ni ne simule les fichiers. Arrêter Vite après la revue.

`main.ts` initialise Vue. `App.vue` limite les commandes au coffre local et filtre les entrées en mémoire. `style.css` adapte le bureau aux petites fenêtres. Dans Tauri, vérifier le déverrouillage, la création de dossiers, l’import, l’actualisation, la lecture vidéo puis le verrouillage sur un profil de test. Aucun accès S3 dans cette interface.

Pour une vidéo de 8 Mio ou moins, `preview_video` renvoie les octets déchiffrés en mémoire à la WebView. Le lecteur utilise une URL Blob temporaire. Au-delà, `open_video` reçoit un identifiant opaque et renvoie une URL temporaire de lecture par plages. L’interface vérifie l’adresse HTTP de boucle locale 127.0.0.1, le port et le chemin. Ne jamais journaliser cette URL contenant le jeton de session. La lecture dépend des codecs de la WebView. Vérifier les deux tailles puis fermer avec Échap ou le bouton Fermer pendant le chargement. La fermeture, les erreurs de lecture et le verrouillage détachent la source et révoquent l’URL Blob ou appellent `close_video`. Les commandes d’ouverture et de fermeture du serveur local sont sérialisées. Vérifier qu’une réponse tardive ne remplace ni ne coupe la vidéo suivante.
