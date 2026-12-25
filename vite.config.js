import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

const ROOT = import.meta.dirname;

/**
 * Remplace <!-- include: nom --> par le contenu de src/components/nom.html.
 * Une MPA n'a pas de gabarit commun : sans cela, l'en-tête, le pied de page et les
 * <template> partagés seraient recopiés dans chaque page HTML.
 * @returns {import('vite').Plugin} Plugin Vite.
 */
const htmlIncludes = () => ({
  name: 'feuillet:html-includes',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) =>
      html.replace(/<!-- include: ([a-z-]+) -->/g, (_match, name) =>
        readFileSync(resolve(ROOT, 'src/components', `${name}.html`), 'utf8').trim()),
  },
});

/** Une entrée de build par page HTML de la racine : une nouvelle page est prise en compte seule. */
const pages = Object.fromEntries(
  readdirSync(ROOT)
    .filter((file) => file.endsWith('.html'))
    .map((file) => [file.replace('.html', ''), resolve(ROOT, file)]),
);

export default defineConfig({
  // 'mpa' : pas de repli vers index.html, une URL inconnue répond 404 comme en production
  appType: 'mpa',
  plugins: [tailwindcss(), htmlIncludes()],
  build: { rolldownOptions: { input: pages } },
  test: { include: ['tests/**/*.test.js'] },
});
