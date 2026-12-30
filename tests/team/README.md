# Coédition de texte · laboratoire local

Depuis la racine, avec Node 22.23.4 et npm, exécuter le scénario complet. Le module intégré `node:sqlite` émet un avertissement expérimental sur cette version.

```bash
npm ci --prefix tests/team --ignore-scripts --no-audit
node --test tests/team/demo.mjs
```

[demo.mjs](demo.mjs) génère les identités et les clés de test, lance un processus distinct sur un port aléatoire de `127.0.0.1` et supprime son répertoire temporaire à la fin. Ne fournir ni compte, ni fichier personnel, ni configuration de production. Les dépendances npm sont enfermées dans ce dossier et `node_modules/` est exclu de Git. Rien ne rejoint les distributions RC58.

## Résultats attendus

1. Trois éditeurs travaillent hors ligne. Un accusé est perdu et le processus s’arrête brutalement. Après reprise sur le même SQLite et répétition de l’envoi, chaque texte contient une fois les trois contributions. L’autre entreprise utilise les mêmes noms d’espace, de document et d’appareil sans lire les contributions.
2. Un retrait bloque les publications jusqu’à la rotation. L’appareil révoqué conserve sa saisie en attente et ne peut plus lire ou écrire, y compris après un second arrêt. Les autres clients reprennent les opérations des deux époques. Une vérification recherche les témoins de texte et les jetons dans les fichiers SQLite.
3. Les appels hors périmètre, les droits insuffisants et le réemploi d’une opération avec des octets différents sont rejetés. Un message altéré ou une séquence discontinue arrête le client avant avancement du curseur.
4. Deux appareils remplacent et suppriment des caractères au même moment. Une file chiffrée transmise au client rouvert permet la convergence, y compris pour un emoji.

## Contrat et limites

[client.mjs](client.mjs) applique les [mises à jour Yjs](https://docs.yjs.dev/api/document-updates) 13.6.33, licence [MIT](https://github.com/yjs/yjs/blob/main/LICENSE). Les modifications de texte sont préparées sur une copie. La file contient les mises à jour chiffrées avec [crypto.js](../../portable/crypto.js). Chaque enveloppe lie organisation, espace, document, génération, canal, appareil, époque, opération et version. Une saisie est limitée à 640 Kio et le message chiffré à 675 000 octets. Le client tire les événements par pages de 128. Le curseur désigne la réception continue des enveloppes validées. Yjs gère les dépendances internes. Aucun instantané ni purge, la reconstruction relit tout le flux.

[relay.mjs](relay.mjs) accepte seulement des POST JSON locaux sans Origin, avec jeton Bearer. [store.mjs](store.mjs) utilise SQLite et des transactions immédiates sur un seul hôte. L’accusé suit la validation de la transaction. Le stockage contient les empreintes des jetons, les métadonnées en clair et les contenus chiffrés. Les lecteurs consultent, les commentateurs écrivent dans le canal de commentaires, les éditeurs écrivent aussi le texte. Seul un administrateur peut retirer un autre appareil ou avancer l’époque. L’initialisation passe par une ligne JSON sur l’entrée standard du processus. Une session HTTP ne conserve aucun droit entre requêtes.

**Périmètre de confiance.** Les appareils et les clés par époque sont provisionnés par le scénario. Le relais est supposé honnête pour l’attribution des identités et l’ordre. Une clé de groupe ne prouve pas l’identité de l’auteur. Le relais ne peut pas vérifier la distribution de la clé suivante. Un ancien appareil peut relire ce qu’il possédait déjà. Le changement d’époque bloque le rejeu d’une ancienne file, sans la rechiffrer. Le commentaire est un canal de test de droits, sans interface. La file cliente survit à la reconstruction d’un client uniquement si son propriétaire conserve la Map en mémoire.

Ce laboratoire n’implémente ni OIDC/MFA, ni invitation, ni signature d’appareil, ni canal de remise de clés, ni reprise persistante du client après arrêt du processus. Il ne qualifie pas PostgreSQL, la réplication, le réseau public, le déploiement multi-hôte ou la restauration des droits depuis une sauvegarde. Garder le service isolé des routes de publication et du coffre personnel.
