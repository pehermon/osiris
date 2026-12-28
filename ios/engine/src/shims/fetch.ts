import { fromBase64, host, toBase64 } from './host';

/** Requests to this origin are answered by the bundled routes, never the network. */
export const LOCAL = 'https://osiris.local';
type Local = (req: Request) => Promise<Response>;
let local: Local = async () => new Response('', { status: 404 });
export const answerLocally = (fn: Local) => { local = fn; };

let seq = 0;
const NO_BODY = new Set([101, 204, 205, 304]);

const flatten = (h: HeadersInit | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!h) return out;
  // Read plain objects directly: a Headers object may refuse User-Agent or Referer.
  if (h instanceof Headers) h.forEach((v, k) => { out[k] = v; });
  else if (Array.isArray(h)) for (const [k, v] of h) out[k.toLowerCase()] = String(v);
  else for (const [k, v] of Object.entries(h)) if (v != null) out[k.toLowerCase()] = String(v);
  return out;
};

async function bodyOf(body: BodyInit | null | undefined, headers: Record<string, string>): Promise<string | null> {
  if (body == null) return null;
  const r = new Response(body as BodyInit);
  const type = r.headers.get('content-type');
  if (type && !headers['content-type']) headers['content-type'] = type;
  return toBase64(new Uint8Array(await r.arrayBuffer()));
}

export async function hostFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const asRequest = typeof input === 'object' && 'method' in input ? (input as Request) : null;
  const url = new URL(asRequest ? asRequest.url : String(input), LOCAL).toString();
  const signal = init.signal ?? asRequest?.signal ?? null;
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  if (url.startsWith(LOCAL + '/')) return local(new Request(url, { method: init.method, headers: init.headers, body: init.body, signal }));

  const headers = { ...(asRequest ? flatten(asRequest.headers) : {}), ...flatten(init.headers) };
  const body = init.body !== undefined ? await bodyOf(init.body, headers) : asRequest && asRequest.method !== 'GET' ? await bodyOf(await asRequest.arrayBuffer(), headers) : null;
  const id = `f${++seq}`;
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    if (!signal) return;
    onAbort = () => { host.cancel(id); reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const res = await Promise.race([
      host.fetch({ id, url, method: (init.method ?? asRequest?.method ?? 'GET').toUpperCase(), headers, body, redirect: init.redirect ?? asRequest?.redirect ?? 'follow', timeoutMs: 60_000 }),
      aborted,
    ]);
    if (res.error) throw new TypeError(`fetch failed: ${res.error}`);
    const status = res.status >= 200 && res.status <= 599 ? res.status : 502;
    const out = new Response(NO_BODY.has(status) ? null : (fromBase64(res.body) as unknown as BodyInit), { status, statusText: res.statusText ?? '', headers: safeHeaders(res.headers) });
    Object.defineProperty(out, 'url', { value: res.url || url });
    Object.defineProperty(out, 'redirected', { value: !!res.url && res.url !== url });
    return out;
  } finally {
    if (onAbort) signal!.removeEventListener('abort', onAbort);
  }
}

function safeHeaders(raw: Record<string, string>): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(raw)) {
    // The body arrives already decoded.
    if (/^content-(encoding|length)$/i.test(k)) continue;
    try { h.set(k, v); } catch { /* a malformed header is dropped, not fatal */ }
  }
  return h;
}

globalThis.fetch = hostFetch as typeof fetch;
