# 05 — Modèle de données · Feuillet

> Objectif : que la base **refuse** tout état qui viole une règle de gestion (RG), même si le front est contourné.

## 0. Conventions

- Tables imposées : `profiles`, `posts`, `likes`, `follows`, `comments` (snake_case, au pluriel).
- Longueurs : `char_length()` compte des **caractères** (un emoji = 1), pas des octets.
- Toutes les dates : `timestamptz NOT NULL DEFAULT now()` (RG13).
- Toutes les FK « utilisateur » pointent vers `profiles(id)`, pas vers `neon_auth."user"(id)`. Une seule porte d'entrée, et la suppression descend en chaîne : `neon_auth."user" → profiles → posts / likes / follows / comments`.
- Rappel PostgreSQL : un `CHECK` dont le résultat est `NULL` **passe**. Donc `CHECK (char_length(bio) <= 280)` accepte une bio `NULL` sans rien ajouter.

---

## 1. Dictionnaire de données

### `profiles`

| Colonne | Type | Contraintes | RG |
|---|---|---|---|
| `id` | `uuid` | PK · FK → `neon_auth."user"(id)` `ON DELETE CASCADE` · `DEFAULT auth.uid()` (l'id du compte connecté) | RG1, RG12 |
| `username` | `text` | `NOT NULL` · `UNIQUE` · `CHECK (username ~ '^[a-z0-9_]{3,24}$')` | RG2 |
| `display_name` | `text` | `NOT NULL` · `CHECK (char_length(btrim(display_name)) >= 1 AND char_length(display_name) <= 60)` | RG3 |
| `bio` | `text` | `NULL` · `CHECK (char_length(bio) <= 280)` | RG3 |
| `avatar_url` | `text` | `NULL` (chemin dans le bucket `avatars`) | RG3 |
| `role` | `text` | `NOT NULL DEFAULT 'member'` · `CHECK (role IN ('member', 'admin'))` | RG3 |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | RG3, RG13 |

**Pourquoi :**
- La regex `~` est sensible à la casse : `Yann` est refusé, donc pas besoin d'un index sur `lower(username)` pour garantir l'unicité.
- `btrim` dans le minimum empêche un nom affiché fait uniquement d'espaces.
- `role` : un `text + CHECK` plutôt qu'un `boolean is_admin`, pour pouvoir ajouter un rôle (`moderator`…) en modifiant juste le CHECK.

### `posts`

| Colonne | Type | Contraintes | RG |
|---|---|---|---|
| `id` | `bigint` | `GENERATED ALWAYS AS IDENTITY` · PK | RG12 |
| `author_id` | `uuid` | `NOT NULL` · FK → `profiles(id)` `ON DELETE CASCADE` | RG4, RG1 |
| `title` | `text` | `NOT NULL` · `CHECK (char_length(title) BETWEEN 3 AND 140)` | RG5 |
| `excerpt` | `text` | `NULL` · `CHECK (char_length(excerpt) <= 280)` | RG5 |
| `body` | `text` | `NOT NULL DEFAULT ''` · `CHECK (char_length(body) <= 50000)` | RG5 |
| `slug` | `text` | `NOT NULL` · `CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 160)` · `UNIQUE (author_id, slug)` | RG5 |
| `status` | `text` | `NOT NULL DEFAULT 'draft'` · `CHECK (status IN ('draft', 'published'))` | RG6 |
| `published_at` | `timestamptz` | `NULL` · CHECK de table : `(status = 'published') = (published_at IS NOT NULL)` | RG6, RG13 |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | RG7, RG13 |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` · tenu à jour par le trigger T2 | RG7, RG13 |
| `likes_count` | `integer` | `NOT NULL DEFAULT 0` · `CHECK (likes_count >= 0)` · tenu à jour par T3 | RG11 |
| `comments_count` | `integer` | `NOT NULL DEFAULT 0` · `CHECK (comments_count >= 0)` · tenu à jour par T4 | RG11 |

**Pourquoi :**
- **« si et seulement si » (RG6)** : comparer deux booléens avec `=` donne exactement une équivalence logique. Les deux cas interdits (publié sans date, brouillon avec date) sont rejetés par une seule contrainte.
- `UNIQUE (author_id, slug)` et non `UNIQUE (slug)` : deux auteurs peuvent avoir le même slug (RG5). Bonus : cet index commence par `author_id`, donc il sert aussi d'index pour la FK.
- Slug : regex kebab-case (pas de tiret au début, à la fin ou en double). La limite de 160 est un **choix perso**, aucune RG ne la donne.
- `likes_count` / `comments_count` : dénormalisation contrôlée. Elle n'est acceptable que parce que ce sont **des triggers de la base** qui tiennent ces compteurs à jour, jamais le JS.

### `likes` (table de jonction n ↔ n)

| Colonne | Type | Contraintes | RG |
|---|---|---|---|
| `user_id` | `uuid` | `NOT NULL` · FK → `profiles(id)` `ON DELETE CASCADE` | RG8, RG1 |
| `post_id` | `bigint` | `NOT NULL` · FK → `posts(id)` `ON DELETE CASCADE` | RG8, RG14 |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | RG13 |
| *(table)* | | **PK (`user_id`, `post_id`)** | RG8 |

### `follows` (jonction réflexive profil ↔ profil)

| Colonne | Type | Contraintes | RG |
|---|---|---|---|
| `follower_id` | `uuid` | `NOT NULL` · FK → `profiles(id)` `ON DELETE CASCADE` (celui qui suit) | RG9, RG1 |
| `following_id` | `uuid` | `NOT NULL` · FK → `profiles(id)` `ON DELETE CASCADE` (celui qui est suivi) | RG9, RG1 |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | RG13 |
| *(table)* | | **PK (`follower_id`, `following_id`)** · `CHECK (follower_id <> following_id)` | RG9 |

### `comments` (entité, pas une table de jonction)

| Colonne | Type | Contraintes | RG |
|---|---|---|---|
| `id` | `bigint` | `GENERATED ALWAYS AS IDENTITY` · PK | — |
| `post_id` | `bigint` | `NOT NULL` · FK → `posts(id)` `ON DELETE CASCADE` | RG10, RG14 |
| `author_id` | `uuid` | `NOT NULL` · FK → `profiles(id)` `ON DELETE CASCADE` | RG10, RG1 |
| `body` | `text` | `NOT NULL` · `CHECK (char_length(btrim(body)) >= 1 AND char_length(body) <= 2000)` | RG10 |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | RG13 |

**Pourquoi un `id` propre alors que `likes` n'en a pas ?** On peut commenter **plusieurs fois** le même article. Le couple (`author_id`, `post_id`) n'est donc pas unique et ne peut pas servir de PK : le commentaire est une entité à part entière.

### Triggers prévus

| # | Nom | Déclenchement | Effet | RG |
|---|---|---|---|---|
| T1 | *(retiré)* | — | Le profil n'est plus créé par un trigger : la personne l'insère elle-même, voir [ADR 0006](adr/0006-neon.md). | RG1 |
| T2 | `posts_set_updated_at` | `BEFORE UPDATE ON posts` | `new.updated_at := now()` **seulement si** `title`, `excerpt`, `body` ou `slug` changent | RG7 |
| T3 | `likes_sync_count` | `AFTER INSERT OR DELETE ON likes` | `UPDATE posts SET likes_count = likes_count ± 1` | RG11 |
| T4 | `comments_sync_count` | `AFTER INSERT OR DELETE ON comments` | idem sur `comments_count` | RG11 |
| T5 | `posts_sync_published_at` *(confort)* | `BEFORE INSERT OR UPDATE ON posts` | Passage en `published` sans date → `now()` ; retour en `draft` → `NULL` | RG6 |

**Pièges anticipés :**
- **T2 et le mot « éditoriale »** : T3 et T4 font des `UPDATE posts`. Si T2 mettait à jour `updated_at` à chaque UPDATE, un simple « j'aime » ferait passer l'article pour modifié. D'où la condition `(new.title, new.excerpt, new.body, new.slug) IS DISTINCT FROM (old.title, …)`.
- **T1 a disparu avec Supabase** : Neon Auth ne transmet pas le pseudo à la base. Le profil est inséré par la personne connectée ; `id` vaut `auth.uid()` et `role` vaut `member`, deux colonnes qu'elle ne peut pas écrire. Un compte sans profil est possible : il ne peut rien publier.
- **T3/T4 et les droits** : ils doivent être `SECURITY DEFINER`, car la RLS empêchera un utilisateur de modifier l'article d'un autre. Interdire au client d'écrire directement `likes_count`, `role`, etc. relève de la mission RLS / droits par colonne.
- `likes_count = likes_count + 1` est atomique au niveau de la ligne, donc pas de compteur faux en cas de « j'aime » simultanés.
- T5 n'est qu'un confort : c'est le CHECK de RG6 qui garantit l'invariant, que T5 existe ou non.

---

## 2. MCD

Notation Merise (cardinalités lues **du côté de l'entité** : « un PROFIL écrit 0 à n ARTICLES »).

```text
COMPTE_AUTH (1,1) ── POSSÈDE ──────────── (1,1) PROFIL        [neon_auth."user", géré par Neon Auth]
PROFIL      (0,n) ── ÉCRIT ────────────── (1,1) ARTICLE
PROFIL      (0,n) ── AIME {date} ──────── (0,n) ARTICLE
PROFIL      (0,n) ── SUIT {date} ──────── (0,n) PROFIL         [réflexive : suiveur / suivi]
PROFIL      (0,n) ── RÉDIGE ───────────── (1,1) COMMENTAIRE
COMMENTAIRE (1,1) ── PORTE SUR ────────── (0,n) ARTICLE
```

Vue diagramme (Mermaid, notation « pattes de corbeau » : la cardinalité se lit **du côté opposé**, contrairement à Merise) :

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "possède"
  PROFILES ||--o{ POSTS : "écrit"
  PROFILES ||--o{ LIKES : "aime"
  POSTS    ||--o{ LIKES : "est aimé"
  PROFILES ||--o{ FOLLOWS : "suit (follower_id)"
  PROFILES ||--o{ FOLLOWS : "est suivi (following_id)"
  PROFILES ||--o{ COMMENTS : "rédige"
  POSTS    ||--o{ COMMENTS : "reçoit"

  PROFILES {
    uuid id PK "FK neon_auth.user"
    text username UK
    text display_name
    text bio "nullable"
    text avatar_url "nullable"
    text role
    timestamptz created_at
  }
  POSTS {
    bigint id PK
    uuid author_id FK
    text title
    text excerpt "nullable"
    text body
    text slug "UK avec author_id"
    text status
    timestamptz published_at "nullable"
    timestamptz created_at
    timestamptz updated_at
    int likes_count
    int comments_count
  }
  LIKES {
    uuid user_id PK,FK
    bigint post_id PK,FK
    timestamptz created_at
  }
  FOLLOWS {
    uuid follower_id PK,FK
    uuid following_id PK,FK
    timestamptz created_at
  }
  COMMENTS {
    bigint id PK
    bigint post_id FK
    uuid author_id FK
    text body
    timestamptz created_at
  }
```

---

## 3. MLD

```text
profiles (id PK #→ neon_auth."user".id, username UNIQUE, display_name, bio NULL,
          avatar_url NULL, role, created_at)

posts    (id PK, #author_id → profiles.id, title, excerpt NULL, body, slug,
          status, published_at NULL, created_at, updated_at,
          likes_count, comments_count,
          UNIQUE (author_id, slug))

likes    (#user_id → profiles.id, #post_id → posts.id, created_at,
          PK (user_id, post_id))

follows  (#follower_id → profiles.id, #following_id → profiles.id, created_at,
          PK (follower_id, following_id))

comments (id PK, #post_id → posts.id, #author_id → profiles.id, body, created_at)
```

Règles de passage appliquées :
- **1,1 ↔ 1,1** (compte ↔ profil) : la PK de `profiles` est aussi la FK vers `neon_auth."user"`. Une seule colonne garantit « au plus un profil par compte ».
- **1,1 ↔ 0,n** (ÉCRIT, RÉDIGE, PORTE SUR) : FK `NOT NULL` du côté 1,1 (`posts.author_id`, `comments.author_id`, `comments.post_id`).
- **n ↔ n** (AIME, SUIT) : table de jonction avec PK composite, et la donnée portée `{date}` devient la colonne `created_at`.
- **Réflexive** (SUIT) : deux FK vers la même table, avec des noms de rôle (`follower_id`, `following_id`).

---

## 4. Traçabilité RG → garanties

| RG | Garanti par |
|---|---|
| RG1 | `profiles.id` PK + FK → `neon_auth."user"` `ON DELETE CASCADE` (au plus un profil) · le site exige un profil avant toute action (au moins un) · `ON DELETE CASCADE` sur toutes les FK vers `profiles` (tout disparaît en chaîne) |
| RG2 | `profiles.username` `NOT NULL` + `UNIQUE` + `CHECK` regex `^[a-z0-9_]{3,24}$` |
| RG3 | `display_name` `NOT NULL` + CHECK 1–60 · `bio` CHECK ≤ 280 · `avatar_url` nullable · `role` `CHECK IN` + `DEFAULT 'member'` · `created_at` |
| RG4 | `posts.author_id` `NOT NULL` + FK → `profiles` |
| RG5 | CHECK sur `title` (3–140), `excerpt` (≤ 280), `body` (≤ 50 000) · `UNIQUE (author_id, slug)` |
| RG6 | `status` `CHECK IN` · CHECK `(status = 'published') = (published_at IS NOT NULL)` · T5 (confort) |
| RG7 | `created_at DEFAULT now()` · `updated_at` + T2 (changement éditorial uniquement) |
| RG8 | `likes` : PK (`user_id`, `post_id`) + 2 FK |
| RG9 | `follows` : PK (`follower_id`, `following_id`) + `CHECK (follower_id <> following_id)` |
| RG10 | `comments.body` CHECK 1–2 000 · `author_id` et `post_id` `NOT NULL` + FK |
| RG11 | `likes_count`, `comments_count` + `CHECK >= 0` + T3 / T4 · *(mission RLS : colonnes non modifiables par le client)* |
| RG12 | `profiles.id uuid` · `posts.id bigint GENERATED ALWAYS AS IDENTITY` |
| RG13 | `timestamptz` sur toutes les colonnes de date |
| RG14 | `likes.post_id` et `comments.post_id` `ON DELETE CASCADE` |

---

## 5. Index

**Principe :** PostgreSQL crée automatiquement un index pour chaque **PK** et chaque **UNIQUE**, mais **jamais pour une FK**. On part des requêtes réelles, et on n'ajoute un index que si aucun index existant ne la couvre (chaque index ralentit les écritures).

### Index déjà fournis par les contraintes

| Index automatique | Couvre |
|---|---|
| `profiles_pkey (id)` | jointures auteur |
| `profiles_username_key (username)` | page profil `/@pseudo` |
| `posts_pkey (id)` | jointures |
| `posts_author_id_slug_key (author_id, slug)` | article `/@pseudo/slug` · brouillons d'un auteur · FK `author_id` |
| `likes_pkey (user_id, post_id)` | « ai-je aimé cet article ? » · « mes j'aime » |
| `follows_pkey (follower_id, following_id)` | « qui je suis » · fil des abonnements |

### Index à créer

| Requête (issue des maquettes) | Index | Pourquoi |
|---|---|---|
| Fil récent : `WHERE status = 'published' ORDER BY published_at DESC, id DESC LIMIT 20` | `posts_feed_recent_idx ON posts (published_at DESC, id DESC) WHERE status = 'published'` | **Partiel** : n'indexe pas les brouillons. `id` départage deux dates égales (pagination par curseur stable). |
| Fil populaire : `WHERE status = 'published' ORDER BY likes_count DESC, published_at DESC, id DESC` | `posts_feed_popular_idx ON posts (likes_count DESC, published_at DESC, id DESC) WHERE status = 'published'` | Coût : l'index est réécrit à chaque « j'aime ». Acceptable à l'échelle de Feuillet. |
| Articles publiés d'un auteur (+ fil abonnements) : `WHERE author_id = $1 AND status = 'published' ORDER BY published_at DESC` | `posts_author_published_idx ON posts (author_id, published_at DESC) WHERE status = 'published'` | Filtre et tri en un seul parcours. |
| Qui a aimé cet article / cascade à la suppression d'un article | `likes_post_id_idx ON likes (post_id)` | La PK commence par `user_id`, elle ne sert donc pas pour une recherche par `post_id`. |
| Mes abonnés / cascade à la suppression d'un profil | `follows_following_id_idx ON follows (following_id)` | Même raison (2e colonne de la PK). |
| Commentaires d'un article : `WHERE post_id = $1 ORDER BY created_at` | `comments_post_created_idx ON comments (post_id, created_at)` | Couvre aussi la FK `post_id` (RG14). |
| Cascade à la suppression d'un compte (RG1) | `comments_author_id_idx ON comments (author_id)` | Sans lui, supprimer un compte parcourt toute la table `comments`. |

**7 index à créer.** Règle mémo : *une colonne FK qui n'est pas la 1re colonne d'un index existant doit avoir son propre index.*

---

## 6. Choix à trancher

| Sujet | Choix retenu | Alternative |
|---|---|---|
| Chapô vide | `NULL` = pas de chapô | `NOT NULL DEFAULT ''` (une seule représentation du vide) |
| État de l'article | `status` + `published_at` + CHECK | `published_at` seul (`NULL` = brouillon) : moins redondant, mais moins lisible et moins évolutif (ex. ajouter `archived`) |
| Longueur du slug | ≤ 160 | Aucune RG n'en impose |
| Avatar | Chemin dans le bucket | URL complète (dépend de l'hébergeur) |

---

## 7. Du modèle à la base réelle

Les sections précédentes décrivent la conception. Voici ce que les migrations ajoutent ou changent.

### Tables ajoutées (maquettes et stories du cadrage)

| Table | Clé | Contenu | Migration |
|---|---|---|---|
| `topics` | `slug` | Sujets proposés : quotidien, lecture, nature, voyage, poésie | 0003 |
| `post_topics` | (`post_id`, `topic_slug`) | Sujets d'un article, positions 1 et 2 uniquement | 0003 |
| `favorite_topics` | (`user_id`, `topic_slug`) | Sujets choisis par un lecteur | 0003 |
| `bookmarks` | (`user_id`, `post_id`) | Favoris | 0003 |
| `reading_history` | (`user_id`, `post_id`) | Dernière lecture, visible du lecteur seul | 0003 |
| `post_views` | (`post_id`, `day`) | Nombre de lectures par jour, **sans identité** | 0003 |
| `reports` | `id` | Signalement d'un article **ou** d'un commentaire | 0004 |
| `signup_requests` | `id` (celui du compte) | Demande de carnet en attente de validation | 0005 |

`posts` reçoit aussi deux colonnes calculées par la base : `reading_minutes` et `search` (recherche plein texte en français, sans accents).

### Changements par rapport au plan

| Prévu | Réalisé | Raison |
|---|---|---|
| Index `comments_author_id_idx (author_id)` | `comments_author_created_idx (author_id, created_at)` | Sert aussi à la limite de cinq commentaires par minute |
| Auteur envoyé par le client | `DEFAULT auth.uid()`, colonne non accordée | Le client ne peut même plus proposer un autre auteur |
| Slug libre | Figé une fois l'article publié (règle appliquée par l'éditeur) | Un lien partagé ne doit pas casser |

### Compteurs et vie privée

`post_views` ne retient ni lecteur ni adresse. Un membre compte une fois par jour, grâce à son historique. Un visiteur anonyme n'est pas identifiable côté serveur : le navigateur évite les doublons pendant la visite, mais un script peut gonfler le compteur. C'est accepté : ces chiffres sont des tendances, ils ne rémunèrent personne.
