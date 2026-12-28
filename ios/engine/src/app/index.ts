import * as air from './air';
import * as assist from './assist';
import * as forecast from './forecast';
import * as layers from './layers';
import * as sea from './ships';
import * as sky from './sky';
import { dossier, tool } from './reports';
import { km, said, type Point, type View } from './kit';

/** What a pass over a place looks like, for the Dynamic Island. */
async function nextPasses(id: string, home: Point) {
  const s = await sky.satellite(id);
  if (!s) throw new Error('This satellite is not in the catalogue');
  return { id, name: s.name, passes: sky.passes(s, home, Date.now() - 60_000, 5).slice(0, 10) };
}

/** Everything the app can ask, by name. One call each way, in JSON. */
const API: Record<string, (a: any, signal: AbortSignal) => unknown> = {
  layer: (a: { key: string; view: View }) => layers.layer(a.key, a.view),
  list: (a: { key: string; view: View; limit?: number }) => layers.list(a.key, a.view, a.limit),
  detail: (a: { layer: string; id: string }) => layers.detail(a.layer, a.id),
  more: (a: { layer: string; id: string; home?: Point }) => layers.more(a.layer, a.id, a.home),
  search: (a: { text: string; view?: View }) => layers.search(a.text, a.view ?? null),
  feed: () => layers.feed(),
  tool: (a: { id: string; input?: string }, signal) => tool(a.id, a.input ?? '', signal),
  dossier: (a: Point) => dossier(a.lat, a.lng),
  passes: (a: { id: string } & Point) => nextPasses(a.id, a),
  /** A followed flight, asked for by itself: its place, its route, when it lands. */
  async flight(a: { hex: string }) {
    const p = await air.find('hex', a.hex).catch(() => null) ?? air.plane(a.hex);
    if (!p) throw new Error('No receiver hears this aircraft now');
    return { detail: await layers.detail(({ commercial: 'flights', jet: 'jets', private: 'private', military: 'military' } as Record<string, string>)[p.raw.category], a.hex), route: await layers.flightRoute(a.hex).catch(() => undefined) ?? null };
  },
  forecastStart: (a: { question: string; depth: string; key: forecast.Key }) => forecast.start(a.question, a.depth, a.key),
  forecast: (a: { id: string }) => forecast.get(a.id),
  forecasts: () => forecast.list(),
  forecastRemove: (a: { id: string }) => forecast.remove(a.id),
  forecastCancel: (a: { id: string }) => forecast.cancel(a.id),
  forecastAsk: (a: { id: string; message: string; key: forecast.Key }) => forecast.askAbout(a.id, a.message, a.key),
  models: (a: forecast.Key) => forecast.models(a),
  assist: (a: { text: string; key: forecast.Key; view: View; layers: string[] }) => { assist.look(a.view, a.layers); return assist.send(a.text, a.key); },
  assistStop: () => assist.stop(),
  assistClear: () => assist.clear(),
  distance: (a: { from: Point; to: Point }) => km(a.from, a.to),
};

const asked = new Map<string, AbortController>();
/** Answers `{ ok: … }` or `{ error: … }`, never throws. */
export async function call(name: string, args: string, id = ''): Promise<string> {
  const ctrl = new AbortController();
  if (id) asked.set(id, ctrl);
  try {
    const run = API[name];
    if (!run) throw new Error(`No such call: ${name}`);
    const gone = new Promise<never>((_, no) => ctrl.signal.addEventListener('abort', () => no(new Error('Stopped')), { once: true }));
    const value = await Promise.race([Promise.resolve().then(() => run(args ? JSON.parse(args) : {}, ctrl.signal)), gone]);
    return JSON.stringify({ ok: value ?? null });
  } catch (e) {
    const m = said(e);
    return JSON.stringify({ error: /timed? ?out|aborted/i.test(m) ? 'The source took too long to answer' : /fetch failed|network|offline|Failed to fetch/i.test(m) ? 'No connection to the source' : m });
  } finally { asked.delete(id); }
}
export const drop = (id: string) => asked.get(id)?.abort();
export const socket = (id: string, what: string, data: string) => { if (id === 'ais') sea.heard(what, data); };
