# Proposition de calcul des redevances

> **PROJET SOUMIS À VALIDATION — SANS EFFET CONTRACTUEL.** Montants, définitions et délais proposés uniquement; validation du titulaire et revue juridique nécessaires. Cette page n’est pas un mécanisme de facturation et n’accepte aucun paiement.

## Règle de calcul proposée

- Période : année civile, du 1er janvier au 31 décembre.
- Recettes admissibles : recettes encaissées en euros HT attribuables à la commercialisation de GUUU, nettes des remboursements documentés. Aucun salaire, coût d’hébergement, commission ou autre frais ne serait déduit.
- Franchise : 10 000 € par année civile et par Exploitant, cumulée sur toutes ses offres concernées.
- Taux : 5 % sur la seule portion cumulée dépassant la franchise.
- Arrondi : décimales exactes puis arrondi au centime; le demi-centime est arrondi au centime supérieur.
- Montant trimestriel : redevance cumulée depuis janvier moins les montants déjà comptabilisés pour la même année. Les impayés restent suivis séparément.
- Solde négatif après remboursement : avoir ou report, selon une règle à convenir au contrat.
- Échéance proposée : déclaration et paiement sous 30 jours après la fin du trimestre, à confirmer.

```text
redevance cumulée = arrondi_centime(0,05 × max(0, recettes admissibles cumulées depuis janvier − 10 000 €))
```

Pour une offre groupée, attribuer à GUUU une part documentée, de préférence au prorata des prix de vente séparés publiés. À défaut, les parties devront convenir d’une méthode par écrit. Ne pas compter deux fois une vente. Les sociétés liées, ventes indirectes, dons avec contrepartie, publicité, revendeurs et devises restent à définir.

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
