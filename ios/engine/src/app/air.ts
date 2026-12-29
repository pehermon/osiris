import { classifyFlight, getOpenSkyToken, REGIONS } from '../../../../src/app/api/flights/route';
import { ahead, inView, km, middle, num, reach, said, str, type Point, type Raw, type View } from './kit';

/**
 * Aircraft for the part of the world on screen.
 *
 * The website asks for the whole planet and shows positions up to fifteen
 * minutes old. Here a close view is asked for by itself, every few seconds,
 * and between answers each aircraft is moved along its own course.
 */
export type Class = 'commercial' | 'private' | 'jet' | 'military';
export interface Plane { hex: string; raw: Raw; seen: number; source: string }

const planes = new Map<string, Plane>();
const FI = 'https://opendata.adsb.fi/api';
const AREA_KM = 463;
/** Past this an aircraft's last position says too little to draw. */
const FORGET_MS = 12 * 60_000;

/* adsb.fi allows about one request a second and answers a faster one with an empty list. */
let line: Promise<unknown> = Promise.resolve(), last = 0;
function paced<T>(job: () => Promise<T>): Promise<T> {
  const run = line.then(async () => {
    const wait = last + 1100 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    return job();
  });
  line = run.catch(() => {});
  return run;
}
const ask = (path: string) => paced(async () => {
  const res = await fetch(`${FI}/${path}`, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`adsb.fi answered ${res.status}`);
  const d = await res.json();
  if (d.ac === undefined) throw new Error('adsb.fi answered in a shape Osiris does not know');
  return (d.ac ?? []) as Raw[];
});

/*
 * A code says what the transponder sends, not what is happening on board. They are
 * sent by mistake too: a crew turning the dial to another number passes through 7500.
 */
const CODES: Record<string, { short: string; means: string }> = {
  7500: { short: 'Hijack code 7500, unconfirmed', means: 'a hijacking' },
  7600: { short: 'Radio failure code 7600', means: 'a lost radio' },
  7700: { short: 'Emergency code 7700', means: 'an emergency of any kind, often a medical or technical one' },
};
/** The hijack code counts once it is still being sent a minute later. */
const LASTING_MS = 60_000;
const code = (p: Plane) => (str(p.raw.squawk) === '7500' && p.seen - p.raw.squawk_since < LASTING_MS ? undefined : CODES[str(p.raw.squawk)]);
export const emergency = (p: Plane) => code(p)?.short;
export const explained = (p: Plane) => {
  const c = code(p);
  return c && `The transponder is sending ${p.raw.squawk}, the code for ${c.means}. Codes are also sent by mistake or in tests, and Osiris has no other source to confirm this one.`;
};

function take(list: Raw[], source: string, now = Date.now()) {
  for (const a of list) {
    // A transponder nobody set up sends a row of @ signs for a callsign.
    if (/^[@\s]*$/.test(str(a.flight))) a.flight = str(a.r) || '';
    const raw = classifyFlight(a);
    if (!raw || !raw.icao24) continue;
    const seen = now - (num(a.seen_pos) ?? 0) * 1000, had = planes.get(raw.icao24);
    if (had && had.seen > seen) continue;
    // OpenSky knows no aircraft type: keep the one adsb.fi gave.
    if (had && raw.model === 'Unknown' && had.raw.model !== 'Unknown') Object.assign(raw, { model: had.raw.model, registration: had.raw.registration, category: had.raw.category });
    raw.climb = num(a.baro_rate) ?? num(a.geom_rate) ?? null;
    raw.desc = str(a.desc);
    raw.squawk_since = had && had.raw.squawk === raw.squawk ? had.raw.squawk_since : seen;
    planes.set(raw.icao24, { hex: raw.icao24, raw, seen, source });
  }
  if (planes.size > 25_000) prune();
}
function prune(now = Date.now()) { for (const [k, p] of planes) if (now - p.seen > FORGET_MS) planes.delete(k); }

let wideAt = 0, coolUntil = 0, milAt = 0, areaAt = 0, areaKey = '', turn = 0;
export const state: { at: number; note?: string } = { at: 0 };

/** The whole sky from OpenSky, which counts requests by the day: 100 of these without an account. */
async function wide(now: number) {
  const token = await getOpenSkyToken();
  if (now - wideAt < (token ? 90_000 : 5 * 60_000) || now < coolUntil) return;
  wideAt = now;
  const res = await fetch('https://opensky-network.org/api/states/all?extended=1', { signal: AbortSignal.timeout(40_000), headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (res.status === 429) { coolUntil = now + 30 * 60_000; throw new Error("OpenSky's daily allowance is used up"); }
  if (!res.ok) { coolUntil = now + 2 * 60_000; throw new Error(`OpenSky answered ${res.status}`); }
  const states = ((await res.json()).states ?? []) as any[][];
  take(states.filter(s => s[5] !== null && s[6] !== null).map(s => ({
    hex: s[0], flight: str(s[1]), lon: s[5], lat: s[6], alt_baro: typeof s[7] === 'number' ? s[7] * 3.28084 : null, gs: typeof s[9] === 'number' ? s[9] * 1.94384 : null,
    track: s[10], squawk: s[14], category_os: s[17], baro_rate: typeof s[11] === 'number' ? s[11] * 196.85 : null, seen_pos: Math.max(0, now / 1000 - (num(s[3]) ?? now / 1000)),
  })), 'OpenSky', now);
}

/** Circles of 250 nautical miles that together cover the view. */
function circles(v: View): Point[] {
  const c = middle(v), r = reach(v);
  if (r <= AREA_KM) return [c];
  const dy = (v.north - v.south) / 4, dx = (v.east - v.west) / 4;
  return [[1, -1], [1, 1], [-1, -1], [-1, 1]].map(([a, b]) => ({ lat: c.lat + a * dy, lng: c.lng + b * dx }));
}

/** Military aircraft come from a list of their own, wherever they are. */
let mil: Promise<void> | null = null;
function military(): Promise<void> {
  if (!mil && Date.now() - milAt > 45_000) {
    milAt = Date.now();
    mil = ask('v2/mil').then(a => { take(a, 'adsb.fi'); state.at = Date.now(); }).catch(e => { state.note = said(e); }).finally(() => { mil = null; });
  }
  return mil ?? Promise.resolve();
}

let running: Promise<void> | null = null;
export async function refresh(v: View, classes: Set<Class>): Promise<void> {
  // An answer already on its way for the airliners must not make this list wait its turn.
  await Promise.all([area(v), classes.has('military') ? military() : null]);
}
function area(v: View): Promise<void> {
  running ??= (async () => {
    const now = Date.now(), r = reach(v);
    const jobs: Promise<unknown>[] = [];
    if (r <= 950) {
      const c = middle(v), key = `${c.lat.toFixed(1)},${c.lng.toFixed(1)},${Math.round(Math.log2(r) * 2)}`;
      const cs = circles(v);
      if (key !== areaKey || now - areaAt > Math.max(6000, cs.length * 2500)) {
        areaKey = key; areaAt = now;
        for (const p of cs) jobs.push(ask(`v3/lat/${p.lat.toFixed(3)}/lon/${p.lng.toFixed(3)}/dist/${Math.min(250, Math.ceil(Math.min(r, AREA_KM) / 1.852) + 5)}`).then(a => take(a, 'adsb.fi')));
      }
    } else {
      jobs.push(wide(now).catch(async e => {
        // Without OpenSky, the busiest regions in view are asked one after another.
        const near = REGIONS.filter(x => inView({ lat: x.lat, lng: x.lon }, v));
        if (!near.length || now - areaAt < 20_000) throw e;
        areaAt = now;
        const some = Array.from({ length: Math.min(6, near.length) }, (_, i) => near[(turn + i) % near.length]);
        turn += some.length;
        await Promise.all(some.map(p => ask(`v3/lat/${p.lat}/lon/${p.lon}/dist/250`).then(a => take(a, 'adsb.fi'))));
        throw new Error(`${said(e)}. Zoom in for every aircraft`);
      }));
    }
    const done = await Promise.allSettled(jobs);
    const bad = done.find(d => d.status === 'rejected') as PromiseRejectedResult | undefined;
    if (done.some(d => d.status === 'fulfilled')) state.at = Date.now();
    if (done.length) state.note = bad && said(bad.reason);
    prune();
  })().finally(() => { running = null; });
  return running;
}

/** Where an aircraft should be now, moved along its course for up to two minutes past its last report. */
export function position(p: Plane, now = Date.now()): Point {
  const s = num(p.raw.speed_knots) ?? 0, dt = Math.min(now - p.seen, p.source === 'OpenSky' ? 6 * 60_000 : 120_000);
  return s > 30 && dt > 0 && !p.raw.grounded ? ahead(p.raw as unknown as Point, num(p.raw.heading) ?? 0, s * 1.852 * dt / 3_600_000) : { lat: p.raw.lat, lng: p.raw.lng };
}

export const inClass = (c: Class) => [...planes.values()].filter(p => p.raw.category === c);
export const plane = (hex: string) => planes.get(hex);
export const empty = () => planes.size === 0;

/** Looks one aircraft up by its address, callsign or registration, wherever it is. */
export async function find(by: 'hex' | 'callsign' | 'registration', value: string): Promise<Plane | null> {
  const list = await ask(`v2/${by}/${encodeURIComponent(value)}`);
  take(list, 'adsb.fi');
  const hex = str(list.find(a => num(a.lat) !== undefined)?.hex).toLowerCase();
  return hex ? planes.get(hex) ?? null : null;
}

/* ───────────── When it lands ───────────── */

/**
 * Minutes left: cruise at today's ground speed, then the last 200 km slower,
 * the way every airliner comes in. The website divides the distance by the
 * speed, which is about ten minutes early on every arrival.
 */
export function minutesLeft(kmLeft: number, knots: number | undefined): number {
  const cruise = Math.max(300, knots ?? 0) * 1.852 / 60;
  const slow = Math.min(kmLeft, 200), fast = kmLeft - slow;
  return (fast * 1.03) / cruise + slow / Math.min(cruise, 7.5) + 3;
}
export const toGo = (a: Point, b: Point) => km(a, b);
