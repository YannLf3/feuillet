import { qs, qsa } from '../lib/dom.js';
import { auth, getSessionUser } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { clearArticles } from '../lib/offline.js';
import { loginUrl, profileUrl } from '../lib/url.js';
import { notice } from './notice.js';
import { theme } from './theme.js';

/** Modèle : la session et le pseudo du membre connecté. */
const M = {
  user: null,
  /** Compte créé, mais pseudo pas encore choisi. */
  needsProfile: false,

  /**
   * Lit la session locale puis le pseudo. Une seule requête par page.
   * @returns {Promise<void>}
   */
  async load() {
    M.user = getSessionUser();
    if (!M.user) return;
    const { data, error } = await db.from('profiles').select('username').eq('id', M.user.id).maybeSingle();
    // La requête a pu révéler une session fermée ailleurs
    M.user = getSessionUser();
    // Hors ligne, le dernier pseudo connu suffit pour un lien
    if (!M.user || error) return;
    M.user.username = data?.username ?? '';
    auth.rememberUsername(M.user.username);
    M.needsProfile = !data;
  },
};

/** Vue : la version « membre » ou « visiteur » de l'en-tête. */
const V = {
  root: qs('#site-header'),

  /**
   * @param {{ username: string }|null} user - Membre connecté ou null.
   * @returns {void}
   */
  render(user) {
    if (user) document.documentElement.dataset.session = 'on';
    else delete document.documentElement.dataset.session;
    if (user?.username) qs('[data-nav="notebook"]', V.root).href = profileUrl(user.username);
    if (location.pathname !== '/auth.html') qs('[data-nav="login"]', V.root).href = loginUrl(location);
    V.markCurrent();
  },

  /**
   * Signale la page courante dans la navigation.
   * @returns {void}
   */
  markCurrent() {
    const path = location.pathname.replace('/index.html', '/');
    qsa('[data-nav]', V.root).map((link) =>
      (new URL(link.href).pathname === path
        ? link.setAttribute('aria-current', 'page')
        : link.removeAttribute('aria-current')));
  },
};

/** Contrôleur. */
const C = {
  /**
   * Initialise l'habillage commun : en-tête, thème, notifications, service worker.
   * @returns {Promise<object|null>} Utilisateur connecté (avec username), ou null.
   */
  async init() {
    theme.init();
    notice.init();
    C.registerServiceWorker();
    await M.load();
    V.render(M.user);
    auth.onChange(C.handleAuthChange);
    C.requireProfile();
    return M.user;
  },

  /**
   * Met l'en-tête à jour sans rechargement.
   * @param {string|null} userId - Utilisateur désormais connecté.
   * @returns {Promise<void>}
   */
  async handleAuthChange(userId) {
    if (!userId) await clearArticles();
    if (userId === (M.user?.id ?? null)) return;
    await M.load();
    V.render(M.user);
    C.requireProfile();
    // Les pages affichent des données propres à la personne : elles se relisent elles-mêmes
    document.dispatchEvent(new CustomEvent('feuillet:session', { detail: M.user }));
  },

  /**
   * Sans pseudo, aucun carnet : la personne termine d'abord son inscription.
   * @returns {void}
   */
  requireProfile() {
    if (M.user && M.needsProfile && location.pathname !== '/auth.html') {
      location.replace(`${loginUrl(location)}&mode=profile`);
    }
  },

  /**
   * Installe le service worker, en production seulement (il gênerait le rechargement à chaud).
   * @returns {void}
   */
  registerServiceWorker() {
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((error) => console.warn('Service worker indisponible', error));
    }
  },
};

/** En-tête et habillage communs à toutes les pages. */
export const siteHeader = { init: C.init };
