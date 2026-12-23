# Proposition de calcul des redevances

> **PROJET SOUMIS À VALIDATION — SANS EFFET CONTRACTUEL.** Montants, définitions et délais proposés uniquement; validation du titulaire et revue juridique nécessaires. Cette page n’est pas un mécanisme de facturation et n’accepte aucun paiement.

## Règle de calcul proposée

- Période : année civile, du 1er janvier au 31 décembre.
- Recettes admissibles : recettes encaissées en euros HT attribuables à la commercialisation de GUUU, nettes des remboursements documentés. Aucun salaire, coût d’hébergement, commission ou autre frais ne serait déduit.
- Franchise : 10 000 € par année civile et par Exploitant, cumulée sur toutes ses offres concernées.
- Taux : 5 % sur la seule portion cumulée dépassant la franchise.
- Arrondi : décimales exactes puis arrondi au centime; le demi-centime est arrondi au centime supérieur.
- Montant trimestriel : redevance cumulée depuis janvier moins les montants déjà comptabilisés pour la même année. Les impayés restent suivis séparément.
- Solde négatif après remboursement : avoir selon les modalités ci-dessous.
- Échéance proposée : déclaration et paiement sous 30 jours après la fin du trimestre.

```text
redevance cumulée = arrondi_centime(0,05 × max(0, recettes admissibles cumulées depuis janvier − 10 000 €))
```

Une personne physique ou morale constitue un Exploitant. Deux sociétés sous contrôle commun majoritaire restent distinctes si elles exploitent des offres indépendantes. Pour une même offre sous contrôle commun, le vendeur final agrège les encaissements du groupe et les refacturations internes sont exclues. En revente, seul le vendeur au client final déclare le prix final, sur justificatif de la chaîne de vente. Le mandataire qui encaisse pour autrui rattache la vente au mandant.

Les abonnements, la publicité directement liée au service et les dons donnant droit à un accès ou une copie entrent dans les recettes. Les dons sans contrepartie et les prestations autonomes de conseil, installation et maintenance sans fourniture payante de copie ou d’accès sont exclus. Pour un ensemble, appliquer le prorata des prix séparés HT pratiqués, sinon convenir par écrit de la ventilation avant vente. Convertir chaque encaissement au dernier cours de référence BCE disponible à cette date, sinon au taux bancaire documenté. Arrondir la part en euros au centime, demi-centime vers le haut. Un remboursement documenté corrige l’année de vente au taux initial. Émettre un avoir pour le trop-perçu, imputable sur la prochaine facture ou remboursable sous 30 jours à défaut de facture. Aucun double comptage.

Jusqu’à 10 000 € inclus, l’autorisation commerciale limitée relève de la licence publique définitive. Signer avant tout dépassement prévisible. En cas de dépassement imprévu, suspendre les nouvelles ventes et extensions payantes, prévenir le titulaire sous 10 jours calendaires et demander une régularisation écrite sous 30 jours calendaires après franchissement. Seul un accord signé précisant la date de couverture peut régulariser la période écoulée. Sans accord à cette échéance, cesser les usages excédant la permission publique. Le dépassement ne vaut jamais signature. Un forfait ne remplace la redevance que si un écrit signé le stipule expressément pour des offres et périodes identifiées.

Exemple de remboursement tardif. Sur 20 000 € déjà déclarés, un remboursement de 2 000 € ramène la redevance de 500 € à 400 €. L’avoir de 100 € corrige l’année initiale.

## Repères annuels

| Recettes admissibles cumulées HT | Redevance cumulée proposée |
|---:|---:|
| 0 € | 0 € |
| 10 000 € | 0 € |
| 10 100 € | 5 € |
| 20 000 € | 500 € |
| 50 000 € | 2 000 € |
| 100 000 € | 4 500 € |
| 1 000 000 € | 49 500 € |

## Exemple trimestriel

Recettes supplémentaires de 6 000 €, 7 000 €, 0 € et 12 000 € :

| Trimestre | Cumul admissible | Redevance cumulée | Déjà comptabilisé | Montant du trimestre |
|---|---:|---:|---:|---:|
| T1 | 6 000 € | 0 € | 0 € | 0 € |
| T2 | 13 000 € | 150 € | 0 € | 150 € |
| T3 | 13 000 € | 150 € | 150 € | 0 € |
| T4 | 25 000 € | 750 € | 150 € | 600 € |

Total annuel proposé : **750 €**. Au 1er janvier suivant, le cumul repart de zéro. Exemple arithmétique seulement, sans effet contractuel.

## Formulaire privé vierge

Ne pas publier de déclaration client, justificatif, nom de client ou coordonnée bancaire dans le dépôt ou une issue publique. Le formulaire final serait transmis par un canal privé convenu.

```text
> Projet soumis à validation — formulaire fictif, sans effet contractuel.

Exploitant légal : {{EXPLOITANT}}
Référence du contrat : {{CONTRAT}}
Année civile : {{ANNEE}}
Trimestre : {{TRIMESTRE}}
Devise de tenue des comptes : {{DEVISE}}

| Offre | Recettes HT encaissées | Part GUUU | Remboursements documentés |
|---|---:|---:|---:|
| {{OFFRE}} | {{MONTANT}} | {{MONTANT}} | {{MONTANT}} |

Recettes admissibles du trimestre : {{MONTANT}}
Recettes admissibles cumulées depuis janvier : {{MONTANT}}
Franchise annuelle consommée : {{MONTANT}}
Redevance cumulée recalculée : {{MONTANT}}
Redevances déjà comptabilisées pour l’année : {{MONTANT}}
Solde du trimestre ou avoir à traiter : {{MONTANT}}
Attestation par une personne habilitée : {{NOM_QUALITE}}
Date : {{DATE}}
```

Le formulaire ne demande ni contenu de coffre, ni identifiant S3, ni donnée sur les utilisateurs finaux.
