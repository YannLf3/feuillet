# 09 — Tests des droits (GRANT + RLS) · Feuillet

## 1. Méthode

`tests/rls.test.js` applique les **vraies migrations** à une base PostgreSQL en mémoire (PGlite), puis endosse chaque rôle comme le fait Supabase : `set local role`, `request.jwt.claims`. Les tables `auth.users` et `storage.objects` y sont réduites au nécessaire (`tests/database.js`).

```bash
npm test
```

Dernière exécution : **27 tests sur 27 réussis**, le 25 décembre 2026.

## 2. Résultats

| ID | Ce que la base garantit | Couche |
|---|---|---|
| T01 | L'inscription crée le profil sans croire le rôle envoyé | Trigger |
| T02 | Un pseudo pris ou invalide annule tout le compte | Contrainte |
| T03 | Personne ne change son rôle | GRANT |
| T04 | Personne ne modifie le profil d'un autre | RLS |
| T05 | Un avatar ne peut pas pointer vers le dossier d'un autre | Contrainte |
| T06 | Les brouillons sont invisibles aux visiteurs et aux autres membres | RLS |
| T07 | Pas d'IDOR : ni modification ni suppression de l'article d'un autre | RLS |
| T08 | Pas de mass assignment : compteur, auteur et date refusés | GRANT |
| T09 | La date de publication suit le statut | Trigger |
| T10 | Un slug est unique par auteur, pas entre auteurs | Contrainte |
| T11 | Un article publié a un contenu | Contrainte |
| T12 | Un « j'aime » tient le compteur sans changer la date de modification | Trigger |
| T13 | On n'aime pas deux fois | Contrainte |
| T14 | On n'aime, ne commente et n'enregistre pas le brouillon d'un autre | RLS |
| T15 | Personne ne voit qui aime quoi | GRANT + RLS |
| T16 | On ne se suit pas soi-même, ni au nom d'un autre | Contrainte + GRANT |
| T17 | Le fil des abonnements ne sert que des articles publiés | Vue |
| T18 | Un commentaire est supprimé par son auteur, l'auteur de l'article ou un admin | RLS |
| T19 | Cinq commentaires par minute au plus | Trigger |
| T20 | Deux sujets par article au plus, posés par son auteur | Contrainte + RLS |
| T21 | « Mes sujets » suit les choix du lecteur | Vue |
| T22 | Une lecture par jour et par lecteur connecté, jamais celle de l'auteur | Fonction |
| T23 | La recherche ignore les accents et les brouillons | Fonction + RLS |
| T24 | Les signalements sont privés ; seul un admin les traite | RLS |
| T25 | On n'écrit pas dans le dossier d'avatar d'un autre | RLS Storage |
| T26 | Un admin supprime un article et ses commentaires | RLS |
| T27 | Supprimer un compte efface tout, et corrige les compteurs des autres | Cascade |

## 3. Contrôle du projet en ligne

Requêtes anonymes envoyées à l'API du projet Supabase, le 25 décembre 2026 :

| Requête | Réponse |
|---|---|
| Lire `posts`, `comments`, `follows`, `topics` | 200 |
| Lire `bookmarks`, `reading_history`, `reports`, `post_views` | 401, code `42501` |
| Lire `followed_posts`, `favorite_topic_posts`, `author_stats()` | 401, code `42501` |
| Lire `profiles.email` | 400 : la colonne n'existe pas |
| Insérer un article | 401, code `42501` |

Security Advisor : une seule remarque, de niveau information. `post_views` a la RLS sans policy : c'est voulu, seules des fonctions contrôlées y accèdent.

**Limite** : les droits d'un membre *connecté* n'ont pas été rejoués en ligne, seulement en local avec les mêmes migrations.
