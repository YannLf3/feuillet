/** Table de correspondance caractère → entité HTML. */
const HTML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Échappe une valeur pour l'insérer sans risque dans du HTML (protection XSS).
 * @param {unknown} value - Valeur à afficher (null/undefined → chaîne vide).
 * @returns {string} Chaîne où & < > " ' sont remplacés par leurs entités.
 */
export const escapeHTML = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);

/**
 * Remplit un gabarit : {{cle}} est échappé, {{{cle}}} est inséré tel quel (HTML déjà assaini).
 * @param {string} template - Gabarit, ex. le innerHTML d'un <template>.
 * @param {Record<string, unknown>} data - Valeurs à injecter.
 * @returns {string} HTML prêt à être inséré dans le DOM.
 */
export const fill = (template, data) =>
  // Une FONCTION de remplacement : les motifs spéciaux de replace() ($&, $1…) présents
  // dans les données de l'utilisateur ne sont jamais interprétés.
  template.replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_match, rawKey, key) =>
    rawKey ? String(data[rawKey] ?? '') : escapeHTML(data[key]));

/**
 * Raccourci de querySelector.
 * @param {string} selector - Sélecteur CSS.
 * @param {ParentNode} [root=document] - Racine de la recherche.
 * @returns {HTMLElement|null} Premier élément trouvé.
 */
export const qs = (selector, root = document) => root.querySelector(selector);

/**
 * Raccourci de querySelectorAll, sous forme de vrai tableau (map, filter, find…).
 * @param {string} selector - Sélecteur CSS.
 * @param {ParentNode} [root=document] - Racine de la recherche.
 * @returns {HTMLElement[]} Éléments trouvés.
 */
export const qsa = (selector, root = document) => [...root.querySelectorAll(selector)];

/**
 * Lit le contenu d'un <template>.
 * @param {string} id - Identifiant du gabarit, sans dièse.
 * @returns {string} HTML du gabarit.
 */
export const readTemplate = (id) => document.getElementById(id).innerHTML;

/**
 * Affiche une erreur sous son champ, la relie au champ pour les lecteurs d'écran et y place le focus.
 * Convention : le message du champ « title » se trouve dans l'élément #title-error.
 * @param {HTMLFormElement} form - Formulaire concerné.
 * @param {string} name - Attribut name du champ fautif.
 * @param {string} message - Message à afficher.
 * @returns {boolean} false si le champ n'existe pas (l'appelant affiche alors un message général).
 */
export const showFieldError = (form, name, message) => {
  const input = form.elements.namedItem(name);
  const slot = input?.id ? document.getElementById(`${input.id}-error`) : null;
  if (!slot) return false;
  slot.textContent = message;
  input.setAttribute('aria-invalid', 'true');
  input.focus();
  return true;
};

/**
 * Efface toutes les erreurs d'un formulaire avant une nouvelle tentative.
 * @param {HTMLFormElement} form - Formulaire concerné.
 * @returns {void}
 */
export const clearFieldErrors = (form) => {
  qsa('.field__error', form).map((slot) => slot.replaceChildren());
  qsa('[aria-invalid]', form).map((input) => input.removeAttribute('aria-invalid'));
};

/**
 * Verrouille un bouton pendant une requête : libellé d'attente, aucune double soumission.
 * @param {HTMLButtonElement} button - Bouton à verrouiller.
 * @param {boolean} busy - true pendant la requête.
 * @param {string} [label='Un instant…'] - Libellé d'attente.
 * @returns {void}
 */
export const setBusy = (button, busy, label = 'Un instant…') => {
  // Envoi déclenché par script (requestSubmit) : aucun bouton n'est en cause
  if (!button) return;
  if (busy) button.dataset.label = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? label : button.dataset.label ?? button.textContent;
  // Désactiver un bouton lui retire le focus : on le lui rend, sauf s'il est déjà ailleurs
  if (!busy && document.activeElement === document.body) button.focus({ preventScroll: true });
};
