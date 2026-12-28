import { json2satrec, propagate, gstime, eciToGeodetic, eciToEcf, ecfToLookAngles } from 'satellite.js';
import { classifySatellite } from '../../../../src/app/api/satellites/route';
import { ahead, EARTH, km, load, save, said, wrap, type Point } from './kit';

/**
 * Satellites: which are up, where each is now, and when one passes over a place.
 *
 * Each layer downloads only its own CelesTrak groups, at most twice a day:
 * the orbits hold for longer than that and CelesTrak asks to be used gently.
 */
export type Class = 'science' | 'military' | 'navigation' | 'earth' | 'comms';
const GROUPS: Record<Class, string[]> = {
  science: ['stations', 'science'],
  military: ['military', 'radar'],
  navigation: ['gnss'],
  earth: ['weather', 'resource', 'planet'],
  comms: ['starlink', 'oneweb', 'iridium-NEXT', 'intelsat', 'ses'],
};
const KEEP_MS = 12 * 3600_000;

type Orbit = Record<string, string>;
export interface Sat { id: string; name: string; cls: Class; mission: string; rec: any; period: number; epoch: number; orbit: Orbit }
interface Kept { at: number; orbits: Orbit[] }

const groups = new Map<Class, { at: number; sats: Sat[]; error?: string }>();
const byId = new Map<string, Sat>();
const busy = new Map<Class, Promise<void>>();

const COLUMNS = ['OBJECT_NAME', 'OBJECT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'NORAD_CAT_ID', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];
export function readOrbits(csv: string): Orbit[] {
  const [head, ...rows] = csv.trim().split(/\r?\n/);
  const names = head.split(',');
  if (!names.includes('NORAD_CAT_ID')) return [];
  const idx = COLUMNS.map(c => names.indexOf(c));
  return rows.map(r => r.split(',')).filter(c => c.length >= names.length).map(c => Object.fromEntries(COLUMNS.map((n, i) => [n, c[idx[i]] ?? ''])));
}

const TITLES: Record<string, string> = { 'ISS (ZARYA)': 'International Space Station', 'CSS (TIANHE)': 'Tiangong station', HST: 'Hubble Space Telescope' };
function build(orbits: Orbit[], cls: Class): Sat[] {
  const out: Sat[] = [];
  const seen = new Set<string>();
  for (const o of orbits) {
    const id = o.NORAD_CAT_ID;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    try {
      const rec: any = json2satrec(o as any);
      if (rec.error) continue;
      const known = TITLES[o.OBJECT_NAME];
      const mission = cls === 'science' && known ? (o.OBJECT_NAME === 'HST' ? 'Space telescope' : 'Space station') : classifySatellite(o.OBJECT_NAME).mission;
      const sat = { id, name: known ?? o.OBJECT_NAME, cls, mission: mission === 'Unknown' ? '' : mission, rec, period: 1440 / Number(o.MEAN_MOTION), epoch: Date.parse(`${o.EPOCH}Z`), orbit: o };
      out.push(sat);
      byId.set(id, sat);
    } catch { /* an orbit SGP4 cannot model */ }
  }
  return out;
}

async function refresh(cls: Class) {
  const name = `orbits-${cls}.json`;
  if (!groups.has(cls)) {
    const kept = await load<Kept>(name);
    if (kept?.orbits?.length) groups.set(cls, { at: kept.at, sats: build(kept.orbits, cls) });
  }
  const have = groups.get(cls);
  if (have && Date.now() - have.at < KEEP_MS) return;
  const got = await Promise.allSettled(GROUPS[cls].map(async g => {
    const res = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=csv`, { signal: AbortSignal.timeout(45_000) });
    const text = await res.text();
    const orbits = res.ok ? readOrbits(text) : [];
    if (!orbits.length) throw new Error(text.includes('has not updated') ? 'CelesTrak has nothing newer yet' : `CelesTrak answered ${res.status}`);
    return orbits;
  }));
  const orbits = got.flatMap(g => (g.status === 'fulfilled' ? g.value : []));
  const failed = got.find(g => g.status === 'rejected') as PromiseRejectedResult | undefined;
  if (orbits.length) {
    // A group that did not answer keeps the orbits it had.
    const fresh = new Set(orbits.map(o => o.NORAD_CAT_ID));
    const all = failed && have ? [...orbits, ...have.sats.map(s => s.orbit).filter(o => !fresh.has(o.NORAD_CAT_ID))] : orbits;
    const at = failed ? Date.now() - KEEP_MS + 2 * 3600_000 : Date.now();
    groups.set(cls, { at, sats: build(all, cls), error: failed && said(failed.reason) });
    save(name, { at, orbits: all } satisfies Kept);
  } else if (have) {
    // Nothing new: go on with what there is, and ask again in two hours.
    groups.set(cls, { ...have, at: Date.now() - KEEP_MS + 2 * 3600_000, error: failed && said(failed.reason) });
  } else throw new Error(failed ? said(failed.reason) : 'No orbits');
}

export async function satellites(cls: Class): Promise<{ at: number; sats: Sat[]; error?: string }> {
  const have = groups.get(cls);
  if (!have || Date.now() - have.at >= KEEP_MS) {
    let job = busy.get(cls);
    if (!job) { job = refresh(cls).finally(() => busy.delete(cls)); busy.set(cls, job); }
    if (!have) await job; else job.catch(() => {});
  }
  return groups.get(cls)!;
}
/** The satellite with this catalogue number, reading the kept orbits if they are not in memory yet. */
export async function satellite(id: string): Promise<Sat | null> {
  if (!byId.has(id)) for (const cls of ['science', 'military', 'navigation', 'earth', 'comms'] as Class[]) {
    if (!groups.has(cls)) { const kept = await load<Kept>(`orbits-${cls}.json`); if (kept?.orbits?.length) groups.set(cls, { at: kept.at, sats: build(kept.orbits, cls) }); }
    if (byId.has(id)) break;
  }
  return byId.get(id) ?? null;
}
export const loadedSatellites = () => [...groups.values()].flatMap(g => g.sats);
/** A station itself, rather than a craft docked to it. */
export const isStation = (s: Sat) => s.orbit.OBJECT_NAME === 'ISS (ZARYA)' || s.orbit.OBJECT_NAME === 'CSS (TIANHE)';

export interface Fix extends Point { alt: number; speed: number }
export function where(sat: Sat, t = Date.now()): Fix | null {
  const d = new Date(t);
  const pv: any = propagate(sat.rec, d);
  if (!pv?.position || typeof pv.position === 'boolean') return null;
  const g = eciToGeodetic(pv.position, gstime(d));
  const lat = g.latitude * 180 / Math.PI, lng = wrap(g.longitude * 180 / Math.PI);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || g.height < 80 || g.height > 400_000) return null;
  return { lat, lng, alt: g.height, speed: Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z) };
}

/** Half an orbit behind and half ahead, as it runs over the ground. */
export function track(sat: Sat, t = Date.now()): [number, number][] {
  const span = Math.min(sat.period, 1440) * 60_000, out: [number, number][] = [];
  for (let i = -90; i <= 90; i++) { const p = where(sat, t + (span * i) / 180); if (p) out.push([p.lng, p.lat]); }
  return out;
}

/* ───────────── The sun ───────────── */

/** The sun's direction as a unit vector in the frame SGP4 answers in, good to a hundredth of a degree. */
function sun(t: number): [number, number, number] {
  const n = t / 86_400_000 + 2440587.5 - 2451545, r = Math.PI / 180;
  const g = (357.529 + 0.98560028 * n) * r;
  const l = (280.459 + 0.98564736 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r, e = (23.439 - 0.00000036 * n) * r;
  return [Math.cos(l), Math.cos(e) * Math.sin(l), Math.sin(e) * Math.sin(l)];
}
/** The point on Earth with the sun straight overhead. */
export function subsolar(t = Date.now()): Point {
  const [x, y, z] = sun(t);
  return { lat: Math.asin(z) * 180 / Math.PI, lng: wrap((Math.atan2(y, x) - gstime(new Date(t))) * 180 / Math.PI) };
}
const sunHeight = (p: Point, t: number) => 90 - (km(p, subsolar(t)) / EARTH) * 180 / Math.PI;

/** The dark half of the world as one ring. */
export function night(t = Date.now()): [number, number][] {
  const s = subsolar(t), anti = { lat: -s.lat, lng: wrap(s.lng + 180) };
  const edge: [number, number][] = [];
  for (let i = 0; i < 180; i++) { const p = ahead(anti, i * 2, EARTH * Math.PI / 2); edge.push([p.lng, p.lat]); }
  edge.sort((a, b) => a[0] - b[0]);
  const pole = anti.lat > 0 ? 90 : -90;
  return [[-180, pole], [-180, edge[0][1]], ...edge, [180, edge[edge.length - 1][1]], [180, pole], [-180, pole]];
}

/* ───────────── Passes over a place ───────────── */

export interface Pass {
  start: number; peak: number; end: number;
  /** Highest point above the horizon, degrees. */
  height: number;
  from: string; to: string;
  /** The satellite is in sunlight while the sky is dark: it can be seen with the naked eye, if it is bright enough. */
  visible: boolean;
}
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const compass = (rad: number) => COMPASS[Math.round(((rad * 180 / Math.PI + 360) % 360) / 45) % 8];

function look(sat: Sat, home: Point, t: number): { height: number; azimuth: number; lit: boolean } | null {
  const d = new Date(t), pv: any = propagate(sat.rec, d);
  if (!pv?.position || typeof pv.position === 'boolean') return null;
  const p = pv.position, r = Math.PI / 180;
  const a = ecfToLookAngles({ latitude: home.lat * r, longitude: home.lng * r, height: 0 }, eciToEcf(p, gstime(d)));
  const s = sun(t), along = p.x * s[0] + p.y * s[1] + p.z * s[2];
  const off = Math.sqrt(Math.max(0, p.x ** 2 + p.y ** 2 + p.z ** 2 - along ** 2));
  return { height: a.elevation / r, azimuth: a.azimuth, lit: along > 0 || off > EARTH };
}

/** The passes that rise at least `min` degrees above the horizon in the coming days. */
export function passes(sat: Sat, home: Point, from = Date.now(), days = 3, min = 10): Pass[] {
  if (sat.period > 700) return [];
  const out: Pass[] = [], step = 30_000;
  const up = (t: number) => look(sat, home, t)?.height ?? -90;
  /** When it crosses `min`, between a moment below it and one above. */
  const cross = (below: number, above: number) => { for (let i = 0; i < 14; i++) { const m = (below + above) / 2; if (up(m) >= min) above = m; else below = m; } return Math.round(above); };
  let was = up(from) >= min;
  let start = was ? from : 0;
  for (let t = from + step; t <= from + days * 86_400_000; t += step) {
    const is = up(t) >= min;
    if (is && !was) start = cross(t - step, t);
    if (!is && was) {
      const end = cross(t, t - step);
      let peak = start, height = -90, visible = false;
      for (let x = start; x <= end; x += 5000) {
        const l = look(sat, home, x)!;
        if (l.height > height) { height = l.height; peak = x; }
        if (l.lit && !visible) visible = sunHeight(home, x) < -6;
      }
      out.push({ start, peak, end, height: Math.round(height), from: compass(look(sat, home, start)!.azimuth), to: compass(look(sat, home, end)!.azimuth), visible });
    }
    was = is;
  }
  return out;
}
