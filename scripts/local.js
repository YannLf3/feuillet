// Site complet en local, sans Supabase ni Netlify : npm run local, puis http://localhost:8888
// Sert le build avec les en-têtes de netlify.toml (CSP comprise), les réécritures et les fonctions.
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
globalThis.Netlify = { env: { get: (name) => process.env[name] } };

await build({ root: ROOT, logLevel: 'warn', build: { outDir: DIST, emptyOutDir: true } });
const supabase = await createFakeSupabase(process.env.SUPABASE_SECRET_KEY);
await seed(supabase);

const [accountDelete, rss, preview] = (await Promise.all([
  import('../netlify/functions/account-delete.mjs'),
  import('../netlify/functions/rss.mjs'),
  import('../netlify/edge-functions/post-preview.js'),
])).map((module) => module.default);

const toml = await readFile(join(ROOT, 'netlify.toml'), 'utf8');
const headers = Object.fromEntries(
  [...toml.split('for = "/*"')[1].split('[[headers]]')[0].matchAll(/^\s+([\w-]+) = "(.*)"$/gm)]
    .map(([, name, value]) => [name, value])
    .filter(([name]) => name !== 'Strict-Transport-Security'));

/** Applique les réécritures de netlify.toml. */
const rewrite = (pathname) => {
  if (/^\/p\/[^/]+\/[^/]+$/.test(pathname)) return '/p.html';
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
  if (pathname === '/api/account') return accountDelete(request);
  if (pathname === '/rss.xml') return rss(request);
  const fromSupabase = await supabase.handle(request);
  if (fromSupabase) return fromSupabase;
  if (pathname.startsWith('/p/')) return preview(request, { next: () => serveStatic(pathname) });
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
  // Netlify compresse les textes : sans cela, les mesures de performance locales seraient faussées
  const compress = /text|javascript|json|xml/.test(response.headers.get('Content-Type') ?? '')
    && incoming.headers['accept-encoding']?.includes('gzip');
  outgoing.writeHead(response.status, {
    ...headers, ...Object.fromEntries(response.headers), ...(compress && { 'Content-Encoding': 'gzip' }),
  });
  outgoing.end(compress ? gzipSync(body) : body);
}).listen(PORT, 'localhost', () => console.log(`Feuillet en local : ${ORIGIN}`));
