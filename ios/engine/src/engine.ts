import './shims/globals';
import { answerLocally, LOCAL } from './shims/fetch';
import { host, toBase64 } from './shims/host';
import { warm, forget } from './shims/files';
import { ROUTES } from './generated/routes';
import * as app from './app';

/**
 * The phone's side of Osiris: every route the web app serves, answered here.
 *
 * The app calls `osiris.request('/api/earthquakes')` and gets the JSON the
 * website would have been sent. Long answers (a forecast as it runs, a name
 * search as each site replies) come back through `osiris.stream`.
 */

const patterns = Object.keys(ROUTES).filter(r => r.includes('[')).map(r => ({
  route: r, names: [...r.matchAll(/\[(\w+)\]/g)].map(m => m[1]), rx: new RegExp(`^${r.replace(/\[\w+\]/g, '([^/]+)')}$`),
}));

function match(path: string): { load: () => Promise<any>; params: Record<string, string> } | null {
  if (ROUTES[path]) return { load: ROUTES[path], params: {} };
  for (const p of patterns) {
    const m = p.rx.exec(path);
    if (m) return { load: ROUTES[p.route], params: Object.fromEntries(p.names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

/* What a route reads from disk synchronously, fetched before it runs. */
const NEEDS: [RegExp, string][] = [
  [/^\/api\/(news|geosearch|oi|region-dossier|geo)/, 'places.json'],
  [/^\/api\/satellites/, 'satellites-tle-cache.json'],
];

async function dispatch(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/$/, '');
  const found = match(path);
  if (!found) return Response.json({ error: `No such route: ${path}` }, { status: 404 });
  // Next's own request carries its address already parsed; some routes read that.
  if (!('nextUrl' in req)) Object.defineProperty(req, 'nextUrl', { value: new URL(req.url) });
  await Promise.all(NEEDS.filter(([rx]) => rx.test(path)).map(([, f]) => warm(f)));
  const mod = await found.load();
  const fn = mod[req.method];
  if (!fn) return Response.json({ error: 'Method not allowed' }, { status: 405 });
  return fn(req, { params: Promise.resolve(found.params) });
}
answerLocally(dispatch);

interface Ask { method?: string; headers?: Record<string, string>; body?: string | null; timeoutMs?: number }
const toRequest = (path: string, o: Ask, signal: AbortSignal) =>
  new Request(new URL(path, LOCAL), { method: o.method ?? 'GET', headers: { host: 'osiris.local', ...o.headers }, body: o.body ?? undefined, signal });

const running = new Map<string, AbortController>();

const osiris = {
  ready: true,
  routes: Object.keys(ROUTES),
  configure(env: Record<string, string>) {
    const target = (globalThis as any).process.env;
    for (const [k, v] of Object.entries(env)) { if (v) target[k] = v; else delete target[k]; }
  },
  async request(path: string, o: Ask = {}): Promise<{ status: number; body: string }> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new DOMException('Timed out', 'TimeoutError')), o.timeoutMs ?? 90_000);
    try {
      const res = await dispatch(toRequest(path, o, ctrl.signal));
      return { status: res.status, body: await res.text() };
    } catch (e) {
      return { status: 599, body: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) };
    } finally { clearTimeout(timer); }
  },
  /** A picture one of the routes makes or fetches, such as a camera's last frame, in base64. */
  async media(path: string): Promise<{ status: number; type: string; body: string }> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new DOMException('Timed out', 'TimeoutError')), 30_000);
    try {
      const res = await dispatch(toRequest(path, {}, ctrl.signal));
      const type = res.headers.get('content-type') ?? '';
      // Some operators answer with the picture's address rather than the picture.
      return { status: res.status, type: res.headers.get('location') ? 'location' : type, body: res.headers.get('location') ?? toBase64(new Uint8Array(await res.arrayBuffer())) };
    } catch { return { status: 599, type: '', body: '' }; } finally { clearTimeout(timer); }
  },
  /** Sends each piece of the answer to the app as it is written, then null. */
  async stream(id: string, path: string, o: Ask = {}): Promise<{ status: number; body: string }> {
    const ctrl = new AbortController();
    running.set(id, ctrl);
    try {
      const res = await dispatch(toRequest(path, o, ctrl.signal));
      if (!res.ok || !res.body) return { status: res.status, body: await res.text() };
      const reader = res.body.getReader();
      ctrl.signal.addEventListener('abort', () => { void reader.cancel().catch(() => {}); });
      const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        host.emit(id, dec.decode(value, { stream: true }));
      }
      return { status: res.status, body: '' };
    } catch (e) {
      return { status: 599, body: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) };
    } finally { running.delete(id); host.emit(id, null); }
  },
  cancel(id: string) { running.get(id)?.abort(); app.drop(id); },
  /** What the app itself asks for: see app/index.ts. */
  call: app.call,
  socket: app.socket,
  forget,
};
export type Osiris = typeof osiris;
(globalThis as any).osiris = osiris;

for (const level of ['warn', 'error'] as const) {
  const plain = console[level].bind(console);
  console[level] = (...a: unknown[]) => { plain(...a); try { host.log(level, a.map(x => (x instanceof Error ? `${x.name}: ${x.message}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' ').slice(0, 500)); } catch { /* logging never breaks a feed */ } };
}
