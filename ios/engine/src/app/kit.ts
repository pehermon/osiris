import { host } from '../shims/host';

/**
 * What the app and the engine say to each other.
 *
 * The routes answer in forty different shapes. Everything here is turned into
 * three: a place on the map (Item), what is known about it (Detail), and the
 * answer of a lookup (Report). The app draws those three and knows no feed.
 */

/** One thing on the map. */
export interface Item {
  id: string;
  title: string;
  /** One line under the title. */
  note: string;
  /** Which shape stands for it (see the app's icons). */
  kind: string;
  lat: number;
  lng: number;
  /** Degrees from north, for things that point somewhere. */
  heading?: number;
  /** 0 to 1: how large to draw it. */
  size?: number;
  /** Worth a second look: drawn in burgundy. */
  poi?: boolean;
  /** ms since the epoch, where the source dates it. */
  time?: number;
  /** What it is ranked by. */
  rank?: number;
}

export interface Fact { label: string; value: string }
export interface Link { label: string; url: string }

export interface Detail extends Item {
  layer: string;
  facts: Fact[];
  /** A paragraph, where the source has one. */
  text?: string;
  links: Link[];
  image?: string;
  camera?: { type: 'jpg' | 'hls' | 'mjpeg' | 'mp4' | 'iframe'; still?: string; stream?: string; page?: string };
  /** What can be followed on the Dynamic Island. */
  follow?: 'flight' | 'pass';
}

export type Tone = 'good' | 'warn' | 'bad';
export interface Row { label: string; value?: string; note?: string; tone?: Tone; url?: string; lat?: number; lng?: number; tool?: { id: string; input: string } }
export interface Section { title?: string; rows: Row[]; text?: string; chart?: { points: number[]; from: string; to: string } }
export interface Report { title: string; summary?: string; sections: Section[]; source?: string; at: number }

export interface View { west: number; south: number; east: number; north: number; zoom: number }

/* ───────────── Reading what a feed sent ───────────── */

export type Raw = Record<string, any>;
export const num = (v: unknown): number | undefined => {
  if (typeof v === 'string' && !v.trim()) return undefined;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
export const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
export const when = (v: unknown): number | undefined => {
  const n = num(v);
  if (n !== undefined) return n < 1e12 ? n * 1000 : n;
  const t = Date.parse(str(v));
  return Number.isFinite(t) ? t : undefined;
};
export const at = (lat: unknown, lng: unknown): { lat: number; lng: number } | null => {
  const a = num(lat), b = num(lng);
  return a !== undefined && b !== undefined && Math.abs(a) <= 90 && Math.abs(b) <= 180 && (a !== 0 || b !== 0) ? { lat: a, lng: b } : null;
};
export const line = (...parts: unknown[]) => parts.map(str).filter(p => p && p !== 'Unknown' && p !== 'N/A').join(' · ');
export const web = (v: unknown): string | undefined => (/^https?:\/\/[^\s]+$/i.test(str(v)) ? str(v) : undefined);
export const plain = (html: unknown) => str(html).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
export const sentence = (s: string) => { const t = s.replace(/[_-]+/g, ' ').trim(); return t && t === t.toUpperCase() && t.length > 4 ? t[0] + t.slice(1).toLowerCase() : t.charAt(0).toUpperCase() + t.slice(1); };

/** Facts from pairs, leaving out the ones the feed had nothing for. */
export const facts = (...pairs: [string, unknown][]): Fact[] =>
  pairs.map(([label, v]) => ({ label, value: str(v) })).filter(f => f.value && f.value !== 'Unknown' && f.value !== 'N/A' && f.value !== '—');

export const int = (n: number) => Math.round(n).toLocaleString('en-US');
export const ago = (t: number | undefined, now = Date.now()): string => {
  if (!t) return '';
  const m = Math.round((now - t) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const NAMES = new Intl.DisplayNames(['en'], { type: 'region' });
export const country = (code: unknown): string => { const c = str(code); try { return /^[A-Z]{2}$/.test(c) ? NAMES.of(c) ?? c : c; } catch { return c; } };

/* ───────────── Geometry ───────────── */

const R = Math.PI / 180;
export const EARTH = 6371.0088;
export interface Point { lat: number; lng: number }
export function km(a: Point, b: Point): number {
  const h = Math.sin((b.lat - a.lat) * R / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((b.lng - a.lng) * R / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;
/** Where something ends up after `dist` km on a heading. */
export function ahead(p: Point, heading: number, dist: number): Point {
  const d = dist / EARTH, a = p.lat * R, h = heading * R;
  const lat = Math.asin(Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(h));
  const lng = p.lng * R + Math.atan2(Math.sin(h) * Math.sin(d) * Math.cos(a), Math.cos(d) - Math.sin(a) * Math.sin(lat));
  return { lat: lat / R, lng: wrap(lng / R) };
}
export function inView(p: Point, v: View | null, pad = 0.15): boolean {
  if (!v) return true;
  const dy = (v.north - v.south) * pad, dx = (v.east - v.west) * pad;
  if (p.lat < v.south - dy || p.lat > v.north + dy) return false;
  const w = v.west - dx, e = v.east + dx;
  if (e - w >= 360) return true;
  const x = wrap(p.lng), a = wrap(w), b = wrap(e);
  return a <= b ? x >= a && x <= b : x >= a || x <= b;
}
export const middle = (v: View): Point => ({ lat: (v.south + v.north) / 2, lng: wrap((v.west + v.east) / 2) });
/** From the middle of the view to its corner, km. */
export const reach = (v: View) => (v.east - v.west >= 180 ? 20_000 : km(middle(v), { lat: v.north, lng: v.east }));

/** A path cut where it crosses the date line, so it does not sweep back across the map. */
export function split(path: [number, number][]): [number, number][][] {
  const out: [number, number][][] = [];
  let run: [number, number][] = [];
  for (const p of path) {
    if (run.length && Math.abs(p[0] - run[run.length - 1][0]) > 180) { out.push(run); run = []; }
    run.push(p);
  }
  if (run.length) out.push(run);
  return out.filter(r => r.length > 1);
}

/* ───────────── The routes and the phone's disk ───────────── */

/** Asks one of Osiris's own routes, answered here in the engine. */
export async function route<T = any>(path: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const res = await fetch(path, { ...init, signal: init?.signal ?? AbortSignal.timeout(init?.timeoutMs ?? 60_000) });
  const text = await res.text();
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error(`Unreadable answer (${res.status})`); }
  if (!res.ok) throw new Error(str(data?.detail) || str(data?.error) || `The source answered ${res.status}`);
  return data;
}

export async function load<T>(name: string): Promise<T | null> {
  try { const t = await host.read(name); return t ? JSON.parse(t) as T : null; } catch { return null; }
}
export const save = (name: string, value: unknown) => { void Promise.resolve(host.write(name, JSON.stringify(value))).catch(() => {}); };

/** Tells the app something changed without being asked. */
export const tell = (event: Record<string, unknown>) => host.emit('app', JSON.stringify(event));
export const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
