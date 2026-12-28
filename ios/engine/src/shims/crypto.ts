import { hmac } from '@noble/hashes/hmac.js';
import { md5, sha1 } from '@noble/hashes/legacy.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { Buffer } from 'buffer';

const algos: Record<string, any> = { md5, sha1, sha256, sha512 };
const bytes = (d: string | Uint8Array) => (typeof d === 'string' ? new TextEncoder().encode(d) : d);
const wrap = (h: any) => ({
  update(d: string | Uint8Array) { h.update(bytes(d)); return this; },
  digest(enc?: BufferEncoding) { const b = Buffer.from(h.digest()); return enc ? b.toString(enc) : b; },
});
export const createHash = (a: string) => wrap(algos[a].create());
export const createHmac = (a: string, key: string | Uint8Array) => wrap(hmac.create(algos[a], bytes(key)));
export const randomBytes = (n: number) => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
/* randomUUID needs a secure context, which a page loaded from the app bundle may not be. */
export const randomUUID = (): string => {
  const b = randomBytes(16); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length');
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
};
export default { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual };
