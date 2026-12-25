# 03 — Organisation, Git & risques · Feuillet

## 1. Definition of Done

Une carte est « Faite » quand chaque ligne est vérifiée :

- [ ] Les critères d'acceptation de la story passent dans [18-recette.md](18-recette.md).
- [ ] `npm test` et `npm run build` réussissent.
- [ ] Aucune erreur ni violation CSP dans la console.
- [ ] La page s'utilise au clavier, focus visible, et tient à 320 px.
- [ ] MVC respecté : `C.init()` en dernière ligne, aucun Supabase dans `V`, aucun `document` dans `M`.
- [ ] `grep -rnE "forEach|for \(.+ of " src/` ne renvoie rien ; chaque fonction a son JSDoc.
- [ ] Toute nouvelle table a ses GRANT, sa RLS et un test.
- [ ] La documentation touchée est à jour, et le commit suit les conventions.

## 2. Kanban

Tableau GitHub Projects n° 1 : Backlog, À faire, En cours (deux cartes au plus), Revue, Fait. Un jalon par sprint, S0 à S5.

## 3. Conventions Git

- `main` est toujours déployable. Une branche par sujet : `feat/…`, `fix/…`, `docs/…`.
- Une pull request même seul, pour relire son propre diff.
- Commits au format Conventional Commits, en français : `feat(feed): …`, `fix(editor): …`.
- Une migration appliquée ne se modifie plus : on en écrit une nouvelle.

## 4. Registre des risques

Probabilité (P) et impact (I) de 1 à 3. Criticité = P × I.

| Catégorie | Si… alors… | P | I | C | Parade | Signal |
|---|---|---|---|---|---|---|
| Quotas | Si le projet Supabase reste 7 jours sans activité, alors il se met en pause et le site ne répond plus | 3 | 3 | 9 | Procédure « Réveiller Feuillet » ; ouvrir le site la veille d'une démonstration | E-mail d'avertissement de Supabase |
| Quotas | Si l'hébergeur gratuit bloque les déploiements, alors le site ne peut plus être mis à jour | 2 | 3 | 6 | Regrouper les fusions, travailler avec `npm run local` | E-mail de dépassement de Vercel |
| Sécurité | Si une policy est trop large, alors des brouillons fuient | 2 | 3 | 6 | Tests RLS automatisés à chaque migration | Alerte du Security Advisor |
| Sécurité | Si la clé secrète est publiée, alors toute la base est ouverte | 1 | 3 | 3 | Clé dans Vercel seulement, jamais préfixée `VITE_` | Alerte GitHub Secret Scanning |
| Données personnelles | Si un contenu illicite est publié, alors ma responsabilité d'hébergeur est engagée | 2 | 3 | 6 | Signalement sur chaque contenu, page de modération | Signalement ouvert depuis plus de 48 h |
| Technique | Si une dépendance majeure change, alors le build casse | 2 | 2 | 4 | `package-lock.json`, `.nvmrc`, tests avant fusion | Échec du deploy preview |
| Planning | Si les examens tombent pendant un sprint, alors le jalon glisse | 3 | 2 | 6 | Le Must d'abord ; les stories Could sont sacrifiables | Deux semaines sans commit |
| Motivation | Si une étape bloque trop longtemps, alors le projet s'arrête | 2 | 3 | 6 | 20 minutes de recherche, puis un indice, puis de l'aide | Même blocage deux jours de suite dans le journal |
