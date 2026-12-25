// Site complet en local, sans Neon ni Vercel : npm run local, puis http://localhost:8888
// Sert le build avec les en-têtes de vercel.json (CSP comprise), les réécritures et les fonctions.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize } from 'node:path';
import { neonConfig } from '@neondatabase/serverless';
import { build } from 'vite';
import { createFakeNeon } from './fake-neon.js';
import { seed } from './seed.js';

const PORT = Number(process.env.PORT ?? 8888);
const ORIGIN = `http://localhost:${PORT}`;
const ROOT = join(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist-local');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

// Valeurs sans pouvoir : elles n'ouvrent que la base en mémoire de ce processus
Object.assign(process.env, {
  NEON_AUTH_BASE_URL: `${ORIGIN}/neondb/auth`,
  NEON_DATA_API_URL: `${ORIGIN}/neondb/rest/v1`,
  NEON_STORAGE_ENDPOINT: ORIGIN,
  NEON_STORAGE_REGION: 'local',
  NEON_STORAGE_KEY_ID: 'local',
  NEON_STORAGE_SECRET: 'local',
  DATABASE_URL: 'postgresql://local:local@localhost/neondb',
});
neonConfig.fetchEndpoint = `${ORIGIN}/sql`;

await build({ root: ROOT, logLevel: 'warn', build: { outDir: DIST, emptyOutDir: true } });
const neon = await createFakeNeon(ORIGIN);
await seed(neon);

const [account, auth, avatar, rss, post] = (await Promise.all([
  import('../api/account.mjs'),
  import('../api/auth.mjs'),
  import('../api/avatar.mjs'),
  import('../api/rss.mjs'),
  import('../api/post.mjs'),
])).map((module) => module.default);

const { headers: rules, rewrites } = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8'));
const headers = Object.fromEntries(rules.find(({ source }) => source === '/(.*)').headers
  .map(({ key, value }) => [key, value])
  // Sur localhost, HSTS forcerait le navigateur à passer en HTTPS
  .filter(([key]) => key !== 'Strict-Transport-Security'));

/** Réécritures de vercel.json vers Neon : « /api/rest/ » → « /neondb/rest/v1/ », servi ici par la doublure. */
const proxies = rewrites.filter(({ destination }) => destination.startsWith('https://'))
  .map(({ source, destination }) => [source, new URL(destination).pathname].map((path) => path.replace(':path*', '')));

/** Adresse chez Neon, ou l'adresse d'origine si elle n'est pas relayée. */
const toNeon = (address) => {
  const url = new URL(address);
  const [source, target] = proxies.find(([prefix]) => url.pathname.startsWith(prefix)) ?? ['', ''];
  url.pathname = url.pathname.replace(source, target);
  return url;
};

/** Page servie pour une adresse, d'après vercel.json. */
const rewrite = (pathname) => {
  if (/^\/u\/[^/]+$/.test(pathname)) return '/u.html';
  return pathname === '/' ? '/index.html' : pathname;
};

/** Sert un fichier du build, ou 404.html. */
const serveStatic = async (pathname) => {
  const file = normalize(rewrite(pathname));
  const cache = file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  try {
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    return new Response(await readFile(join(DIST, file)), { headers: { 'Content-Type': type, 'Cache-Control': cache } });
  } catch {
    return new Response(await readFile(join(DIST, '404.html')), { status: 404, headers: { 'Content-Type': TYPES['.html'] } });
  }
};

const route = async (request) => {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/account') return account.fetch(request);
  if (pathname.startsWith('/api/auth/')) return auth.fetch(request);
  if (pathname === '/api/avatar') return avatar.fetch(request);
  if (pathname === '/rss.xml') return rss.fetch(request);
  const fromNeon = await neon.handle(new Request(toNeon(request.url), request));
  if (fromNeon) return fromNeon;
  if (/^\/p\/[^/]+\/[^/]+$/.test(pathname)) return post.fetch(request);
  return serveStatic(pathname);
};

createServer(async (incoming, outgoing) => {
  const hasBody = !['GET', 'HEAD'].includes(incoming.method);
  // Vercel ajoute cet en-tête à toute requête ; les appels de nos fonctions à la doublure n'y passent pas
  const viaVercel = !/^\/(neondb|sql)/.test(incoming.url) && { 'x-forwarded-host': incoming.headers.host };
  const request = new Request(new URL(incoming.url, ORIGIN), {
    method: incoming.method, headers: { ...incoming.headers, ...viaVercel }, ...(hasBody && { body: incoming, duplex: 'half' }),
  });
  const response = await route(request).catch((error) => {
    console.error(error);
    return new Response('Erreur', { status: 500 });
  });
  const body = Buffer.from(await response.arrayBuffer());
  // Vercel compresse les textes : sans cela, les mesures de performance locales seraient faussées
  const compress = /text|javascript|json|xml/.test(response.headers.get('Content-Type') ?? '')
    && incoming.headers['accept-encoding']?.includes('gzip');
  // Une réponse peut poser plusieurs cookies : les réunir en un seul en-tête les casserait
  const cookies = response.headers.getSetCookie();
  outgoing.writeHead(response.status, {
    ...headers, ...Object.fromEntries(response.headers), ...(cookies.length && { 'Set-Cookie': cookies }), ...(compress && { 'Content-Encoding': 'gzip' }),
  });
  outgoing.end(compress ? gzipSync(body) : body);
}).listen(PORT, 'localhost', () => console.log(`Feuillet en local : ${ORIGIN}`));
