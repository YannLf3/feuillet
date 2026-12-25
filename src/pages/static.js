import { siteHeader } from '../components/site-header.js';

/** Contrôleur des pages sans donnée (à propos, aide, textes légaux) : ni Modèle ni Vue propres. */
const C = {
  /** @returns {Promise<void>} */
  async init() { await siteHeader.init(); },
};

C.init();
