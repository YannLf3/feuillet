import { json } from '../server/http.mjs';
import { authCookies, isSameOrigin } from '../server/neon.mjs';

/** Seules routes de Neon Auth dont le site a besoin : le reste (administration, OAuth…) n'est pas exposé. */
const ROUTES = {
  'get-session': 'GET',
  'token/anonymous': 'GET',
  'sign-in/email': 'POST',
  'sign-up/email': 'POST',
  'sign-out': 'POST',
  'email-otp/send-verification-otp': 'POST',
  'email-otp/verify-email': 'POST',
  'request-password-reset': 'POST',
  'reset-password': 'POST',
};
const REQUEST_HEADERS = ['Content-Type', 'Origin', 'User-Agent', 'X-Forwarded-For'];
const RESPONSE_HEADERS = ['Content-Type', 'Set-Auth-Jwt', 'Retry-After', 'X-Retry-After'];

/** Garde les en-têtes de la liste qui sont présents. */
const pick = (headers, names) => names.filter((name) => headers.has(name)).map((name) => [name, headers.get(name)]);

/**
 * Rattache le cookie à notre domaine. Neon le prévoit pour un autre site (SameSite=None) ;
 * ici il ne sert qu'à nos pages, donc aucun autre site ne doit pouvoir le faire envoyer.
 * @param {string} cookie - En-tête Set-Cookie de Neon.
 * @returns {string} En-tête pour notre domaine.
 */
const ownCookie = (cookie) => `${cookie.split(/;\s*/).filter((part) => !/^(domain=|samesite=|partitioned$)/i.test(part)).join('; ')}; SameSite=Lax`;

/**
 * /api/auth/* : relaie la connexion à Neon Auth.
 * Une simple réécriture de vercel.json ne suffit pas : Vercel y ajoute X-Forwarded-Host, que Neon Auth refuse.
 *
 * Contrat : la réponse de Neon Auth · 403 autre site · 404 route non relayée · 405 autre méthode (en-tête Allow)
 *           502 Neon Auth injoignable.
 * @param {Request} request - Requête HTTP.
 * @returns {Promise<Response>} Réponse de Neon Auth.
 */
const handle = async (request) => {
  const { pathname, searchParams } = new URL(request.url);
  // Selon l'hébergeur, l'adresse reçue est celle d'origine ou celle de la réécriture
  const path = searchParams.get('path') ?? pathname.replace(/^\/api\/auth\/?/, '');
  const method = Object.hasOwn(ROUTES, path) ? ROUTES[path] : null;
  if (!method) return json(404, { error: 'Route inconnue' });
  if (request.method !== method) return json(405, { error: 'Méthode non autorisée' }, { Allow: method });
  if (method === 'POST' && !isSameOrigin(request)) return json(403, { error: 'Origine refusée' });

  try {
    const cookie = authCookies(request);
    const response = await fetch(`${process.env.NEON_AUTH_BASE_URL}/${path}`, {
      method,
      headers: [...pick(request.headers, REQUEST_HEADERS), ...(cookie ? [['Cookie', cookie]] : [])],
      ...(method === 'POST' && { body: await request.text() }),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    const cookies = response.headers.getSetCookie().map((value) => ['Set-Cookie', ownCookie(value)]);
    return new Response(await response.text(), {
      status: response.status,
      headers: [...pick(response.headers, RESPONSE_HEADERS), ...cookies, ['Cache-Control', 'no-store']],
    });
  } catch (error) {
    console.error('auth', path, error);
    return json(502, { error: 'Connexion indisponible' });
  }
};

export default { fetch: handle };
