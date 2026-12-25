# 20 — Registre simplifié des traitements · Feuillet

> Ce document n'est pas un avis juridique. À relire avec cnil.fr avant une ouverture au public.

Responsable du traitement : **à compléter** (identité et contact de l'éditeur).
Sous-traitants : Supabase (base de données, authentification, fichiers, stockage à Paris) et Netlify (hébergement du site, États-Unis).

| Traitement | Finalité | Base légale | Données | Durée | Accès |
|---|---|---|---|---|---|
| Compte | Se connecter | Exécution du service | E-mail, empreinte du mot de passe | Jusqu'à la suppression du compte | Supabase |
| Carnet public | Publier | Exécution du service | Pseudo, nom, biographie, photo, articles, commentaires, abonnements | Jusqu'à leur suppression | Public |
| Brouillons | Préparer un texte | Exécution du service | Titre, texte | Jusqu'à leur suppression | L'auteur |
| Activité du lecteur | Retrouver ses lectures et ses goûts | Exécution du service | « J'aime », favoris, sujets, historique | Jusqu'à leur suppression | Le lecteur |
| Statistiques | Donner des repères aux auteurs | Hors données personnelles | Nombre de lectures par article et par jour | Vie de l'article | L'auteur, en total |
| Signalements | Modérer | Obligation légale | Auteur du signalement, motif, précisions | Vie du compte ou du contenu | Modération |
| Journaux techniques | Sécurité | Intérêt légitime | Adresse IP, requêtes | Fixée par les hébergeurs | Supabase, Netlify |
| Sauvegardes | Restaurer après un incident | Intérêt légitime | Schéma `public` | 30 jours | L'éditeur |

## Exercice des droits

| Droit | Moyen |
|---|---|
| Accès, portabilité | Paramètres, « Exporter mes données » (JSON) |
| Rectification | Paramètres et éditeur |
| Effacement | Paramètres, « Supprimer mon compte » : effet immédiat, en cascade |
| Opposition, limitation | E-mail de contact, réponse sous un mois |

## Traceurs

Aucun cookie, aucune mesure d'audience tierce, aucune ressource tierce hors Supabase. Le stockage local sert à la session, au thème et à la lecture hors ligne : il est nécessaire au service demandé.

## Points à traiter avant une ouverture au public

- Compléter l'identité de l'éditeur dans `mentions-legales.html` et `confidentialite.html`.
- Accepter l'accord de sous-traitance (DPA) de Supabase et de Netlify.
- Confirmer les durées de conservation des journaux auprès des deux hébergeurs.
