/**
 * Runs the bundled engine in a real browser page with a stand-in for the phone.
 * `node test/run.mjs`        offline: small recorded answers, checks the plumbing.
 * `node test/run.mjs live`   asks the real sources and reports which answer.
 * `node test/run.mjs cameras out.json.gz`  collects every operator's cameras, for the copy the app downloads.
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture } from './fixtures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const live = process.argv[2] === 'live' || process.argv[2] === 'cameras';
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
const sockets = [];
await page.exposeFunction('__socket', (id, action, data) => { sockets.push({ id, action, data }); });
await page.exposeFunction('__emit', (id, c) => { chunks.set(id, [...(chunks.get(id) ?? []), c]); });
await page.addInitScript(() => {
  globalThis.__host = { fetch: r => globalThis.__net(r), cancel: id => void globalThis.__cancel(id), read: n => globalThis.__read(n), write: (n, t) => globalThis.__write(n, t), emit: (id, c) => void globalThis.__emit(id, c), log: () => {}, places: async () => JSON.stringify([{ name: 'Tokyo', note: 'Japan', lat: 35.68, lng: 139.76, zoom: 10 }]), socket: (id, action, data) => void globalThis.__socket(id, action, data) };
});
await page.route('http://engine.test/**', r => r.fulfill({ path: join(dist, new URL(r.request().url()).pathname.slice(1)) }));
const t0 = Date.now();
await page.goto('http://engine.test/engine.html');
console.log(`engine up in ${Date.now() - t0} ms`);

const ask = async (path, o) => {
  const r = await page.evaluate(([p, x]) => globalThis.osiris.request(p, x), [path, o]);
  try { return { status: r.status, data: JSON.parse(r.body) }; } catch { return { status: r.status, data: r.body }; }
};
/** The way the app asks: a name and JSON, answered with { ok } or { error }. */
const call = async (name, args) => JSON.parse(await page.evaluate(([n, a]) => globalThis.osiris.call(n, a), [name, JSON.stringify(args ?? {})]));
const caribbean = { west: -72, south: 17, east: -67, north: 21, zoom: 7 }, world = { west: -180, south: -70, east: 180, north: 80, zoom: 1 };
let passed = 0;
const check = (name, ok, detail = '') => { if (ok) passed++; else { process.exitCode = 1; console.log(`FAIL ${name} ${detail}`); } };

if (process.argv[2] === 'cameras') {
  // Each operator is asked by itself, a few at a time, so that a slow one holds up nobody else.
  const src = readFileSync(join(here, '../../../src/app/api/cctv/route.ts'), 'utf8');
  const block = src.slice(src.indexOf('REGION_FETCHERS'));
  const regions = [...block.slice(0, block.indexOf('\n};')).matchAll(/^\s+['"]?([\w-]+)['"]?\s*:/gm)].map(m => m[1]);
  const all = new Map(), quiet = [];
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < regions.length) {
      const r = regions[next++];
      let got = [];
      for (let i = 0; i < 3 && !got.length; i++) { got = (await ask(`/api/cctv?region=${r}`, { timeoutMs: 80_000 }).catch(() => ({}))).data?.cameras ?? []; if (!got.length) await new Promise(ok => setTimeout(ok, 3000)); }
      if (!got.length) quiet.push(r);
      for (const c of got) if (Number.isFinite(c.lat) && Number.isFinite(c.lng)) all.set(String(c.id), c);
    }
  }));
  // Close up, aircraft come from another address than the wide view's.
  const london = { key: 'flights', view: { west: -1.2, south: 51, east: 0.8, north: 52, zoom: 8 } };
  await call('layer', london); await new Promise(ok => setTimeout(ok, 7000));
  const near = await call('layer', london);
  console.log(`APP flights close up       ${near.error ? `error: ${near.error}` : `${near.ok.shown} of ${near.ok.total}${near.ok.note ? `, ${near.ok.note}` : ''}`}`);
  console.log(`${all.size} cameras from ${regions.length - quiet.length} of ${regions.length} operators; no answer from: ${quiet.join(', ') || 'none'}`);
  if (all.size < 100) process.exitCode = 1;
  else writeFileSync(process.argv[3], gzipSync(JSON.stringify({ at: Date.now(), cameras: [...all.values()] })));
} else if (live) {
  const paths = process.env.ONLY ? process.env.ONLY.split(',') : ['earthquakes', 'flights', 'fires', 'weather', 'news', 'conflicts', 'satellites', 'gdelt', 'gdelt-events', 'frontlines', 'space-weather', 'markets', 'country-risk', 'infrastructure', 'maritime', 'live-news', 'cyber-threats', 'cyber-attacks', 'malware', 'rain', 'wind', 'transit?bbox=-71.3,42.2,-70.9,42.5', 'crypto', 'chain/daily', 'scm-suppliers', 'osint/dns?domain=example.com', 'osint/whois?domain=example.com', 'osint/certs?domain=example.com', 'osint/ip?ip=1.1.1.1', 'osint/cve?cve=CVE-2021-44228', 'osint/sanctions?query=rosneft', 'osint/portscan?target=1.1.1.1', 'osint/bgp?query=AS13335', 'osint/threats?query=1.1.1.1', 'osint/crypto?address=1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', 'air-quality?lat=18.48&lng=-69.93', 'region-dossier?lat=18.48&lng=-69.93', 'flight-route?callsign=IBE6500&lat=30&lng=-40&speed=480', 'cctv?region=netherlands,texas,utah'];
  const rows = await Promise.all(paths.map(async p => {
    const t = Date.now();
    const r = await ask(`/api/${p}`, { timeoutMs: 80_000 });
    const d = r.data ?? {};
    const biggest = typeof d === 'object' ? Object.entries(d).filter(([, v]) => Array.isArray(v)).sort((a, b) => b[1].length - a[1].length)[0] : null;
    return { p, status: r.status, s: ((Date.now() - t) / 1000).toFixed(1), what: d.error ? `error: ${d.error}` : biggest ? `${biggest[0]} ${biggest[1].length}` : Object.keys(d).slice(0, 6).join(',') };
  }));
  for (const r of rows) console.log(`${String(r.status).padEnd(4)}${r.s.padStart(6)}s  ${r.p.padEnd(58)} ${r.what}`);
  // The same feeds as the app draws them: everything each layer, tool and lookup makes of today's data.
  const { layers, tools } = JSON.parse(readFileSync(join(dist, 'catalogue.json'), 'utf8'));
  const europe = { west: -10, south: 36, east: 20, north: 56, zoom: 5 }, boston = { west: -71.3, south: 42.2, east: -70.9, north: 42.5, zoom: 10 };
  const inputs = { ip: '1.1.1.1', portscan: '1.1.1.1', vuln: '1.1.1.1', sweep: '1.1.1.1', bgp: 'AS13335', mac: '00:1A:2B:3C:4D:5E', dns: 'example.com', whois: 'example.com', certs: 'example.com', headers: 'example.com', threats: '1.1.1.1', cve: 'CVE-2021-44228', hudsonrock: 'example.com', leaks: 'test@example.com', sanctions: 'rosneft', username: 'octocat', github: 'octocat', phone: '+18095550100', crypto: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa' };
  const jobs = [
    ...layers.filter(l => !l.tiles && l.key !== 'cctv').map(l => [`layer ${l.key}`, 'layer', { key: l.key, view: l.key === 'transit' ? boston : l.group === 'Air' || l.key === 'wind' ? europe : world }]),
    ...tools.map(t => [`tool ${t.id}`, 'tool', { id: t.id, input: inputs[t.id] ?? '' }]), ['tool chart', 'tool', { id: 'chart', input: 'BTC-USD|1M' }],
    ['feed', 'feed', {}], ['dossier', 'dossier', { lat: 18.48, lng: -69.93 }], ['passes', 'passes', { id: '25544', lat: 18.48, lng: -69.93 }],
  ];
  const answers = {};
  for (const u of ['https://opendata.adsb.fi/api/v2/mil', 'https://nowcoast.noaa.gov/geoserver/satellite/wms?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=global_longwave_imagery_mosaic&STYLES=&SRS=EPSG:3857&BBOX=-10018754,0,0,10018754&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=true', 'https://tiles.openfreemap.org/planet', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/2/1/1', 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/3/3/3.png']) {
    const r = await fetch(u, { headers: { 'user-agent': 'Osiris-iOS/1.0' } }).then(async x => `${x.status} ${x.headers.get('content-type')} ${(await x.arrayBuffer()).byteLength} bytes`, e => String(e));
    console.log(`GET ${u.slice(0, 70)} ${r}`);
  }
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let j; (j = jobs.shift());) {
      const t = Date.now();
      let r = await call(j[1], j[2]);
      // Aircraft come a circle at a time.
      if (/flights|jets|private|military$/.test(j[0]) && j[1] === 'layer') { await new Promise(ok => setTimeout(ok, 6000)); r = await call(j[1], j[2]); }
      answers[j[0]] = r;
      const v = r.ok;
      console.log(`APP ${j[0].padEnd(22)} ${((Date.now() - t) / 1000).toFixed(1).padStart(5)}s  ${r.error ? `error: ${r.error}` : v.geojson ? `${v.shown} of ${v.total}${v.note ? `, ${v.note}` : ''}` : v.sections ? `${v.title}: ${v.sections.reduce((n, s) => n + s.rows.length, 0)} rows${v.summary ? `, ${v.summary.slice(0, 70)}` : ''}` : v.stories ? `${v.stories.length} stories` : v.passes ? `${v.passes.length} passes` : JSON.stringify(v).slice(0, 80)}`);
    }
  }));
  // One of each kind of thing, opened.
  for (const [k, r] of Object.entries(answers)) if (r.ok?.geojson && k !== 'layer wind') {
    const f = JSON.parse(r.ok.geojson).features.find(x => x.properties?.id && x.geometry.type === 'Point');
    if (!f) continue;
    const d = await call('detail', { layer: f.properties.layer, id: f.properties.id });
    console.log(`CARD ${k.slice(6).padEnd(16)} ${d.error ? `error: ${d.error}` : `${d.ok.title} | ${d.ok.note} | ${d.ok.facts.map(x => `${x.label}: ${x.value}`).join('; ').slice(0, 220)}`}`);
  }
  if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(rows, null, 1));
} else {
  const q = await ask('/api/earthquakes');
  check('earthquakes', q.data.earthquakes?.length === 2 && q.data.earthquakes[0].magnitude === 6.1, JSON.stringify(q).slice(0, 300));

  const dos = await ask('/api/region-dossier?lat=18.48&lng=-69.93');
  check('a place is named from the list on the phone', dos.status === 200 && dos.data.location?.country === 'Dominican Republic', JSON.stringify(dos).slice(0, 300));
  const wind = await ask('/api/wind', { timeoutMs: 5000 });
  check('routes that read nextUrl', !/searchParams/.test(JSON.stringify(wind)), JSON.stringify(wind).slice(0, 200));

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

  await page.evaluate(() => globalThis.osiris.configure({ CAMERAS_URL: 'https://cameras.test/cameras.json.gz' }));
  const packed = await call('layer', { key: 'cctv', view: { west: 4, south: 52, east: 5, north: 53, zoom: 9 } });
  check('the packed camera list', packed.ok?.total === 200 && packed.ok.shown > 0, JSON.stringify(packed).slice(0, 200));
  await page.evaluate(() => globalThis.osiris.configure({}));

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

  /* ── The app's own calls ── */
  const quakes = await call('layer', { key: 'earthquakes', view: caribbean });
  const drawn = JSON.parse(quakes.ok?.geojson ?? '{"features":[]}').features;
  check('a layer is drawn', drawn.length === 2 && drawn.some(f => f.properties.poi === 1) && quakes.ok.total === 2, JSON.stringify(quakes).slice(0, 300));
  const one = await call('detail', { layer: 'earthquakes', id: 'a' });
  check('a thing has facts', one.ok?.title === 'M 6.1' && one.ok.facts.some(f => f.label === 'Depth'), JSON.stringify(one));
  check('out of view is left out', JSON.parse((await call('layer', { key: 'earthquakes', view: { west: 10, south: 40, east: 20, north: 50, zoom: 6 } })).ok.geojson).features.length === 0);

  const fl = await call('layer', { key: 'flights', view: caribbean });
  check('flights by area', JSON.parse(fl.ok?.geojson ?? '{}').features?.[0]?.properties.title === 'IBE6500', JSON.stringify(fl).slice(0, 300));
  const pv = await call('layer', { key: 'private', view: caribbean });
  check('an emergency stands out', JSON.parse(pv.ok.geojson).features[0]?.properties.poi === 1);
  const fd = await call('flight', { hex: '34610a' });
  const eta = (fd.ok?.route?.lands - Date.now()) / 3.6e6;
  check('a flight knows when it lands', fd.ok?.route?.to.code === 'MAD' && eta > 3.5 && eta < 6, JSON.stringify(fd).slice(0, 500));
  const fm = await call('more', { layer: 'flights', id: '34610a' });
  check('a flight has a path', JSON.parse(fm.ok?.line ?? '{"features":[]}').features.some(f => f.properties.kind === 'ahead'), JSON.stringify(fm).slice(0, 300));

  const st = await call('layer', { key: 'sat_science', view: world });
  const names = JSON.parse(st.ok?.geojson ?? '{"features":[]}').features.map(f => f.properties.title);
  check('stations without their visitors', names.includes('International Space Station') && names.includes('Hubble Space Telescope') && !names.includes('PROGRESS-MS 30'), names.join());
  const ps = await call('passes', { id: '25544', lat: 18.48, lng: -69.93 });
  const good = ps.ok?.passes ?? [];
  check('passes', good.length >= 3 && good.every(p => p.start < p.peak && p.peak < p.end && p.height >= 10 && p.height <= 90 && p.end - p.start < 9 * 60e3), JSON.stringify(ps).slice(0, 400));
  const big = await call('layer', { key: 'sat_comms', view: world });
  check('six-digit catalogue numbers', JSON.parse(big.ok?.geojson ?? '{"features":[]}').features.some(f => f.properties.id === '100123'));

  await page.evaluate(() => globalThis.osiris.configure({ AIS_KEY: 'k' }));
  await call('layer', { key: 'ships', view: caribbean });
  check('ships open a socket', sockets.some(x => x.action === 'open'));
  await page.evaluate(() => globalThis.osiris.socket('ais', 'open', ''));
  await page.waitForTimeout(100);
  check('ships ask for the view', sockets.some(x => x.action === 'send' && JSON.parse(x.data).BoundingBoxes[0][0][0] < 17));
  await page.evaluate(() => globalThis.osiris.socket('ais', 'message', JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: 311000123, ShipName: 'CARIB STAR  ' }, Message: { PositionReport: { Latitude: 18.3, Longitude: -69.6, Sog: 12.4, Cog: 180, TrueHeading: 511 } } })));
  check('a ship is drawn', JSON.parse((await call('layer', { key: 'ships', view: caribbean })).ok.geojson).features[0]?.properties.title === 'CARIB STAR');

  for (const key of ['cables', 'day_night', 'ports', 'chokepoints', 'infrastructure', 'live_news', 'war_zones', 'news']) {
    const l = await call('layer', { key, view: world });
    check(`layer ${key}`, l.ok && JSON.parse(l.ok.geojson).features.length > 0, JSON.stringify(l).slice(0, 200));
  }
  const cams = await call('layer', { key: 'cctv', view: caribbean });
  check('a layer with no source says why', cams.ok || typeof cams.error === 'string', JSON.stringify(cams).slice(0, 200));
  const fdst = await call('feed');
  check('the feed mixes sources', fdst.ok?.stories.some(s => s.layer === 'news') && fdst.ok.stories.some(s => s.layer === 'earthquakes'), JSON.stringify(fdst).slice(0, 300));
  const code = async () => { await call('flight', { hex: 'abc750' }); return (await call('detail', { layer: 'flights', id: 'abc750' })).ok; };
  const first = await code(), later = await code();
  check('a hijack code heard once is not an alert', first && !first.poi && !first.text, JSON.stringify(first).slice(0, 300));
  check('one that lasts is, as unconfirmed', later?.poi === true && /unconfirmed/.test(later.note) && /by mistake/.test(later.text), JSON.stringify(later).slice(0, 300));
  const found = await call('search', { text: 'IBE6500' });
  check('search finds a flight', found.ok?.[0]?.layer === 'flights', JSON.stringify(found).slice(0, 300));
  check('search finds a place', (await call('search', { text: 'Tokyo' })).ok?.some(h => h.kind === 'place'));

  const tel = await call('tool', { id: 'phone', input: '+18095551234' });
  check('a lookup is a report', tel.ok?.sections[0].rows.some(r => r.value === 'Dominican Republic'), JSON.stringify(tel).slice(0, 300));
  check('a lookup needs its input', /first/.test((await call('tool', { id: 'whois', input: '' })).error));
  const { tools } = JSON.parse(readFileSync(join(dist, 'catalogue.json'), 'utf8'));
  for (const t of tools) { const r = await call('tool', { id: t.id, input: t.ask ? '1.1.1.1' : '' }); check(`tool ${t.id} answers`, r.ok?.sections || (typeof r.error === 'string' && !/No such tool|undefined|not a function|Cannot read/.test(r.error)), JSON.stringify(r).slice(0, 200)); }

  const key = { provider: 'demo', key: '' };
  const f2 = await call('forecastStart', { question: 'Will oil trade above 100 dollars by March?', depth: 'quick', key });
  check('the app starts a forecast', f2.ok?.status === 'running', JSON.stringify(f2).slice(0, 200));
  let done;
  for (let i = 0; i < 60 && done?.ok?.status !== 'done'; i++) { await page.waitForTimeout(500); done = await call('forecast', { id: f2.ok.id }); }
  check('and reads it', done?.ok?.percent > 0 && done.ok.report.sections.length > 4, JSON.stringify(done).slice(0, 300));
  await page.waitForTimeout(1700);
  check('and keeps it', (await call('forecasts')).ok?.length === 1);
  const say = await call('assist', { text: 'Go to Tokyo', key, view: world, layers: ['flights'] });
  const events = (chunks.get('app') ?? []).map(x => JSON.parse(x));
  check('the assistant moves the map', say.ok?.says.length && events.some(e => e.type === 'fly' && Math.round(e.lat) === 36), JSON.stringify(say).slice(0, 400));
  if (process.env.DUMP) {
    const out = { layer: quakes, detail: one, flight: fd, more: fm, orbit: await call('more', { layer: 'sat_science', id: '25544', home: { lat: 18.48, lng: -69.93 } }), passes: ps, feed: fdst, search: found, report: tel, chart: await call('tool', { id: 'phone', input: '1' }), forecast: done, forecasts: await call('forecasts'), assist: say, error: await call('nothing'), list: await call('list', { key: 'earthquakes', view: world }) };
    writeFileSync(join(process.env.DUMP, 'answers.json'), JSON.stringify(out, null, 1));
    writeFileSync(join(process.env.DUMP, 'events.json'), JSON.stringify(events.filter((e, i) => events.findIndex(x => x.type === e.type) === i), null, 1));
  }

  const hung = await page.evaluate(async () => { const t = Date.now(); const r = await globalThis.osiris.request('/api/osint/mac?mac=HANG', { timeoutMs: 400 }); return { ms: Date.now() - t, status: r.status }; });
  check('a hung request can be given up', hung.ms < 9000);
  console.log(`${passed} checks passed${process.exitCode ? ', some failed' : ''}`);
}
await browser.close();
