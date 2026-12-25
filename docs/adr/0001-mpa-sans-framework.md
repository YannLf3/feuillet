# ADR 0001 — Une application multi-pages, sans framework

**Statut** : acceptée.

## Contexte
Feuillet est surtout un site de lecture. Le guide impose JavaScript natif et un MVC strict.

## Décision
Chaque écran est un fichier HTML avec un script. Les adresses `/p/…` et `/u/…` sont des réécritures Vercel. Les morceaux communs sont insérés à la compilation par un petit plugin Vite.

## Alternatives écartées
- **SPA avec un routeur** : plus de JavaScript à charger, gestion du focus et de l'historique à refaire.
- **Rendu côté serveur** : meilleur pour le référencement, mais un serveur à exploiter et des sessions par cookie.

## Conséquences
- Une page ne charge que son code. L'éditeur visuel ne pèse pas sur les lecteurs.
- Le contenu d'un article dépend du JavaScript. Une fonction serveur compense pour les aperçus de lien.
- Un changement de page recharge le document.
