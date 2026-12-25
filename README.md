# Feuillet

Un carnet public par personne, pour écrire et lire sans publicité, sans pistage et sans abonnement payant.

**Démo** : <https://feuillet-eta.vercel.app>

**État** : application complète, vérifiée en local ; en ligne, seules les pages publiques ont été contrôlées. Voir la [recette](docs/18-recette.md) pour ce qui reste à contrôler en ligne.

## Fonctionnalités

- **Lire** : fil récent, populaire, par abonnements ou par sujets choisis, recherche, découverte au hasard, lecture hors ligne, RSS.
- **Écrire** : éditeur visuel, mode Markdown facultatif, brouillons, publication en un bouton.
- **Échanger** : « j'aime », commentaires, abonnements, signalements et page de modération.
- **Garder la main** : export des données, suppression du compte, statistiques agrégées sans identité de lecteur.
- **Pour tous** : clavier, thème clair et sombre, du mobile 320 px au grand écran, application installable.

## Pile technique

HTML, JavaScript natif (MVC) et Tailwind CSS v4, compilés par Vite. Supabase pour la base PostgreSQL, les comptes et les photos. Vercel pour l'hébergement et trois fonctions.

```mermaid
flowchart LR
  N["Navigateur<br/>HTML + JS"] -- "clé publique + jeton" --> S["Supabase<br/>GRANT → RLS → contraintes"]
  N -- "DELETE /api/account" --> F["Fonction Vercel<br/>clé secrète"] --> S
  C["Vercel<br/>pages, en-têtes, RSS, aperçus"] --> N
```

## Essayer en deux minutes

Il faut Node 22.12 ou plus récent. Aucun compte n'est nécessaire.

```bash
git clone https://github.com/YannLf3/feuillet.git
cd feuillet
npm install
npm run local
```

Le site est sur <http://localhost:8888>, avec des articles d'exemple. Tout reste en mémoire et disparaît à l'arrêt. Les comptes d'essai et leur mot de passe sont dans [scripts/seed.js](scripts/seed.js).

## Développer avec un vrai projet Supabase

1. Créer un projet Supabase dans une région européenne.
2. Exécuter dans l'ordre les fichiers de `supabase/migrations/` dans le SQL Editor.
3. Copier `.env.example` vers `.env` et le remplir.
4. Remplacer l'adresse Supabase dans la CSP de `vercel.json`.
5. Ajouter `http://localhost:8888/auth.html` aux Redirect URLs de Supabase Auth.
6. Lancer `npm run dev` (il faut la CLI Vercel : `npm i -g vercel`).

| Variable | Usage | Publique |
|---|---|---|
| `VITE_SUPABASE_URL` | Adresse du projet | Oui |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Clé du navigateur, limitée par la RLS | Oui |
| `SUPABASE_SECRET_KEY` | Suppression de compte, côté serveur | **Non, jamais** |

| Commande | Effet |
|---|---|
| `npm run local` | Site complet avec une base en mémoire |
| `npm run dev` | Développement avec Vercel et Supabase |
| `npm test` | Tests des droits et des fonctions |
| `npm run build` | Build de production dans `dist/` |

La mise en ligne est décrite dans [docs/19-exploitation.md](docs/19-exploitation.md).

## Sécurité

- Chaque droit est garanti par PostgreSQL et prouvé par un test : [docs/09-tests-rls.md](docs/09-tests-rls.md).
- Le Markdown est nettoyé par DOMPurify ; la CSP n'autorise aucun script en ligne ni domaine tiers hors Supabase.
- La clé secrète n'existe que dans les fonctions Vercel.

## Documentation

| Document | Sujet |
|---|---|
| [01](docs/01-cadrage.md), [02](docs/02-ux.md), [03](docs/03-organisation.md) | Cadrage, utilisateurs, organisation |
| [04](docs/04-design.md), [05](docs/05-donnees.md), [06](docs/06-architecture.md) | Design, données, architecture et menaces |
| [09](docs/09-tests-rls.md), [18](docs/18-recette.md) | Tests des droits, recette |
| [19](docs/19-exploitation.md), [20](docs/20-registre.md) | Exploitation, registre RGPD |
| [21](docs/21-retro.md), [journal](docs/journal.md) | Bilan |
| [ADR](docs/adr) | Décisions structurantes |

## Limites connues

- Les images d'un article s'affichent comme des liens.
- Pas de notification ni de temps réel.
- Le compteur de lectures anonymes est une tendance, pas une mesure exacte.
- Le service d'e-mail intégré à Supabase ne suffit pas à une ouverture au public.

## Pistes

Images dans les articles, recherche filtrée par sujet, envoi des nouveaux articles par e-mail.

## Crédits

Polices [Newsreader](https://github.com/productiontype/Newsreader) et [Geist](https://github.com/vercel/geist-font), sous licence OFL. Bibliothèques : supabase-js, Tiptap, marked, DOMPurify.
