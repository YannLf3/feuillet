# ADR 0004 — Des statistiques sans suivi des lecteurs

**Statut** : acceptée.

## Contexte
Les écrivains veulent comprendre leur lectorat. Le lecteur refuse d'être espionné, et le projet promet « zéro pistage ».

## Décision
`post_views` ne garde qu'un nombre par article et par jour. L'auteur voit des totaux sur 30 jours. L'historique d'un lecteur n'est visible que de lui, et il peut l'effacer. Les compteurs `likes_count` et `comments_count` sont dénormalisés et tenus par des triggers.

## Alternatives écartées
- **Un outil d'audience tiers** : consentement nécessaire et données transmises.
- **« Ce que lisent aussi vos lecteurs »** : avec peu de lecteurs, un croisement suffit à en reconnaître un.
- **« Le plus recherché »** : il faudrait enregistrer les recherches.

## Conséquences
- Deux souhaits du cadrage ne sont couverts qu'en partie, par choix.
- Un visiteur anonyme peut gonfler un compteur. Ces chiffres sont des tendances.
