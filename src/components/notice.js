import { qs } from '../lib/dom.js';

const DURATION = 6000;
let timerId;

/** Notification brève en bas d'écran, annoncée par les lecteurs d'écran (role="status"). */
export const notice = {
  /**
   * Affiche un message.
   * @param {string} text - Message.
   * @param {'success'|'danger'} [tone='success'] - Tonalité.
   * @returns {void}
   */
  show(text, tone = 'success') {
    const message = document.createElement('p');
    message.className = tone === 'danger' ? 'message message--danger' : 'message message--success';
    message.textContent = text;
    qs('#notice').replaceChildren(message);
    clearTimeout(timerId);
    timerId = setTimeout(() => qs('#notice').replaceChildren(), DURATION);
  },

  /**
   * Prépare un message pour la page suivante (suppression de compte, déconnexion…).
   * @param {string} text - Message.
   * @returns {void}
   */
  later(text) { sessionStorage.setItem('feuillet-notice', text); },

  /**
   * Affiche le message laissé par la page précédente, une seule fois.
   * @returns {void}
   */
  init() {
    const text = sessionStorage.getItem('feuillet-notice');
    sessionStorage.removeItem('feuillet-notice');
    if (text) notice.show(text);
  },
};
