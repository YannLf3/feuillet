# 18 — Recette & qualité · Feuillet

## 1. Conditions

- Date : 25 décembre 2026. Version : branche `feat/feuillet`.
- Environnement : `npm run local`, soit le build de production, les en-têtes de `vercel.json`, les vraies fonctions et une base PostgreSQL avec les vraies migrations. La connexion y passe par Better Auth, la bibliothèque de Neon Auth ; **la Data API et le stockage de Neon y sont imités** (`scripts/fake-neon.js`).
- Navigateur : Chrome, piloté par script et par inspection visuelle.
- Statuts : **OK**, **KO**, **À faire** (exige le site en ligne, un vrai e-mail ou une personne).

## 2. Cahier de recette

| ID | Story | Étapes | Attendu | Statut |
|---|---|---|---|---|
| R01 | S01 | Ouvrir `/` avec 12 articles publiés | 10 articles, puis 12 après « Voir plus », sans doublon ; le bouton disparaît | OK |
| R02 | S01 | Onglet « Populaires » | Tri par « j'aime » décroissant, `?tab=populaires` dans l'adresse | OK |
| R03 | S01 | Retour arrière après un changement d'onglet | L'onglet précédent est restauré | OK |
| R04 | S01 | `?tab=constructor` | Valeur ignorée, onglet « Récents » | OK |
| R05 | S01 | Flèche droite sur un onglet | L'onglet suivant est actif et garde le focus | OK |
| R06 | S02 | Recharger `/p/camille/article-2` | L'article s'affiche, titre « … — Feuillet » | OK |
| R07 | S02 | Ouvrir le brouillon d'un autre, puis une adresse inconnue | Pages strictement identiques | OK |
| R08 | S02 | Lire le HTML servi sans JavaScript | `og:title` et description de l'article présents | OK |
| R09 | S03 | S'inscrire avec un mot de passe de 5 caractères | Erreur sous le champ, rien n'est envoyé | OK |
| R10 | S03 | S'inscrire avec un pseudo pris | « Ce pseudo est déjà pris. », aucun compte | OK |
| R11 | S03 | S'inscrire avec des données valides, puis recopier le code | Mauvais code refusé ; bon code : session ouverte, arrivée sur la page demandée | OK |
| R12 | S03 | Recevoir le code par e-mail sur le site en ligne | Le compte est confirmé | À faire |
| R13 | S04 | Envoyer le formulaire vide | Focus sur l'e-mail, `aria-invalid`, message lié | OK |
| R14 | S04 | Mauvais mot de passe | « E-mail ou mot de passe incorrect. » | OK |
| R15 | S04 | `?next=https://evil.example`, déjà connecté | Retour à l'accueil, jamais vers l'extérieur | OK |
| R16 | S04 | Ouvrir l'éditeur, les paramètres et la modération sans session | Redirection vers la connexion avec `next` | OK |
| R17 | S05 | Demander un nouveau mot de passe et suivre le lien reçu, sur le site en ligne | Nouveau mot de passe accepté, autres appareils déconnectés (vérifié en local) | À faire |
| R18 | S06 | Écrire, sélectionner, « Gras », ouvrir le mode Markdown | `**texte**` et aperçu en direct | OK |
| R19 | S06 | Enregistrer sans titre | Erreur sous le titre, focus dessus | OK |
| R20 | S07 | Cmd + S sur un nouveau texte | Brouillon enregistré, `?id=` dans l'adresse | OK |
| R21 | S07 | Quitter avec des modifications | Le navigateur demande confirmation | OK |
| R22 | S07 | Publier deux articles du même titre | Deux adresses distinctes, la seconde avec un suffixe | OK |
| R23 | S08 | Ouvrir l'article d'un autre dans l'éditeur | Message, champs désactivés | OK |
| R24 | S08 | Modifier par l'API l'article d'un autre | 0 ligne modifiée | OK |
| R25 | S09 | Cliquer sept fois très vite sur « J'aime » | État final cohérent, compteur juste | OK |
| R26 | S10 | Suivre, ne plus suivre, suivre | Bouton et fil « Abonnements » à jour | OK |
| R27 | S10 | « Abonnements » sans abonnement | Message et lien vers la découverte | OK |
| R28 | S11 | Commentaire vide | Erreur, focus sur le champ | OK |
| R29 | S11 | Commenter `<img src=x onerror=alert(1)>` | Texte affiché tel quel, aucune image créée | OK |
| R30 | S11 | Supprimer un commentaire | Confirmation, compteur à jour, focus sur le titre | OK |
| R31 | S12 | Choisir « Nature », ouvrir « Mes sujets » | Uniquement des articles « Nature » | OK |
| R32 | S13 | « Une autre sélection » | Un autre article | OK |
| R33 | S14 | Chercher « cuisine », « nora », « zzzz » | Titres, auteur, puis message sans résultat | OK |
| R34 | S15, S16 | Ouvrir son espace privé | Totaux et sujets les plus lus, aucun nom de lecteur | OK |
| R35 | S17 | Exporter ses données | JSON avec profil, articles, commentaires, activité | OK |
| R36 | S18 | Supprimer avec un mauvais mot de passe | « Mot de passe incorrect. », compte intact | OK |
| R37 | S18 | Supprimer avec le bon mot de passe | Retour au fil, confirmation, session effacée | OK |
| R38 | S18 | `GET /api/account`, puis `DELETE` sans session | 405 avec `Allow: DELETE`, puis 401 | OK |
| R39 | S19 | Signaler un article | Confirmation, signalement visible en modération | OK |
| R40 | S20 | Ouvrir la modération en membre, puis en admin | Refus, puis file ; « Classer » vide la file | OK |
| R41 | S21 | Couper le réseau et recharger un article lu | La copie s'affiche avec une mention | OK |
| R42 | — | Changer de photo, puis la retirer | WebP rangé dans mon dossier, ancien fichier effacé ; un SVG ou un fichier de 400 Ko est refusé | OK |
| R43 | — | Choisir le thème sombre | Appliqué et mémorisé | OK |
| R44 | O3 | Trois personnes écrivent et publient sans aide | Réussi en moins de cinq minutes | À faire |
| R45 | — | 13 adresses sur le site en ligne, en visiteur et en rechargement direct | Aucune erreur | OK |
| R46 | S03 | S'inscrire, fermer l'onglet, puis se connecter | Écran du code, puis choix du pseudo ; toute autre page y ramène | OK |
| R48 | S03 | Demander un carnet, écrire avant la réponse, puis être accepté | Écran d'attente partout, API refusée ; carnet ouvert après l'accord | OK |
| R49 | S20 | Refuser une demande en admin | Confirmation, compte effacé, message à la personne | OK |
| R47 | S04 | Se déconnecter dans un onglet ; fermer la session depuis un autre appareil | L'autre onglet et l'autre appareil repassent en visiteur | OK |

**46 cas OK, 3 à faire.** En ligne, les parcours d'un membre connecté restent à rejouer.

### Anomalies trouvées et corrigées

| Constat | Correction |
|---|---|
| Hors ligne, l'article restait vide plusieurs secondes : le client de la base retente la requête | La copie locale est lue d'abord si l'appareil est hors ligne |
| Un envoi de formulaire sans bouton provoquait une erreur | `setBusy` accepte l'absence de bouton |
| Après un envoi, le focus clavier était perdu | Il revient au bouton |
| Le contenu chargé poussait la suite de la page (CLS 0,22) | Hauteur réservée pendant le chargement |
| En ligne, Neon Auth refusait les requêtes relayées par Vercel (`INVALID_HOSTNAME`) | Relais par `api/auth.mjs` ; la doublure locale refuse désormais comme Neon |
| `role="tabpanel"` posé sur un `<form>` | Rôle porté par un conteneur |

## 3. Accessibilité (WCAG 2.1 AA)

Contrôle axe-core (WCAG 2.0 à 2.2 A et AA, bonnes pratiques) : 17 adresses en visiteur et 6 en membre, dans les deux thèmes. **0 violation** après correction.

| Point | Constat |
|---|---|
| Lien « Aller au contenu » | Premier arrêt de la touche Tab |
| Un `h1`, titres hiérarchisés | Contrôlé par axe ; un article commence à `h2` |
| Contrastes | Mesurés dans les deux thèmes, voir [04-design.md](04-design.md) |
| Étiquettes et erreurs | Liées par `aria-describedby`, focus sur la première erreur |
| 320 px | Aucun défilement horizontal sur aucune page |
| Mouvement réduit | Animations désactivées |
| Messages dynamiques | Régions `role="status"` |
| Lecteur d'écran réel (VoiceOver) | **À faire** |
| Zoom à 200 % | Équivalent à 640 px pour un écran de 1280 px, couvert par les largeurs testées ; contrôle manuel à faire |

Un score automatique ne prouve pas l'accessibilité : un outil ne juge ni la clarté d'un libellé, ni la logique d'un ordre de lecture.

## 4. Lighthouse (mobile simulé)

| Page | Performance | Accessibilité | Bonnes pratiques | SEO |
|---|---|---|---|---|
| Accueil, avant | 77 | 100 | 100 | 100 |
| Accueil, après | 100 | 100 | 100 | 100 |
| Article, avant | 76 | 100 | 100 | 100 |
| Article, après | 98 | 100 | 100 | 100 |
| Carnet | 97 | 100 | 100 | 100 |
| Connexion | 100 | 100 | 100 | 100 |
| Éditeur | 100 | 100 | 100 | 63 |
| Paramètres | 100 | 100 | 100 | 63 |

- « Avant » : sans compression locale, contrairement à la production. Le gain vient donc à la fois de la correction du CLS et d'une mesure plus réaliste.
- Éditeur et paramètres : mesurés avec un cache déjà rempli. Leur SEO est bas **volontairement** : ces pages privées sont en `noindex`.
- **Site en ligne** (accueil, base vide, avant le passage à Neon) : performance 96, accessibilité 100, bonnes pratiques 100, SEO 100. Mozilla HTTP Observatory : **A+**, 135 points.

## 5. Sobriété

Première visite de l'accueil : **216 Kio**, 20 requêtes, toutes vers le domaine du site. Les polices représentent environ 180 Kio ; elles sont ensuite gardées en cache. L'éditeur visuel n'est chargé que sur la page d'écriture.

## 6. Preuve des parades

| Menace (M06) | Preuve |
|---|---|
| XSS | R29 ; `tests/lib.test.js`, quatre charges du guide ; CSP sans script en ligne |
| IDOR | R24 ; T04, T07 |
| Élévation de privilège | T01, T03 |
| Mass assignment | T08 |
| Fuite de secret | Recherche d'une chaîne de connexion ou d'une clé dans les fichiers et l'historique Git : aucun résultat |
| Open redirect | R15 ; `tests/lib.test.js`, « refuse toute destination externe » |
| Vues trop bavardes | T06, T17, T21  |
| CSRF | A01, A05, A07, A08 |
| Fichier piégé | A02 |
| Spam | T19 ; confirmation d'e-mail à vérifier (R12) |

Tests automatisés : **50 sur 50** (27 sur les droits, 8 sur les fonctions serveur, 15 sur le reste).
