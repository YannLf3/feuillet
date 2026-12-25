# Journal · Feuillet

Trois lignes par jour de travail : fait, bloqué, prochaine étape.

## 25 décembre 2026

- **Fait** : application complète sur `feat/feuillet`, projet Supabase, tests, recette locale, documentation.
- **Bloqué** : crédits Netlify du mois épuisés, premier déploiement refusé. Une limite de l'API d'authentification ne se teste pas sans réseau ; une doublure locale a été écrite (`npm run local`).
- **Décision** : l'hébergement passe de Netlify à Vercel, puis la base de Supabase à Neon ([ADR 0006](adr/0006-neon.md)).
- **Prochaine étape** : créer le projet Neon, y déployer, puis rejouer en ligne les cas de recette restants.

## Modèle

```text
## JJ mois AAAA
- Fait :
- Bloqué :
- Prochaine étape :
```
