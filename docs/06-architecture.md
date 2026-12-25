# 06 — Architecture & sécurité · Feuillet

> Objectif : décider **qui a le droit de faire quoi**, **à quel endroit c'est vérifié**, et **contre quelles attaques**, avant d'écrire une seule policy.

## 0. Méthode

Pour chaque droit, trois questions, dans l'ordre où PostgreSQL les pose :

1. **Qui ?** `anonymous` (visiteur) · `authenticated` (connecté) · propriétaire (fonctions serveur, **hors RLS**).
2. **Quelle table, quelles colonnes, quel verbe ?** → **GRANT** (couche 1). Sans GRANT, la requête échoue avant même de regarder les lignes.
3. **Quelles lignes ?** → **RLS** (couche 2). Puis : les valeurs écrites sont-elles valides ? → **contraintes et triggers** (couche 3, déjà posés dans [05-donnees.md](05-donnees.md)).

**Règle d'or :** tout ce qui compte est garanti par la **base**. Le front ne fait que de l'ergonomie (masquer un bouton, prévalider un formulaire). Un attaquant ouvre la console et appelle l'API directement.

---

## 1. Schéma d'architecture

```mermaid
flowchart LR
  subgraph NAV["Navigateur"]
    FRONT["Front statique HTML/JS + Tailwind<br/>src/lib/auth.js, src/lib/db.js"]
    LS[("localStorage<br/>jeton JWT de 15 min")]
    CK[("Cookie HttpOnly<br/>session")]
    FRONT <--> LS
  end

  subgraph VERCEL["Vercel"]
    CDN["CDN · fichiers statiques<br/>+ en-têtes HTTP (vercel.json : CSP…)"]
    RW["Réécritures<br/>/api/rest · /avatars"]
    FN["Fonctions api/*.mjs<br/>DATABASE_URL, clé de stockage"]
  end

  subgraph NEON["Neon"]
    AUTH["Neon Auth (Better Auth)<br/>sessions, codes, JWT"]
    REST["Data API (PostgREST)<br/>vérifie le JWT, SET ROLE<br/>anonymous ou authenticated"]
    ST["Stockage S3<br/>bucket avatars"]
    subgraph PG["PostgreSQL"]
      G["Couche 1 · GRANT"] --> R["Couche 2 · RLS<br/>auth.uid() = sub du JWT"] --> C["Couche 3 · contraintes + triggers"]
    end
  end

  CDN -- "HTML + JS" --> FRONT
  CK -. "joint par le navigateur" .-> FN
  FRONT -- "HTTPS · Bearer JWT" --> RW
  FRONT -- "connexion, photo, suppression du compte" --> FN
  RW --> REST
  RW -- "lecture seule" --> ST
  FN -- "relaie la connexion, vérifie la session" --> AUTH
  FN -- "requête signée" --> ST
  FN -- "propriétaire (hors RLS)" --> PG
  REST --> G
```

### Où vit chaque clé

| Élément | Où il vit | Public ? | Droits obtenus |
|---|---|---|---|
| Cookie de session | Navigateur, `HttpOnly`, `Secure`, `SameSite=Lax`, sur notre domaine | Illisible par le JavaScript | Obtenir un jeton de membre |
| Jeton de membre (JWT, 15 min) | `localStorage`, envoyé dans `Authorization: Bearer …` | Lisible par le JS de la page : **cible d'une XSS**, mais de courte durée | `authenticated` |
| Jeton de visiteur (JWT) | `localStorage` et mémoire des fonctions | Oui, n'importe qui peut en demander un | `anonymous` |
| `DATABASE_URL` | Variables d'env Vercel **des fonctions uniquement** | Non | Propriétaire de la base, **hors RLS** |
| Clé de stockage | Idem | Non | Tout le bucket |
| Clé de signature des JWT | Chez Neon uniquement | Non | — |
| Mot de passe | Haché dans `neon_auth.account` | Non | — |

### Où l'identité est vérifiée

- **Par la Data API**, avant que la requête n'atteigne la base : signature et date de fin du jeton. Jeton absent, invalide ou expiré → `401`. Un visiteur présente lui aussi un jeton, au rôle `anonymous`.
- PostgREST transmet ensuite les claims à PostgreSQL. `auth.uid()` les lit et renvoie le `sub`. **La base fait confiance au JWT parce que la Data API l'a vérifié.**
- **Le front ne vérifie rien** : il lit la durée du jeton pour le renouveler à temps, et ne peut rien en conclure côté sécurité.
- **Une fonction serveur** ne croit ni un identifiant reçu dans le corps, ni un jeton : elle présente le cookie à Neon Auth, et n'agit que sur la personne renvoyée. Elle exige aussi que l'en-tête `Origin` soit le nôtre (voir CSRF, partie 4).

---

## 2. Séquences

### 2.1 Inscription

```mermaid
sequenceDiagram
  autonumber
  actor U as Utilisateur
  participant F as Front
  participant A as Neon Auth
  participant DB as PostgreSQL

  U->>F: email, mot de passe, pseudo, nom affiché
  F->>F: prévalidation de confort (regex du pseudo, longueur)
  F->>A: POST /sign-up/email (email, password, name)
  A->>DB: INSERT neon_auth."user" et account (mot de passe haché)
  A-->>U: code par e-mail, valable 5 min
  A-->>F: compte créé, pas encore de session
  U->>F: recopie le code
  F->>A: POST /email-otp/verify-email
  F->>A: ouvre la session, reçoit cookie + JWT
  F->>DB: INSERT signup_requests (username, display_name) avec le JWT
  DB->>DB: id = auth.uid(), par DEFAULT
  alt pseudo pris entre-temps
    DB-->>F: 23505 · la personne en choisit un autre
  else tout est valide
    DB-->>F: demande en attente
  end
  actor M as Administrateur
  M->>DB: approve_signup(id)
  DB->>DB: la demande devient un profil, role = member
```

Points clés : personne n'a `INSERT` sur `profiles`. Seule la fonction `approve_signup`, réservée à l'admin, crée un profil ([ADR 0007](adr/0007-inscriptions-validees.md)). Une personne connectée sans profil est ramenée au choix du pseudo, puis à l'écran d'attente. Tant que l'adresse n'est pas confirmée, pas de session, ce qui freine les comptes jetables.

### 2.2 Connexion (et renouvellement, déconnexion)

```mermaid
sequenceDiagram
  autonumber
  actor U as Utilisateur
  participant F as Front
  participant A as Neon Auth

  U->>F: email + mot de passe
  F->>A: POST /sign-in/email
  alt identifiants faux
    A-->>F: erreur générique (ne dit pas lequel est faux)
  else identifiants corrects
    A-->>F: cookie de session HttpOnly
    F->>A: GET /get-session
    A-->>F: JWT de 15 min (en-tête set-auth-jwt)
  end
  Note over F,A: Une minute avant la fin, la requête suivante redemande un JWT.<br/>Session fermée ailleurs : la page repasse en visiteur.
  U->>F: Se déconnecter
  F->>A: POST /sign-out
  A-->>F: session supprimée, cookie effacé · localStorage vidé
  Note over F,A: Le JWT déjà émis reste valide jusqu'à sa fin.<br/>C'est pour ça qu'il est de courte durée.
```

### 2.3 Requête authentifiée (modifier l'article 42)

```mermaid
sequenceDiagram
  autonumber
  participant F as Front
  participant GW as Vercel puis Data API
  participant DB as PostgreSQL

  F->>GW: PATCH /api/rest/posts?id=eq.42 · Bearer JWT · body title
  GW->>GW: signature et exp du JWT valides ?
  alt JWT absent, invalide ou expiré
    GW-->>F: 401
  end
  GW->>DB: SET ROLE authenticated · auth.uid() = sub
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

| Table | anonymous · SELECT | authenticated · SELECT | INSERT | UPDATE | DELETE | Colonnes figées |
|---|---|---|---|---|---|---|
| notes (jouet) | publiques | publiques + les miennes | pour moi | les miennes | ✕ | `owner_id` |
| `profiles` | tous | tous | ✕ (via `approve_signup`) | le mien | ✕ (via fonction serveur) | `id`, **`role`**, `avatar_url`, `created_at` |
| `posts` | publiés | publiés + mes brouillons | pour moi | les miens | les miens · **admin : tous** | `id`, `author_id`, `likes_count`, `comments_count`, `created_at`, `updated_at` |
| `likes` | ✕ | les miens | pour moi, sur un article publié | ✕ | les miens | toutes (pas d'UPDATE) |
| `follows` | tous | tous | pour moi (je suis le suiveur) | ✕ | les miens (je suis le suiveur) | toutes (pas d'UPDATE) |
| `comments` | sur un article publié | sur un article publié | pour moi, sur un article publié | ✕ | les miens · ceux de mes articles · **admin : tous** | toutes (pas d'UPDATE) |

**Pourquoi ces choix :**
- **`profiles` INSERT ✕** : un admin ouvre chaque carnet. Le rôle vient de la valeur par défaut.
- **`avatar_url` figé** : seul le serveur l'écrit, après avoir vérifié le fichier.
- **`role` figé** : il n'apparaît pas dans le `GRANT UPDATE (…)`. C'est la couche 1 qui protège, pas une policy.
- **`posts` colonnes figées** : `author_id` (on ne « donne » pas son article à un autre), les compteurs (T3 / T4), les dates (`DEFAULT` + T2). `updated_at` est modifié par un trigger `BEFORE UPDATE` : les GRANT par colonne ne contrôlent que ce que **le client** met dans son `SET`, donc T2 fonctionne quand même.
- **`likes` SELECT anonymous ✕** : minimisation. Le nombre de « j'aime » est public via `likes_count`, mais **qui** aime quoi ne l'est pas.
- **« sur un article publié »** pour `likes` et `comments` : les `id` d'articles se suivent (`bigint`), donc un brouillon `43` se devine. Sans cette condition, on pourrait aimer ou commenter un brouillon invisible, et T3 / T4 modifieraient ses compteurs.
- **Admin** : il peut seulement supprimer (articles et commentaires). Il ne modifie le contenu de personne (spec).

### Traduction en conditions RLS

`(select auth.uid())` est écrit avec un `select` pour que PostgreSQL l'évalue **une fois par requête** et non une fois par ligne.

| Table | Verbe | Rôle(s) | `USING` (lignes visées) | `WITH CHECK` (lignes écrites) |
|---|---|---|---|---|
| `profiles` | SELECT | anonymous, authenticated | `true` | — |
| `profiles` | UPDATE | authenticated | `id = (select auth.uid())` | `id = (select auth.uid())` |
| `posts` | SELECT | anonymous | `status = 'published'` | — |
| `posts` | SELECT | authenticated | `status = 'published' OR author_id = (select auth.uid())` | — |
| `posts` | INSERT | authenticated | — | `author_id = (select auth.uid())` |
| `posts` | UPDATE | authenticated | `author_id = (select auth.uid())` | `author_id = (select auth.uid())` |
| `posts` | DELETE | authenticated | `author_id = (select auth.uid()) OR (select private.is_admin())` | — |
| `likes` | SELECT | authenticated | `user_id = (select auth.uid())` | — |
| `likes` | INSERT | authenticated | — | `user_id = (select auth.uid()) AND EXISTS (article publié)` |
| `likes` | DELETE | authenticated | `user_id = (select auth.uid())` | — |
| `follows` | SELECT | anonymous, authenticated | `true` | — |
| `follows` | INSERT | authenticated | — | `follower_id = (select auth.uid())` |
| `follows` | DELETE | authenticated | `follower_id = (select auth.uid())` | — |
| `comments` | SELECT | anonymous, authenticated | `EXISTS (article publié)` | — |
| `comments` | INSERT | authenticated | — | `author_id = (select auth.uid()) AND EXISTS (article publié)` |
| `comments` | DELETE | authenticated | `author_id = (select auth.uid()) OR EXISTS (article dont je suis l'auteur) OR (select private.is_admin())` | — |

« article publié » = `SELECT 1 FROM public.posts p WHERE p.id = post_id AND p.status = 'published'`.

**`private.is_admin()`** : fonction `STABLE SECURITY DEFINER SET search_path = ''` qui renvoie `true` si `public.profiles.role = 'admin'` pour `auth.uid()`. Elle est rangée dans un schéma `private` **non exposé** par la Data API, pour ne pas être appelable via `/rpc`. Le rôle est donc lu **en base**, jamais dans le JWT. T3 et T4 vont dans ce même schéma.

### Traduction en GRANT (couche 1)

```sql
-- Neon accorde par défaut tous les droits à authenticated sur le schéma public.
-- On repart de zéro, puis on n'accorde que le nécessaire.
revoke all on public.profiles, public.posts, public.likes, public.follows, public.comments
  from anonymous, authenticated;

-- RLS activée partout : sans policy, plus aucune ligne n'est accessible.
alter table public.profiles enable row level security;
alter table public.posts    enable row level security;
alter table public.likes    enable row level security;
alter table public.follows  enable row level security;
alter table public.comments enable row level security;

-- Lecture
grant select on public.profiles, public.posts, public.follows, public.comments to anonymous, authenticated;
grant select on public.likes to authenticated;

-- Écriture, colonne par colonne (les colonnes absentes sont figées)
grant insert (username, display_name), update (username, display_name, bio) on public.profiles to authenticated;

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
| **XSS** | Un article contient du HTML ou du JavaScript piégé | Markdown → HTML, puis **DOMPurify** avant tout `innerHTML`. `textContent` pour tout le reste (titres, pseudos, commentaires). **CSP stricte** dans `vercel.json` : `default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`. Enjeu : une XSS lirait un jeton de quinze minutes, mais pas la session, gardée dans un cookie `HttpOnly`. | Front + en-tête HTTP |
| **IDOR** | Modifier l'article d'un autre en changeant l'`id` dans la requête | Policy UPDATE / DELETE `USING author_id = (select auth.uid())` : l'article d'un autre est invisible pour la requête, donc 0 ligne modifiée. Le front vérifie qu'une ligne est revenue. Ne **jamais** se fier à un `author_id` envoyé par le client. | RLS |
| **Élévation de privilège** | Se donner le rôle admin via la console | `role` absent du `GRANT UPDATE` → `permission denied for column role`. Le rôle est lu en base par `private.is_admin()`, **jamais** dans le jeton. Il est aussi absent du `GRANT INSERT` (`DEFAULT 'member'`). Nommer un admin = SQL Editor uniquement. | GRANT |
| **Mass assignment** | Envoyer `likes_count: 9999` avec une modification d'article | `likes_count` / `comments_count` absents du `GRANT UPDATE` → **toute** la requête est rejetée (`42501`). Les compteurs ne bougent que via T3 / T4 (`SECURITY DEFINER`) + `CHECK >= 0`. Côté front, envoyer un objet construit champ par champ, jamais le formulaire brut. | GRANT (+ contrainte/trigger) |
| **CSRF** | Un autre site déclenche une suppression de compte avec le cookie de la victime | le cookie est `SameSite=Lax` ; toutes nos fonctions qui modifient refusent un `Origin` différent du nôtre ; Neon Auth n'accepte que les domaines déclarés ; la Data API exige un en-tête `Authorization`, qu'un autre site ne peut pas fournir. La suppression demande en plus le mot de passe. | Fonction serveur |
| **Fichier piégé** | Une « photo » contient du HTML ou un script | Le serveur relit les premiers octets, n'accepte qu'un WebP de 300 Ko au plus, choisit le nom et le type. `nosniff` et la CSP couvrent le reste. | Fonction serveur |
| **Fuite de secret** | Un secret se retrouve dans le bundle ou dans Git | Secrets **uniquement** dans les variables d'env des fonctions Vercel, sans préfixe exposé au bundle (type `VITE_`). `.env` dans `.gitignore` + `.env.example` sans valeurs. Push protection / secret scanning GitHub activés. En cas de fuite : **révoquer et régénérer** la clé dans la console Neon tout de suite (réécrire l'historique Git ne suffit pas, elle a pu être copiée). | Fonction serveur |
| **Open redirect** | `auth.html?next=https://site-pirate.example` | N'accepter qu'une destination de **même origine** : `let url = new URL(next, location.origin); if (url.origin !== location.origin) url = new URL('/', location.origin);` (bloque aussi `//pirate.example` et `javascript:`). En plus, liste des domaines de confiance dans Neon Auth pour les liens envoyés par email. | Front (+ config Auth) |
| **Vues trop bavardes** | Une vue renvoie des brouillons en contournant la RLS | Une vue s'exécute par défaut avec les droits de son **propriétaire** (`postgres`, qui contourne la RLS). Créer chaque vue `WITH (security_invoker = true)` pour appliquer la RLS de l'appelant. T06, T17 et T21 le vérifient. | RLS (+ GRANT sur la vue) |
| **Spam** | Création de milliers de comptes ou de commentaires | Comptes : confirmation d'email obligatoire + limites de débit de Neon Auth. Commentaires : trigger `BEFORE INSERT` qui refuse au-delà de N commentaires du même auteur sur la dernière minute (index `(author_id, created_at)` utile). Une limite côté front ne sert à rien : elle se contourne. | Contrainte/trigger (+ config Auth) |

---

## 5. Public par nature, et assumé

| Ce qui est public | Pourquoi c'est acceptable |
|---|---|
| Adresses du projet Neon, jeton de visiteur | Ils ne donnent que les droits `anonymous`. |
| Code du front (HTML, JS, CSS) | Tout ce qui arrive dans le navigateur est lisible. C'est pour ça qu'aucune règle de sécurité n'y vit. |
| Profils : pseudo, nom affiché, bio, avatar, date d'inscription, `role` | C'est une page publique. Savoir qui est admin n'est pas un secret (sinon : retirer `role` du `GRANT SELECT`). L'email n'est **pas** dans `profiles`. |
| Articles publiés : contenu, dates, compteurs | Raison d'être du site. |
| Graphe d'abonnements (qui suit qui) | Exigé par la spec : les compteurs et les listes sont publics. |
| Commentaires des articles publiés et leurs auteurs | Idem. |
| Bucket `avatars` | Images affichées publiquement. |
| Existence d'un pseudo | L'inscription refuse un pseudo pris, ce qui permet l'énumération. Inévitable avec des pages `/@pseudo` publiques. |
| Les `id` d'articles se suivent | On peut deviner qu'un brouillon existe. C'est la **RLS** qui le protège, pas l'obscurité. |
| Contenu du JWT pour son porteur | Base64 : `sub`, email, rôle Postgres, `exp`… Rien de secret, seule la signature compte. |

**Ce qui n'est jamais public :** les brouillons, la liste de qui a aimé quoi, les emails (`neon_auth` n'est pas exposé), les secrets, les mots de passe.

---

## 6. Choix à trancher

| Sujet | Choix retenu | Alternative |
|---|---|---|
| Commenter / aimer un brouillon | Interdit (condition « article publié ») | Autoriser des relecteurs invités |
| Article republié en brouillon | Ses `likes` et commentaires restent en base mais deviennent invisibles | Les supprimer |
| Modifier un commentaire | ✕ (spec) | `GRANT UPDATE (body)` sur les siens + colonne `edited_at` |
| Suppression de compte | Fonction serveur : vérifie la session et le mot de passe, puis supprime `neon_auth."user"` → cascade (RG1) | RPC `SECURITY DEFINER` dans un schéma non exposé |
| `role` lisible | Public | `GRANT SELECT` sans la colonne `role` |
| Stockage de la session | Cookie `HttpOnly` sur notre domaine, jeton court en `localStorage` | Tout en `localStorage` : une XSS volerait la session |

---

## 7. De la conception à la réalisation

| Sujet | Conception | Réalisation |
|---|---|---|
| En-têtes HTTP | Fichier `_headers` | `vercel.json`, et une CSP plus stricte : voir [19-exploitation.md](19-exploitation.md) |
| `GRANT INSERT` sur `posts`, `likes`, `follows`, `comments` | Comprend la colonne de l'auteur | Colonne retirée : la valeur vient de `DEFAULT auth.uid()` |
| `published_at` | Modifiable par le client | Retirée des GRANT : seul le trigger T5 l'écrit |
| Suppression du compte | Vérifie le JWT | Vérifie la session **et** le mot de passe, puis efface les fichiers d'avatar |
| CAPTCHA à l'inscription | Prévu | **Non activé** : il ajouterait un tiers. À reconsidérer si du spam apparaît |

### Droits des tables ajoutées

| Table | anonymous · SELECT | authenticated · SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|---|
| `topics` | tous | tous | ✕ | ✕ | ✕ |
| `post_topics` | articles visibles | articles visibles | mes articles | ✕ | mes articles |
| `favorite_topics` | ✕ | les miens | pour moi | ✕ | les miens |
| `bookmarks` | ✕ | les miens | pour moi, article publié | ✕ | les miens |
| `reading_history` | ✕ | le mien | ✕ (via `record_read`) | ✕ | le mien |
| `post_views` | ✕ | ✕ | ✕ (via `record_read`) | ✕ | ✕ |
| `reports` | ✕ | les miens · admin : tous | pour moi | admin : `status` | ✕ |
| `signup_requests` | ✕ | la mienne (admin : via `pending_signups`) | pour moi, adresse confirmée, sans profil | ✕ | ✕ (via `approve_signup`, `refuse_signup`) |
| Bucket `avatars` | par URL publique | par URL publique | ✕ (via `api/avatar.mjs`) | ✕ | ✕ (via `api/avatar.mjs`) |

### Code serveur

| Fichier | Route | Rôle |
|---|---|---|
| `api/account.mjs` | `DELETE /api/account` | Vérifie session et mot de passe, efface photos et compte |
| `api/auth.mjs` | `/api/auth/*` | Relaie neuf routes de Neon Auth, et rattache le cookie à notre domaine |
| `api/avatar.mjs` | `PUT`, `DELETE /api/avatar` | Vérifie et range la photo, met le profil à jour |
| `api/rss.mjs` | `/rss.xml` | Flux des articles récents, avec les droits d'un visiteur |
| `server/neon.mjs` | — | Accès à Neon partagés par ces fonctions |
| `api/post.mjs` | `/p/*` | Titre et description pour les aperçus de lien, avec les droits d'un visiteur |

### Code du navigateur

`src/pages/*.js` : une page, un fichier, trois objets `M`, `V`, `C`. `src/components/` : mini-MVC partagés. `src/domain/` : classes `Content`, `Post`, `Comment`, qui valident. `src/lib/` : fonctions sans état de page. Un composant HTML partagé s'insère à la compilation avec `<!-- include: nom -->`.
