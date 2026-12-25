import { qs, qsa } from '../lib/dom.js';
import { clearArticles } from '../lib/offline.js';
import { getSessionUser, supabase } from '../lib/supabase.js';
import { loginUrl, profileUrl } from '../lib/url.js';
import { notice } from './notice.js';
import { theme } from './theme.js';

/** Modèle : la session et le pseudo du membre connecté. */
const M = {
  user: null,

  /**
   * Lit la session locale puis le pseudo. Une seule requête par page.
   * @returns {Promise<void>}
   */
  async load() {
    M.user = await getSessionUser();
    if (!M.user) return;
    const { data } = await supabase.from('profiles').select('username').eq('id', M.user.id).maybeSingle();
    // Hors ligne, le pseudo d'inscription suffit pour un lien
    M.user.username = data?.username ?? M.user.user_metadata.username ?? '';
  },

  /**
   * Prévient quand la connexion change, y compris depuis un autre onglet.
   * @param {(event: string, userId: string|null) => void} listener - Fonction prévenue.
   * @returns {void}
   */
  onChange(listener) {
    supabase.auth.onAuthStateChange((event, session) => {
      // Sorti de la pile de l'appel : supabase-js tient un verrou pendant cette fonction
      setTimeout(() => listener(event, session?.user.id ?? null), 0);
    });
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
    M.onChange(C.handleAuthChange);
    return M.user;
  },

  /**
   * Met l'en-tête à jour sans rechargement.
   * @param {string} event - Événement de supabase-js.
   * @param {string|null} userId - Utilisateur désormais connecté.
   * @returns {Promise<void>}
   */
  async handleAuthChange(event, userId) {
    if (event === 'SIGNED_OUT') await clearArticles();
    if (userId === (M.user?.id ?? null)) return;
    await M.load();
    V.render(M.user);
    // Les pages affichent des données propres à la personne : elles se relisent elles-mêmes
    document.dispatchEvent(new CustomEvent('feuillet:session', { detail: M.user }));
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
