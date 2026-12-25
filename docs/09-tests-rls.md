# 09 — Tests des droits (GRANT + RLS) · Feuillet

## 1. Méthode

`tests/rls.test.js` applique les **vraies migrations** à une base PostgreSQL en mémoire (PGlite), puis endosse chaque rôle comme le fait Neon : `set local role`, `request.jwt.claims`. Le schéma `neon_auth` et les droits que Neon accorde d'office y sont reproduits (`tests/database.js`) : si une migration oublie de refermer une table, un test échoue.

```bash
npm test
```

Dernière exécution : **33 tests sur 33 réussis**, le 25 décembre 2026.

## 2. Résultats

| ID | Ce que la base garantit | Couche |
|---|---|---|
| T01 | Personne ne crée de profil lui-même ; une demande acceptée donne un simple membre | GRANT + fonction |
| T02 | Un pseudo invalide ou déjà demandé, et la demande d'un membre, sont refusés | Contrainte + RLS |
| T03 | Personne ne change son rôle | GRANT |
| T04 | Personne ne modifie le profil d'un autre | RLS |
| T05 | Seul le serveur écrit l'avatar, dans le dossier de son propriétaire | GRANT + contrainte |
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
| T25 | Personne ne lit les comptes ni les sessions de Neon Auth | GRANT |
| T26 | Un admin supprime un article et ses commentaires | RLS |
| T27 | Supprimer un compte efface tout, et corrige les compteurs des autres | Cascade |
| T28 | Une demande n'est visible que de son auteur ; la file et les adresses, que de l'admin | RLS + fonction |
| T29 | Seul un admin accepte ou refuse | Fonction |
| T30 | Un compte en attente ne peut rien écrire | Clé étrangère |
| T31 | Un pseudo pris entre-temps bloque l'acceptation sans perdre la demande | Transaction |
| T32 | Un refus efface le compte, jamais celui d'un membre | Fonction |
| T33 | Une adresse non confirmée ne peut pas faire de demande | RLS |

## 3. Fonctions serveur

`tests/api.test.js` appelle les vraies fonctions contre la doublure locale de Neon (`scripts/fake-neon.js`). La connexion y passe par Better Auth, la bibliothèque qu'utilise Neon Auth. **8 tests sur 8 réussis.**

| ID | Ce que la fonction garantit |
|---|---|
| A01 | La photo est refusée sans session, depuis un autre site ou avec une autre méthode |
| A02 | Un fichier trop lourd ou qui n'est pas un WebP est refusé |
| A03 | La photo va dans le dossier de la personne connectée, et l'ancienne est effacée |
| A04 | Le flux RSS ne contient aucun brouillon |
| A05 | La suppression est refusée sans session, depuis un autre site ou avec un mauvais mot de passe |
| A06 | La suppression efface compte, profil et photo, et ignore un identifiant glissé dans le corps |
| A07 | La connexion pose un cookie `HttpOnly` et `SameSite=Lax`, sans domaine tiers |
| A08 | Le relais refuse toute autre route, une autre méthode ou un autre site |

## 4. Contrôle du projet en ligne

Requêtes d'un visiteur envoyées à la Data API du projet Neon, le 25 décembre 2026 :

| Requête | Réponse |
|---|---|
| Lire `posts`, `profiles`, `comments`, `follows`, `topics` | 200 |
| Lire `likes`, `bookmarks`, `reading_history`, `reports`, `post_views`, `favorite_topics` | 403, code `42501` |
| Lire `followed_posts`, `favorite_topic_posts` | 403, code `42501` |
| Lire `profiles.email` | 400 : la colonne n'existe pas |
| Insérer un article | 403, code `42501` |
| Lire `posts` sans jeton | 401 |

**Limite** : les droits d'un membre *connecté* n'ont été rejoués qu'en local, avec les mêmes migrations.
