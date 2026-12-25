# ADR 0005 — Héberger sur Vercel

**Statut** : acceptée. Remplace l'hébergement Netlify prévu par le guide.

## Contexte
Les crédits gratuits du compte Netlify étaient épuisés : le premier déploiement a été refusé.

## Décision
Le site est servi par Vercel. Les fonctions vivent dans `api/`, les en-têtes et réécritures dans `vercel.json`.

## Alternatives écartées
- **Attendre le renouvellement des crédits Netlify** : le blocage pourrait se reproduire.
- **GitHub Pages** : ni fonction serveur, ni en-têtes HTTP. La suppression de compte et la CSP complète seraient impossibles.

## Conséquences
- Les fonctions reçoivent une `Request` standard et rendent une `Response` : changer encore d'hébergeur coûterait peu.
- L'aperçu des liens partagés passe d'une edge function à une fonction Node, mise en cache une minute.
