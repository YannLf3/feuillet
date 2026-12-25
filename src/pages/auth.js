import { siteHeader } from '../components/site-header.js';
import { clearFieldErrors, qs, qsa, setBusy, showFieldError } from '../lib/dom.js';
import { translateError, unwrap, ValidationError } from '../lib/errors.js';
import { supabase } from '../lib/supabase.js';
import { safeNext, USERNAME_PATTERN } from '../lib/url.js';

const MIN_PASSWORD = 12;

/** Modèle : validation et appels à Supabase Auth. */
const M = {
  /** Modes acceptés dans ?mode= ; toute autre valeur ouvre la connexion. */
  MODES: ['login', 'signup', 'forgot', 'recovery'],

  /**
   * @param {Location} location - Adresse courante.
   * @returns {{ mode: string, next: string, linkError: string }} État demandé par l'URL.
   */
  readUrl({ search, hash, origin }) {
    const params = new URLSearchParams(search);
    const mode = params.get('mode');
    return {
      mode: M.MODES.includes(mode) ? mode : 'login',
      next: safeNext(params.get('next'), origin),
      // Un lien d'e-mail expiré revient avec son erreur dans le fragment
      linkError: new URLSearchParams(hash.slice(1)).get('error_code') ?? '',
    };
  },

  /**
   * @param {FormData} formData - Formulaire.
   * @returns {string} Adresse nettoyée.
   * @throws {ValidationError} Si elle n'a pas la forme d'une adresse.
   */
  readEmail(formData) {
    const email = String(formData.get('email')).trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new ValidationError('Saisissez une adresse e-mail valide.', 'email');
    return email;
  },

  /**
   * @param {FormData} formData - Formulaire.
   * @returns {string} Nouveau mot de passe.
   * @throws {ValidationError} S'il est trop court.
   */
  readNewPassword(formData) {
    const password = String(formData.get('password'));
    if (password.length < MIN_PASSWORD) {
      throw new ValidationError(`Choisissez au moins ${MIN_PASSWORD} caractères.`, 'password');
    }
    return password;
  },

  /** Une action par formulaire. Chacune renvoie un message à afficher, ou null pour rediriger. */
  ACTIONS: {
    /** @param {FormData} formData - Formulaire. @returns {Promise<string|null>} */
    async login(formData) {
      const email = M.readEmail(formData);
      const password = String(formData.get('password'));
      if (!password) throw new ValidationError('Saisissez votre mot de passe.', 'password');
      unwrap(await supabase.auth.signInWithPassword({ email, password }));
      return null;
    },

    /** @param {FormData} formData - Formulaire. @param {string} next - Destination. @returns {Promise<string|null>} */
    async signup(formData, next) {
      const email = M.readEmail(formData);
      const displayName = String(formData.get('display_name')).trim();
      const username = String(formData.get('username')).trim();
      if (!displayName) throw new ValidationError('Indiquez le nom affiché sur votre carnet.', 'display_name');
      if (!USERNAME_PATTERN.test(username)) {
        throw new ValidationError('3 à 24 caractères : lettres minuscules sans accent, chiffres ou tirets bas.', 'username');
      }
      const password = M.readNewPassword(formData);
      if (!formData.get('terms')) throw new ValidationError('Acceptez les conditions pour créer votre carnet.', 'terms');
      // Confort : un message clair avant l'envoi. La contrainte UNIQUE reste la garantie.
      const taken = unwrap(await supabase.from('profiles').select('id').eq('username', username).maybeSingle());
      if (taken) throw new ValidationError('Ce pseudo est déjà pris.', 'username');
      const { session } = unwrap(await supabase.auth.signUp({
        email,
        password,
        options: { data: { username, display_name: displayName }, emailRedirectTo: new URL(next, location.origin).href },
      }));
      // Même message si l'adresse est déjà inscrite : on ne révèle pas qui possède un compte
      return session ? null : 'Vérifiez votre boîte mail : un lien vous attend pour confirmer votre adresse.';
    },

    /** @param {FormData} formData - Formulaire. @returns {Promise<string>} */
    async forgot(formData) {
      const redirectTo = `${location.origin}/auth.html?mode=recovery`;
      unwrap(await supabase.auth.resetPasswordForEmail(M.readEmail(formData), { redirectTo }));
      return 'Si un compte existe avec cette adresse, un lien vient de lui être envoyé.';
    },

    /** @param {FormData} formData - Formulaire. @returns {Promise<null>} */
    async recovery(formData) {
      unwrap(await supabase.auth.updateUser({ password: M.readNewPassword(formData) }));
      return null;
    },
  },
};

/** Vue : quatre formulaires, un seul visible. */
const V = {
  root: qs('#auth'),

  /** Titres de chaque mode. */
  TEXTS: {
    login: { page: 'Connexion', title: 'Bienvenue sur Feuillet', intro: 'Retrouvez vos auteurs et votre carnet.' },
    signup: { page: 'Inscription', title: 'Ouvrez votre carnet', intro: 'Quelques lignes, et votre espace d’écriture est prêt.' },
    forgot: { page: 'Mot de passe oublié', title: 'Mot de passe oublié', intro: 'Indiquez votre adresse : nous vous enverrons un lien pour en choisir un nouveau.' },
    recovery: { page: 'Nouveau mot de passe', title: 'Nouveau mot de passe', intro: 'Choisissez le mot de passe qui remplacera l’ancien.' },
  },

  /**
   * @param {string} mode - Mode à afficher.
   * @returns {void}
   */
  render(mode) {
    const { page, title, intro } = V.TEXTS[mode];
    document.title = `${page} — Feuillet`;
    qs('#auth-title').textContent = title;
    qs('#auth-intro').textContent = intro;
    const hasTabs = ['login', 'signup'].includes(mode);
    qs('#auth-tabs').hidden = !hasTabs;
    // Sans onglets (mot de passe oublié), le panneau est nommé par le titre de la page
    qs('#auth-panel').setAttribute('aria-labelledby', hasTabs ? `tab-${mode}` : 'auth-title');
    qsa('[data-panel]', V.root).map((panel) => Object.assign(panel, { hidden: panel.dataset.panel !== mode }));
    qsa('[role="tab"]', V.root).map((tab) => {
      const selected = tab.dataset.mode === mode;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      return tab;
    });
    V.renderMessage('');
  },

  /**
   * @param {string} text - Message.
   * @param {boolean} [isError=false] - Erreur ou confirmation.
   * @returns {void}
   */
  renderMessage(text, isError = false) {
    const message = qs('#auth-message');
    message.classList.toggle('message--danger', isError);
    message.classList.toggle('message--success', !isError);
    message.textContent = text;
  },

  /**
   * @param {HTMLFormElement} form - Formulaire envoyé.
   * @param {import('../lib/errors.js').AppError} error - Erreur traduite.
   * @returns {void}
   */
  renderError(form, error) {
    if (!error.field || !showFieldError(form, error.field, error.message)) V.renderMessage(error.message, true);
  },

  /**
   * Affiche ou masque un mot de passe.
   * @param {HTMLButtonElement} button - Bouton cliqué.
   * @returns {void}
   */
  toggleReveal(button) {
    const input = qs(`#${button.dataset.reveal}`);
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(visible));
    button.textContent = visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe';
  },

  /**
   * Un seul écouteur submit et un seul écouteur click pour les quatre formulaires.
   * @param {(form: HTMLFormElement, button: HTMLButtonElement) => void} onSubmit - Envoi.
   * @param {(mode: string) => void} onMode - Changement de mode.
   * @returns {void}
   */
  bind(onSubmit, onMode) {
    V.root.addEventListener('submit', (event) => {
      event.preventDefault();
      onSubmit(event.target, event.submitter ?? qs('[type="submit"]', event.target));
    });
    V.root.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (button?.dataset.mode) onMode(button.dataset.mode);
      if (button?.dataset.reveal) V.toggleReveal(button);
    });
    qs('#auth-tabs').addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const other = qs('[role="tab"][aria-selected="false"]', V.root);
      onMode(other.dataset.mode);
      other.focus();
    });
  },
};

/** Contrôleur. */
const C = {
  next: '/',
  busy: false,

  /** @returns {Promise<void>} */
  async init() {
    const { mode, next, linkError } = M.readUrl(location);
    C.next = next;
    V.render(mode);
    V.bind(C.handleSubmit, C.handleMode);
    const user = await siteHeader.init();
    if (mode === 'recovery') {
      // Le lien de l'e-mail ouvre une session ; sans elle, il a expiré
      if (!user) {
        C.handleMode('forgot');
        V.renderMessage('Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.', true);
      }
      return;
    }
    if (user) location.replace(next);
    else if (linkError) V.renderMessage(translateError({ code: linkError }).message, true);
  },

  /**
   * @param {string} mode - Mode choisi.
   * @returns {void}
   */
  handleMode(mode) {
    const params = new URLSearchParams(location.search);
    if (mode === 'login') params.delete('mode');
    else params.set('mode', mode);
    history.replaceState(null, '', `/auth.html${params.size ? `?${params}` : ''}`);
    V.render(mode);
  },

  /**
   * @param {HTMLFormElement} form - Formulaire envoyé.
   * @param {HTMLButtonElement} button - Bouton d'envoi.
   * @returns {Promise<void>}
   */
  async handleSubmit(form, button) {
    // Verrou : un double clic ne crée pas deux comptes
    if (C.busy) return;
    C.busy = true;
    clearFieldErrors(form);
    V.renderMessage('');
    setBusy(button, true);
    try {
      const message = await M.ACTIONS[form.dataset.panel](new FormData(form), C.next);
      if (message === null) {
        location.replace(C.next);
        return;
      }
      form.reset();
      V.renderMessage(message);
    } catch (error) {
      V.renderError(form, translateError(error));
    }
    setBusy(button, false);
    C.busy = false;
  },
};

C.init();
