import { deflateRawSync, gzipSync } from 'node:zlib';

const b64 = s => Buffer.from(s).toString('base64');
const reply = (r, body, type = 'application/json') => ({ status: 200, headers: { 'content-type': type }, body: b64(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)), url: r.url });

const now = Date.now();
const quake = (id, mag, lng, lat) => ({ id, geometry: { coordinates: [lng, lat, 10] }, properties: { mag, place: 'Mona Passage', time: now - 3.6e6, url: 'https://earthquake.usgs.gov/x', type: 'earthquake' } });

/** A one-file zip, the shape GDELT publishes. */
function zip(name, text) {
  const data = deflateRawSync(Buffer.from(text)), h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
  h.writeUInt32LE(data.length, 18); h.writeUInt32LE(Buffer.byteLength(text), 22); h.writeUInt16LE(name.length, 26);
  return Buffer.concat([h, Buffer.from(name), data]);
}
const stamp = new Date(now).toISOString().replace(/\D/g, '').slice(0, 14);
const gdelt = (() => { const c = Array(61).fill(''); c[0] = '1'; c[1] = stamp.slice(0, 8); c[26] = '190'; c[28] = '19'; c[29] = '4'; c[30] = '-10'; c[31] = '9'; c[32] = '3'; c[33] = '9'; c[34] = '-5'; c[52] = 'Kharkiv, Ukraine'; c[53] = 'UP'; c[56] = '50'; c[57] = '36.25'; c[59] = stamp; c[60] = 'https://news.example/a'; return c.join('\t') + '\n'; })();

const OMM = 'OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT';
const epoch = new Date(now - 6 * 3600e3).toISOString().replace('Z', '000');
const iss = `ISS (ZARYA),1998-067A,${epoch},15.50091157,.0004381,51.6402,189.7042,334.8091,106.8778,0,U,25544,999,45524,.27885E-3,.15505E-3,0`;
const orbits = [OMM, iss, iss.replace('ISS (ZARYA)', 'PROGRESS-MS 30').replace('25544', '62000'), `HST,1990-020B,${epoch},15.25,.0002,28.47,100,50,310,0,U,20580,999,1,.1E-3,.1E-4,0`, `STARLINK-99999,2026-001A,${epoch},15.06,.0001,53.05,10,90,20,0,U,100123,999,1,.1E-3,.1E-4,0`].join('\r\n');
const plane = (hex, flight, t, lat, lon, more) => ({ hex, flight, t, lat, lon, r: 'EC-ABC', alt_baro: 36000, gs: 480, track: 270, seen_pos: 1, ...more });

let asked7500 = 0;
export async function fixture(r) {
  const u = r.url;
  if (u.includes('cameras.test')) return reply(r, gzipSync(JSON.stringify({ cameras: Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, name: `A${i}`, lat: 52.5 + i / 1000, lng: 4.5 + i / 1000, feed_url: 'https://cameras.test/a.jpg' })) })), 'application/octet-stream');
  if (u.includes('celestrak.org')) return reply(r, orbits, 'text/csv');
  if (u.includes('/api/v3/lat/')) return reply(r, { ac: [plane('34610a', 'IBE6500 ', 'A333', 18.6, -69.5, {}), plane('e80444', 'N425RS', 'C172', 18.5, -69.8, { gs: 100, alt_baro: 3000, squawk: '7700' })] });
  // First heard with the hijack code a minute and a half ago, and still sending it when asked again.
  if (u.includes('/api/v2/hex/abc750')) return reply(r, { ac: [plane('abc750', 'TST7500 ', 'B738', 40, -75, { squawk: '7500', seen_pos: asked7500++ ? 1 : 90 })] });
  if (u.includes('/api/v2/hex/34610a') || u.includes('/api/v2/callsign/IBE6500')) return reply(r, { ac: [plane('34610a', 'IBE6500 ', 'A333', 30, -40, {})] });
  if (u.includes('api.adsbdb.com/v0/callsign')) return reply(r, { response: { flightroute: { origin: { icao_code: 'MDSD', iata_code: 'SDQ', latitude: 18.43, longitude: -69.67, name: 'Las Américas', municipality: 'Santo Domingo' }, destination: { icao_code: 'LEMD', iata_code: 'MAD', latitude: 40.47, longitude: -3.56, name: 'Barajas', municipality: 'Madrid' } } } });
  if (u.includes('earthquake.usgs.gov')) return reply(r, { features: [quake('a', 6.1, -67.9, 18.4), quake('b', 2.7, -68, 18)] });
  if (u.includes('opendata.adsb.fi') && u.endsWith('/mil')) return reply(r, { ac: [{ hex: 'ae1', flight: 'RCH123', t: 'C17', lat: 30, lon: -60, alt_baro: 31000, gs: 440, track: 80, dbFlags: 1 }] });
  if (u.includes('opensky-network.org')) return reply(r, { states: [['4b1', 'SWR123 ', 'CH', 0, 0, 8.5, 47.4, 10000, false, 230, 90, 0, null, 10000, '1000', false, 0, 5], ...Array.from({ length: 101 }, (_, i) => [`x${i}`, '', '', 0, 0, null, null])] });
  if (u.includes('feeds.bbci.co.uk')) return reply(r, `<rss><channel><item><title>Missile strike hits power plant in Kharkiv</title><description>Officials in Ukraine report damage.</description><link>https://bbc.example/1</link><pubDate>${new Date(now - 6e5).toUTCString()}</pubDate></item></channel></rss>`, 'application/xml');
  if (u.includes('lastupdate.txt')) return reply(r, `100 abc http://data.gdeltproject.org/gdeltv2/${stamp}.export.CSV.zip\n`, 'text/plain');
  if (u.endsWith('.export.CSV.zip')) return reply(r, zip('a.CSV', gdelt), 'application/zip');
  if (u.includes('HANG')) return new Promise(() => {});
  return { status: 0, headers: {}, body: '', url: u, error: 'offline' };
}
