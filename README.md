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

HTML, JavaScript natif (MVC) et Tailwind CSS v4, compilés par Vite. Neon pour la base PostgreSQL, les comptes et les photos. Vercel pour l'hébergement et quatre fonctions.

```mermaid
flowchart LR
  N["Navigateur<br/>HTML + JS"] -- "jeton de 15 min, relayé par Vercel" --> S["Neon<br/>GRANT → RLS → contraintes"]
  N -- "compte, photo" --> F["Fonctions Vercel<br/>accès propriétaire"] --> S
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

## Développer avec un vrai projet Neon

1. Créer le projet et le régler comme décrit dans [docs/19-exploitation.md](docs/19-exploitation.md#réglages-neon).
2. Exécuter dans l'ordre les fichiers de `db/migrations/`, puis rafraîchir le cache de la Data API.
3. Copier `.env.example` vers `.env` et le remplir.
4. Mettre les trois adresses du projet dans les réécritures de `vercel.json`.
5. Lancer `npm run dev` (il faut la CLI Vercel : `npm i -g vercel`).

Aucune variable n'est destinée au navigateur. `DATABASE_URL`, `NEON_STORAGE_KEY_ID` et `NEON_STORAGE_SECRET` sont des secrets : elles ne vont **jamais** dans Git ni derrière un préfixe `VITE_`.

| Commande | Effet |
|---|---|
| `npm run local` | Site complet avec une base en mémoire |
| `npm run dev` | Développement avec Vercel et Neon |
| `npm test` | Tests des droits et des fonctions |
| `npm run build` | Build de production dans `dist/` |

La mise en ligne est décrite dans [docs/19-exploitation.md](docs/19-exploitation.md).

## Sécurité

- Chaque droit est garanti par PostgreSQL et prouvé par un test : [docs/09-tests-rls.md](docs/09-tests-rls.md).
- Le Markdown est nettoyé par DOMPurify ; la CSP n'autorise aucun script en ligne ni aucun domaine tiers.
- La session tient dans un cookie `HttpOnly` ; les secrets n'existent que dans les fonctions Vercel.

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
- Le service d'e-mail partagé de Neon ne suffit pas à une ouverture au public.

## Pistes

Images dans les articles, recherche filtrée par sujet, envoi des nouveaux articles par e-mail.

## Crédits

Polices [Newsreader](https://github.com/productiontype/Newsreader) et [Geist](https://github.com/vercel/geist-font), sous licence OFL. Bibliothèques : @neon/postgrest-js, Tiptap, marked, DOMPurify, aws4fetch.
