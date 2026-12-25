# 01 — Cadrage & benchmark · Feuillet

> Mot d'ordre : la simplicité.
> Source : note « Cadrage & Benchmark » rédigée en amont du projet, mise en forme ici.

## 1. Note de cadrage

| Rubrique | Contenu |
|---|---|
| **Contexte** | Projet d'apprentissage : progresser en conduisant une application complète, et disposer d'un vrai back-office d'écriture. |
| **Problème** | Il manque une plateforme de blog open source à la fois élégante, sûre et utilisable sans connaissance technique. Les alternatives demandent un abonnement, suivent leurs lecteurs, ou imposent le Markdown. |
| **Cibles** | Les personnes qui veulent se lancer dans l'écriture et publier gratuitement, et celles qui les lisent. |
| **Contraintes** | Budget 0 €, emploi du temps universitaire, architecture MVC, Tailwind CSS, PostgreSQL avec RLS, RGPD, accessibilité WCAG 2.1 AA. |
| **Livrables** | L'application en ligne, le dépôt, ce dossier `docs/`, la recette. |

### Objectifs SMART

| # | Objectif | Indicateur | Échéance | Mesure actuelle |
|---|---|---|---|---|
| O1 | L'application est utilisable du mobile 320 px à l'ordinateur, sans défilement horizontal | Contrôle automatique à 320, 360 et 1280 px sur toutes les pages | Recette (M18) | Atteint |
| O2 | Tout se fait au clavier, focus visible, sans défaut d'accessibilité détectable | axe-core : 0 violation ; Lighthouse accessibilité ≥ 90 | Recette (M18) | 0 violation, 100 |
| O3 | On écrit et on publie un article mis en forme sans connaître le Markdown | Éditeur visuel par défaut ; test avec 3 personnes | Recette (M18) | Éditeur livré ; **test utilisateur à faire** |

### Périmètre

**Dedans** : comptes, écriture et publication, brouillons, commentaires, « j'aime », abonnements, sujets, favoris, historique, statistiques agrégées, modération, export et suppression des données, application installable.

**Dehors** :

| Exclusion | Raison |
|---|---|
| Abonnements payants | Contraire à la philosophie du projet, coûteux et long |
| Temps réel et notifications | Complexité technique, sans valeur pour une lecture calme |
| Messagerie privée | Données personnelles sensibles et modération impossible |
| Recommandations comportementales | Refus du profilage ; le hasard et les sujets choisis les remplacent |
| Images dans les articles | Stockage, modération et poids ; elles sont affichées comme des liens |
| « Le plus recherché » | Il faudrait enregistrer les recherches ; seul « le plus lu », agrégé, est proposé |

## 2. Benchmark

| Plateforme | Promesse | Écrire | Modèle économique | Ce que je garde |
|---|---|---|---|---|
| **Substack** | Vivre de son écriture | Éditeur visuel, brouillons | Commission sur les abonnements payants | Le système d'écriture |
| **Medium** | Un lieu commun pour lire et écrire | Éditeur visuel | Abonnement lecteur | Le design minimaliste |
| **Ghost** | Sa propre publication, open source | Éditeur visuel riche | Hébergement payant ou auto-hébergé | Les analyses et l'approche open source |
| **Bear Blog** | Un blog léger et rapide | Markdown | Offre payante facultative | Le côté simpliste |
| **Mataroa** | Un blog sans distraction | Markdown | Offre payante facultative | Zéro publicité, zéro pistage |
| **Kessel** | Publier et diffuser depuis la France | Éditeur visuel | Offre payante | La connexion et la gestion des cookies |

La grille du guide (navigation au clavier, contrastes de chaque plateforme) demande un essai personnel de cinq minutes par site : **à compléter**.

## 3. Cinq décisions de conception

1. **Un éditeur visuel par défaut**, parce que l'écrivain visé ne connaît pas le Markdown. Le mode Markdown reste accessible en option.
2. **Une colonne de lecture étroite et une seule couleur d'accent**, parce que le texte est le produit.
3. **Des statistiques agrégées**, parce qu'un auteur a besoin de repères, pas de la liste de ses lecteurs.
4. **Aucun traceur, aucune ressource tierce**, parce que c'est la promesse de confidentialité.
5. **Un encart au hasard et un fil par sujets choisis**, parce que le lecteur refuse l'algorithme mais veut découvrir.
