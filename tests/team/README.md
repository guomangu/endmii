# Coédition de texte · laboratoire local

Depuis la racine, avec Node 22.23.4 et npm, exécuter le scénario complet. Le module intégré `node:sqlite` émet un avertissement expérimental sur cette version.

```bash
npm ci --prefix tests/team --ignore-scripts --no-audit
node --test tests/team/demo.mjs tests/team/permissions.test.mjs
```

[demo.mjs](demo.mjs) génère les identités et les clés de test, lance un processus distinct sur un port aléatoire de `127.0.0.1` et supprime son répertoire temporaire à la fin. Ne fournir ni compte, ni fichier personnel, ni configuration de production. Les dépendances npm sont enfermées dans ce dossier et `node_modules/` est exclu de Git. Rien ne rejoint les distributions RC58.

## Essai interactif

Après l’installation ci-dessus, exécuter `node tests/team/interactive.mjs` puis ouvrir dans Chromium l’adresse locale affichée. Utiliser une seule page avec des données fictives. Chaque lancement crée trois appareils de test et une nouvelle note vide. Les trois éditeurs partagent la même page, avec un contrôleur qui peut révoquer les appareils. Ils ne représentent pas trois comptes authentifiés.

1. Écrire dans la première carte et vérifier que les deux autres reçoivent le texte.
2. Passer le deuxième appareil hors ligne. Ajouter un mot à la fin de sa copie. Ajouter un autre mot au début de la première. Reconnecter le deuxième appareil et comparer les trois textes.
3. Déconnecter le troisième, saisir une modification locale, puis révoquer son accès. Les deux premiers continuent sous la nouvelle époque. Le troisième garde sa copie antérieure et peut l’exporter en TXT. Une révocation est refusée si un autre appareil hors ligne a des écritures en attente. Le reconnecter avant de recommencer.
4. Les exports sont en clair. Télécharger les copies à conserver avant de couper le processus avec Ctrl+C. Un rechargement retrouve seulement l’état transmis au processus encore actif. Les saisies non envoyées peuvent être perdues.

[Le contrôleur](interactive.mjs) sert trois ressources locales et les commandes JSON sur un port aléatoire de boucle locale. Il vérifie Host, Origin et le jeton anti-CSRF. La page et ce contrôleur ont accès aux trois textes en clair. **Ce mécanisme n’isole pas les utilisateurs du poste les uns des autres.** Un autre processus local peut ouvrir la page. Ne pas partager le port ni y accéder par un proxy.

[La session](session.mjs) transforme les changements en opérations sur trois vrais clients Yjs dans le processus du contrôleur. Le relais tourne dans un processus distinct avec SQLite en mémoire, sans clé privée ni clé de contenu. La coupure suspend les échanges d’un client avec le relais. La page continue de joindre le contrôleur. Les files de ce scénario sont volatiles. Les essais sur disque restent séparés dans la démonstration automatisée.

[Le test Playwright](../browser/team.mjs) se lance avec `node tests/browser/team.mjs` après installation de Chromium et des dépendances du navigateur. Il utilise uniquement de nouvelles sessions de test.

## Résultats attendus

1. Trois éditeurs travaillent hors ligne. Un accusé est perdu et le processus s’arrête brutalement. Après reprise sur le même SQLite et répétition de l’envoi, chaque texte contient une fois les trois contributions. L’autre entreprise utilise les mêmes noms d’espace, de document et d’appareil sans lire les contributions.
2. Un retrait bloque les publications jusqu’à la rotation. L’appareil révoqué conserve sa saisie en attente et ne peut plus lire ou écrire, y compris après un second arrêt. Les autres clients reprennent les opérations des deux époques. Une vérification recherche les témoins de texte et les jetons dans les fichiers SQLite.
3. Les appels hors périmètre, les droits insuffisants et le réemploi d’une opération avec des octets différents sont rejetés. Un message altéré ou une séquence discontinue arrête le client avant avancement du curseur.
4. Deux appareils remplacent et suppriment des caractères au même moment. Une file chiffrée transmise au client rouvert permet la convergence, y compris pour un emoji.

5. [Un client séparé](offline.mjs) écrit hors ligne et subit un arrêt brutal. La file est rouverte deux fois, avant puis après une réponse perdue. Une seule opération est acquittée et rejouée dans le texte.
6. Deux requêtes acceptent simultanément la même invitation. Une seule réussit. Un sujet différent, un jeton modifié, une invitation annulée ou déjà utilisée et le rejeu après restauration déclarée sont refusés.

## Contrat et limites

[client.mjs](client.mjs) applique les [mises à jour Yjs](https://docs.yjs.dev/api/document-updates) 13.6.33, licence [MIT](https://github.com/yjs/yjs/blob/main/LICENSE). Les modifications de texte sont préparées sur une réplique locale maintenue à jour. En cas d’échec de chiffrement ou de file, elle est abandonnée et reconstruite avant la prochaine édition. Le texte visible ne reçoit la modification qu’après mise en file. La file contient les mises à jour chiffrées avec [crypto.js](../../portable/crypto.js). Chaque enveloppe lie organisation, espace, document, génération, canal, appareil, époque, opération et version. Une saisie est limitée à 640 Kio et le message chiffré à 675 000 octets. Le client tire les événements par pages de 128. Le curseur désigne la réception continue des enveloppes validées. Yjs gère les dépendances internes. Aucun instantané ni purge, la reconstruction relit tout le flux.

[relay.mjs](relay.mjs) accepte seulement des POST JSON locaux sans Origin, avec jeton Bearer. [store.mjs](store.mjs) utilise SQLite et des transactions immédiates sur un seul hôte. L’accusé suit la validation de la transaction. Le stockage contient les empreintes des jetons, les métadonnées en clair et les contenus chiffrés. Les lecteurs consultent, les commentateurs écrivent dans le canal de commentaires, les éditeurs écrivent aussi le texte. Seul un administrateur peut retirer un autre appareil ou avancer l’époque. L’initialisation passe par une ligne JSON sur l’entrée standard du processus. Une session HTTP ne conserve aucun droit entre requêtes.

[signatures.mjs](signatures.mjs) utilise Ed25519 via Node pour signer le contenu chiffré et son contexte, avant attribution du numéro de réception. Le relais et les clients vérifient ces signatures. Le scénario fournit à chaque client un annuaire de confiance distinct par document et entreprise. La signature d’acceptation lie l’appareil, le sujet, la portée, l’époque, l’invitation et le nouveau jeton. L’administrateur doit connaître la clé publique du destinataire. Le service n’établit pas l’identité civile du sujet.

[outbox.mjs](outbox.mjs) conserve les enveloppes chiffrées et signées par appareil et génération dans une base SQLite distincte. Les clés et jetons de test sont réinjectés par le scénario. La file par défaut reste volatile si le client ne reçoit pas cette base. Une ancienne époque interdit la republication implicite. La révocation ne peut effacer ce que le destinataire a déjà obtenu.

**Restauration.** Après retour à une sauvegarde ancienne, le lanceur doit ajouter `--restored` à la commande du relais. Le test impose la quarantaine durable avant toute écoute et vérifie son maintien au prochain démarrage. Cette procédure ne détecte pas un remplacement silencieux de la base. La réconciliation avec une autorité à jour et la levée de quarantaine restent hors du laboratoire.

**Limites.** Le scénario provisionne les appareils, les clés par époque et le répertoire de vérification. Le relais reste responsable des séquences et des autorisations. OIDC/MFA, distribution et récupération des clés, conservation dans les trousseaux, réplication PostgreSQL et déploiement public restent à qualifier. Le service ne rejoint ni les routes de publication ni le coffre personnel.

## Charge et limites du relais

Le [test des permissions](permissions.test.mjs) exerce les rejets HTTP, les champs inattendus et la reprise de quarantaine. Chaque message persistant doit contenir uniquement les champs du protocole. Ce contrôle ne peut pas empêcher un client autorisé de placer du texte dans un champ permis. Le relais connaît les identifiants, les époques et la taille des messages.

Lancer `node tests/team/load.mjs` séparément sur un hôte disponible. [Le banc](load.mjs) crée un répertoire temporaire par scénario, puis le retire après fermeture de la base. Il émet six lignes JSON. Voir [les mesures et leur portée](../CLOUD_QUALIFICATION.md). Les avertissements de Node sur SQLite sont attendus.
