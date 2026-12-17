# Décodeurs locaux

Depuis la racine, lancer `bash ui/codecs/build.sh` avec Zig 0.13.0, Make et Python 3. Le script vérifie les sources originales [FFmpeg 7.1.6](https://ffmpeg.org/releases/ffmpeg-7.1.6.tar.xz), compile une sélection de bibliothèques [LGPL 2.1 ou ultérieure](https://ffmpeg.org/legal.html) sans réseau, puis lie le pont C et produit `portable/decoders.js`. Les sources intermédiaires sont temporaires. Pour remplacer les bibliothèques, adapter la version et son empreinte puis reconstruire le client. Vérification du 17 décembre 2026.

Une instance WebAssembly par piste, mémoire maximale de 256 Mio par instance. Seuls les paquets compressés et les images ou échantillons décodés passent le pont. Aucun accès aux fichiers ni aux identifiants. Tester sur des échantillons MPEG-4 Part 2, AC-3, E-AC-3, DTS et MP3. La conversion audio fournit du PCM flottant mono ou stéréo.
