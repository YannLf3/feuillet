import { fill } from '../lib/dom.js';
import { initials } from '../lib/format.js';
import { avatarUrl } from '../lib/url.js';

const IMAGE = '<span class="avatar"><img class="avatar__image" src="{{src}}" alt="" width="64" height="64" loading="lazy"></span>';
const LETTERS = '<span class="avatar" aria-hidden="true">{{letters}}</span>';

/**
 * Avatar d'un profil : son image, ou ses initiales à défaut.
 * Décoratif : le nom figure toujours à côté, un texte alternatif le répéterait.
 * @param {{ display_name: string, avatar_url: string|null }} profile - Profil.
 * @param {{ large?: boolean }} [options] - Grande taille.
 * @returns {string} HTML sûr.
 */
export const avatar = (profile, { large = false } = {}) => {
  const src = avatarUrl(profile.avatar_url);
  const html = fill(src ? IMAGE : LETTERS, { src, letters: initials(profile.display_name) });
  return large ? html.replace('class="avatar"', 'class="avatar avatar--large"') : html;
};
