# Entrée privée de guuu.fr

La route /portable/ sert le [client S3](../portable/README.md). POST /portable/profile reçoit une capacité aléatoire dérivée du mot de passe et une enveloppe opaque, jamais les accès S3 en clair. Le registre SQLite privé sous ~/.local/share/guuu-gateway contient les empreintes des capacités et les enveloppes. Prévoir une sauvegarde privée indépendante. Perdre le registre laisse l’accès direct intact. Le proxy doit préserver Origin et Content-Type et ne pas consigner les corps. Les origines admises sont guuu.fr, l’origine locale Android et la boucle IPv4 des applications. Le registre accepte au maximum 4 096 fiches et 128 créations par heure. Cette limite partagée ne constitue pas un contrôle d’admission. Avant ouverture générale, limiter également le débit au niveau du frontal et surveiller la capacité.

`guuu.py` utilise Python 3 standard. Il reste disponible quand le bureau est fermé. `index.html`, `gate.css` et `gate.js` composent alors la page d’accès. Sans fragment valide, aucun appel au coffre ne part. Avec un lien distant valide, le script retire le fragment, vérifie la session, charge le build Vue embarqué par le bureau et lui transmet le jeton en mémoire une seule fois.

## Configuration sur le poste du bureau

Utiliser le même compte pour l’application et le service. Depuis la racine du dépôt, sur le poste choisi pour le déploiement uniquement, copier les ressources et l’unité puis activer le service.

```bash
install -d -m 700 "$HOME/.local/lib/guuu-gateway" "$HOME/.config/systemd/user"
install -d -m 700 "$HOME/.local/lib/guuu-gateway/portable"
install -m 600 portable/{*.js,*.css,index.html,LICENSE.hash-wasm} "$HOME/.local/lib/guuu-gateway/portable/"
install -m 600 gateway/{guuu.py,index.html,gate.css,gate.js} "$HOME/.local/lib/guuu-gateway/"
install -d -m 700 "$HOME/.local/lib/guuu-gateway/portable"
install -m 600 portable/{*.js,*.css,index.html,LICENSE.hash-wasm} "$HOME/.local/lib/guuu-gateway/portable/"
install -m 600 gateway/guuu-gateway.service "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now guuu-gateway.service
```

Après mise à jour, redémarrer l’unité avec `systemctl --user restart guuu-gateway.service`. Pour l’arrêter durablement, utiliser `systemctl --user disable --now guuu-gateway.service`. Une unité utilisateur nécessite un gestionnaire de session actif.

## Contrat du proxy HTTPS

Le service écoute en IPv4 sur `0.0.0.0:8888` et accepte par défaut uniquement la boucle locale. Pour un proxy WireGuard, ajouter avec `systemctl --user edit guuu-gateway.service` une section `[Service]` contenant `Environment=GUUU_PROXY_PAIR=192.0.2.1,192.0.2.4`. Remplacer les deux exemples par les IPv4 exactes du proxy puis du poste dans le tunnel. Redémarrer le service. Tester un GET externe, comparer la page avec index.html et vérifier le refus de /client sans autorisation. Ne pas accepter un sous-réseau entier.

Le proxy HTTPS doit joindre l’adresse du poste dans le tunnel sur le port 8888 ou `127.0.0.1:8888` sur ce poste, valider le domaine, imposer `Host: guuu.fr` et remplacer toute indication du client par `X-Forwarded-Proto: https` après terminaison TLS. Conserver Origin, Authorization et Range. Origin doit être exactement `https://guuu.fr` pour les POST et dès qu’il est présent. Envoyer les corps JSON avec Content-Length sans encodage de transfert. Les commandes acceptent au plus 1 Mio. Le relais limite la concurrence à 16 connexions et le délai d’inactivité en amont à 120 secondes.

Réserver cette origine à GUUU. Désactiver cache, compression des médias, mise en tampon prolongée, réécriture des chemins et journaux de requêtes. Le proxy termine TLS et voit les contenus en clair, les en-têtes et les tickets temporaires de lecture. Il doit être de confiance. Les API utilisent un jeton Bearer. Le lecteur utilise un ticket secret dans le chemin de même origine `/media/<ticket>`. Aucun lien de session ne doit figurer dans une requête ou un journal. Les sélecteurs et secrets GTK restent sur le poste du bureau.

## Autorisation et limites

Seul **Activer l’accès distant** dans le bureau déverrouillé ouvre le relais. Ce choix donne les pouvoirs du web complet, y compris les exports locaux en clair. Le mode complet local reste exclusif et son lien ne fonctionne pas sur le domaine. Le compagnon local en lecture seule reste séparé. **Quitter**, **Arrêter l’accès distant**, le verrouillage ou trois heures d’utilisation maximum révoquent la session. Fermer un onglet seul ne révoque pas le lien. Une commande déjà engagée peut se terminer.

Le [routage privé](../desktop/src/README.md#relais-https) utilise un port numérique de boucle locale et un secret indépendant. Le service ne reçoit jamais une URL cible du navigateur. Les ressources publiques de la page sont distinctes du [site de téléchargement](../web/README.md). Ni les paquets Linux ni l’archive web ne déploient le service automatiquement.

## Contrôles hors ligne

```bash
systemd-analyze --user verify gateway/guuu-gateway.service
node --check gateway/gate.js
GUUU_TEST_GATEWAY=1 bash tests/native/qualify.sh
GUUU_TEST_GATEWAY=1 bash tests/browser/full.sh
```

Les deux derniers parcours nécessitent un bureau reconstruit après Vue et les prérequis des [tests natifs](../tests/native/README.md) et [Chromium](../tests/browser/README.md). Ils utilisent des ports éphémères, un trousseau jetable et des données synthétiques. Le certificat, le DNS et les règles réelles du proxy de production restent à qualifier sur le poste cible.

Tester depuis la racine avec `python3 -B gateway/test_gateway.py`. Les contrôles utilisent une base éphémère, vérifient les origines, le filtrage WireGuard et l’absence de capacités en clair dans SQLite. Ils ne contactent ni le bucket ni le site public.
