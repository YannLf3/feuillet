import { siteHeader } from '../components/site-header.js';
import { auth, getSessionUser } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { clearFieldErrors, qs, qsa, setBusy, showFieldError } from '../lib/dom.js';
import { AppError, translateError, unwrap, ValidationError } from '../lib/errors.js';
import { safeNext, USERNAME_PATTERN } from '../lib/url.js';

const MIN_PASSWORD = 12;
/** Pseudo et nom choisis à l'inscription, gardés dans cet onglet jusqu'à la confirmation de l'adresse. */
const PENDING_PROFILE = 'feuillet-pending-profile';

/** Modèle : validation, connexion et demande de carnet. */
const M = {
  /** Modes acceptés dans ?mode= ; toute autre valeur ouvre la connexion. */
  MODES: ['login', 'signup', 'verify', 'profile', 'pending', 'forgot', 'recovery'],
  /** Jeton du lien « mot de passe oublié ». */
  resetToken: '',
  /** Identifiants en attente de confirmation : en mémoire seulement, jamais écrits. */
  credentials: null,

  /**
   * @param {Location} location - Adresse courante.
   * @returns {{ mode: string, next: string, token: string }} État demandé par l'URL.
   */
  readUrl({ search, origin }) {
    const params = new URLSearchParams(search);
    const mode = params.get('mode');
    return {
      mode: M.MODES.includes(mode) ? mode : 'login',
      next: safeNext(params.get('next'), origin),
      token: params.get('token') ?? '',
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

  /**
   * @param {FormData} formData - Formulaire.
   * @returns {{ username: string, display_name: string }} Profil demandé.
   * @throws {ValidationError} Si une valeur ne convient pas.
   */
  readProfile(formData) {
    const displayName = String(formData.get('display_name')).trim();
    const username = String(formData.get('username')).trim();
    if (!displayName) throw new ValidationError('Indiquez le nom affiché sur votre carnet.', 'display_name');
    if (!USERNAME_PATTERN.test(username)) {
      throw new ValidationError('3 à 24 caractères : lettres minuscules sans accent, chiffres ou tirets bas.', 'username');
    }
    return { username, display_name: displayName };
  },

  /**
   * Profil choisi à l'inscription et pas encore demandé.
   * @returns {{ username: string, display_name: string }|null} Profil, ou null.
   */
  pendingProfile() { return JSON.parse(sessionStorage.getItem(PENDING_PROFILE)); },

  /**
   * Confort : un message clair avant l'envoi. Les contraintes UNIQUE restent la garantie.
   * @param {string} username - Pseudo voulu.
   * @returns {Promise<void>}
   * @throws {ValidationError} Si un carnet porte déjà ce pseudo.
   */
  async checkUsername(username) {
    const taken = unwrap(await db.from('profiles').select('id').eq('username', username).maybeSingle());
    if (taken) throw new ValidationError('Ce pseudo est déjà pris.', 'username');
  },

  /** @returns {Promise<boolean>} Vrai si la demande de la personne connectée attend une réponse. */
  async hasRequest() {
    return Boolean(unwrap(await db.from('signup_requests').select('id').maybeSingle()));
  },

  /**
   * Demande un carnet pour la personne connectée. Seul un administrateur peut ensuite créer le profil.
   * @param {{ username: string, display_name: string }} profile - Profil demandé.
   * @returns {Promise<void>}
   */
  async requestNotebook(profile) {
    await M.checkUsername(profile.username);
    const { error } = await db.from('signup_requests').insert(profile);
    // Second envoi du même formulaire : la demande existe déjà, rien à refaire
    const exists = error?.code === '23505' && error.message.includes('signup_requests_pkey');
    if (error?.code === '23505' && !exists) throw new ValidationError('Ce pseudo est déjà pris.', 'username');
    if (error?.code === '42501') throw new AppError('Votre demande ne peut pas être envoyée. Déconnectez-vous, puis réessayez.', { code: error.code });
    if (!exists) unwrap({ data: null, error });
    sessionStorage.removeItem(PENDING_PROFILE);
  },

  /**
   * Termine une inscription dont la session est ouverte.
   * @returns {Promise<Outcome>} L'attente, ou le choix d'un pseudo s'il manque ou vient d'être pris.
   */
  async finishSignup() {
    const profile = M.pendingProfile();
    if (!profile) return { mode: 'profile', message: '' };
    try {
      await M.requestNotebook(profile);
      return { mode: 'pending', message: '' };
    } catch (error) {
      if (error.field === 'username') return { mode: 'profile', message: `${error.message} Choisissez-en un autre.`, isError: true };
      throw error;
    }
  },

  /**
   * Une action par formulaire, plus le renvoi du code et la déconnexion pendant l'attente.
   * @typedef {{ mode?: string, message: string, isError?: boolean }|null} Outcome
   * Écran et message à afficher ensuite, ou null pour rediriger.
   */
  ACTIONS: {
    /** @param {FormData} formData - Formulaire. @returns {Promise<Outcome>} */
    async login(formData) {
      const email = M.readEmail(formData);
      const password = String(formData.get('password'));
      if (!password) throw new ValidationError('Saisissez votre mot de passe.', 'password');
      try {
        await auth.signIn({ email, password });
        return null;
      } catch (error) {
        if (error.code !== 'EMAIL_NOT_VERIFIED') throw error;
        M.credentials = { email, password };
        await auth.sendCode(email);
        return { mode: 'verify', message: error.message };
      }
    },

    /** @param {FormData} formData - Formulaire. @returns {Promise<Outcome>} */
    async signup(formData) {
      const email = M.readEmail(formData);
      const profile = M.readProfile(formData);
      const password = M.readNewPassword(formData);
      if (!formData.get('terms')) throw new ValidationError('Acceptez les conditions pour créer votre carnet.', 'terms');
      await M.checkUsername(profile.username);
      sessionStorage.setItem(PENDING_PROFILE, JSON.stringify(profile));
      if (await auth.signUp({ email, password, name: profile.display_name })) return M.finishSignup();
      M.credentials = { email, password };
      return { mode: 'verify', message: 'Un code vient de vous être envoyé par e-mail.' };
    },

    /** @param {FormData} formData - Formulaire. @returns {Promise<Outcome>} */
    async verify(formData) {
      const email = M.readEmail(formData);
      const otp = String(formData.get('code')).replace(/\s/g, '');
      if (!/^\d{4,8}$/.test(otp)) throw new ValidationError('Recopiez les chiffres reçus par e-mail.', 'code');
      const isOpen = await auth.verifyEmail({ email, otp });
      if (!isOpen && M.credentials?.email !== email) {
        return { mode: 'login', message: 'Adresse confirmée. Connectez-vous pour continuer.' };
      }
      if (!isOpen) await auth.signIn(M.credentials);
      return M.finishSignup();
    },

    /** @param {FormData} formData - Formulaire. @returns {Promise<Outcome>} */
    async resend(formData) {
      await auth.sendCode(M.readEmail(formData));
      return { message: 'Si cette adresse attend une confirmation, un nouveau code vient de partir.' };
    },

    /** @param {FormData} formData - Formulaire. @returns {Promise<Outcome>} */
    async profile(formData) {
      await M.requestNotebook(M.readProfile(formData));
      return { mode: 'pending', message: '' };
    },

    /** Relit la réponse de l'administrateur. @returns {Promise<Outcome>} */
    async pending() {
      const user = getSessionUser();
      const profile = user && unwrap(await db.from('profiles').select('id').eq('id', user.id).maybeSingle());
      if (profile) return null;
      // La requête a pu révéler une session expirée
      if (!getSessionUser()) return { mode: 'login', message: 'Votre session a expiré. Reconnectez-vous.' };
      if (await M.hasRequest()) return { message: 'Votre demande attend encore une réponse.' };
      await auth.signOut();
      return { mode: 'login', message: 'Votre demande n’a pas été acceptée. Le compte et vos données ont été effacés.', isError: true };
    },

    /** @returns {Promise<Outcome>} */
    async leave() {
      await auth.signOut();
      return { mode: 'login', message: 'Vous êtes déconnecté. Votre demande reste en attente.' };
    },

    /** @param {FormData} formData - Formulaire. @returns {Promise<Outcome>} */
    async forgot(formData) {
      await auth.requestReset(M.readEmail(formData), `${location.origin}/auth.html?mode=recovery`);
      return { message: 'Si un compte existe avec cette adresse, un lien vient de lui être envoyé.' };
    },

    /** @param {FormData} formData - Formulaire. @returns {Promise<Outcome>} */
    async recovery(formData) {
      await auth.resetPassword({ token: M.resetToken, newPassword: M.readNewPassword(formData) });
      // L'ancienne session ne survit pas au changement de mot de passe
      if (getSessionUser()) await auth.signOut();
      return { mode: 'login', message: 'Mot de passe changé. Connectez-vous avec le nouveau.' };
    },
  },
};

/** Vue : sept formulaires, un seul visible. */
const V = {
  root: qs('#auth'),

  /** Titres de chaque mode. */
  TEXTS: {
    login: { page: 'Connexion', title: 'Bienvenue sur Feuillet', intro: 'Retrouvez vos auteurs et votre carnet.' },
    signup: { page: 'Inscription', title: 'Demandez un carnet', intro: 'Feuillet est ouvert sur invitation : chaque demande est validée à la main.' },
    verify: { page: 'Confirmation', title: 'Confirmez votre adresse', intro: 'Recopiez le code reçu par e-mail. Il est valable cinq minutes.' },
    profile: { page: 'Votre carnet', title: 'Nommez votre carnet', intro: 'Dernière étape avant l’envoi : le nom et l’adresse publique de votre carnet.' },
    pending: { page: 'Demande envoyée', title: 'Votre demande est envoyée', intro: 'L’administrateur de Feuillet doit encore la valider. Revenez vous connecter plus tard : votre carnet s’ouvrira dès son accord.' },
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
   * Reprend dans un formulaire ce qui a déjà été saisi.
   * @param {string} mode - Formulaire.
   * @param {Record<string, string>} values - Valeurs par nom de champ.
   * @returns {void}
   */
  prefill(mode, values) {
    const { elements } = qs(`[data-panel="${mode}"]`, V.root);
    Object.entries(values).map(([name, value]) => { elements[name].value = value; });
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
   * Un seul écouteur submit et un seul écouteur click pour tous les formulaires.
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
    const { mode, next, token } = M.readUrl(location);
    C.next = next;
    M.resetToken = token;
    C.handleMode(mode);
    V.bind(C.handleSubmit, C.handleMode);
    const user = await siteHeader.init();
    if (mode === 'recovery') {
      // Un lien expiré revient sans jeton
      if (!token) C.show({ mode: 'forgot', message: 'Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.', isError: true });
    } else if (user?.username) location.replace(next);
    else if (user) await C.resumeSignup();
    else if (['profile', 'pending'].includes(mode)) C.handleMode('login');
  },

  /**
   * Connectée mais sans carnet, la personne attend une réponse ou doit encore choisir son pseudo.
   * @returns {Promise<void>}
   */
  async resumeSignup() {
    try {
      C.handleMode(await M.hasRequest() ? 'pending' : 'profile');
    } catch (error) {
      V.renderMessage(translateError(error).message, true);
    }
  },

  /**
   * Affiche un formulaire et le reflète dans l'adresse, sans y laisser le jeton du lien reçu.
   * @param {string} mode - Mode choisi.
   * @returns {void}
   */
  handleMode(mode) {
    const params = new URLSearchParams(location.search);
    ['mode', 'token', 'error'].map((name) => params.delete(name));
    if (mode !== 'login') params.set('mode', mode);
    history.replaceState(null, '', `/auth.html${params.size ? `?${params}` : ''}`);
    V.render(mode);
    if (mode === 'verify' && M.credentials) V.prefill(mode, { email: M.credentials.email });
    if (mode === 'profile') V.prefill(mode, M.pendingProfile() ?? {});
  },

  /**
   * Passe à l'écran suivant avec son message.
   * @param {{ mode?: string, message: string, isError?: boolean }} outcome - Résultat d'une action.
   * @returns {void}
   */
  show({ mode, message, isError = false }) {
    if (mode) {
      C.handleMode(mode);
      // Le formulaire précédent a disparu : le focus part au premier champ à remplir du suivant
      const inputs = qsa(`[data-panel="${mode}"] input`, V.root);
      (inputs.find((input) => !input.value) ?? inputs[0] ?? qs('#auth-title')).focus();
    }
    V.renderMessage(message, isError);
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
      const outcome = await M.ACTIONS[button.dataset.action ?? form.dataset.panel](new FormData(form));
      if (outcome === null) {
        location.replace(C.next);
        return;
      }
      if (outcome.mode) form.reset();
      C.show(outcome);
    } catch (error) {
      V.renderError(form, translateError(error));
    }
    setBusy(button, false);
    C.busy = false;
  },
};

C.init();
