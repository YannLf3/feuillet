/**
 * Retarde l'appel de `fn` jusqu'à `delay` ms sans nouvel appel (frappe clavier, redimensionnement…).
 * @param {(...args: any[]) => void} fn - Fonction à temporiser.
 * @param {number} [delay=300] - Délai de silence en millisecondes.
 * @returns {(...args: any[]) => void} Version temporisée de `fn`.
 */
export const debounce = (fn, delay = 300) => {
  let timerId;
  return (...args) => {
    // Chaque appel annule le précédent : seul le dernier de la rafale s'exécute
    clearTimeout(timerId);
    timerId = setTimeout(() => fn(...args), delay);
  };
};

/**
 * Transforme un texte en slug d'URL : « Éloge de la lenteur ! » → « eloge-de-la-lenteur ».
 * @param {string} text - Texte source (souvent un titre).
 * @param {number} [maxLength=80] - Longueur maximale du slug.
 * @returns {string} Slug (peut être vide si le texte ne contient aucune lettre ni chiffre).
 */
export const slugify = (text, maxLength = 80) =>
  String(text ?? '')
    .toLowerCase()
    // Ligatures françaises que la normalisation Unicode ne décompose pas
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    // NFD sépare « é » en « e » + accent ; on supprime ensuite le bloc des accents combinants
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Toute suite de caractères non alphanumériques devient UN tiret
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, maxLength)
    // Retire les tirets de début/fin (y compris celui laissé par la coupe)
    .replace(/^-+|-+$/g, '');

/** Formateur relatif français réutilisé (le créer coûte cher : une seule instance). */
const RELATIVE = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });

/** Unités triées de la plus grande à la plus petite, avec leur durée en secondes. */
const UNITS = [['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1]];

/**
 * Formate une date en durée relative : « il y a 3 heures », « hier », « la semaine dernière ».
 * @param {string|Date} date - Date ISO (ex. renvoyée par Postgres) ou objet Date.
 * @param {Date} [now=new Date()] - Instant de référence (injectable pour les tests).
 * @returns {string} Durée relative en français.
 */
export const timeAgo = (date, now = new Date()) => {
  const seconds = Math.round((new Date(date) - now) / 1000);
  // Première unité dont la durée « tient » dans l'écart ; à défaut, les secondes
  const [unit, size] = UNITS.find(([, s]) => Math.abs(seconds) >= s) ?? UNITS.at(-1);
  return RELATIVE.format(Math.round(seconds / size), unit);
};

const DATE = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', year: 'numeric' });
const MONTH = new Intl.DateTimeFormat('fr', { month: 'long', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('fr', { hour: '2-digit', minute: '2-digit' });

/**
 * Date complète : « 10 octobre 2026 ».
 * @param {string|Date} date - Date à formater.
 * @returns {string} Date en français.
 */
export const formatDate = (date) => DATE.format(new Date(date));

/**
 * Mois et année : « septembre 2026 ».
 * @param {string|Date} date - Date à formater.
 * @returns {string} Mois en français.
 */
export const formatMonth = (date) => MONTH.format(new Date(date));

/**
 * Heure : « 09:41 ».
 * @param {string|Date} date - Date à formater.
 * @returns {string} Heure locale.
 */
export const formatTime = (date) => TIME.format(new Date(date));

/** Vitesse de lecture moyenne, identique à celle de la colonne générée posts.reading_minutes. */
const WORDS_PER_MINUTE = 230;

/**
 * Compte les mots d'un texte (suites de caractères non blancs, comme la base).
 * @param {string} text - Texte ou Markdown.
 * @returns {number} Nombre de mots.
 */
export const countWords = (text) => (String(text ?? '').match(/\S+/g) ?? []).length;

/**
 * Estime le temps de lecture d'un texte.
 * @param {string} markdown - Corps de l'article.
 * @returns {number} Minutes, au moins une.
 */
export const readingTime = (markdown) =>
  Math.max(1, Math.ceil(countWords(markdown) / WORDS_PER_MINUTE));

const PLURAL = new Intl.PluralRules('fr');

/**
 * Accorde un nom avec un nombre : « 0 commentaire », « 1 commentaire », « 3 commentaires ».
 * @param {number} count - Quantité.
 * @param {string} one - Forme au singulier.
 * @param {string} [other] - Forme au pluriel (par défaut : singulier + s).
 * @returns {string} Nombre et nom accordé.
 */
export const plural = (count, one, other = `${one}s`) =>
  `${count.toLocaleString('fr')} ${PLURAL.select(count) === 'one' ? one : other}`;

/**
 * Initiales d'un nom, pour l'avatar par défaut : « Camille Martin » → « CM ».
 * @param {string} name - Nom affiché.
 * @returns {string} Une ou deux lettres capitales.
 */
export const initials = (name) => {
  const words = String(name ?? '').trim().split(/\s+/);
  // [...mot][0] et non mot[0] : un émoji occupe deux unités de code
  const letters = words.length > 1 ? [words[0], words.at(-1)] : words;
  return letters.map((word) => [...word][0] ?? '').join('').toUpperCase();
};

/**
 * « de » élidé devant une voyelle ou un h : « de Camille », « d’Inès ».
 * @param {string} name - Nom qui suit.
 * @returns {string} Préposition et nom.
 */
export const ofName = (name) => (/^[aeiouyh]/.test(slugify(name)) ? `d’${name}` : `de ${name}`);
