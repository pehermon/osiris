/** Enough of Node's http and https clients for the routes that use them, over the app's own fetch. */
import EventEmitter from 'events';
import { Buffer } from 'buffer';
import { hostFetch } from './fetch';

type Opts = { method?: string; headers?: Record<string, string>; timeout?: number; hostname?: string; host?: string; path?: string; port?: number | string; protocol?: string; signal?: AbortSignal };

class Incoming extends EventEmitter {
  statusCode = 0; statusMessage = ''; headers: Record<string, string> = {};
  private text = false; private decoder = new TextDecoder(); private started = false;
  constructor(private data: Uint8Array) { super(); }
  setEncoding() { this.text = true; return this; }
  resume() { this.flow(); return this; }
  pause() { return this; }
  destroy() { this.removeAllListeners('data'); return this; }
  pipe<T>(to: T): T { return to; }
  on(ev: string, fn: (...a: any[]) => void): this {
    super.on(ev, fn);
    if (ev === 'data' || ev === 'end') this.flow();
    return this;
  }
  private flow() {
    if (this.started) return;
    this.started = true;
    setTimeout(() => {
      if (this.data.length) this.emit('data', this.text ? this.decoder.decode(this.data) : Buffer.from(this.data));
      this.emit('end'); this.emit('close');
    }, 0);
  }
}

class Outgoing extends EventEmitter {
  private parts: Uint8Array[] = []; private stop = new AbortController(); private sent = false;
  constructor(private url: string, private opts: Opts, cb?: (r: Incoming) => void) {
    super();
    if (cb) this.once('response', cb);
    if (opts.timeout) this.setTimeout(opts.timeout);
    opts.signal?.addEventListener('abort', () => this.destroy(new Error('Aborted')));
  }
  setTimeout(ms: number, cb?: () => void) {
    if (cb) this.once('timeout', cb);
    const t = setTimeout(() => this.emit('timeout'), ms);
    this.once('close', () => clearTimeout(t));
    return this;
  }
  setHeader(k: string, v: string) { (this.opts.headers ??= {})[k] = v; return this; }
  write(d: string | Uint8Array) { this.parts.push(typeof d === 'string' ? new TextEncoder().encode(d) : d); return true; }
  destroy(err?: Error) {
    if (this.stop.signal.aborted) return this;
    this.stop.abort();
    if (err && this.listenerCount('error')) this.emit('error', err);
    this.emit('close');
    return this;
  }
  end(d?: string | Uint8Array) {
    if (d) this.write(d);
    if (this.sent) return this;
    this.sent = true;
    void this.go();
    return this;
  }
  private async go() {
    try {
      const body = this.parts.length ? Buffer.concat(this.parts) : undefined;
      // Node's client does not follow redirects; the callers do that themselves.
      const r = await hostFetch(this.url, { method: this.opts.method ?? 'GET', headers: this.opts.headers, body: body as unknown as BodyInit, signal: this.stop.signal, redirect: 'manual' });
      const res = new Incoming(new Uint8Array(await r.arrayBuffer()));
      res.statusCode = r.status; res.statusMessage = r.statusText;
      r.headers.forEach((v, k) => { res.headers[k] = v; });
      res.once('close', () => this.emit('close'));
      this.emit('response', res);
    } catch (e) {
      if (!this.stop.signal.aborted) { if (this.listenerCount('error')) this.emit('error', e); this.emit('close'); }
    }
  }
}

const make = (scheme: string) => (a: string | URL | Opts, b?: Opts | ((r: Incoming) => void), c?: (r: Incoming) => void) => {
  const cb = typeof b === 'function' ? b : c;
  const extra = typeof b === 'object' ? b : {};
  if (typeof a === 'string' || a instanceof URL) return new Outgoing(String(a), { ...extra }, cb);
  const o = { ...a, ...extra };
  return new Outgoing(`${o.protocol ?? scheme}//${o.hostname ?? o.host}${o.port ? `:${o.port}` : ''}${o.path ?? '/'}`, o, cb);
};
const client = (scheme: string) => {
  const request = make(scheme);
  const get = (...a: Parameters<typeof request>) => { const r = request(...a); r.end(); return r; };
  class Agent { destroy() {} }
  return { request, get, Agent };
};
const secure = client('https:'), plain = client('http:');
/* http.get() of an https: address works here, which only makes the callers' own fallbacks unnecessary. */
export const request = secure.request, get = secure.get, Agent = secure.Agent;
export default secure;
export { plain };
