import { converse } from '../../../../src/lib/oi/assist/agent';
import { FIND_LAYERS, LAYERS as THEIRS, SOURCES } from '../../../../src/lib/oi/assist/catalog';
import { runCall, type Card, type Site } from '../../../../src/lib/oi/assist/tools';
import type { AssistMessage, Call, Mode } from '../../../../src/lib/oi/assist/protocol';
import * as air from './air';
import * as forecast from './forecast';
import * as sea from './ships';
import * as sky from './sky';
import { geocode, rowsHeld, rowsOf } from './layers';
import { middle, route, said, tell, type Raw, type View } from './kit';

/**
 * Osiris's assistant, run here: it moves the map, switches layers, searches
 * the live data and starts forecasts, on the reader's own model key.
 */

/** The website's layer names, and the app's. */
const SAME: Record<string, string[]> = {
  flights: ['flights'], private: ['private'], jets: ['jets'], military: ['military'], maritime: ['ships', 'ports', 'chokepoints'], transit: ['transit'],
  satellites: ['sat_science', 'sat_earth', 'sat_military'], cctv: ['cctv'], live_news: ['live_news'], earthquakes: ['earthquakes'], fires: ['fires'], weather: ['weather'],
  infrastructure: ['infrastructure'], global_incidents: ['incidents'], alert_pins: ['news'], war_alerts: ['war_zones'], day_night: ['day_night'], cables: ['cables'],
  live_clouds: ['clouds'], terrain_3d: ['relief'], cyber_attacks: ['cyber_attacks'], gdelt_events: ['gdelt_events'], cf_outages: ['cf_outages'], malware: ['malware'],
};
/** The website's data keys, and which of the app's sources fills each. */
const KEYS: Record<string, string> = { earthquakes: 'earthquakes', gdelt: 'incidents', weather_events: 'weather', fires: 'fires', cameras: 'cctv', maritime_ports: 'ports', maritime_chokepoints: 'chokepoints' };

let view: View = { west: -180, south: -60, east: 180, north: 75, zoom: 1 };
let on = new Set<string>();
let markets: Raw | null = null;
let history: AssistMessage[] = [];
let running: AbortController | null = null;
export const look = (v: View, layers: string[]) => { view = v; on = new Set(layers); };

const planes = (...c: air.Class[]) => { const l = c.flatMap(air.inClass).map(p => ({ ...p.raw, ...air.position(p) })); return l.length ? l : undefined; };
function data(): Record<string, unknown> {
  const d: Record<string, unknown> = {
    commercial_flights: planes('commercial'), private_flights: planes('private'), private_jets: planes('jet'), military_flights: planes('military'),
    maritime_ships: sea.all().map(s => ({ mmsi: s.id, name: s.name, lat: s.lat, lng: s.lng, type: s.kind, destination: s.to, speed: s.knots })),
    news: rowsHeld('news')?.map(r => ({ ...r, place: r.coords ? { ...r.place, lat: r.coords[0], lng: r.coords[1] } : r.place })),
    markets,
  };
  const sats = sky.loadedSatellites();
  if (sats.length) d.satellites = sats.flatMap(s => { const w = sky.where(s); return w ? [{ noradId: s.id, name: s.name, lat: w.lat, lng: w.lng, alt: Math.round(w.alt), category: s.cls, mission: s.mission }] : []; });
  for (const [k, mine] of Object.entries(KEYS)) d[k] = rowsHeld(mine) ?? undefined;
  return d;
}
/** Starts loading what a layer shows, whether or not the map asks for it. */
function fill(theirs: string) {
  for (const k of SAME[theirs] ?? []) {
    if (Object.values(KEYS).includes(k) || k === 'news') rowsOf(k).catch(() => {});
    else if (k.startsWith('sat_')) sky.satellites(k.slice(4) as sky.Class).catch(() => {});
    else if (['flights', 'private', 'jets', 'military'].includes(k)) air.refresh(view, new Set(['commercial', 'private', 'jet', 'military'])).catch(() => {});
  }
}
const site = (key: forecast.Key, may: boolean): Site => ({
  data,
  view: () => ({ ...middle(view), zoom: view.zoom, projection: 'mercator', style: on.has('imagery') ? 'satellite' : 'dark', bounds: view }),
  layers: () => Object.fromEntries(Object.keys(THEIRS).filter(k => SAME[k]).map(k => [k, SAME[k].some(m => on.has(m))])),
  flyTo: (lat, lng, zoom) => tell({ type: 'fly', lat, lng, zoom: zoom ?? null }),
  setLayers(add, drop) {
    const a = add.flatMap(k => SAME[k] ?? []), b = drop.flatMap(k => SAME[k] ?? []);
    a.forEach(k => on.add(k)); b.forEach(k => on.delete(k));
    add.forEach(fill);
    tell({ type: 'layers', on: a, off: b });
  },
  highlight: h => tell({ type: 'mark', points: h?.points ?? [], area: h?.area ?? null }),
  openPanel: panel => tell({ type: 'open', panel }),
  setView: v => { if (v.style) tell({ type: 'layers', on: v.style === 'satellite' ? ['imagery'] : [], off: v.style === 'dark' ? ['imagery'] : [] }); },
  async geocode(q) { const p = await geocode(q); return p ? { name: p.title, lat: p.lat, lng: p.lng, kind: (p.zoom ?? 10) <= 5 ? 'country' : (p.zoom ?? 10) >= 14 ? 'street' : 'city' } : null; },
  async forecast(question, depth) {
    if (!may) return { ok: false, error: 'A forecast starts only when the reader asks for one: they can say "forecast…"' };
    try { const f = await forecast.start(question, depth, key); tell({ type: 'open', panel: 'forecast', id: f.id }); return { ok: true, id: f.id }; } catch (e) { return { ok: false, error: said(e) }; }
  },
});

export interface Act { tool: string; note: string; ok?: boolean }
/** One turn. The app hears each step as it happens; the answer comes back whole. */
export async function send(text: string, key: forecast.Key): Promise<{ says: string[]; acts: Act[]; cards: Card[]; error?: string }> {
  if (running) throw new Error('Still answering the last one');
  const ctrl = (running = new AbortController());
  const out: { says: string[]; acts: Act[]; cards: Card[]; error?: string } = { says: [], acts: [], cards: [] };
  const heard = () => tell({ type: 'assist', turn: out });
  const may = /\b(forecast|predict|odds|probab|chance|likely|likelihood|will)\b/i.test(text);
  if (/\b(market|price|stock|oil|gold|bitcoin|btc|dollar|s&p|index)/i.test(text)) markets ??= await route('/api/markets', { timeoutMs: 20_000 }).catch(() => null);
  const s = site(key, may);
  try {
    history = await converse(history.slice(-24), text, 'auto' as Mode, {
      signal: ctrl.signal,
      context: () => {
        const d = data(), v = s.view(), l = s.layers();
        return { now: '', view: { lat: v.lat, lng: v.lng, zoom: v.zoom, projection: v.projection, style: v.style }, layersOn: Object.keys(l).filter(k => l[k]), loaded: Object.fromEntries(FIND_LAYERS.map(f => [f, SOURCES[f].keys.reduce((n, k) => n + (Array.isArray(d[k]) ? (d[k] as unknown[]).length : 0), 0)])), forecast: null };
      },
      step: async (messages, context, signal) => {
        const { step } = await route<{ step: { say?: string; actions?: Call[]; done?: boolean } }>('/api/oi/assist', {
          method: 'POST', signal, body: JSON.stringify({ messages, context }),
          headers: { 'content-type': 'application/json', 'x-oi-provider': key.provider, ...(key.key ? { 'x-oi-key': key.key } : {}), ...(key.model ? { 'x-oi-model': key.model } : {}) },
        });
        return { say: step.say ?? '', calls: Array.isArray(step.actions) ? step.actions : [], done: step.done !== false };
      },
      exec: async (call, signal) => {
        if (call.tool === 'markets') markets ??= await route('/api/markets', { timeoutMs: 20_000 }).catch(() => null);
        if (call.tool === 'find') { const f = SOURCES[String(call.args.layer) as keyof typeof SOURCES]; (f?.layers.length ? f.layers : ['alert_pins']).forEach(fill); }
        return runCall(call, s, signal);
      },
      onProgress: p => {
        if (p.type === 'step') { if (p.say) out.says.push(p.say); }
        else { out.acts.push({ tool: p.outcome.result.tool, note: p.outcome.result.summary, ok: p.outcome.result.ok }); if (p.outcome.card) out.cards.push(p.outcome.card); }
        heard();
      },
    });
  } catch (e) { out.error = ctrl.signal.aborted ? 'Stopped' : said(e); } finally { running = null; }
  return out;
}
export const stop = () => running?.abort();
export const clear = () => { history = []; };
