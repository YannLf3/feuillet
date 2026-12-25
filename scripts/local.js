// Site complet en local, sans Supabase ni Vercel : npm run local, puis http://localhost:8888
// Sert le build avec les en-têtes de vercel.json (CSP comprise), les réécritures et les fonctions.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize } from 'node:path';
import { build } from 'vite';
import { createFakeSupabase } from './fake-supabase.js';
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
process.env.VITE_SUPABASE_URL = ORIGIN;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_local';
process.env.SUPABASE_SECRET_KEY = 'sb_secret_local';

await build({ root: ROOT, logLevel: 'warn', build: { outDir: DIST, emptyOutDir: true } });
const supabase = await createFakeSupabase(process.env.SUPABASE_SECRET_KEY);
await seed(supabase);

const [account, rss, post] = (await Promise.all([
  import('../api/account.mjs'),
  import('../api/rss.mjs'),
  import('../api/post.mjs'),
])).map((module) => module.default);

const { headers: rules } = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8'));
const headers = Object.fromEntries(rules.find(({ source }) => source === '/(.*)').headers
  .map(({ key, value }) => [key, value])
  // Sur localhost, HSTS forcerait le navigateur à passer en HTTPS
  .filter(([key]) => key !== 'Strict-Transport-Security'));

/** Applique les réécritures de vercel.json. */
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
  if (pathname === '/rss.xml') return rss.fetch(request);
  const fromSupabase = await supabase.handle(request);
  if (fromSupabase) return fromSupabase;
  if (/^\/p\/[^/]+\/[^/]+$/.test(pathname)) return post.fetch(request);
  return serveStatic(pathname);
};

createServer(async (incoming, outgoing) => {
  const hasBody = !['GET', 'HEAD'].includes(incoming.method);
  const request = new Request(new URL(incoming.url, ORIGIN), {
    method: incoming.method, headers: incoming.headers, ...(hasBody && { body: incoming, duplex: 'half' }),
  });
  const response = await route(request).catch((error) => {
    console.error(error);
    return new Response('Erreur', { status: 500 });
  });
  const body = Buffer.from(await response.arrayBuffer());
  // Vercel compresse les textes : sans cela, les mesures de performance locales seraient faussées
  const compress = /text|javascript|json|xml/.test(response.headers.get('Content-Type') ?? '')
    && incoming.headers['accept-encoding']?.includes('gzip');
  outgoing.writeHead(response.status, {
    ...headers, ...Object.fromEntries(response.headers), ...(compress && { 'Content-Encoding': 'gzip' }),
  });
  outgoing.end(compress ? gzipSync(body) : body);
}).listen(PORT, 'localhost', () => console.log(`Feuillet en local : ${ORIGIN}`));
