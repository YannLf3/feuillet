# ADR 0007 — Inscriptions soumises à validation

**Statut** : acceptée. Modifie l'ADR 0006 : la personne ne crée plus son profil elle-même.

## Contexte
Feuillet est présenté dans un portfolio et utilisé entre proches. N'importe quel visiteur pouvait pourtant ouvrir un carnet et publier, alors qu'une seule personne modère.

## Décision
Une inscription crée une **demande** (`signup_requests`). Un administrateur l'accepte ou la refuse depuis la page de modération. Accepter crée le profil ; refuser efface le compte.

La fermeture tient à un seul droit retiré : les membres n'ont plus `INSERT` sur `profiles`. Articles, commentaires, « j'aime » et abonnements dépendent d'un profil par clé étrangère, donc un compte sans carnet ne peut rien écrire, même créé directement auprès de Neon Auth.

## Alternatives écartées
- **Masquer le formulaire** : l'adresse de Neon Auth est publique, il suffirait de l'appeler.
- **Une liste d'adresses autorisées à l'avance** : l'administrateur devrait connaître chaque adresse avant l'inscription.
- **Garder les demandes refusées** : ce serait conserver des données sans utilité. En contrepartie, une personne refusée peut redemander.

## Conséquences
- L'administrateur voit l'adresse e-mail des personnes en attente, pour les reconnaître. Il ne voit pas celle des membres.
- Aucun e-mail ne prévient de l'arrivée d'une demande, ni de la réponse.
- Le premier administrateur d'un nouveau projet se nomme en SQL.
