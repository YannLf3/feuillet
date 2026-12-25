# 21 — Rétrospective · Feuillet

> Base factuelle issue du dépôt. Les lignes marquées **À compléter** demandent un vécu que le code ne connaît pas.

## Ce qui a fonctionné (à continuer)

- Concevoir la base et les droits avant le code : la matrice de [06-architecture.md](06-architecture.md) s'est traduite presque mot pour mot en policies.
- Tester les droits sur une vraie base : 27 tests en moins d'une seconde.
- Garder peu de dépendances et aucune ressource tierce : une CSP très stricte a été possible sans exception.

## Ce qui a coincé (à arrêter)

- Découvrir les défauts d'affichage à la fin : le décalage de mise en page n'est apparu qu'avec Lighthouse.
- Ouvrir une seule très grande pull request : elle est difficile à relire.

## Ce qu'il faut essayer (à commencer)

- Lancer axe et Lighthouse dès la première page.
- Une pull request par story.
- Des entretiens avec deux ou trois lecteurs et écrivains avant d'ajouter une fonctionnalité.

## Temps estimé et temps réel

| Phase | Estimation du guide | Réel |
|---|---|---|
| Recette (M18) | 6 h | À compléter |
| Déploiement (M19) | 3 h | À compléter |
| RGPD (M20) | 3 h | À compléter |
| Bilan (M21) | 3 h | À compléter |
| Autres missions | voir le guide | À compléter |

## Auto-évaluation

- Qu'est-ce que je ferais autrement demain ? **À compléter**
- Quelle compétence ai-je le plus développée, et quelle est la preuve ? **À compléter**

## Trame de soutenance (10 minutes)

| Durée | Contenu |
|---|---|
| 1 min | Le problème, les deux personas |
| 3 min | Démonstration : lire, s'inscrire, écrire, publier, suivre |
| 3 min | Trois couches de droits, CSP, éditeur Markdown |
| 2 min | Difficultés et apprentissages |
| 1 min | Suites possibles |

La veille : ouvrir le site pour réveiller Supabase, et préparer `npm run local` en secours.
