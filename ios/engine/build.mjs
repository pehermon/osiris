/**
 * Bundles the web app's API routes (src/app/api) into one script the phone runs.
 * The routes themselves are not edited: what they expect of Node is supplied by src/shims.
 */
import { build } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapStyle } from './map-style.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const api = join(root, 'src/app/api');
const out = process.argv[2] ?? join(here, 'dist');
const shim = n => join(here, 'src/shims', `${n}.ts`);

/* Routes that only make sense on a public server. */
const SKIP = new Set(['github-webhook', 'sdk/ingest', 'sdk/stream', 'mcp', 'health', 'stats', 'basemap/[...path]', 'proxy-tiles', 'cctv/proxy', 'cctv/stream', 'geosearch/shared', 'scanner', 'entity/expand']);

function* routes(dir) {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* routes(p);
    else if (n === 'route.ts') yield relative(api, dir);
  }
}
const list = [...routes(api)].filter(r => !SKIP.has(r));
mkdirSync(join(here, 'src/generated'), { recursive: true });
writeFileSync(join(here, 'src/generated/routes.ts'),
  '/* Written by build.mjs. */\n/* eslint-disable */\n' +
  'export const ROUTES: Record<string, () => Promise<any>> = {\n' +
  list.map(r => `  ${JSON.stringify('/api/' + r)}: () => import(${JSON.stringify('../../../../src/app/api/' + r + '/route')}),`).join('\n') + '\n};\n');

const NODE = {
  http: 'http-plain', https: 'http', fs: 'files', 'fs/promises': 'files', path: 'path', crypto: 'crypto', net: 'net', 'dns/promises': 'dns', zlib: 'zlib',
};
const swap = {
  name: 'phone',
  setup(b) {
    b.onResolve({ filter: /^(node:)?(https?|fs|fs\/promises|path|crypto|net|dns\/promises|zlib)$/ }, a => ({ path: shim(NODE[a.path.replace('node:', '')]) }));
    b.onResolve({ filter: /^next\/server$/ }, () => ({ path: shim('next-server') }));
    b.onResolve({ filter: /^ws$/ }, () => ({ path: shim('ws') }));
    b.onResolve({ filter: /^sharp$/ }, () => ({ path: shim('sharp') }));
    b.onResolve({ filter: /^(three|onnxruntime-web)(\/|$)/ }, a => ({ path: a.path, namespace: 'absent' }));
    // satellite.js's WebAssembly build is never used: the app works out positions itself.
    b.onResolve({ filter: /^#wasm-/ }, a => ({ path: a.path, namespace: 'empty' }));
    b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'module.exports = {}', loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'absent' }, () => ({ contents: 'throw new Error("not on the phone")', loader: 'js' }));
    // The routes keep their classifiers to themselves; the app's own feeds use the same ones.
    const SHARE = { 'flights/route.ts': 'classifyFlight, getOpenSkyToken, REGIONS', 'satellites/route.ts': 'classifySatellite' };
    b.onLoad({ filter: /src\/app\/api\/(flights|satellites)\/route\.ts$/ }, a => ({
      contents: `${readFileSync(a.path, 'utf8')}\nexport { ${SHARE[relative(api, a.path)]} };\n`, loader: 'ts', resolveDir: dirname(a.path),
    }));
    // The website counts its visitors' requests so that strangers cannot wear its server out.
    // Here the only visitor is the phone's owner; the sources' own limits still apply.
    b.onLoad({ filter: /src\/lib\/ssrf-guard\.ts$/ }, a => {
      const text = readFileSync(a.path, 'utf8'), was = 'export function isRateLimited(';
      if (!text.includes(was)) return { errors: [{ text: 'isRateLimited has moved' }] };
      return { contents: `${text.replace(was, 'function visitorsLimited(')}\nexport const isRateLimited = (..._: unknown[]) => false;\nvoid visitorsLimited;\n`, loader: 'ts', resolveDir: dirname(a.path) };
    });
    b.onResolve({ filter: /stealthFetch$/ }, () => ({ path: shim('stealth-fetch') }));
    b.onResolve({ filter: /^@\// }, a => {
      const base = join(root, 'src', a.path.slice(2));
      const hit = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(p => existsSync(p) && statSync(p).isFile());
      return hit ? { path: hit } : { errors: [{ text: `not found: ${a.path}` }] };
    });
  },
};

mkdirSync(out, { recursive: true });
const r = await build({
  entryPoints: [join(here, 'src/engine.ts')], outfile: join(out, 'engine.js'), bundle: true, format: 'iife', platform: 'browser',
  target: ['safari17'], minify: true, sourcemap: false, charset: 'utf8', legalComments: 'none', metafile: true, logLevel: 'warning',
  nodePaths: [join(here, 'node_modules'), join(root, 'node_modules')], inject: [shim('globals')], plugins: [swap],
  // The scripted practice model exists only in the test build: its forecasts are made up.
  define: { 'process.env.NODE_ENV': process.env.OSIRIS_DEV ? '"development"' : '"production"' },
});
writeFileSync(join(out, 'engine.html'), '<!doctype html><meta charset="utf-8"><title>Osiris engine</title><script src="engine.js"></script>\n');
copyFileSync(join(root, 'public/places.json'), join(out, 'places.json'));
copyFileSync(join(root, 'public/data/submarine-cables.json'), join(out, 'cables.json'));
// The layers and tools, for the app to show before the engine is up.
const c = await build({ entryPoints: [join(here, 'src/app/catalogue.ts')], bundle: true, write: false, format: 'esm' });
const { LAYERS, TOOLS } = await import(`data:text/javascript;base64,${Buffer.from(c.outputFiles[0].text).toString('base64')}`);
const m = await build({ entryPoints: [join(root, 'src/lib/oi/providers.ts')], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [swap] });
const { PROVIDERS } = await import(`data:text/javascript;base64,${Buffer.from(m.outputFiles[0].text).toString('base64')}`);
writeFileSync(join(out, 'catalogue.json'), JSON.stringify({ layers: LAYERS, tools: TOOLS, providers: PROVIDERS.map(p => ({ id: p.id, name: p.name, keyUrl: p.keyUrl, keyHint: p.keyHint, defaultModel: p.defaultModel, suggested: p.suggested })) }));
writeFileSync(join(out, 'style.json'), JSON.stringify(mapStyle(JSON.parse(readFileSync(join(root, 'src/lib/basemap/dark-matter-backup.json'), 'utf8')))));
// Every license the app has to carry, from the packages that really ended up in the bundle.
const packages = new Set(Object.keys(r.metafile.inputs).map(k => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(k)?.[1]).filter(Boolean));
const licenses = [['Osiris', join(root, 'LICENSE')], ['MapLibre Native', join(here, 'licenses/maplibre-native.txt')]];
for (const p of [...packages].sort()) {
  const dir = resolve(process.cwd(), p), file = readdirSync(dir).find(f => /^licen[cs]e/i.test(f));
  licenses.push([JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name, file && join(dir, file)]);
}
writeFileSync(join(out, 'Licenses.txt'), licenses.map(([n, f]) => `${n}\n\n${f ? readFileSync(f, 'utf8').trim() : 'See its package on npm.'}`).join('\n\n\n'));
const size = statSync(join(out, 'engine.js')).size;
console.log(`engine.js ${(size / 1e6).toFixed(2)} MB, ${list.length} routes`);
if (process.env.META) {
  const top = Object.entries(Object.values(r.metafile.outputs)[0].inputs).sort((a, b) => b[1].bytesInOutput - a[1].bytesInOutput).slice(0, 25);
  for (const [k, v] of top) console.log(String(v.bytesInOutput).padStart(9), k);
}
