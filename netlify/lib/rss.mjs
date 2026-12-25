const XML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/**
 * Échappe une valeur pour du XML et retire les caractères de contrôle, interdits en XML 1.0.
 * @param {unknown} value - Valeur.
 * @returns {string} Texte sûr.
 */
export const escapeXML = (value) => String(value ?? '')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[&<>"']/g, (char) => XML_ENTITIES[char]);

/**
 * Construit un flux RSS 2.0.
 * @param {string} origin - Origine du site, ex. https://feuillet.netlify.app.
 * @param {{ title: string, excerpt: string|null, slug: string, published_at: string, author: { username: string, display_name: string } }[]} posts - Articles publiés, du plus récent au plus ancien.
 * @returns {string} Document XML.
 */
export const buildFeed = (origin, posts) => {
  const items = posts.map((post) => {
    const url = `${origin}/p/${post.author.username}/${post.slug}`;
    return `    <item>
      <title>${escapeXML(post.title)}</title>
      <link>${escapeXML(url)}</link>
      <guid isPermaLink="true">${escapeXML(url)}</guid>
      <pubDate>${new Date(post.published_at).toUTCString()}</pubDate>
      <dc:creator>${escapeXML(post.author.display_name)}</dc:creator>
      <description>${escapeXML(post.excerpt)}</description>
    </item>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Feuillet</title>
    <link>${escapeXML(origin)}/</link>
    <description>Les derniers articles des carnets Feuillet.</description>
    <language>fr</language>
    <atom:link href="${escapeXML(origin)}/rss.xml" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;
};
