/**
 * Runs the bundled engine in a real browser page with a stand-in for the phone.
 * `node test/run.mjs`        offline: small recorded answers, checks the plumbing.
 * `node test/run.mjs live`   asks the real sources and reports which answer.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './fixtures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const live = process.argv[2] === 'live';
const dist = join(here, live ? '../dist' : '../dist-dev');
const files = mkdtempSync(join(tmpdir(), 'osiris-'));
const asked = [];
const cancelled = [];

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined), channel: process.env.CI ? 'chrome' : undefined });
const page = await browser.newPage();
const chunks = new Map();
page.on('pageerror', e => { console.error('page error', e); process.exitCode = 1; });

await page.exposeFunction('__net', async r => {
  asked.push(r);
  if (!live) return fixture(r);
  try {
    const res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body ? Buffer.from(r.body, 'base64') : undefined, redirect: r.redirect, signal: AbortSignal.timeout(30_000) });
    return { status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()).toString('base64'), url: res.url };
  } catch (e) { return { status: 0, headers: {}, body: '', url: r.url, error: String(e.cause ?? e) }; }
});
await page.exposeFunction('__cancel', id => { cancelled.push(id); });
await page.exposeFunction('__read', n => { for (const p of [join(files, n), join(dist, n)]) if (existsSync(p)) return readFileSync(p, 'utf8'); return null; });
await page.exposeFunction('__write', (n, t) => writeFileSync(join(files, n), t));
await page.exposeFunction('__emit', (id, c) => { chunks.set(id, [...(chunks.get(id) ?? []), c]); });
await page.addInitScript(() => {
  globalThis.__host = { fetch: r => globalThis.__net(r), cancel: id => void globalThis.__cancel(id), read: n => globalThis.__read(n), write: (n, t) => globalThis.__write(n, t), emit: (id, c) => void globalThis.__emit(id, c), log: () => {} };
});
await page.route('http://engine.test/**', r => r.fulfill({ path: join(dist, new URL(r.request().url()).pathname.slice(1)) }));
const t0 = Date.now();
await page.goto('http://engine.test/engine.html');
console.log(`engine up in ${Date.now() - t0} ms`);

const ask = async (path, o) => {
  const r = await page.evaluate(([p, x]) => globalThis.osiris.request(p, x), [path, o]);
  try { return { status: r.status, data: JSON.parse(r.body) }; } catch { return { status: r.status, data: r.body }; }
};
let passed = 0;
const check = (name, ok, detail = '') => { if (ok) passed++; else { process.exitCode = 1; console.log(`FAIL ${name} ${detail}`); } };

if (live) {
  const paths = ['earthquakes', 'flights', 'fires', 'weather', 'news', 'conflicts', 'satellites', 'gdelt', 'gdelt-events', 'frontlines', 'space-weather', 'markets', 'country-risk', 'infrastructure', 'maritime', 'live-news', 'cyber-threats', 'cyber-attacks', 'malware', 'rain', 'wind', 'transit', 'crypto', 'chain/daily', 'scm-suppliers', 'osint/dns?domain=example.com', 'osint/whois?domain=example.com', 'osint/certs?domain=example.com', 'osint/ip?ip=1.1.1.1', 'osint/cve?cve=CVE-2021-44228', 'osint/sanctions?query=rosneft', 'osint/portscan?target=1.1.1.1', 'osint/bgp?query=AS13335', 'osint/threats?query=1.1.1.1', 'osint/crypto?address=1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', 'air-quality?lat=18.48&lng=-69.93', 'region-dossier?lat=18.48&lng=-69.93', 'geosearch?q=santo%20domingo', 'flight-route?callsign=IBE6500&lat=30&lng=-40&speed=480', 'cctv?region=netherlands,texas,utah'];
  const rows = await Promise.all(paths.map(async p => {
    const t = Date.now();
    const r = await ask(`/api/${p}`, { timeoutMs: 80_000 });
    const d = r.data ?? {};
    const biggest = typeof d === 'object' ? Object.entries(d).filter(([, v]) => Array.isArray(v)).sort((a, b) => b[1].length - a[1].length)[0] : null;
    return { p, status: r.status, s: ((Date.now() - t) / 1000).toFixed(1), what: d.error ? `error: ${d.error}` : biggest ? `${biggest[0]} ${biggest[1].length}` : Object.keys(d).slice(0, 6).join(',') };
  }));
  for (const r of rows) console.log(`${String(r.status).padEnd(4)}${r.s.padStart(6)}s  ${r.p.padEnd(58)} ${r.what}`);
  if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(rows, null, 1));
} else {
  const q = await ask('/api/earthquakes');
  check('earthquakes', q.data.earthquakes?.length === 2 && q.data.earthquakes[0].magnitude === 6.1, JSON.stringify(q).slice(0, 300));

  const f = await ask('/api/flights');
  check('flights classed', f.data.military_flights?.length === 1 && f.data.commercial_flights?.length === 1, JSON.stringify(f).slice(0, 400));
  check('no made-up address', asked.every(r => !Object.keys(r.headers).some(k => /x-forwarded-for|x-real-ip/i.test(k))));
  check('says who it is', asked.some(r => /Osiris-iOS/.test(r.headers['user-agent'] ?? '')));

  const n = await ask('/api/news');
  check('news read', n.data.news?.length >= 1, JSON.stringify(n).slice(0, 300));
  check('news placed', n.data.news?.some(x => x.place?.label || x.coords), JSON.stringify(n.data.news?.[0]).slice(0, 400));

  const g = await ask('/api/gdelt-events');
  check('zip opened over http', g.data.events?.length === 1, JSON.stringify(g).slice(0, 300));

  const c = await ask('/api/cctv?region=nl-webcams,public-webcams,south-africa,mississippi');
  check('cameras', c.data.cameras?.length > 100, JSON.stringify(c).slice(0, 200));

  const nuc = await ask('/api/infrastructure');
  check('sites', Object.values(nuc.data).some(v => Array.isArray(v) && v.length > 50));

  const ph = await ask('/api/osint/phone?number=%2B18095551234');
  check('phone', ph.status === 200 && JSON.stringify(ph.data).includes('DO'), JSON.stringify(ph).slice(0, 200));

  const down = await ask('/api/osint/cve?cve=CVE-2021-44228');
  check('a dead source is an answer, not a crash', down.status >= 200 && typeof down.data === 'object');

  // A whole forecast on the built-in practice model, followed as it runs.
  const start = await ask('/api/oi/runs', { method: 'POST', headers: { 'content-type': 'application/json', 'x-oi-provider': 'demo' }, body: JSON.stringify({ question: 'Will oil trade above 100 dollars by March?', depth: 'quick', use_feeds: false }) });
  check('forecast starts', start.status === 202, JSON.stringify(start).slice(0, 300));
  if (start.status === 202) {
    await page.evaluate(id => globalThis.osiris.stream('s1', `/api/oi/runs/${id}/events`), start.data.id);
    const text = (chunks.get('s1') ?? []).filter(Boolean).join('');
    check('forecast streams', text.includes('data:') && chunks.get('s1').at(-1) === null, text.slice(0, 200));
    const run = await ask(`/api/oi/runs/${start.data.id}`);
    check('forecast finishes', JSON.stringify(run.data).includes('"done"'), JSON.stringify(run).slice(0, 500));
    if (process.env.DUMP) { writeFileSync(join(process.env.DUMP, 'run.json'), JSON.stringify(run.data, null, 1)); writeFileSync(join(process.env.DUMP, 'events.txt'), text); }
  }

  const hung = await page.evaluate(async () => { const t = Date.now(); const r = await globalThis.osiris.request('/api/osint/mac?mac=HANG', { timeoutMs: 400 }); return { ms: Date.now() - t, status: r.status }; });
  check('a hung request can be given up', hung.ms < 9000);
  console.log(`${passed} checks passed${process.exitCode ? ', some failed' : ''}`);
}
await browser.close();
