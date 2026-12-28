import { line, load, num, route, save, sentence, str, tell, web, type Raw, type Report, type Section } from './kit';

/** OI's forecasts: started on the reader's own model key, followed as they run, kept once done. */
export interface Key { provider: string; key: string; model?: string }
export interface Forecast {
  id: string; question: string; status: 'running' | 'done' | 'failed' | 'cancelled';
  /** What it is doing, in words, and how far along it is, 0 to 1. */
  step: string; progress: number;
  answer?: string; percent?: number;
  report?: Report; at: number; error?: string;
}
const NAME = 'forecasts.json';
const headers = (k: Key) => ({ 'content-type': 'application/json', 'x-oi-provider': k.provider, ...(k.key ? { 'x-oi-key': k.key } : {}), ...(k.model ? { 'x-oi-model': k.model } : {}) });
const live = new Map<string, { token: string; key: Key }>();
let kept: Forecast[] | null = null;
const past = async () => (kept ??= (await load<Forecast[]>(NAME)) ?? []);

const PHASE: Record<string, [string, number]> = { context: ['Reading the news and the live feeds', 0.05], graph: ['Mapping who decides it', 0.12], agents: ['Casting the actors', 0.2], simulate: ['Playing it out', 0.28], report: ['Writing it up', 0.92], done: ['Done', 1] };
const pct = (v: unknown) => (num(v) !== undefined ? `${Math.round(num(v)!)}%` : '');

function shape(d: Raw): Forecast {
  const p = d.progress ?? {}, [step, from] = PHASE[d.phase] ?? ['Working', 0], done = num(p.periods_done) ?? 0, all = num(p.periods_planned) ?? 0;
  const status = d.status as Forecast['status'];
  return {
    id: d.id, question: str(d.question), status, at: Date.parse(d.updated_at ?? d.started_at) || Date.now(),
    step: d.phase === 'simulate' && all ? `${step}: period ${Math.min(done + 1, all)} of ${all}` : step,
    progress: status === 'done' ? 1 : d.phase === 'simulate' && all ? from + 0.6 * done / all : from,
    answer: str(d.report?.answer ?? d.answer) || undefined, percent: num(d.report?.probability_pct ?? d.probability_pct),
    report: d.report ? write(d) : undefined, error: status === 'failed' ? str(d.error?.message ?? d.error) || 'The forecast stopped' : undefined,
  };
}
function write(d: Raw): Report {
  const r: Raw = d.report, who = new Map(((d.actors ?? []) as Raw[]).map(a => [a.id, a.name]));
  const at = (x: Raw) => (num(x.lat) !== undefined && num(x.lng) !== undefined ? { lat: x.lat, lng: x.lng } : {});
  const sec = (title: string, rows: Section['rows'], text?: string): Section[] => (rows.length || text ? [{ title, rows, text }] : []);
  const sources = (d.sources ?? []) as Raw[], pooled = (d.pooled ?? []) as Raw[];
  return {
    title: str(r.headline), summary: str(r.summary), at: Date.now(),
    sections: [
      { rows: [{ label: 'Answer', value: str(r.answer) }, { label: 'Confidence', value: sentence(str(r.confidence)) }, ...(num(d.base_rate_pct) !== undefined ? [{ label: 'Starting point', value: pct(d.base_rate_pct), note: 'how often this kind of thing happens' }] : []), ...(d.horizon ? [{ label: 'By', value: str(d.horizon) }] : []), { label: 'Settled by', note: str(d.resolution) }], ...(pooled.length > 1 && num(pooled[0].probability_pct) !== undefined ? { chart: { points: pooled.map(p => p.probability_pct), from: 'Now', to: str(d.horizon) } } : {}) },
      ...sec('How it could go', ((r.scenarios ?? []) as Raw[]).map(s => ({ label: str(s.name), value: pct(s.probability_pct), note: str(s.description), ...at(s) }))),
      ...sec('What drives it', ((r.drivers ?? []) as Raw[]).map(x => ({ label: str(x.text), note: line(x.push === 'yes' ? 'Makes it more likely' : x.push === 'no' ? 'Makes it less likely' : str(x.favors), who.get(x.actor)) }))),
      ...sec('The path it takes', ((r.path ?? []) as Raw[]).map(x => ({ label: str(x.title), value: str(x.date), note: str(x.detail) }))),
      ...sec('What to watch for', ((r.signposts ?? []) as Raw[]).map(x => ({ label: str(x.text), note: x.means === 'yes' ? 'Would point to yes' : x.means === 'no' ? 'Would point to no' : str(x.favors), ...at(x) }))),
      ...sec('What each actor does', ((r.actor_moves ?? []) as Raw[]).map(x => ({ label: str(who.get(x.actor) ?? x.actor), note: str(x.prediction) }))),
      ...sec('The simulated worlds', ((r.worlds ?? []) as Raw[]).map(x => ({ label: `World ${x.world}`, value: str(x.outcome), note: str(x.summary) }))),
      ...sec('Where it could be wrong', ((r.caveats ?? []) as string[]).map(c => ({ label: c })), str(r.dissent)),
      ...sec('Sources', sources.slice(0, 30).map(s => ({ label: str(s.title ?? s.name), note: str(s.publisher ?? s.source ?? s.outlet), url: web(s.url) })).filter(x => x.label)),
    ],
    source: `${str(d.provider)} ${str(d.model)}, ${d.usage?.calls ?? 0} model calls`,
  };
}

export async function start(question: string, depth: string, key: Key): Promise<Forecast> {
  const text = question.trim();
  if (text.length < 8) throw new Error('Ask a full question, with a date if it has one');
  const d = await route('/api/oi/runs', { method: 'POST', headers: headers(key), body: JSON.stringify({ question: text, depth, use_feeds: true, seed_scope: 'brief' }) });
  live.set(d.id, { token: d.run_token, key });
  void follow(d.id);
  return shape(d);
}
/** Tells the app each time a running forecast moves on, and keeps it when it is done. */
async function follow(id: string) {
  let last = '';
  for (;;) {
    let f: Forecast;
    try { f = shape(await route(`/api/oi/runs/${id}`, { headers: { 'x-oi-run-token': live.get(id)?.token ?? '' } })); } catch { return; }
    const key = `${f.status}${f.step}${f.progress}`;
    if (key !== last) { last = key; tell({ type: 'forecast', forecast: f }); }
    if (f.status !== 'running') {
      if (f.status === 'done') { const list = await past(); kept = [f, ...list.filter(x => x.id !== id)].slice(0, 20); save(NAME, kept); }
      return;
    }
    await new Promise(r => setTimeout(r, 1500));
  }
}
export async function get(id: string): Promise<Forecast> {
  const old = (await past()).find(f => f.id === id);
  return old ?? shape(await route(`/api/oi/runs/${id}`));
}
export const list = past;
export async function remove(id: string) { kept = (await past()).filter(f => f.id !== id); save(NAME, kept); }
export async function cancel(id: string) { await route(`/api/oi/runs/${id}`, { method: 'DELETE', headers: { 'x-oi-run-token': live.get(id)?.token ?? '' } }); }
/** Checks a key and says which models it can use. */
export async function models(key: Key): Promise<{ models: string[]; chosen: string }> {
  const d = await route('/api/oi/models', { method: 'POST', headers: headers(key), body: JSON.stringify({ provider: key.provider }), timeoutMs: 30_000 });
  return { models: ((d.models ?? []) as (Raw | string)[]).map(m => (typeof m === 'string' ? m : str(m.id))).filter(Boolean).slice(0, 80), chosen: str(d.default) };
}
/** A question about a finished forecast, answered from it. */
export async function askAbout(id: string, message: string, key: Key): Promise<string> {
  const d = await route(`/api/oi/runs/${id}/ask`, { method: 'POST', headers: { ...headers(key), 'x-oi-run-token': live.get(id)?.token ?? '' }, body: JSON.stringify({ target: 'report', message }) });
  return str(d.reply);
}
