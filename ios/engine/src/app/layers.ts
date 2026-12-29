import { gunzipSync, strFromU8 } from 'fflate';
import { host } from '../shims/host';
import * as air from './air';
import * as sea from './ships';
import * as sky from './sky';
import { LAYERS } from './catalogue';
import {
  ago, at, country, facts, inView, int, km, line, load, middle, num, plain, route, said, save, sentence, split, str, tell, web, when, wrap,
  type Detail, type Fact, type Item, type Link, type Point, type Raw, type View,
} from './kit';

/**
 * Every layer in one shape.
 *
 * A layer is asked for with the part of the map on screen. It answers at once
 * with what it holds, fetching behind the answer when that has grown old, and
 * keeps its last good answer on the phone for when there is no connection.
 */
interface Entry { item: Item; raw: Raw }
interface Source {
  /** ms an answer is good for. */
  ttl: number;
  fetch: () => Promise<Raw[]>;
  item: (r: Raw, i: number) => Item | null;
  detail: (r: Raw) => { facts: Fact[]; text?: string; links?: Link[]; image?: string; camera?: Detail['camera'] };
  /** Kept on the phone between launches. */
  keep?: boolean;
}

const MIN = 60_000, env = () => (globalThis as any).process.env as Record<string, string | undefined>;
const link = (label: string, v: unknown): Link[] => { const url = web(v); return url ? [{ label, url }] : []; };
const quakeSize = (m: number) => Math.max(0.1, Math.min(1, (m - 2) / 6));
const date = (v: unknown) => { const t = when(v); return t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''; };
const base = (id: string, title: string, note: string, kind: string, p: Point | null, more: Partial<Item> = {}): Item | null => (p && title ? { id, title, note, kind, ...p, ...more } : null);

/** A camera address made by the website, turned into one the phone can open itself. */
export function direct(url: unknown): string | undefined {
  const u = str(url);
  if (!u) return undefined;
  const m = /^\/api\/cctv\/(proxy|stream)\?(.*)$/.exec(u);
  if (m) return web(new URLSearchParams(m[2]).get('url'));
  if (u.startsWith('/api/')) return `osiris:${u}`;
  return web(u);
}

const SOURCES: Record<string, Source> = {
  earthquakes: {
    ttl: 5 * MIN, keep: true,
    async fetch() {
      const [usgs, mexico] = await Promise.allSettled([
        fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson', { signal: AbortSignal.timeout(20_000) }).then(r => { if (!r.ok) throw new Error(`USGS answered ${r.status}`); return r.json(); }),
        route('/api/earthquakes/mexico', { timeoutMs: 20_000 }),
      ]);
      if (usgs.status === 'rejected') throw usgs.reason;
      const rows = ((usgs.value.features ?? []) as Raw[]).map(f => ({ id: f.id, lat: f.geometry?.coordinates?.[1], lng: f.geometry?.coordinates?.[0], depth: f.geometry?.coordinates?.[2], ...f.properties, magnitude: f.properties?.mag, source: 'USGS' }));
      // Mexico's own network sees small quakes USGS does not; the ones both have are shown once.
      const local = (mexico.status === 'fulfilled' ? (mexico.value.earthquakes ?? []) as Raw[] : [])
        .filter(q => !rows.some(r => Math.abs((when(r.time) ?? 0) - (when(q.time) ?? 0)) < 2 * MIN && km(r as any, q as any) < 150));
      return [...rows, ...local.map(q => ({ source: 'SSN México', ...q }))];
    },
    item(r, i) {
      const m = num(r.magnitude) ?? 0;
      return base(str(r.id) || `q${i}`, `M ${m.toFixed(1)}`, line(str(r.place), ago(when(r.time))), 'quake', at(r.lat, r.lng), { size: quakeSize(m), poi: m >= 5.5 || r.alert === 'orange' || r.alert === 'red', time: when(r.time), rank: m });
    },
    detail: r => ({
      facts: facts(['Place', r.place], ['When', date(r.time)], ['Depth', num(r.depth) !== undefined ? `${Math.round(num(r.depth)!)} km` : ''], ['Felt by', num(r.felt) ? `${int(num(r.felt)!)} reports` : ''], ['Shaking', num(r.mmi) ? `Intensity ${num(r.mmi)!.toFixed(1)}` : ''], ['Impact alert', r.alert ? sentence(str(r.alert)) : ''], ['Tsunami', num(r.tsunami) ? 'Message issued, check the official source' : ''], ['Source', r.source]),
      links: link('USGS page', r.url),
    }),
  },

  fires: {
    ttl: 20 * MIN, keep: true,
    fetch: async () => (await route('/api/fires')).fires ?? [],
    item(r, i) {
      const f = num(r.frp) ?? 0, volcano = r.type === 'volcano';
      return base(`f${i}-${r.lat},${r.lng}`, volcano ? plain(r.title).replace(/^\[VOLCANO\]\s*/, '') : 'Fire', volcano ? 'Volcano' : `${int(f)} MW · ${str(r.date)}`, volcano ? 'volcano' : 'fire', at(r.lat, r.lng), { size: Math.min(1, Math.sqrt(f / 400)), poi: volcano || f >= 500, rank: volcano ? 1e4 : f });
    },
    detail: r => ({ facts: facts(['Power', r.type === 'volcano' ? '' : `${int(num(r.frp) ?? 0)} MW`], ['Detected', line(r.date, str(r.time).padStart(4, '0').replace(/^(\d\d)(\d\d)$/, '$1:$2 UTC'))], ['Confidence', ({ n: 'Normal', h: 'High', l: 'Low' } as Raw)[str(r.confidence)] ?? (num(r.confidence) !== undefined ? `${r.confidence}%` : sentence(str(r.confidence)))], ['Satellite', line(r.instrument, r.satellite)], ['Source', r.type === 'volcano' ? 'NASA EONET' : 'NASA FIRMS']) }),
  },

  weather: {
    ttl: 5 * MIN, keep: true,
    fetch: async () => (await route('/api/weather')).events ?? [],
    item: (r, i) => base(str(r.id) || `w${i}`, str(r.type) || str(r.title), line(str(r.area).split(';')[0], ago(when(r.date))), r.icon === 'cyclone' ? 'cyclone' : r.icon === 'volcano' ? 'volcano' : 'storm', at(r.lat, r.lng), { size: r.severity === 'high' ? 0.7 : r.severity === 'medium' ? 0.4 : 0.2, poi: r.levelText === 'Extreme' || r.icon === 'cyclone' || /red alert/i.test(str(r.title)), time: when(r.date), rank: r.severity === 'high' ? 3 : r.severity === 'medium' ? 2 : 1 }),
    detail: r => ({ text: plain(r.title), facts: facts(['Severity', r.levelText || sentence(str(r.severity))], ['Urgency', r.urgency], ['Area', str(r.area).slice(0, 300)], ['Issued', date(r.date)], ['Until', date(r.expires)], ['Issued by', r.issuer || r.provider]), links: link('Source', r.source) }),
  },

  incidents: {
    ttl: 10 * MIN, keep: true,
    fetch: async () => (await route('/api/gdelt')).events ?? [],
    item: (r, i) => base(str(r.url) || `i${i}`, str(r.eventName) || sentence(str(r.type)), line(r.country, r.severity), ({ earthquake: 'quake', wildfire: 'fire', volcano: 'volcano', weather: 'cyclone', flood: 'flood' } as Raw)[r.type] ?? 'incident', at(r.lat, r.lng), { size: r.alert === 'Red' ? 1 : r.alert === 'Orange' ? 0.7 : 0.25, poi: r.alert === 'Red' || r.alert === 'Orange', time: when(r.from), rank: r.alert === 'Red' ? 3 : r.alert === 'Orange' ? 2 : 1 }),
    detail: r => ({ text: plain(r.description || r.name), facts: facts(['Alert level', r.alert], ['Kind', sentence(str(r.type))], ['Severity', r.severity], ['People in reach', r.population], ['Country', r.country], ['From', date(r.from)], ['To', date(r.to)], ['Source', 'GDACS']), links: link('GDACS report', r.url) }),
  },

  war_zones: {
    ttl: 10 * MIN, keep: true,
    fetch: async () => (await route('/api/conflicts')).zones ?? [],
    item: r => base(str(r.id), str(r.label), line(sentence(str(r.severity)), num(r.headlineCount) ? `${r.headlineCount} headlines` : ''), 'war', at(r.lat, r.lng), { size: r.severity === 'war' ? 1 : r.severity === 'high' ? 0.7 : 0.4, poi: r.severity === 'war', rank: ['moderate', 'elevated', 'high', 'war'].indexOf(r.severity) }),
    detail: r => ({
      text: str(r.description), facts: facts(['Rating', `${sentence(str(r.severity))} (set by hand, not measured)`], ['Region', r.region]),
      links: [...((r.headlines ?? []) as Raw[]).slice(0, 8).flatMap(h => link(line(plain(h.title), h.source), h.link ?? h.url)), ...link('Background', r.sourceUrl)],
    }),
  },

  news: {
    ttl: 3 * MIN, keep: true,
    fetch: async () => (await route('/api/news', { timeoutMs: 90_000 })).news ?? [],
    item: r => base(str(r.id), str(r.title), line(r.source_name, r.place?.name ?? r.place?.label, ago(when(r.published))), 'news', at(r.coords?.[0], r.coords?.[1]), { size: Math.min(1, (num(r.risk_score) ?? 0) / 10), poi: (num(r.risk_score) ?? 0) >= 8, time: when(r.published), rank: when(r.published) }),
    detail: r => ({ text: str(r.description) || str(r.summary), facts: facts(['Source', r.source_name], ['Leaning', sentence(str(r.lean))], ['Published', date(r.published)], ['Place', r.place?.label ?? (r.coords_anchor ? `${sentence(str(r.coords_anchor))} (country only)` : '')], ['Risk words', num(r.risk_score) !== undefined ? `${r.risk_score} of 10` : ''], ['Also reported by', ((r.also_reported_by ?? []) as Raw[]).map(a => a.source_name).join(', ')]), links: link('Original post', r.link), image: picture(r) }),
  },

  gdelt_events: {
    ttl: 15 * MIN, keep: true,
    fetch: async () => (await route('/api/gdelt-events?limit=600', { timeoutMs: 60_000 })).events ?? [],
    item: r => base(str(r.id), str(r.name), line(r.quad_label, `${r.articles} articles`), 'event', at(r.lat, r.lng), { size: Math.min(1, (num(r.articles) ?? 1) / 40), poi: num(r.quad) === 4 && (num(r.goldstein) ?? 0) <= -9 && (num(r.articles) ?? 0) >= 20, time: when(r.date), rank: num(r.articles) }),
    detail: r => ({ facts: facts(['Kind', r.quad_label], ['Conflict scale', `${r.goldstein} (from −10 hostile to +10 friendly)`], ['Tone of coverage', num(r.tone)?.toFixed(1)], ['Coverage', `${r.articles} articles from ${r.sources} sources`], ['Source', 'GDELT, placed by machine: read the article before relying on it']), links: link('Article', r.url) }),
  },

  cctv: {
    ttl: 24 * 3600_000, keep: true,
    fetch: cameras,
    item: r => base(str(r.id), str(r.name) || 'Camera', line(r.city, country(r.country)), 'camera', at(r.lat, r.lng), { rank: r.stream_url ? 2 : 1 }),
    detail(r) {
      const type = (str(r.stream_type) || 'jpg') as NonNullable<Detail['camera']>['type'];
      return { facts: facts(['Place', line(r.city, country(r.country))], ['Operator', r.source], ['Picture', type === 'jpg' ? 'Still, refreshed' : 'Live video']), camera: { type, still: direct(r.feed_url), stream: direct(r.stream_url), page: web(r.external_url) }, links: link('Operator page', r.external_url) };
    },
  },

  live_news: {
    ttl: 24 * 3600_000,
    fetch: async () => (await route('/api/live-news')).feeds ?? [],
    item: r => base(str(r.id), str(r.name), line(r.city, country(r.country)), 'tv', at(r.lat, r.lng), {}),
    detail: r => ({ facts: facts(['From', line(r.city, country(r.country))], ['Kind', sentence(str(r.category))]), camera: r.embed_allowed ? { type: 'iframe' as const, stream: web(r.url) } : undefined, links: link('Watch', str(r.url).replace(/youtube\.com\/embed\/live_stream\?channel=([\w-]+).*/, 'youtube.com/channel/$1/live')) }),
  },

  infrastructure: {
    ttl: 15 * MIN, keep: true,
    fetch: async () => (await route('/api/infrastructure')).infrastructure ?? [],
    item: r => base(str(r.id), str(r.name), line(r.city, r.country), 'nuclear', at(r.lat, r.lng), { poi: /SEISMIC/.test(str(r.status)), rank: num(r.capacityMW) }),
    detail: r => ({ facts: facts(['Status', sentence(str(r.status))], ['Reactors', num(r.reactors) || ''], ['Capacity', num(r.capacityMW) ? `${int(num(r.capacityMW)!)} MW` : ''], ['Operator', r.owner], ['Place', line(r.city, r.country)]), links: link('More', r.sourceUrl) }),
  },

  ports: {
    ttl: 30 * MIN,
    fetch: async () => (await route('/api/maritime')).ports ?? [],
    item: r => base(str(r.name), str(r.name), line(country(r.country), r.throughput), 'port', at(r.lat, r.lng), { rank: num(r.rank) ? 100 - num(r.rank)! : 0, size: num(r.rank) ? 0.6 : 0.3 }),
    detail: r => ({ facts: facts(['Kind', sentence(str(r.type))], ['Traffic', r.throughput ? `${r.throughput} a year` : ''], ['World rank', r.rank], ['Country', country(r.country)], ...nearby(r, 50)) }),
  },
  chokepoints: {
    ttl: 30 * MIN,
    fetch: async () => (await route('/api/maritime')).chokepoints ?? [],
    item: r => base(str(r.name), str(r.name), line(r.share, `${sentence(str(r.risk))} risk`), 'choke', at(r.lat, r.lng), { poi: r.risk === 'CRITICAL' || r.risk === 'HIGH', size: 0.7, rank: ['LOW', 'MODERATE', 'ELEVATED', 'HIGH', 'CRITICAL'].indexOf(r.risk) }),
    detail: r => ({ facts: facts(['Carries', r.share], ['Risk', `${sentence(str(r.risk))} (set by hand)`], ...nearby(r, 100)) }),
  },

  malware: {
    ttl: 10 * MIN, keep: true,
    fetch: async () => (await route('/api/malware', { timeoutMs: 60_000 })).threats ?? [],
    item: r => base(str(r.id), str(r.malware) || 'Malware server', line(r.city, country(r.country), r.as_name), 'server', at(r.lat, r.lng), { time: when(r.last_seen), rank: when(r.last_seen) }),
    detail: r => ({ facts: facts(['Address', r.ip], ['Port', r.port], ['Kind', sentence(str(r.threat_type))], ['Hosted by', r.as_name], ['Hosted in', line(r.city, country(r.country))], ['First listed', r.first_seen], ['Last listed', r.last_seen], ['Source', r.source]), links: link('Report', r.reference) }),
  },
  cyber_attacks: {
    ttl: 10 * MIN, keep: true,
    fetch: async () => (await route('/api/cyber-attacks')).indicators ?? [],
    item: r => base(str(r.id), str(r.malware) || 'Botnet server', line(sentence(str(r.status)), country(r.country)), 'server', at(r.lat, r.lng), { poi: r.status === 'online', rank: r.status === 'online' ? 2 : 1 }),
    detail: r => ({ facts: facts(['Address', r.ip], ['Port', r.port], ['Status', sentence(str(r.status))], ['Hosted by', r.as_name], ['Hosted in', line(r.city, country(r.country), r.location_precision === 'country' ? 'placed at the middle of the country' : '')], ['First seen', date(r.first_seen)], ['Last online', date(r.last_online)], ['Source', r.source]) }),
  },
  cf_outages: {
    ttl: 10 * MIN,
    fetch: async () => (await route('/api/cloudflare-radar')).outages ?? [],
    item: r => base(str(r.id), `${str(r.country_name)} outage`, line(r.scope, r.cause, r.ongoing ? 'Ongoing' : 'Over'), 'outage', at(r.lat, r.lng), { poi: !!r.ongoing, time: when(r.start), rank: r.ongoing ? 2 : 1 }),
    detail: r => ({ text: plain(r.description), facts: facts(['Where', line(r.country_name, r.scope)], ['Cause', sentence(str(r.cause))], ['Kind', sentence(str(r.event_type))], ['Began', date(r.start)], ['Ended', r.ongoing ? 'Still going on' : date(r.end)], ['Source', 'Cloudflare Radar']), links: link('More', r.url) }),
  },
  cf_attacks: {
    ttl: 10 * MIN,
    fetch: async () => (await route('/api/cloudflare-radar')).attack_origins ?? [],
    item: r => base(`o-${str(r.country)}`, str(r.country_name), `${(num(r.share) ?? 0).toFixed(1)}% of attack traffic`, 'origin', at(r.lat, r.lng), { size: Math.min(1, (num(r.share) ?? 0) / 20), rank: num(r.share) }),
    detail: r => ({ facts: facts(['Share', `${(num(r.share) ?? 0).toFixed(2)}% of network-layer attack traffic seen by Cloudflare`], ['Note', 'Where the traffic leaves from, not who is behind it'], ['Source', 'Cloudflare Radar']) }),
  },
};

function picture(r: Raw): string | undefined {
  return web(r.media?.thumb);
}
function nearby(r: Raw, within: number): [string, unknown][] {
  const ships = sea.all().filter(s => km(s, r as any) < within);
  return ships.length ? [['Ships within ' + within + ' km', ships.length], ['Of them, stopped', ships.filter(s => s.knots < 0.5).length]] : [];
}

/**
 * The camera catalogue. A copy built on GitHub ships with every release, so
 * eleven thousand cameras are there on first launch; the operators are only
 * asked again, a region at a time, when the copy cannot be had.
 */
async function cameras(): Promise<Raw[]> {
  const from = env().CAMERAS_URL;
  if (from) {
    try {
      const res = await fetch(from, { signal: AbortSignal.timeout(40_000) });
      const packed = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
      const body = packed && JSON.parse(strFromU8(packed[0] === 0x1f && packed[1] === 0x8b ? gunzipSync(packed) : packed));
      if (body?.cameras?.length > 100) return body.cameras;
    } catch { /* fall through to the operators */ }
  }
  const v = lastView, c = v ? middle(v) : { lat: 40, lng: -74 };
  const got = (await route(`/api/cctv?lat=${c.lat}&lng=${c.lng}&radius=10`, { timeoutMs: 80_000 })).cameras ?? [];
  const had = new Map((held.get('cctv')?.entries ?? []).map(e => [e.item.id, e.raw]));
  for (const r of got as Raw[]) had.set(str(r.id), r);
  if (!had.size) throw new Error('No camera operator answered');
  return [...had.values()];
}

/* ───────────── What is held ───────────── */

interface Held { at: number; entries: Entry[]; index: Map<string, Entry>; rows: Raw[]; error?: string; tried: number }
const held = new Map<string, Held>();
const fetching = new Map<string, Promise<void>>();
let lastView: View | null = null;

function hold(key: string, rows: Raw[], at: number, error?: string) {
  const s = SOURCES[key], entries: Entry[] = [], index = new Map<string, Entry>();
  rows.forEach((raw, i) => { const item = s.item(raw, i); if (item && !index.has(item.id)) { const e = { item, raw }; entries.push(e); index.set(item.id, e); } });
  held.set(key, { at, entries, index, rows, error, tried: Date.now() });
}
async function get(key: string): Promise<void> {
  const s = SOURCES[key];
  try {
    const rows = await s.fetch();
    const had = held.get(key);
    // An empty answer where there was a full one is a source having a bad minute.
    if (!rows.length && had?.rows.length && Date.now() - had.at < 6 * 3600_000) { had.error = 'The source sent nothing new'; had.tried = Date.now(); }
    else { hold(key, rows, Date.now()); if (s.keep && rows.length) save(`layer-${key}.json`, { at: Date.now(), rows }); }
  } catch (e) {
    const had = held.get(key);
    if (had) { had.error = said(e); had.tried = Date.now(); } else throw e;
  }
}
async function want(key: string): Promise<Held> {
  const s = SOURCES[key];
  if (!held.has(key) && s.keep) {
    const kept = await load<{ at: number; rows: Raw[] }>(`layer-${key}.json`);
    if (kept?.rows?.length && !held.has(key)) { hold(key, kept.rows, kept.at); held.get(key)!.tried = 0; }
  }
  const have = held.get(key);
  // After a failure, wait half a minute before asking again rather than the whole term.
  const due = !have || (Date.now() - have.at > s.ttl && Date.now() - have.tried > 30_000);
  if (due) {
    let job = fetching.get(key);
    if (!job) { job = get(key).finally(() => { fetching.delete(key); tell({ type: 'layer', key }); }); fetching.set(key, job); }
    if (!have) await job; else job.catch(() => {});
  }
  return held.get(key)!;
}
/** The rows a source holds, loading them if need be: what search, the feed and the assistant read. */
export const rowsOf = async (key: string) => (await want(key)).rows;
export const rowsHeld = (key: string): Raw[] | null => held.get(key)?.rows ?? null;
export const itemsHeld = (key: string): Item[] => held.get(key)?.entries.map(e => e.item) ?? [];
export const status = (key: string) => { const h = held.get(key); return h ? { at: h.at, count: h.entries.length, error: h.error } : null; };

/* ───────────── One layer, for the map ───────────── */

export interface LayerAnswer {
  key: string;
  /** GeoJSON, as text the map reads directly. */
  geojson: string;
  /** In view, and held in all. */
  shown: number; total: number;
  at: number;
  /** Why it may be old or partial. */
  note?: string;
}
const AIR: Record<string, air.Class> = { flights: 'commercial', jets: 'jet', private: 'private', military: 'military' };
const SKY: Record<string, sky.Class> = { sat_science: 'science', sat_military: 'military', sat_navigation: 'navigation', sat_earth: 'earth', sat_comms: 'comms' };

/** Altitude reports come in steps of 25 feet; metres and back would show 36,001. */
const feet = (m: number) => int(Math.round(m * 3.28084 / 25) * 25);
const planeItem = (p: air.Plane): Item => {
  const r = p.raw, em = air.emergency(p), alt = num(r.alt) ?? 0;
  return { id: p.hex, title: str(r.callsign) || p.hex, note: line(em, r.model, alt ? `${feet(alt)} ft` : r.grounded ? 'On the ground' : ''), kind: r.aircraft_category === 'heli' ? 'heli' : r.category === 'military' ? 'military' : r.category === 'commercial' ? 'plane' : 'light', ...air.position(p), heading: num(r.heading) ?? 0, size: r.category === 'commercial' ? 0.6 : 0.45, poi: !!em, rank: em ? 1e6 : alt, time: p.seen };
};
const satItem = (s: sky.Sat, w: sky.Fix): Item => ({ id: s.id, title: s.name, note: line(s.mission, `${int(w.alt)} km up`), kind: s.mission === 'Space station' ? 'station' : 'sat', lat: w.lat, lng: w.lng, size: sky.isStation(s) ? 1 : 0.35, rank: sky.isStation(s) ? 1e6 : -w.alt });
const shipItem = (s: sea.Ship): Item => ({ id: s.id, title: s.name || `MMSI ${s.id}`, note: line(s.kind, s.knots >= 0.5 ? `${s.knots.toFixed(1)} kn` : 'Stopped', s.to && `to ${s.to}`), kind: 'ship', ...sea.position(s), heading: s.course, size: 0.4, rank: s.knots, time: s.seen });

async function items(key: string, v: View): Promise<{ items: Item[]; at: number; note?: string }> {
  if (AIR[key]) {
    const cls = AIR[key], job = air.refresh(v, new Set([cls]));
    if (air.empty()) await job.catch(() => {}); else job.catch(() => {});
    return { items: air.inClass(cls).map(planeItem), at: air.state.at, note: air.state.note };
  }
  if (SKY[key]) {
    const { sats, at, error } = await sky.satellites(SKY[key]);
    const now = Date.now(), out: Item[] = [];
    const stations = sats.filter(sky.isStation).map(s => sky.where(s, now)).filter(w => w !== null);
    for (const s of sats) {
      const w = sky.where(s, now);
      // Craft docked to a station would only bury it.
      if (w && (sky.isStation(s) || !stations.some(x => km(x, w) < 60 && Math.abs(x.alt - w.alt) < 30))) out.push(satItem(s, w));
    }
    return { items: out, at, note: error };
  }
  if (key === 'ships') {
    const k = env().AIS_KEY;
    if (!k) return { items: [], at: 0, note: 'Needs your free aisstream.io key, in Settings' };
    if (sea.tooWide(v)) return { items: sea.all().map(shipItem), at: sea.state.at, note: 'Zoom in for live ships' };
    sea.watch(v, k);
    return { items: sea.all().map(shipItem), at: sea.state.at, note: sea.state.note };
  }
  if (key === 'transit') return transit(v);
  if (key === 'wind') return wind(v);
  if (key.startsWith('cf_') && !env().CLOUDFLARE_API_TOKEN) return { items: [], at: 0, note: 'Needs a free Cloudflare token, in Settings' };
  const h = await want(key);
  return { items: h.entries.map(e => e.item), at: h.at, note: h.error };
}

let transitHeld: { at: number; rows: Raw[]; feeds: Record<string, string>; note?: string } = { at: 0, rows: [], feeds: {} };
let transitBusy = false;
async function transit(v: View) {
  if (Date.now() - transitHeld.at > 15_000 && !transitBusy && v.zoom >= 8) {
    transitBusy = true;
    try {
      const r = await route(`/api/transit?bbox=${[wrap(v.west), v.south, wrap(v.east), v.north].map(x => x.toFixed(4)).join(',')}`, { timeoutMs: 30_000 });
      transitHeld = { at: Date.now(), rows: r.vehicles ?? [], feeds: Object.fromEntries(((r.feeds ?? []) as Raw[]).map(f => [str(f.id), str(f.provider)])), note: r.vehicles?.length ? undefined : 'No operator here publishes live positions' };
    } catch (e) { transitHeld.note = said(e); } finally { transitBusy = false; }
  }
  return { items: transitHeld.rows.map(transitItem).filter(i => i !== null), at: transitHeld.at, note: v.zoom < 8 ? 'Zoom in to a city' : transitHeld.note };
}
const MODE: Record<string, string> = { tram: 'tram', metro: 'train', rail: 'train', ferry: 'ship' };
const transitItem = (r: Raw) => base(`${r.f}/${r.id}`, str(r.name) || str(r.route) || str(r.label) || 'Vehicle', line(r.mode && r.mode !== 'unknown' ? sentence(str(r.mode)) : '', transitHeld.feeds[str(r.f)], num(r.s) ? `${Math.round(num(r.s)! * 3.6)} km/h` : ''), MODE[str(r.mode)] ?? 'bus', at(r.lat, r.lng), { heading: num(r.b), size: 0.4, time: when(r.t) });

let windHeld: { at: number; field: Raw } | null = null;
let windJob: Promise<void> | null = null;
async function wind(v: View) {
  if (!windHeld || Date.now() - windHeld.at > 60 * MIN) {
    windJob ??= (async () => {
      const w = await route('/api/wind');
      const now = Date.now();
      const t = (w.times as string[]).reduce((a, b) => (Math.abs(Date.parse(b) - now) < Math.abs(Date.parse(a) - now) ? b : a));
      windHeld = { at: now, field: await route(`/api/wind?run=${encodeURIComponent(w.run)}&t=${encodeURIComponent(t)}`, { timeoutMs: 60_000 }) };
    })().finally(() => { windJob = null; });
    if (!windHeld) await windJob; else windJob.catch(() => {});
  }
  const f = windHeld!.field, out: Item[] = [];
  const width = Math.min(360, v.east - v.west), step = Math.max(0.25, width / 9);
  for (let lat = Math.ceil(Math.max(-80, v.south) / step) * step; lat <= Math.min(80, v.north); lat += step) {
    for (let x = Math.ceil(v.west / step) * step; x < v.west + width; x += step) {
      const lng = wrap(x), i = Math.round((((lng - f.lo1) % 360) + 360) % 360 / f.dx) % f.ni, j = Math.round((f.la1 - lat) / f.dy);
      const u = f.u[j * f.ni + i], w = f.v[j * f.ni + i];
      if (!Number.isFinite(u) || !Number.isFinite(w)) continue;
      const ms = Math.hypot(u, w);
      out.push({ id: `${lat.toFixed(2)},${lng.toFixed(2)}`, title: `${Math.round(ms * 3.6)} km/h`, note: 'Wind at the surface', kind: 'wind', lat, lng, heading: (Math.atan2(u, w) * 180 / Math.PI + 360) % 360, size: Math.min(1, ms / 25), poi: ms >= 24.5, rank: ms });
    }
  }
  return { items: out, at: windHeld!.at };
}

/** At most one marker to a patch of screen, the one that matters most: a wide view stays readable. */
export function thin(list: Item[], v: View, cap = 1500): Item[] {
  if (list.length <= 150 && v.zoom >= 3) return list;
  // The world is 512 points wide at zoom 0; a patch is 16 points.
  const cell = 360 / (512 * 2 ** v.zoom / 16), best = new Map<string, Item>();
  for (const i of list) {
    const k = `${Math.floor(i.lng / cell)},${Math.floor(i.lat / cell)}`, b = best.get(k);
    if (!b || (i.poi ? 1 : 0) > (b.poi ? 1 : 0) || (!!i.poi === !!b.poi && (i.rank ?? 0) > (b.rank ?? 0))) best.set(k, i);
  }
  const out = [...best.values()];
  return out.length <= cap ? out : out.sort((a, b) => Number(!!b.poi) - Number(!!a.poi) || (b.rank ?? 0) - (a.rank ?? 0)).slice(0, cap);
}
const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
const feature = (key: string, i: Item) => ({ type: 'Feature', id: i.id, geometry: { type: 'Point', coordinates: [r5(i.lng), r5(i.lat)] }, properties: { id: i.id, layer: key, title: i.title.slice(0, 80), kind: i.kind, heading: Math.round(i.heading ?? 0), size: Math.round((i.size ?? 0.4) * 100) / 100, poi: i.poi ? 1 : 0, rank: i.rank ?? 0 } });
const collection = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });

export async function layer(key: string, v: View): Promise<LayerAnswer> {
  lastView = v;
  const info = LAYERS.find(l => l.key === key);
  if (!info) throw new Error(`No such layer: ${key}`);
  if (info.shape) return shape(key);
  const got = await items(key, v);
  const seen = got.items.filter(i => inView(i, v));
  const shown = key === 'wind' ? seen : thin(seen, v);
  return { key, geojson: collection(shown.map(i => feature(key, i))), shown: seen.length, total: got.items.length, at: got.at, note: got.note };
}

let front: { at: number; json: string; count: number } | null = null;
let cables: { json: string; count: number } | null = null;
async function shape(key: string): Promise<LayerAnswer> {
  if (key === 'day_night') return { key, geojson: collection([{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [sky.night()] }, properties: { layer: key } }]), shown: 1, total: 1, at: Date.now() };
  if (key === 'cables') {
    if (!cables) {
      const c = await load<{ features: Raw[] }>('cables.json');
      const fs = (c?.features ?? []).map(f => ({ type: 'Feature', geometry: f.geometry, properties: { layer: key, id: str(f.properties?.id), title: str(f.properties?.name) } }));
      cables = { json: collection(fs), count: fs.length };
    }
    return { key, geojson: cables.json, shown: cables.count, total: cables.count, at: Date.now() };
  }
  let note: string | undefined;
  if (!front) { const k = await load<NonNullable<typeof front>>('frontlines.json'); if (k?.json) front = k; }
  const had = front as { at: number; json: string; count: number } | null;
  if (!had || Date.now() - had.at > 30 * MIN) {
    try {
      const map = (await route('/api/frontlines')).frontlines?.map;
      const fs = ((map?.features ?? []) as Raw[]).filter(f => /Polygon|LineString/.test(str(f.geometry?.type))).map(f => ({ type: 'Feature', geometry: f.geometry, properties: { layer: key, title: str(f.properties?.name).split('///').pop()?.trim() ?? '' } }));
      if (!fs.length) throw new Error('DeepState did not answer');
      front = { at: Date.now(), json: collection(fs), count: fs.length };
      save('frontlines.json', front);
    } catch (e) { if (!had) throw e; note = said(e); }
  }
  const f = front as unknown as { at: number; json: string; count: number };
  return { key, geojson: f.json, shown: f.count, total: f.count, at: f.at, note };
}

/** What is in view in a layer, as a list: the same things the map shows, readable and reachable by VoiceOver. */
export async function list(key: string, v: View, limit = 100): Promise<Item[]> {
  const got = await items(key, v);
  return got.items.filter(i => inView(i, v, 0)).sort((a, b) => Number(!!b.poi) - Number(!!a.poi) || (b.rank ?? 0) - (a.rank ?? 0)).slice(0, limit);
}

/* ───────────── One thing ───────────── */

export async function detail(key: string, id: string): Promise<Detail> {
  if (AIR[key]) {
    const p = air.plane(id) ?? await air.find('hex', id);
    if (!p) throw new Error('This aircraft is out of range now');
    const r = p.raw, alt = num(r.alt) ?? 0, climb = num(r.climb) ?? 0;
    return {
      ...planeItem(p), layer: key, links: [{ label: 'Track on adsb.fi', url: `https://globe.adsb.fi/?icao=${id}` }],
      facts: facts(['Alert', air.emergency(p)], ['Aircraft', line(r.desc || r.model)], ['Registration', r.registration], ['Altitude', r.grounded ? 'On the ground' : alt ? `${feet(alt)} ft (${int(alt)} m)` : ''], ['Speed', num(r.speed_knots) ? `${Math.round(num(r.speed_knots)!)} kn (${Math.round(num(r.speed_knots)! * 1.852)} km/h)` : ''], ['Climbing', Math.abs(climb) > 200 ? `${climb > 0 ? 'Up' : 'Down'} ${int(Math.abs(climb))} ft/min` : ''], ['Squawk', r.squawk], ['Address', id.toUpperCase()], ['Last heard', ago(p.seen)], ['Source', p.source]),
      follow: r.grounded ? undefined : 'flight', text: air.explained(p),
    };
  }
  if (SKY[key]) {
    const s = await sky.satellite(id), w = s && sky.where(s);
    if (!s || !w) throw new Error('This satellite is not in the catalogue');
    return {
      ...satItem(s, w), layer: key,
      facts: facts(['Mission', s.mission], ['Height', `${int(w.alt)} km`], ['Speed', `${w.speed.toFixed(2)} km/s`], ['One orbit', s.period < 180 ? `${Math.round(s.period)} min` : `${(s.period / 60).toFixed(1)} h`], ['Inclination', `${Number(s.orbit.INCLINATION).toFixed(1)}°`], ['Launched', /^(\d{4})/.exec(s.orbit.OBJECT_ID)?.[1]], ['Catalogue number', s.id], ['Orbit measured', ago(s.epoch)], ['Source', 'CelesTrak']),
      links: [{ label: 'Catalogue entry', url: `https://celestrak.org/satcat/table-satcat.php?CATNR=${s.id}` }], follow: s.period < 700 ? 'pass' : undefined,
    };
  }
  if (key === 'ships') {
    const s = sea.ship(id);
    if (!s) throw new Error('This ship is out of range now');
    return { ...shipItem(s), layer: key, facts: facts(['Kind', s.kind], ['Speed', `${s.knots.toFixed(1)} kn`], ['Course', `${Math.round(s.course)}°`], ['Heading for', s.to], ['MMSI', s.id], ['Last heard', ago(s.seen)], ['Source', 'aisstream.io']), links: [{ label: 'Vessel page', url: `https://www.vesselfinder.com/vessels/details/${s.id}` }] };
  }
  if (key === 'transit') {
    const r = transitHeld.rows.find(x => `${x.f}/${x.id}` === id), i = r && transitItem(r);
    if (!i) throw new Error('This vehicle has left the area');
    return { ...i, layer: key, facts: facts(['Line', r.name || r.route], ['Operator', transitHeld.feeds[str(r.f)]], ['Speed', num(r.s) !== undefined ? `${Math.round(num(r.s)! * 3.6)} km/h` : ''], ['Vehicle', r.label || r.id], ['Last heard', ago(when(r.t))]), links: [] };
  }
  const h = await want(key), e = h.index.get(id);
  if (!e) throw new Error('This is no longer in the feed');
  const d = SOURCES[key].detail(e.raw);
  return { ...e.item, layer: key, ...d, facts: d.facts, links: d.links ?? [] };
}

/** What takes a moment to find out: a flight's route and past track, an orbit, the next passes. */
export interface More { facts: Fact[]; line?: string; route?: { from: Airport; to: Airport; lands: number; departs?: number; km: number; left: number; done: number }; passes?: sky.Pass[] }
export interface Airport extends Point { code: string; city: string; name: string }
const airport = (a: Raw): Airport => ({ code: str(a.iata) || str(a.icao), city: str(a.city) || str(a.name), name: str(a.name), lat: a.lat, lng: a.lng });
const lines = (...sets: { path: [number, number][]; kind: string }[]) => collection(sets.flatMap(s => split(s.path).map(p => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: p.map(([x, y]) => [r5(x), r5(y)]) }, properties: { kind: s.kind } }))));

export async function flightRoute(hex: string): Promise<More['route'] | undefined> {
  const p = air.plane(hex);
  if (!p || !/^[A-Z]{2,3}\d/.test(str(p.raw.callsign))) return undefined;
  const w = air.position(p), r = await route(`/api/flight-route?callsign=${encodeURIComponent(p.raw.callsign)}&icao24=${hex}&lat=${w.lat}&lng=${w.lng}&speed=${num(p.raw.speed_knots) ?? ''}`, { timeoutMs: 15_000 });
  if (!r.found) return undefined;
  const from = airport(r.origin), to = airport(r.destination), left = km(w, to), whole = km(from, to);
  return { from, to, km: whole, left, done: Math.max(0, Math.min(1, 1 - left / Math.max(whole, left, 1))), lands: Date.now() + air.minutesLeft(left, num(p.raw.speed_knots)) * MIN };
}
export async function more(key: string, id: string, home?: Point): Promise<More> {
  if (AIR[key]) {
    const [way, craft] = await Promise.allSettled([flightRoute(id), route(`/api/aircraft?icao24=${id}`, { timeoutMs: 15_000 })]);
    const r = way.status === 'fulfilled' ? way.value : undefined, a: Raw = craft.status === 'fulfilled' ? craft.value : {};
    const p = air.plane(id), now = p && air.position(p), past = ((a.track ?? []) as [number, number][]);
    const sets: { path: [number, number][]; kind: string }[] = [];
    if (past.length > 1) sets.push({ path: now ? [...past, [now.lng, now.lat]] : past, kind: 'past' });
    if (r && now) sets.push({ path: arc(now, r.to), kind: 'ahead' }, ...(past.length > 1 ? [] : [{ path: arc(r.from, now), kind: 'past' }]));
    return { facts: facts(['Operator', a.operator], ['Type', a.model]), route: r, line: sets.length ? lines(...sets) : undefined };
  }
  if (SKY[key]) {
    const s = await sky.satellite(id);
    if (!s) return { facts: [] };
    return { facts: [], line: lines({ path: sky.track(s), kind: 'orbit' }), passes: home ? sky.passes(s, home).slice(0, 8) : undefined };
  }
  return { facts: [] };
}
export function arc(a: Point, b: Point, n = 64): [number, number][] {
  const R = Math.PI / 180, d = km(a, b) / 6371.0088;
  if (d < 1e-6) return [];
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(a.lat * R) * Math.cos(a.lng * R) + B * Math.cos(b.lat * R) * Math.cos(b.lng * R), y = A * Math.cos(a.lat * R) * Math.sin(a.lng * R) + B * Math.cos(b.lat * R) * Math.sin(b.lng * R), z = A * Math.sin(a.lat * R) + B * Math.sin(b.lat * R);
    out.push([Math.atan2(y, x) / R, Math.atan2(z, Math.hypot(x, y)) / R]);
  }
  return out;
}

/* ───────────── The live feed ───────────── */

export interface Story { id: string; layer: string; title: string; source: string; time: number; place?: string; lat?: number; lng?: number; poi?: boolean; url?: string; kind: string }
/** News, official warnings, strong quakes and disaster alerts, newest first. */
export async function feed(): Promise<{ stories: Story[]; at: number; note?: string }> {
  const keys = ['news', 'weather', 'earthquakes', 'incidents'];
  const got = await Promise.allSettled(keys.map(want));
  const out: Story[] = [];
  const day = Date.now() - 24 * 3600_000;
  for (const [i, key] of keys.entries()) {
    const g = got[i];
    if (g.status !== 'fulfilled') continue;
    if (key === 'news') {
      for (const r of g.value.rows) out.push({ id: str(r.id), layer: 'news', title: str(r.title), source: str(r.source_name), time: when(r.published) ?? 0, place: str(r.place?.name ?? r.place?.label) || undefined, ...(at(r.coords?.[0], r.coords?.[1]) ?? {}), poi: (num(r.risk_score) ?? 0) >= 8, url: web(r.link), kind: 'news' });
      continue;
    }
    for (const { item, raw } of g.value.entries) {
      if (key === 'earthquakes' ? (item.rank ?? 0) < 5 : !item.poi && !(key === 'weather' && raw.levelText === 'Severe' && /tornado|hurricane|tsunami|flash flood/i.test(item.title))) continue;
      if ((item.time ?? 0) < day && key !== 'incidents') continue;
      out.push({ id: item.id, layer: key, title: key === 'earthquakes' ? `Magnitude ${raw.magnitude?.toFixed?.(1)} earthquake, ${str(raw.place)}` : key === 'incidents' ? plain(raw.name) || item.title : plain(raw.title) || item.title, source: key === 'earthquakes' ? str(raw.source) : key === 'incidents' ? 'GDACS' : str(raw.provider), time: item.time ?? g.value.at, lat: item.lat, lng: item.lng, poi: item.poi, kind: item.kind });
    }
  }
  if (!out.length) { const bad = got.find(g => g.status === 'rejected') as PromiseRejectedResult | undefined; if (bad) throw bad.reason; }
  const news = got[0].status === 'fulfilled' ? got[0].value : null;
  return { stories: out.sort((a, b) => b.time - a.time).slice(0, 250), at: news?.at ?? Date.now(), note: news ? news.error : 'News did not load' };
}

/* ───────────── Search ───────────── */

export interface Hit { title: string; note: string; lat: number; lng: number; zoom?: number; layer?: string; id?: string; kind: string }
export async function search(text: string, v: View | null): Promise<Hit[]> {
  const q = text.trim(), fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (q.length < 2) return [];
  const words = fold(q).split(/\s+/), hits: Hit[] = [];
  const pair = /^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(q), here = pair && at(pair[1], pair[2]);
  if (here) return [{ title: `${here.lat}, ${here.lng}`, note: 'Coordinates', ...here, zoom: 10, kind: 'place' }];
  const match = (i: Item) => { const hay = fold(`${i.title} ${i.note}`); return words.every(w => hay.includes(w)); };
  const code = q.replace(/[\s-]/g, '').toUpperCase();
  for (const [key, cls] of Object.entries(AIR)) for (const p of air.inClass(cls)) if (str(p.raw.callsign).startsWith(code) || str(p.raw.registration).replace('-', '') === code) hits.push({ ...pick(planeItem(p)), layer: key });
  for (const s of sky.loadedSatellites()) if (words.every(w => fold(`${s.name} ${s.orbit.OBJECT_NAME} ${s.id}`).includes(w))) { const w = sky.where(s); if (w) hits.push({ ...pick(satItem(s, w)), layer: Object.keys(SKY).find(k => SKY[k] === s.cls) }); if (hits.length > 12) break; }
  for (const s of sea.all()) if (fold(s.name).includes(fold(q)) || s.id === q) hits.push({ ...pick(shipItem(s)), layer: 'ships' });
  for (const [key, h] of held) for (const e of h.entries) if (key !== 'fires' && match(e.item)) { hits.push({ ...pick(e.item), layer: key }); if (hits.length > 60) break; }
  const jobs: Promise<Hit[]>[] = [places(q, v)];
  // Something shaped like a flight number is looked up wherever it is flying.
  if (/^[A-Z]{2,3}\d{1,4}[A-Z]?$/.test(code) && !hits.some(h => h.title === code)) jobs.push(air.find('callsign', code).then(p => (p ? [{ ...pick(planeItem(p)), layer: Object.keys(AIR).find(k => AIR[k] === p.raw.category) }] : [])));
  const got = await Promise.allSettled(jobs);
  const named = got[0].status === 'fulfilled' ? got[0].value as Hit[] : [], flights = got[1]?.status === 'fulfilled' ? got[1].value : [];
  return [...flights, ...hits.slice(0, 8), ...named, ...hits.slice(8, 30)].filter(h => h.title && Number.isFinite(h.lat) && Number.isFinite(h.lng));
}
const pick = (i: Item): Hit => ({ title: i.title, note: i.note, lat: i.lat, lng: i.lng, id: i.id, kind: i.kind });
/** Places by name, from Apple's own map search on the phone. */
async function places(q: string, v: View | null): Promise<Hit[]> {
  const near = v && v.zoom > 4 ? middle(v) : null;
  const found = JSON.parse(await host.places(q, near?.lat, near?.lng)) as { name: string; note: string; lat: number; lng: number; zoom: number }[];
  return found.slice(0, 6).map(p => ({ title: p.name, note: p.note, lat: p.lat, lng: p.lng, zoom: p.zoom, kind: 'place' }));
}
export const geocode = async (q: string) => (await places(q, null).catch(() => []))[0] ?? null;
