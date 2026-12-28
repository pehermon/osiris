import { hostFetch } from './fetch';
import { isIP } from './net';

/** Names resolved over HTTPS: a page cannot ask the system resolver. */
export async function lookup(name: string, opts: { all?: boolean } = {}) {
  const lit = isIP(name);
  let found = lit ? [{ address: name, family: lit }] : [];
  if (!lit) {
    const ask = async (type: 'A' | 'AAAA', family: number) => {
      const r = await hostFetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, { signal: AbortSignal.timeout(6000) });
      const d = await r.json();
      return (d.Answer ?? []).filter((a: { type: number }) => a.type === (family === 4 ? 1 : 28)).map((a: { data: string }) => ({ address: a.data, family }));
    };
    found = (await Promise.all([ask('A', 4), ask('AAAA', 6)])).flat();
  }
  if (!found.length) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: 'ENOTFOUND' });
  return opts.all ? found : found[0];
}
export default { lookup };
