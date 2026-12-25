/** Erreur applicative : un message en français, prêt à être affiché. */
export class AppError extends Error {
  /**
   * @param {string} message - Message destiné à l'utilisateur.
   * @param {{ code?: string, field?: string, cause?: unknown }} [details] - Code technique, champ concerné, erreur d'origine.
   */
  constructor(message, { code = 'unknown', field = '', cause } = {}) {
    super(message, { cause });
    this.name = 'AppError';
    this.code = code;
    this.field = field;
  }
}

/** Donnée refusée avant tout envoi ; porte toujours le nom du champ fautif. */
export class ValidationError extends AppError {
  /**
   * @param {string} message - Message destiné à l'utilisateur.
   * @param {string} field - Attribut name du champ.
   */
  constructor(message, field) {
    super(message, { code: 'validation', field });
    this.name = 'ValidationError';
  }
}

/** Codes PostgreSQL, PostgREST et Better Auth → message et, si possible, champ concerné. */
const MESSAGES = {
  23505: { message: 'Cet élément existe déjà.' },
  23514: { message: 'Une valeur ne respecte pas les règles de Feuillet.' },
  42501: { message: 'Vous n’avez pas le droit d’effectuer cette action.' },
  P0002: { message: 'Cette demande n’est plus en attente.' },
  PGRST116: { message: 'Contenu introuvable.' },
  PGRST301: { message: 'Votre session a expiré. Reconnectez-vous.' },
  INVALID_EMAIL_OR_PASSWORD: { message: 'E-mail ou mot de passe incorrect.' },
  EMAIL_NOT_VERIFIED: { message: 'Confirmez d’abord votre adresse avec le code reçu par e-mail.' },
  INVALID_EMAIL: { message: 'Cette adresse e-mail n’est pas acceptée.', field: 'email' },
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: { message: 'Un compte existe déjà avec cette adresse.', field: 'email' },
  PASSWORD_TOO_SHORT: { message: 'Ce mot de passe est trop court : 12 caractères au minimum.', field: 'password' },
  PASSWORD_TOO_LONG: { message: 'Ce mot de passe est trop long : 128 caractères au maximum.', field: 'password' },
  INVALID_OTP: { message: 'Ce code est incorrect.', field: 'code' },
  OTP_EXPIRED: { message: 'Ce code a expiré. Demandez-en un nouveau.', field: 'code' },
  TOO_MANY_ATTEMPTS: { message: 'Trop d’essais avec ce code. Demandez-en un nouveau.', field: 'code' },
  INVALID_TOKEN: { message: 'Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.' },
  too_many_requests: { message: 'Trop de tentatives. Patientez quelques minutes.' },
  comment_rate_limit: { message: 'Vous commentez très vite. Patientez une minute.', field: 'body' },
  network: { message: 'Connexion impossible. Vérifiez votre réseau puis réessayez.' },
};

const DEFAULT_MESSAGE = 'Une erreur est survenue. Réessayez dans un instant.';

/**
 * Traduit une erreur de la base, de la connexion ou du réseau en AppError.
 * @param {any} error - Erreur d'origine.
 * @returns {AppError} Erreur affichable ; le détail technique reste dans `cause`.
 */
export const translateError = (error) => {
  if (error instanceof AppError) return error;
  const text = String(error?.message ?? '');
  const isNetwork = /failed to fetch|networkerror|load failed|fetch failed/i.test(text);
  // Nos triggers lèvent P0001 avec un identifiant stable comme message
  const code = isNetwork ? 'network' : error?.code === 'P0001' ? text : String(error?.code || 'unknown');
  const { message = DEFAULT_MESSAGE, field = '' } = MESSAGES[code] ?? {};
  return new AppError(message, { code, field, cause: error });
};

/**
 * Déballe une réponse de la base : le seul endroit qui décide du sort de `error`.
 * Le client PostgREST ne lève pas d'exception, il renvoie { data, error }.
 * @template T
 * @param {{ data: T, error: any }} response - Réponse du client.
 * @returns {T} Données.
 * @throws {AppError} Si la requête a échoué.
 */
export const unwrap = ({ data, error }) => {
  if (error) throw translateError(error);
  return data;
};
