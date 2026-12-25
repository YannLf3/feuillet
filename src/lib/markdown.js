import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { slugify } from './format.js';

/** Liste blanche : tout ce qui n'est pas nommé ici disparaît (style, script, formulaires, vidéos…). */
const SANITIZE_OPTIONS = {
  ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'strong', 'em', 'del', 's', 'u',
    'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sup', 'sub'],
  ALLOWED_ATTR: ['href', 'title', 'alt', 'src', 'start'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};

/**
 * Remplace une image par un lien. Charger l'image d'un autre site transmettrait l'adresse IP
 * de chaque lecteur à un tiers : contraire à la promesse « sans pistage ».
 * @param {HTMLImageElement} image - Image déjà assainie.
 * @returns {void}
 */
const imageToLink = (image) => {
  const src = image.getAttribute('src') ?? '';
  const label = `Image : ${image.alt || 'sans description'}`;
  // Déjà dans un lien, ou adresse non web (data:, blob:) : on ne garde que la description
  if (image.closest('a') || !/^https?:\/\//i.test(src)) return image.replaceWith(label);
  const link = image.ownerDocument.createElement('a');
  link.href = src;
  link.textContent = label;
  return image.replaceWith(link);
};

/**
 * Remet les titres en ordre : le h1 de la page est le titre de l'article, donc le corps commence
 * à h2 et ne saute jamais de niveau. Pose aussi une ancre pour le sommaire.
 * @param {DocumentFragment} fragment - Corps assaini.
 * @returns {void}
 */
const normalizeHeadings = (fragment) => {
  const seen = new Map();
  [...fragment.querySelectorAll('h1, h2, h3, h4, h5, h6')].reduce((previous, heading) => {
    const level = Math.min(Math.max(Number(heading.tagName[1]), 2), previous + 1);
    const base = `section-${slugify(heading.textContent) || 'sans-titre'}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const replacement = heading.ownerDocument.createElement(`h${level}`);
    replacement.id = count > 1 ? `${base}-${count}` : base;
    replacement.append(...heading.childNodes);
    heading.replaceWith(replacement);
    return level;
  }, 1);
};

/**
 * Convertit du Markdown en HTML sûr : convertir PUIS assainir, jamais l'inverse.
 * C'est le seul HTML inséré brut dans Feuillet.
 * @param {string} markdown - Texte écrit par un utilisateur.
 * @returns {string} HTML assaini.
 */
export const renderMarkdown = (markdown) => {
  const html = marked.parse(String(markdown ?? ''), { gfm: true, breaks: false, async: false });
  const fragment = DOMPurify.sanitize(html, SANITIZE_OPTIONS);
  [...fragment.querySelectorAll('img')].map(imageToLink);
  normalizeHeadings(fragment);
  // Contenu tiers : ni recommandation de référencement, ni adresse de provenance transmise
  [...fragment.querySelectorAll('a[href]')].map((link) => link.setAttribute('rel', 'nofollow ugc noreferrer'));
  // Un bloc qui défile doit être atteignable au clavier
  [...fragment.querySelectorAll('pre, table')].map((block) => block.setAttribute('tabindex', '0'));
  const holder = fragment.ownerDocument.createElement('div');
  holder.append(fragment);
  return holder.innerHTML;
};
