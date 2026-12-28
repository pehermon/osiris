/**
 * The bridge to the phone.
 *
 * Everything the routes ask of the network goes through the app's own
 * networking rather than the page's, so there is no cross-origin rule to work
 * around and no server in the middle.
 */
export interface HostRequest { id: string; url: string; method: string; headers: Record<string, string>; body: string | null; redirect: string; timeoutMs: number }
export interface HostResponse { status: number; statusText?: string; headers: Record<string, string>; body: string; url: string; error?: string }
export interface Host {
  fetch(r: HostRequest): Promise<HostResponse>;
  cancel(id: string): void;
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  emit(id: string, chunk: string | null): void;
  log(level: string, text: string): void;
  /** Places by name, near a point if one is given: a JSON list of { name, note, lat, lng, zoom }. */
  places(query: string, lat?: number, lng?: number): Promise<string>;
  /** A socket the app holds open; what arrives on it comes back through `osiris.socket`. */
  socket(id: string, action: 'open' | 'send' | 'close', data?: string): void;
}

const g = globalThis as any;
const post = (name: string, body: unknown) => g.webkit.messageHandlers[name].postMessage(body);

/** WKWebView in the app; a stand-in under `__host` in the tests. */
export const host: Host = g.__host ?? {
  fetch: (r: HostRequest) => post('net', r),
  cancel: (id: string) => { void post('netCancel', id); },
  read: (name: string) => post('fileRead', name),
  write: (name: string, text: string) => post('fileWrite', { name, text }),
  emit: (id: string, chunk: string | null) => { void post('stream', { id, chunk }); },
  log: (level: string, text: string) => { void post('log', { level, text }); },
  places: (query: string, lat?: number, lng?: number) => post('places', { query, lat: lat ?? null, lng: lng ?? null }),
  socket: (id: string, action: string, data?: string) => { void post('socket', { id, action, data: data ?? '' }); },
};

export const toBase64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromBase64 = (b64: string): Uint8Array => {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
