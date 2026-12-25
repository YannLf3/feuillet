# ADR 0002 — La base garantit les droits

**Statut** : acceptée.

## Contexte
Le navigateur parle directement à l'API de la base. Tout contrôle écrit dans le front se contourne depuis la console.

## Décision
Trois couches dans PostgreSQL : GRANT par colonne, RLS par ligne, contraintes et triggers. Les vues sont en `security_invoker`. Les fonctions `security definer` vivent dans le schéma `private`, non exposé.

## Alternatives écartées
- **Une API intermédiaire** : une couche de plus à écrire, à héberger et à sécuriser.
- **Des vérifications dans le front** : utiles au confort, nulles pour la sécurité.

## Conséquences
- Une règle écrite une fois vaut pour tous les clients.
- Un refus de la RLS ne lève pas d'erreur : le front vérifie qu'une ligne est revenue.
- Chaque migration doit être accompagnée de tests ([09-tests-rls.md](../09-tests-rls.md)).
