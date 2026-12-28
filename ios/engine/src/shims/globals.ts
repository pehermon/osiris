/* What Node gives the routes for free and a web page does not. Injected into every module. */
import { Buffer } from 'buffer';

const g = globalThis as any;
/* The browser Buffer predates base64url. */
const proto = Buffer.prototype as any, toText = proto.toString, from = Buffer.from.bind(Buffer) as any;
proto.toString = function (enc?: string, ...a: unknown[]) {
  return enc === 'base64url' ? toText.call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : toText.call(this, enc, ...a);
};
(Buffer as any).from = (d: unknown, enc?: unknown, len?: unknown) => (enc === 'base64url' ? from(String(d).replace(/-/g, '+').replace(/_/g, '/'), 'base64') : from(d, enc, len));
g.Buffer ??= Buffer;
g.global ??= globalThis;
g.setImmediate ??= (fn: (...a: unknown[]) => void, ...a: unknown[]) => setTimeout(fn, 0, ...a);
/* The app fills env with the reader's own optional keys before the first request. */
g.process ??= { env: { NODE_ENV: 'production' }, cwd: () => '', pid: 1, platform: 'ios', uptime: () => performance.now() / 1000, memoryUsage: () => ({ rss: 0, heapUsed: 0, heapTotal: 0, external: 0 }), nextTick: (fn: () => void) => queueMicrotask(fn), on() {}, version: 'v22' };
/* Node's timers return an object with unref(); a page's return a number. */
if (!('unref' in Number.prototype)) {
  Object.defineProperty(Number.prototype, 'unref', { value() { return this; }, enumerable: false });
}
const process = g.process;
export { Buffer, process };
