# 04 — Design system · Feuillet

Direction : « papier & encre ». Le texte d'abord, une seule couleur d'accent, une hiérarchie construite par la typographie et l'espace. Maquettes : [Figma](https://www.figma.com/design/AkjLDLlD5PYgi8GAhhdNWw/Projet-feuillet). Rendu réel des composants : `/styleguide.html`.

## 1. Tokens

Trois étages dans `src/styles/app.css` : **primitifs** (`--ink-900`), **sémantiques** (`--canvas`), **exposition à Tailwind** (`bg-canvas`). Le HTML n'utilise que le troisième. La palette de Tailwind est vidée : `bg-red-500` n'existe pas, l'erreur se voit tout de suite.

Le thème sombre intervertit seulement les sémantiques. Il suit le système, sauf si le choix est épinglé (`data-theme`). `public/theme-init.js` l'applique avant le premier affichage, sans éclair clair.

### Contrastes mesurés

Calculés depuis les valeurs `oklch`. Cible : 4,5 pour le texte, 3 pour les composants.

| Couple | Clair | Sombre |
|---|---|---|
| `ink` sur `canvas` | 19,1 | 15,6 |
| `muted` sur `canvas` | 5,4 | 7,8 |
| `muted` sur `sunken` | 5,1 | 6,8 |
| `accent` sur `canvas` | 5,2 | 8,1 |
| `on-accent` sur `accent` | 5,2 | 8,7 |
| `success` sur `canvas` | 5,6 | 9,7 |
| `danger` sur `canvas` | 5,9 | 8,0 |
| `line-strong` sur `canvas` (bord des champs) | 3,9 | 4,6 |

`line` est un filet décoratif : aucune information ne dépend de lui.

## 2. Typographie

| Rôle | Police | Usage |
|---|---|---|
| Titres et lecture | Newsreader | `text-display` (32 à 52 px selon l'écran), `text-title` (24 px), corps d'article |
| Interface | Geist | Boutons, champs, navigation |
| Repères | Geist Mono | Surtitres et métadonnées, en capitales |

Les trois polices sont variables et hébergées avec le site : aucune adresse IP n'est transmise à un tiers.

## 3. Composants

Classes BEM dans `@layer components` ; la mise en page reste en utilitaires Tailwind.

| Bloc | Variantes et états |
|---|---|
| `button` | `--primary`, `--danger`, `--wide` · survol, focus, désactivé, enfoncé |
| `field` | aide, compteur, erreur (`aria-invalid`) |
| `tabs` | `--even` · sélectionné, flèches du clavier |
| `card` | dans une liste, focus à l'ajout |
| `panel` | encart latéral |
| `avatar` | photo ou initiales |
| `skeleton` | statique si l'utilisateur réduit les animations |
| `dialog` | élément natif `<dialog>` : Échap et piège à focus fournis par le navigateur |
| `state`, `message`, `notice` | vide, information, erreur |
| `prose` | contenu d'un article |

## 4. Écarts avec la spécification et les maquettes

En cas de contradiction entre le guide et les maquettes, **la maquette gagne**.

| Sujet | Décision |
|---|---|
| Éditeur | Visuel par défaut (maquette) ; le Markdown du guide devient une option |
| Onglets du fil | Un quatrième, « Mes sujets », donne une page au choix des sujets |
| Liste d'articles | Trois lignes de squelette et une hauteur réservée, pour qu'aucun bloc ne saute |
| Titre de l'éditeur | Champ sur une ligne ; la maquette mobile l'affiche sur deux |
| Bouton « Annuler » | Il reçoit le focus à l'ouverture d'une confirmation : une frappe trop rapide ne supprime rien |
