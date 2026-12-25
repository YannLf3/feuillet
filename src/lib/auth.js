import { translateError } from './errors.js';

/**
 * Connexion par Neon Auth (Better Auth), servie sous notre propre adresse (/api/auth, voir api/auth.mjs).
 * La session tient dans un cookie HttpOnly, illisible d'ici. Un cookie posé par le domaine de Neon
 * serait un cookie tiers, que Safari et Firefox bloquent.
 * Le navigateur ne garde qu'un jeton de quinze minutes, pour les requêtes à la base.
 */
const SESSION = 'feuillet-session'; // lu aussi par public/theme-init.js
const VISITOR = 'feuillet-visitor';
const SIGN_OUT = 'feuillet-signout';
/** Un jeton se renouvelle un peu avant sa fin : la requête en cours ne doit pas expirer en route. */
const MARGIN = 60_000;

const listeners = new Set();

/** Lit une entrée du stockage local ; un stockage bloqué ou abîmé équivaut à une absence. */
const read = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};

/** Écrit une entrée, ou l'efface si la valeur est null. */
const write = (key, value) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage bloqué : le jeton sera simplement redemandé
  }
};

/**
 * Appelle Neon Auth.
 * @param {string} path - Chemin, ex. « /sign-in/email ».
 * @param {object} [body] - Corps JSON ; sans corps, la requête est un GET.
 * @returns {Promise<{ data: any, headers: Headers }>} Réponse.
 * @throws {import('./errors.js').AppError} En cas de refus ou de panne réseau.
 */
const call = async (path, body) => {
  const response = await fetch(`/api/auth${path}`, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch((error) => { throw translateError(error); });
  const data = await response.json().catch(() => null);
  if (response.ok) return { data, headers: response.headers };
  throw translateError({ code: response.status === 429 ? 'too_many_requests' : data?.code, message: data?.message });
};

/**
 * Associe à un jeton sa date de fin, calculée depuis sa durée : une horloge déréglée ne gêne pas.
 * @param {string} token - Jeton JWT.
 * @returns {{ token: string, expiresAt: number }} Jeton et date de fin locale.
 */
const withExpiry = (token) => {
  const { iat, exp } = JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
  return { token, expiresAt: Date.now() + (exp - iat) * 1000 };
};

const isFresh = (entry) => entry?.expiresAt - MARGIN > Date.now();

/** Enregistre ou efface la session, puis prévient la page. */
const saveSession = (session) => {
  write(SESSION, session);
  [...listeners].map((listener) => listener(session?.user.id ?? null));
  return session;
};

/** Relit la session auprès du serveur. Fermée ailleurs ou expirée, elle s'efface ici aussi. */
const refreshSession = async () => {
  const { data, headers } = await call('/get-session');
  const token = headers.get('set-auth-jwt');
  if (!data?.user || !token) return saveSession(null);
  const { id, email, createdAt } = data.user;
  const { username = '' } = read(SESSION)?.user ?? {};
  return saveSession({ ...withExpiry(token), user: { id, email, username, created_at: createdAt } });
};

/** Jeton de visiteur : il n'identifie personne et n'ouvre que la lecture publique. */
const refreshVisitor = async () => {
  // Une déconnexion faite hors ligne se termine au retour du réseau
  if (read(SIGN_OUT)) {
    await call('/sign-out', {});
    write(SIGN_OUT, null);
  }
  const { data } = await call('/token/anonymous');
  const visitor = withExpiry(data.token);
  write(VISITOR, visitor);
  return visitor;
};

/** Une page lance plusieurs requêtes à la fois : elles partagent un seul renouvellement. */
const pending = new Map();
const once = (key, task) => {
  if (!pending.has(key)) pending.set(key, task().finally(() => pending.delete(key)));
  return pending.get(key);
};

/**
 * Jeton à présenter à la base : celui du membre, sinon celui d'un visiteur.
 * @returns {Promise<string>} Jeton JWT.
 */
export const getToken = async () => {
  const stored = read(SESSION);
  const session = !stored || isFresh(stored) ? stored : await once(SESSION, refreshSession);
  if (session) return session.token;
  const visitor = read(VISITOR);
  return (isFresh(visitor) ? visitor : await once(VISITOR, refreshVisitor)).token;
};

/**
 * Lit l'utilisateur de la session locale : instantané, suffisant pour l'affichage,
 * jamais pour une décision de sécurité (la base vérifie le jeton à chaque requête).
 * @returns {{ id: string, email: string, username: string, created_at: string }|null} Utilisateur, ou null.
 */
export const getSessionUser = () => read(SESSION)?.user ?? null;

/** Connexion et compte. Chaque méthode lève une AppError en cas de refus. */
export const auth = {
  /**
   * Prévient quand la connexion change, y compris depuis un autre onglet.
   * @param {(userId: string|null) => void} listener - Fonction prévenue.
   * @returns {void}
   */
  onChange(listener) {
    listeners.add(listener);
    window.addEventListener('storage', ({ key }) => {
      if (key === SESSION || key === null) listener(getSessionUser()?.id ?? null);
    });
  },

  /**
   * Garde le pseudo avec la session, pour les liens affichés hors ligne.
   * @param {string} username - Pseudo.
   * @returns {void}
   */
  rememberUsername(username) {
    const session = read(SESSION);
    if (session) write(SESSION, { ...session, user: { ...session.user, username } });
  },

  /** @param {{ email: string, password: string }} credentials - Identifiants. @returns {Promise<void>} */
  async signIn(credentials) {
    await call('/sign-in/email', credentials);
    await refreshSession();
  },

  /**
   * @param {{ email: string, password: string, name: string }} account - Nouveau compte.
   * @returns {Promise<boolean>} Vrai si la session est ouverte, faux s'il faut d'abord confirmer l'adresse.
   */
  async signUp(account) {
    const { data } = await call('/sign-up/email', account);
    return Boolean(data.token && await refreshSession());
  },

  /** @param {string} email - Adresse à confirmer. @returns {Promise<void>} */
  async sendCode(email) { await call('/email-otp/send-verification-otp', { email, type: 'email-verification' }); },

  /**
   * @param {{ email: string, otp: string }} proof - Adresse et code reçu.
   * @returns {Promise<boolean>} Vrai si la session est ouverte.
   */
  async verifyEmail(proof) {
    const { data } = await call('/email-otp/verify-email', proof);
    return Boolean(data.token && await refreshSession());
  },

  /** @param {string} email - Adresse. @param {string} redirectTo - Page du lien. @returns {Promise<void>} */
  async requestReset(email, redirectTo) { await call('/request-password-reset', { email, redirectTo }); },

  /** @param {{ token: string, newPassword: string }} reset - Jeton du lien et mot de passe. @returns {Promise<void>} */
  async resetPassword(reset) { await call('/reset-password', reset); },

  /**
   * Déconnecte cet appareil. Hors ligne, la page oublie tout de suite la session ;
   * le serveur la fermera au prochain accès.
   * @returns {Promise<void>}
   */
  async signOut() {
    await call('/sign-out', {}).catch(() => write(SIGN_OUT, true));
    saveSession(null);
  },
};
