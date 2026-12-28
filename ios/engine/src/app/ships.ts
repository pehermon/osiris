import { host } from '../shims/host';
import { ahead, num, reach, str, type Point, type Raw, type View } from './kit';

/** Ships in the area on screen, over a socket the app holds open while the layer is on. Needs the reader's own free key. */
export interface Ship { id: string; name: string; lat: number; lng: number; knots: number; course: number; kind: string; to: string; flag?: string; seen: number }
const ships = new Map<string, Ship>();
let open = false, key = '', asked = '', timer: ReturnType<typeof setTimeout> | undefined, wanted: View | null = null, idle: ReturnType<typeof setTimeout> | undefined;
export const state: { at: number; note?: string } = { at: 0 };
const ID = 'ais';

const KIND = (t: number) => (t >= 80 && t < 90 ? 'Tanker' : t >= 70 && t < 80 ? 'Cargo' : t >= 60 && t < 70 ? 'Passenger' : t === 35 ? 'Military' : t === 30 ? 'Fishing' : t === 36 || t === 37 ? 'Pleasure craft' : t >= 40 && t < 50 ? 'High-speed craft' : t === 52 || t === 31 || t === 32 ? 'Tug' : t === 51 ? 'Search and rescue' : '');

function subscribe() {
  if (!open || !wanted) return;
  const v = wanted, pad = 0.2, dy = (v.north - v.south) * pad, dx = (v.east - v.west) * pad, c = (x: number, m: number) => Math.max(-m, Math.min(m, x));
  const box = [[c(v.south - dy, 90), c(v.west - dx, 180)], [c(v.north + dy, 90), c(v.east + dx, 180)]];
  const text = JSON.stringify({ APIKey: key, BoundingBoxes: [box], FilterMessageTypes: ['PositionReport', 'ShipStaticData', 'StandardClassBPositionReport'] });
  if (text === asked) return;
  asked = text;
  host.socket(ID, 'send', text);
}
export function watch(v: View, apiKey: string) {
  wanted = v;
  // Nobody has looked at the layer for a while: let the socket go.
  clearTimeout(idle);
  idle = setTimeout(stop, 30_000);
  if (!open && !timer) { key = apiKey; asked = ''; host.socket(ID, 'open', 'wss://stream.aisstream.io/v0/stream'); timer = setTimeout(() => { timer = undefined; }, 15_000); return; }
  if (apiKey !== key) { stop(); return; }
  clearTimeout(settle);
  settle = setTimeout(subscribe, 700);
}
let settle: ReturnType<typeof setTimeout> | undefined;
export function stop() { if (open) host.socket(ID, 'close'); open = false; asked = ''; }

export function heard(what: string, data: string) {
  if (what === 'open') { open = true; clearTimeout(timer); timer = undefined; subscribe(); return; }
  if (what === 'close') { open = false; asked = ''; if (data) state.note = data; return; }
  let m: Raw;
  try { m = JSON.parse(data); } catch { return; }
  if (m.error) { state.note = str(m.error); return; }
  const id = str(m.MetaData?.MMSI);
  if (!id) return;
  state.at = Date.now(); state.note = undefined;
  const s = ships.get(id) ?? { id, name: '', lat: NaN, lng: NaN, knots: 0, course: 0, kind: '', to: '', seen: 0 };
  s.name = str(m.MetaData?.ShipName) || s.name;
  const p = m.Message?.PositionReport ?? m.Message?.StandardClassBPositionReport, d = m.Message?.ShipStaticData;
  if (p) {
    const h = num(p.TrueHeading);
    Object.assign(s, { lat: p.Latitude, lng: p.Longitude, knots: num(p.Sog) ?? 0, course: h !== undefined && h < 360 ? h : num(p.Cog) ?? 0, seen: Date.now() });
  }
  if (d) { s.kind = KIND(num(d.Type) ?? 0) || s.kind; s.to = str(d.Destination).replace(/@+$/, '').trim() || s.to; s.name = str(d.Name).replace(/@+$/, '').trim() || s.name; }
  ships.set(id, s);
  if (ships.size > 8000) for (const [k, x] of ships) if (Date.now() - x.seen > 6 * 60_000) ships.delete(k);
}

export const all = (now = Date.now()) => [...ships.values()].filter(s => Number.isFinite(s.lat) && now - s.seen < 10 * 60_000);
export const ship = (id: string) => ships.get(id);
export const position = (s: Ship, now = Date.now()): Point => (s.knots > 1 ? ahead(s, s.course, s.knots * 1.852 * Math.min(now - s.seen, 180_000) / 3_600_000) : s);
export const tooWide = (v: View) => reach(v) > 2500;
