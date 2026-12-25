import { qs } from '../lib/dom.js';

const KEY = 'feuillet-theme';
const THEMES = ['light', 'dark'];

/** Modèle : le choix mémorisé et la préférence du système. */
const M = {
  /** @returns {'light'|'dark'|'system'} Choix mémorisé. */
  get choice() {
    const stored = localStorage.getItem(KEY);
    return THEMES.includes(stored) ? stored : 'system';
  },

  /** @returns {'light'|'dark'} Thème du système. */
  get system() { return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; },

  /** @returns {'light'|'dark'} Thème réellement affiché. */
  get current() { return M.choice === 'system' ? M.system : M.choice; },

  /**
   * @param {string} choice - light, dark ou system.
   * @returns {void}
   */
  save(choice) {
    if (THEMES.includes(choice)) localStorage.setItem(KEY, choice);
    else localStorage.removeItem(KEY);
  },
};

/** Vue : l'attribut data-theme et le libellé du bouton. */
const V = {
  button: qs('#theme-toggle'),

  /**
   * @param {'light'|'dark'|'system'} choice - Choix mémorisé.
   * @param {'light'|'dark'} current - Thème affiché.
   * @returns {void}
   */
  render(choice, current) {
    if (choice === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = choice;
    qs('meta[name="color-scheme"]').content = choice === 'system' ? 'light dark' : choice;
    V.button.textContent = current === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre';
  },

  /**
   * @param {() => void} handler - Bascule demandée.
   * @returns {void}
   */
  bindToggle(handler) { V.button.addEventListener('click', handler); },

  /**
   * @param {() => void} handler - Le système, ou un autre onglet, a changé de thème.
   * @returns {void}
   */
  bindExternalChange(handler) {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', handler);
    window.addEventListener('storage', (event) => { if (event.key === KEY) handler(); });
  },
};

/** Contrôleur. */
const C = {
  /** @returns {void} */
  init() {
    C.refresh();
    V.bindToggle(C.handleToggle);
    V.bindExternalChange(C.refresh);
  },

  /** @returns {void} */
  refresh() { V.render(M.choice, M.current); },

  /**
   * Bascule vers l'autre thème ; si c'est celui du système, on cesse simplement d'épingler.
   * @returns {void}
   */
  handleToggle() {
    const target = M.current === 'dark' ? 'light' : 'dark';
    C.set(target === M.system ? 'system' : target);
  },

  /**
   * @param {string} choice - light, dark ou system.
   * @returns {void}
   */
  set(choice) {
    M.save(choice);
    C.refresh();
  },
};

/** Thème clair ou sombre : bouton du pied de page et réglage de la page Paramètres. */
export const theme = { init: C.init, set: C.set, get choice() { return M.choice; } };
