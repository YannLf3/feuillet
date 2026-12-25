# 06 — Architecture & sécurité · Feuillet

> Objectif : décider **qui a le droit de faire quoi**, **à quel endroit c'est vérifié**, et **contre quelles attaques**, avant d'écrire une seule policy.

## 0. Méthode

Pour chaque droit, trois questions, dans l'ordre où PostgreSQL les pose :

1. **Qui ?** `anon` (visiteur) · `authenticated` (connecté) · `service_role` (serveur, **contourne la RLS**).
2. **Quelle table, quelles colonnes, quel verbe ?** → **GRANT** (couche 1). Sans GRANT, la requête échoue avant même de regarder les lignes.
3. **Quelles lignes ?** → **RLS** (couche 2). Puis : les valeurs écrites sont-elles valides ? → **contraintes et triggers** (couche 3, déjà posés dans [05-donnees.md](05-donnees.md)).

**Règle d'or :** tout ce qui compte est garanti par la **base**. Le front ne fait que de l'ergonomie (masquer un bouton, prévalider un formulaire). Un attaquant ouvre la console et appelle l'API directement.

---

## 1. Schéma d'architecture

```mermaid
flowchart LR
  subgraph NAV["Navigateur"]
    FRONT["Front statique HTML/JS + Tailwind<br/>supabase-js"]
    LS[("localStorage<br/>access token JWT + refresh token")]
    FRONT <--> LS
  end

  subgraph NETLIFY["Netlify"]
    CDN["CDN · fichiers statiques<br/>+ en-têtes HTTP (_headers : CSP…)"]
    FN["Fonctions serveur (optionnel)<br/>variable d'env SUPABASE_SECRET_KEY"]
  end

  subgraph SB["Supabase"]
    GW["Passerelle API<br/>① vérifie la clé apikey<br/>② vérifie signature + exp du JWT"]
    AUTH["Supabase Auth<br/>délivre et renouvelle les JWT"]
    REST["Data API (PostgREST)<br/>SET ROLE anon ou authenticated"]
    ST["Storage<br/>bucket avatars"]
    subgraph PG["PostgreSQL"]
      G["Couche 1 · GRANT"] --> R["Couche 2 · RLS<br/>auth.uid() = sub du JWT"] --> C["Couche 3 · contraintes + triggers"]
    end
  end

  CDN -- "HTML + JS (clé publishable dans le bundle)" --> FRONT
  FRONT -- "HTTPS · apikey + Bearer JWT" --> GW
  FRONT -. "HTTPS · Bearer JWT" .-> FN
  FN -- "clé secret → service_role (BYPASSRLS)" --> GW
  GW --> AUTH
  GW --> REST
  GW --> ST
  REST --> G
```

### Où vit chaque clé

| Élément | Où il vit | Public ? | Rôle PostgreSQL obtenu |
|---|---|---|---|
| Clé **publishable** `sb_publishable_…` | Bundle JS (variable d'env exposée au front) | **Oui, assumé** | `anon`, ou `authenticated` si un JWT valide l'accompagne |
| Clé **secret** `sb_secret_…` | Variables d'env Netlify **des fonctions serveur uniquement**. Jamais dans le bundle, jamais dans Git | Non | `service_role` → **BYPASSRLS** |
| Access token (JWT, ~1 h) | `localStorage`, envoyé dans `Authorization: Bearer …` | Lisible par le JS de la page → **cible d'une XSS** | `authenticated` |
| Refresh token | `localStorage` | Idem · à usage unique (rotation) | — |
| Clé de signature des JWT | Chez Supabase uniquement | Non | — |
| Mot de passe | Haché (bcrypt) dans `auth.users` | Non | — |

### Où le JWT est vérifié

- **À la passerelle Supabase**, avant que la requête n'atteigne la base : signature (le jeton n'a pas été falsifié) et `exp` (il n'a pas expiré). JWT invalide ou expiré → `401`. Pas de JWT → la requête passe en `anon`.
- PostgREST transmet ensuite les claims à PostgreSQL. `auth.uid()` les lit et renvoie le `sub`. **La base fait confiance au JWT parce que la passerelle l'a vérifié.**
- **Le front ne vérifie rien** : il peut *lire* le JWT (Base64) pour l'affichage, mais ne peut rien en conclure côté sécurité.
- **Une fonction serveur qui agit au nom d'un utilisateur** doit vérifier le JWT elle-même (`supabase.auth.getUser(jwt)`) **avant** d'utiliser la clé secret. Sinon, n'importe qui peut lui faire faire n'importe quoi en `service_role`.

---

## 2. Séquences

### 2.1 Inscription

```mermaid
sequenceDiagram
  autonumber
  actor U as Utilisateur
  participant F as Front (supabase-js)
  participant A as Supabase Auth
  participant DB as PostgreSQL

  U->>F: email, mot de passe, pseudo, nom affiché
  F->>F: prévalidation de confort (regex du pseudo, longueur)
  F->>A: signUp(email, password, options.data = username + display_name)
  A->>DB: INSERT auth.users (mot de passe haché)
  DB->>DB: trigger T1 · INSERT profiles (id, username, display_name)
  alt pseudo invalide ou déjà pris
    DB-->>A: erreur · transaction entière annulée
    A-->>F: erreur · aucun compte créé
  else tout est valide
    DB-->>A: compte + profil créés (role = member par DEFAULT)
    A-->>U: email de confirmation (lien vers une URL autorisée)
    A-->>F: utilisateur créé, pas encore de session
  end
  U->>A: clic sur le lien de confirmation
  A-->>F: redirection vers le site avec la session
  F->>F: supabase-js range JWT + refresh token dans localStorage
```

Points clés : T1 ne lit **jamais** `role` dans `raw_user_meta_data` (ces métadonnées viennent du client). Tant que l'email n'est pas confirmé, pas de session, ce qui freine les comptes jetables.

### 2.2 Connexion (et renouvellement, déconnexion)

```mermaid
sequenceDiagram
  autonumber
  actor U as Utilisateur
  participant F as Front (supabase-js)
  participant A as Supabase Auth

  U->>F: email + mot de passe
  F->>A: signInWithPassword(email, password)
  A->>A: compare au hash bcrypt
  alt identifiants faux
    A-->>F: erreur générique (ne dit pas lequel est faux)
  else identifiants corrects
    A-->>F: access token JWT (~1 h) + refresh token
    F->>F: stockage dans localStorage
  end
  Note over F,A: Avant l'expiration, supabase-js envoie le refresh token.<br/>Auth renvoie une nouvelle paire et invalide l'ancien refresh token (rotation).
  U->>F: Se déconnecter
  F->>A: signOut()
  A-->>F: refresh token révoqué · localStorage vidé
  Note over F,A: L'access token déjà émis reste valide jusqu'à son exp.<br/>C'est pour ça qu'il est de courte durée.
```

### 2.3 Requête authentifiée (modifier l'article 42)

```mermaid
sequenceDiagram
  autonumber
  participant F as Front (supabase-js)
  participant GW as Passerelle Supabase
  participant DB as PostgREST + PostgreSQL

  F->>GW: PATCH /rest/v1/posts?id=eq.42 · apikey + Bearer JWT · body title
  GW->>GW: clé publishable valide ?
  GW->>GW: signature et exp du JWT valides ?
  alt JWT invalide ou expiré
    GW-->>F: 401
  end
  GW->>DB: requête transmise avec les claims
  DB->>DB: SET ROLE authenticated · auth.uid() = sub
  DB->>DB: couche 1 · GRANT UPDATE (title) ON posts ?
  alt colonne non accordée (ex. likes_count)
    DB-->>F: erreur 42501 permission denied · rien n'est modifié
  end
  DB->>DB: couche 2 · RLS USING author_id = auth.uid()
  alt je ne suis pas l'auteur
    DB-->>F: 200 + tableau vide · 0 ligne modifiée, sans erreur
  end
  DB->>DB: RLS WITH CHECK · couche 3 · CHECK + triggers T2 et T5
  DB-->>F: 200 + ligne modifiée (avec .select())
```

À retenir : un refus RLS **ne lève pas d'erreur** sur un `UPDATE` ou un `DELETE`, il filtre les lignes. Le front doit vérifier qu'une ligne est bien revenue.

---

## 3. Matrice des droits

Légende : **✕** = pas de GRANT (refusé dès la couche 1) · **publiés** = `status = 'published'` · **moi** = `auth.uid()`.

| Table | anon · SELECT | authenticated · SELECT | INSERT | UPDATE | DELETE | Colonnes figées |
|---|---|---|---|---|---|---|
| notes (jouet) | publiques | publiques + les miennes | pour moi | les miennes | ✕ | `owner_id` |
| `profiles` | tous | tous | ✕ (créé par T1) | le mien | ✕ (via fonction serveur) | `id`, **`role`**, `created_at` |
| `posts` | publiés | publiés + mes brouillons | pour moi | les miens | les miens · **admin : tous** | `id`, `author_id`, `likes_count`, `comments_count`, `created_at`, `updated_at` |
| `likes` | ✕ | les miens | pour moi, sur un article publié | ✕ | les miens | toutes (pas d'UPDATE) |
| `follows` | tous | tous | pour moi (je suis le suiveur) | ✕ | les miens (je suis le suiveur) | toutes (pas d'UPDATE) |
| `comments` | sur un article publié | sur un article publié | pour moi, sur un article publié | ✕ | les miens · ceux de mes articles · **admin : tous** | toutes (pas d'UPDATE) |

**Pourquoi ces choix :**
- **`profiles` INSERT ✕** : seul T1 (`SECURITY DEFINER`) crée un profil. Le client n'a aucune raison d'en créer un.
- **`role` figé** : il n'apparaît pas dans le `GRANT UPDATE (…)`. C'est la couche 1 qui protège, pas une policy.
- **`posts` colonnes figées** : `author_id` (on ne « donne » pas son article à un autre), les compteurs (T3 / T4), les dates (`DEFAULT` + T2). `updated_at` est modifié par un trigger `BEFORE UPDATE` : les GRANT par colonne ne contrôlent que ce que **le client** met dans son `SET`, donc T2 fonctionne quand même.
- **`likes` SELECT anon ✕** : minimisation. Le nombre de « j'aime » est public via `likes_count`, mais **qui** aime quoi ne l'est pas.
- **« sur un article publié »** pour `likes` et `comments` : les `id` d'articles se suivent (`bigint`), donc un brouillon `43` se devine. Sans cette condition, on pourrait aimer ou commenter un brouillon invisible, et T3 / T4 modifieraient ses compteurs.
- **Admin** : il peut seulement supprimer (articles et commentaires). Il ne modifie le contenu de personne (spec).

### Traduction en conditions RLS

`(select auth.uid())` est écrit avec un `select` pour que PostgreSQL l'évalue **une fois par requête** et non une fois par ligne.

| Table | Verbe | Rôle(s) | `USING` (lignes visées) | `WITH CHECK` (lignes écrites) |
|---|---|---|---|---|
| `profiles` | SELECT | anon, authenticated | `true` | — |
| `profiles` | UPDATE | authenticated | `id = (select auth.uid())` | `id = (select auth.uid())` |
| `posts` | SELECT | anon | `status = 'published'` | — |
| `posts` | SELECT | authenticated | `status = 'published' OR author_id = (select auth.uid())` | — |
| `posts` | INSERT | authenticated | — | `author_id = (select auth.uid())` |
| `posts` | UPDATE | authenticated | `author_id = (select auth.uid())` | `author_id = (select auth.uid())` |
| `posts` | DELETE | authenticated | `author_id = (select auth.uid()) OR (select private.is_admin())` | — |
| `likes` | SELECT | authenticated | `user_id = (select auth.uid())` | — |
| `likes` | INSERT | authenticated | — | `user_id = (select auth.uid()) AND EXISTS (article publié)` |
| `likes` | DELETE | authenticated | `user_id = (select auth.uid())` | — |
| `follows` | SELECT | anon, authenticated | `true` | — |
| `follows` | INSERT | authenticated | — | `follower_id = (select auth.uid())` |
| `follows` | DELETE | authenticated | `follower_id = (select auth.uid())` | — |
| `comments` | SELECT | anon, authenticated | `EXISTS (article publié)` | — |
| `comments` | INSERT | authenticated | — | `author_id = (select auth.uid()) AND EXISTS (article publié)` |
| `comments` | DELETE | authenticated | `author_id = (select auth.uid()) OR EXISTS (article dont je suis l'auteur) OR (select private.is_admin())` | — |

« article publié » = `SELECT 1 FROM public.posts p WHERE p.id = post_id AND p.status = 'published'`.

**`private.is_admin()`** : fonction `STABLE SECURITY DEFINER SET search_path = ''` qui renvoie `true` si `public.profiles.role = 'admin'` pour `auth.uid()`. Elle est rangée dans un schéma `private` **non exposé** par la Data API, pour ne pas être appelable via `/rpc`. Le rôle est donc lu **en base**, jamais dans le JWT. T3 et T4 vont dans ce même schéma.

### Traduction en GRANT (couche 1)

```sql
-- Supabase accorde par défaut tous les droits à anon et authenticated sur le schéma public.
-- On repart de zéro, puis on n'accorde que le nécessaire.
revoke all on public.profiles, public.posts, public.likes, public.follows, public.comments
  from anon, authenticated;

-- RLS activée partout : sans policy, plus aucune ligne n'est accessible.
alter table public.profiles enable row level security;
alter table public.posts    enable row level security;
alter table public.likes    enable row level security;
alter table public.follows  enable row level security;
alter table public.comments enable row level security;

-- Lecture
grant select on public.profiles, public.posts, public.follows, public.comments to anon, authenticated;
grant select on public.likes to authenticated;

-- Écriture, colonne par colonne (les colonnes absentes sont figées)
grant update (username, display_name, bio, avatar_url) on public.profiles to authenticated;

grant insert (author_id, title, excerpt, body, slug, status, published_at),
      update (title, excerpt, body, slug, status, published_at),
      delete
  on public.posts to authenticated;

grant insert (user_id, post_id), delete           on public.likes    to authenticated;
grant insert (follower_id, following_id), delete  on public.follows  to authenticated;
grant insert (post_id, author_id, body), delete   on public.comments to authenticated;
```

---

## 4. Analyse des menaces

| Menace | Scénario | Parade | Couche |
|---|---|---|---|
| **XSS** | Un article contient du HTML ou du JavaScript piégé | Markdown → HTML, puis **DOMPurify** avant tout `innerHTML`. `textContent` pour tout le reste (titres, pseudos, commentaires). **CSP stricte** dans `_headers` (Netlify) : `default-src 'self'; script-src 'self'; connect-src 'self' https://<projet>.supabase.co; img-src 'self' https://<projet>.supabase.co data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`. Enjeu : le JWT est dans le `localStorage`, donc une XSS = **vol de session**. | Front + en-tête HTTP |
| **IDOR** | Modifier l'article d'un autre en changeant l'`id` dans la requête | Policy UPDATE / DELETE `USING author_id = (select auth.uid())` : l'article d'un autre est invisible pour la requête, donc 0 ligne modifiée. Le front vérifie qu'une ligne est revenue. Ne **jamais** se fier à un `author_id` envoyé par le client. | RLS |
| **Élévation de privilège** | Se donner le rôle admin via la console | `role` absent du `GRANT UPDATE` → `permission denied for column role`. Le rôle est lu en base par `private.is_admin()`, **jamais** dans `user_metadata` (que l'utilisateur modifie lui-même via `auth.updateUser`). T1 ne recopie pas de rôle depuis les métadonnées (`DEFAULT 'member'`). Nommer un admin = SQL editor du dashboard uniquement. | GRANT (+ trigger T1) |
| **Mass assignment** | Envoyer `likes_count: 9999` avec une modification d'article | `likes_count` / `comments_count` absents du `GRANT UPDATE` → **toute** la requête est rejetée (`42501`). Les compteurs ne bougent que via T3 / T4 (`SECURITY DEFINER`) + `CHECK >= 0`. Côté front, envoyer un objet construit champ par champ, jamais le formulaire brut. | GRANT (+ contrainte/trigger) |
| **Fuite de secret** | La clé secrète se retrouve dans le bundle ou dans Git | Clé secret **uniquement** dans les variables d'env des fonctions Netlify, sans préfixe exposé au bundle (type `VITE_`). `.env` dans `.gitignore` + `.env.example` sans valeurs. Push protection / secret scanning GitHub activés. En cas de fuite : **révoquer et régénérer** la clé dans le dashboard tout de suite (réécrire l'historique Git ne suffit pas, elle a pu être copiée). | Fonction serveur |
| **Open redirect** | `auth.html?next=https://site-pirate.example` | N'accepter qu'une destination de **même origine** : `let url = new URL(next, location.origin); if (url.origin !== location.origin) url = new URL('/', location.origin);` (bloque aussi `//pirate.example` et `javascript:`). En plus, liste blanche des *Redirect URLs* dans Supabase Auth pour les liens envoyés par email. | Front (+ config Auth) |
| **Vues trop bavardes** | Une vue renvoie des brouillons en contournant la RLS | Une vue s'exécute par défaut avec les droits de son **propriétaire** (`postgres`, qui contourne la RLS). Créer chaque vue `WITH (security_invoker = true)` pour appliquer la RLS de l'appelant. Vérifier avec le *Security Advisor* (alerte « Security Definer View »). | RLS (+ GRANT sur la vue) |
| **Spam** | Création de milliers de comptes ou de commentaires | Comptes : confirmation d'email obligatoire + **CAPTCHA** (Turnstile ou hCaptcha) activé dans Supabase Auth + rate limits d'Auth. Commentaires : trigger `BEFORE INSERT` qui refuse au-delà de N commentaires du même auteur sur la dernière minute (index `(author_id, created_at)` utile). Une limite côté front ne sert à rien : elle se contourne. | Contrainte/trigger (+ config Auth) |

---

## 5. Public par nature, et assumé

| Ce qui est public | Pourquoi c'est acceptable |
|---|---|
| Clé publishable + URL du projet Supabase | Conçues pour être dans le navigateur : sans JWT, elles ne donnent que les droits `anon`. |
| Code du front (HTML, JS, CSS) | Tout ce qui arrive dans le navigateur est lisible. C'est pour ça qu'aucune règle de sécurité n'y vit. |
| Profils : pseudo, nom affiché, bio, avatar, date d'inscription, `role` | C'est une page publique. Savoir qui est admin n'est pas un secret (sinon : retirer `role` du `GRANT SELECT`). L'email n'est **pas** dans `profiles`. |
| Articles publiés : contenu, dates, compteurs | Raison d'être du site. |
| Graphe d'abonnements (qui suit qui) | Exigé par la spec : les compteurs et les listes sont publics. |
| Commentaires des articles publiés et leurs auteurs | Idem. |
| Bucket `avatars` | Images affichées publiquement. |
| Existence d'un pseudo | L'inscription refuse un pseudo pris, ce qui permet l'énumération. Inévitable avec des pages `/@pseudo` publiques. |
| Les `id` d'articles se suivent | On peut deviner qu'un brouillon existe. C'est la **RLS** qui le protège, pas l'obscurité. |
| Contenu du JWT pour son porteur | Base64 : `sub`, email, rôle Postgres, `exp`… Rien de secret, seule la signature compte. |

**Ce qui n'est jamais public :** les brouillons, la liste de qui a aimé quoi, les emails (`auth.users` n'est pas exposé), la clé secret, les mots de passe.

---

## 6. Choix à trancher

| Sujet | Choix retenu | Alternative |
|---|---|---|
| Commenter / aimer un brouillon | Interdit (condition « article publié ») | Autoriser des relecteurs invités |
| Article republié en brouillon | Ses `likes` et commentaires restent en base mais deviennent invisibles | Les supprimer |
| Modifier un commentaire | ✕ (spec) | `GRANT UPDATE (body)` sur les siens + colonne `edited_at` |
| Suppression de compte | Fonction serveur : vérifie le JWT, puis supprime `auth.users` → cascade (RG1) | RPC `SECURITY DEFINER` dans un schéma non exposé |
| `role` lisible | Public | `GRANT SELECT` sans la colonne `role` |
| Stockage de la session | `localStorage` (défaut de supabase-js) + CSP stricte | Cookies `HttpOnly` via `@supabase/ssr` : il faut un rendu serveur |

---

## 7. De la conception à la réalisation

| Sujet | Conception | Réalisation |
|---|---|---|
| En-têtes HTTP | Fichier `_headers` | `netlify.toml`, et une CSP plus stricte : voir [19-exploitation.md](19-exploitation.md) |
| `GRANT INSERT` sur `posts`, `likes`, `follows`, `comments` | Comprend la colonne de l'auteur | Colonne retirée : la valeur vient de `DEFAULT auth.uid()` |
| `published_at` | Modifiable par le client | Retirée des GRANT : seul le trigger T5 l'écrit |
| Suppression du compte | Vérifie le JWT | Vérifie le JWT **et** le mot de passe, puis efface les fichiers d'avatar |
| CAPTCHA à l'inscription | Prévu | **Non activé** : il ajouterait un tiers. À reconsidérer si du spam apparaît |

### Droits des tables ajoutées

| Table | anon · SELECT | authenticated · SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|---|
| `topics` | tous | tous | ✕ | ✕ | ✕ |
| `post_topics` | articles visibles | articles visibles | mes articles | ✕ | mes articles |
| `favorite_topics` | ✕ | les miens | pour moi | ✕ | les miens |
| `bookmarks` | ✕ | les miens | pour moi, article publié | ✕ | les miens |
| `reading_history` | ✕ | le mien | ✕ (via `record_read`) | ✕ | le mien |
| `post_views` | ✕ | ✕ | ✕ (via `record_read`) | ✕ | ✕ |
| `reports` | ✕ | les miens · admin : tous | pour moi | admin : `status` | ✕ |
| Storage `avatars` | par URL publique | mon dossier | mon dossier | ✕ | mon dossier |

### Code serveur

| Fichier | Route | Rôle |
|---|---|---|
| `netlify/functions/account-delete.mjs` | `DELETE /api/account` | Seul endroit où la clé secrète est utilisée |
| `netlify/functions/rss.mjs` | `/rss.xml` | Flux des articles récents, avec la clé publique |
| `netlify/edge-functions/post-preview.js` | `/p/*` | Titre et description pour les aperçus de lien, avec la clé publique |

### Code du navigateur

`src/pages/*.js` : une page, un fichier, trois objets `M`, `V`, `C`. `src/components/` : mini-MVC partagés. `src/domain/` : classes `Content`, `Post`, `Comment`, qui valident. `src/lib/` : fonctions sans état de page. Un composant HTML partagé s'insère à la compilation avec `<!-- include: nom -->`.
