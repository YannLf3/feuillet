/**
 * Fabrique toutes les réponses JSON des fonctions : un seul endroit décide du format.
 * À faire précéder de `return` : c'est l'équivalent du exit d'un Response::json() en PHP.
 * @param {number} status - Statut HTTP.
 * @param {object} [body={}] - Corps. Une erreur a toujours la forme { error: string }.
 * @param {Record<string, string>} [headers={}] - En-têtes supplémentaires.
 * @returns {Response} Réponse jamais mise en cache.
 */
export const json = (status, body = {}, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
