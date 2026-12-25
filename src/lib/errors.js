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

/** Codes PostgreSQL, PostgREST et Supabase Auth → message et, si possible, champ concerné. */
const MESSAGES = {
  23505: { message: 'Cet élément existe déjà.' },
  23514: { message: 'Une valeur ne respecte pas les règles de Feuillet.' },
  42501: { message: 'Vous n’avez pas le droit d’effectuer cette action.' },
  PGRST116: { message: 'Contenu introuvable.' },
  PGRST301: { message: 'Votre session a expiré. Reconnectez-vous.' },
  invalid_credentials: { message: 'E-mail ou mot de passe incorrect.' },
  email_not_confirmed: { message: 'Confirmez d’abord votre adresse avec le lien reçu par e-mail.' },
  email_address_invalid: { message: 'Cette adresse e-mail n’est pas acceptée.', field: 'email' },
  user_already_exists: { message: 'Un compte existe déjà avec cette adresse.', field: 'email' },
  weak_password: { message: 'Ce mot de passe est trop faible : 12 caractères au minimum.', field: 'password' },
  same_password: { message: 'Choisissez un mot de passe différent de l’ancien.', field: 'password' },
  over_email_send_rate_limit: { message: 'Trop d’e-mails envoyés. Réessayez dans une heure.' },
  over_request_rate_limit: { message: 'Trop de tentatives. Patientez quelques minutes.' },
  otp_expired: { message: 'Ce lien a expiré. Demandez-en un nouveau.' },
  comment_rate_limit: { message: 'Vous commentez très vite. Patientez une minute.', field: 'body' },
  network: { message: 'Connexion impossible. Vérifiez votre réseau puis réessayez.' },
};

const DEFAULT_MESSAGE = 'Une erreur est survenue. Réessayez dans un instant.';

/**
 * Traduit une erreur Supabase (Data API, Auth, Storage) ou réseau en AppError.
 * @param {any} error - Erreur d'origine.
 * @returns {AppError} Erreur affichable ; le détail technique reste dans `cause`.
 */
export const translateError = (error) => {
  if (error instanceof AppError) return error;
  const text = String(error?.message ?? '');
  const isNetwork = error?.name === 'AuthRetryableFetchError'
    || /failed to fetch|networkerror|load failed|fetch failed/i.test(text);
  // Nos triggers lèvent P0001 avec un identifiant stable comme message
  const code = isNetwork ? 'network' : error?.code === 'P0001' ? text : String(error?.code || 'unknown');
  const { message = DEFAULT_MESSAGE, field = '' } = MESSAGES[code] ?? {};
  return new AppError(message, { code, field, cause: error });
};

/**
 * Déballe une réponse Supabase : le seul endroit qui décide du sort de `error`.
 * supabase-js ne lève pas d'exception, il renvoie { data, error }.
 * @template T
 * @param {{ data: T, error: any }} response - Réponse de supabase-js.
 * @returns {T} Données.
 * @throws {AppError} Si la requête a échoué.
 */
export const unwrap = ({ data, error }) => {
  if (error) throw translateError(error);
  return data;
};
