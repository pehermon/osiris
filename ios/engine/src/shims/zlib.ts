import { gunzipSync as gunzip, inflateSync as inflateRaw, unzlibSync } from 'fflate';
import { Buffer } from 'buffer';
export const inflateRawSync = (b: Uint8Array) => Buffer.from(inflateRaw(b));
export const inflateSync = (b: Uint8Array) => Buffer.from(unzlibSync(b));
export const gunzipSync = (b: Uint8Array) => Buffer.from(gunzip(b));
/* Never reached: the app's networking decodes a compressed answer before the routes see it. */
const never = () => { throw new Error('already decoded'); };
export const createGunzip = never, createInflate = never, createBrotliDecompress = never;
export default { inflateRawSync, inflateSync, gunzipSync, createGunzip, createInflate, createBrotliDecompress };
