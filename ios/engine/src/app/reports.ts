import { classifyDevice, batchFetch } from '../../../../src/lib/osint-utils';
import { ago, at, country, int, line, num, plain, route, sentence, str, web, when, type Raw, type Report, type Row, type Section, type Tone } from './kit';

/** Every lookup tool, each answering with one Report the app can draw. */
const q = encodeURIComponent;
const day = (v: unknown) => { const t = when(v); return t ? new Date(t).toISOString().slice(0, 10) : ''; };
const row = (label: string, value: unknown, more: Partial<Row> = {}): Row[] => { const v = Array.isArray(value) ? value.map(str).filter(Boolean).join(', ') : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : str(value); return v && !/^(null|undefined|N\/A|Unknown)$/.test(v) ? [{ label, value: v, ...more }] : []; };
const rows = (...r: Row[][]) => r.flat();
const section = (title: string | undefined, r: Row[], more: Partial<Section> = {}): Section[] => (r.length || more.text || more.chart ? [{ title, rows: r, ...more }] : []);
const report = (title: string, sections: Section[], more: Partial<Report> = {}): Report => ({ title, sections, at: Date.now(), ...more });
const usd = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}bn` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
const RISK: Record<string, Tone> = { CRITICAL: 'bad', HIGH: 'bad', critical: 'bad', high: 'bad', ELEVATED: 'warn', MEDIUM: 'warn', medium: 'warn', LOW: 'good', low: 'good' };
const place = (g: Raw | undefined, lat = 'lat', lng = 'lng') => at(g?.[lat], g?.[lng]) ?? {};
const need = (s: string, what: string) => { if (!s) throw new Error(`Type ${what} first`); return s; };
const host = (s: string) => s.replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').trim().toLowerCase();
const sanctions = (m: Raw | null | undefined): Section[] => section('On a sanctions list', ((m?.hits ?? []) as Raw[]).flatMap(h => ((h.entries ?? []) as Raw[]).map(e => ({ label: e.name, value: ((e.programs ?? []) as string[]).join(', '), note: `Matches “${h.matched_value}”`, tone: 'bad' as Tone }))));

export function price(n: number): string { const a = Math.abs(n); return n.toLocaleString('en-US', { minimumFractionDigits: a < 1 ? 4 : 2, maximumFractionDigits: a < 1 ? 4 : 2 }); }
const change = (c: unknown): Partial<Row> => { const n = num(c); return n === undefined ? {} : { note: `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`, tone: n <= -3 ? 'bad' : n <= -2 ? 'warn' : undefined }; };

/** A plain account of any answer, for what has no wording of its own. */
export function generic(data: Raw): Section[] {
  const head: Row[] = [], out: Section[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined || v === '' || /^(timestamp|status|error)$/.test(k)) continue;
    if (Array.isArray(v)) {
      if (!v.length) continue;
      if (typeof v[0] !== 'object') head.push(...row(sentence(k), v.slice(0, 30)));
      else out.push(...section(sentence(k), v.slice(0, 40).map((x: Raw) => { const [a, ...b] = Object.values(x).filter(y => typeof y !== 'object' && str(y)); return { label: str(a), note: line(...b.slice(0, 3)) }; })));
    } else if (typeof v === 'object') out.push(...section(sentence(k), Object.entries(v).flatMap(([a, b]) => (typeof b === 'object' && !Array.isArray(b) ? [] : row(sentence(a), b)))));
    else head.push(...row(sentence(k), v));
  }
  return [...section(undefined, head), ...out];
}

type Tool = (input: string, signal: AbortSignal) => Promise<Report>;
const ask = (path: string, signal: AbortSignal, timeoutMs = 60_000) => route(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) });

async function scan(input: string, signal: AbortSignal) { return ask(`/api/osint/portscan?target=${q(need(host(input), 'an address'))}`, signal, 40_000); }
const about = (d: Raw) => rows(row('Address', d.ip), row('Network', d.org || d.isp, { note: d.asn }), row('Place', line(d.location?.city, d.location?.country), place(d.location)), row('System', d.os), row('Names', (d.hostnames ?? []).slice(0, 8)), row('Tags', d.tags), row('Last seen by Shodan', day(d.last_update)));

const TOOL: Record<string, Tool> = {
  /* ───────── World ───────── */
  async markets(_, s) {
    const d = await ask('/api/markets', s);
    const NAMES: [string, string][] = [['indices', 'Indices'], ['oil', 'Energy'], ['commodities', 'Commodities'], ['crypto', 'Crypto'], ['fx', 'Currencies'], ['stocks', 'Shares']];
    const sections = NAMES.flatMap(([k, t]) => section(t, (Object.values(d[k] ?? {}) as Raw[]).filter(x => num(x.price) !== undefined).map(x => ({ label: str(x.name), value: price(num(x.price)!), ...change(x.change_percent), tool: { id: 'chart', input: str(x.symbol) } }))));
    if (!sections.length) throw new Error('No quotes arrived. Try again in a minute');
    return report('Markets', [...section('Shipping risk', ((d.scm_alerts ?? []) as string[]).map(a => ({ label: sentence(a.replace(/^[^\w]+/, '')), tone: 'warn' as Tone }))), ...sections], { source: 'Yahoo Finance, delayed' });
  },
  async chart(input, s) {
    const [symbol, range = '1M'] = input.split('|');
    const d = await ask(`/api/markets/history?symbol=${q(symbol)}&range=${q(range)}`, s);
    const c = (d.candles ?? []) as Raw[];
    if (!c.length) throw new Error('No history for this one');
    const a = c[0], b = c[c.length - 1], hi = Math.max(...c.map(x => x.high)), lo = Math.min(...c.map(x => x.low));
    const label = (t: number) => new Date(t < 1e12 ? t * 1000 : t).toISOString().slice(0, range === '24H' || range === '1W' ? 16 : 10).replace('T', ' ');
    return report(symbol, [{ rows: rows(row('Last', `${price(b.close)} ${d.currency}`, change((b.close / a.open - 1) * 100)), row('High', price(hi)), row('Low', price(lo))), chart: { points: c.map(x => x.close), from: label(a.time), to: label(b.time) } }], { source: 'Yahoo Finance, delayed' });
  },
  async country_risk(_, s) {
    const d = await ask('/api/country-risk', s);
    return report('Country risk', [
      ...section(undefined, ((d.countries ?? []) as Raw[]).map(c => ({ label: country(c.code), value: String(Math.round(c.risk_score)), note: line(((c.tags ?? []) as string[]).map(t => sentence(t).toLowerCase()).join(', '), c.quake_magnitude ? 'recent quakes' : ''), tone: RISK[c.risk_level] }))),
      ...section('Exchanges', ((d.exchanges ?? []) as Raw[]).map(e => ({ label: e.name, value: e.open ? 'Open' : 'Closed', note: country(e.country) }))),
    ], { summary: `Scores out of 100 are set by hand${d.methodology?.baseline_reviewed ? `, last reviewed ${d.methodology.baseline_reviewed}` : ''}: an ordering, not a measured probability.` });
  },
  async supply(_, s) {
    const d = await ask('/api/scm-suppliers', s, 80_000);
    const list = ((d.suppliers ?? []) as Raw[]).slice().sort((a, b) => b.active_threats.length - a.active_threats.length);
    return report('Supply chain', section(undefined, list.map(x => ({ label: x.name, value: x.active_threats.length ? sentence(x.risk_level) : 'Clear', note: line(x.active_threats.map((t: string) => sentence(t)).join(', '), x.city, country(x.country)), tone: x.active_threats.length ? RISK[x.risk_level] ?? 'warn' : undefined, ...place(x) }))), { summary: d.degraded_signals?.length ? `Not checked just now: ${d.degraded_signals.map((x: string) => sentence(x).toLowerCase()).join(', ')}.` : 'Quakes, fires, disaster alerts and reported conflict near fifteen key factories.' });
  },
  async space_weather(_, s) {
    const d = await ask('/api/space-weather', s);
    const kp = num(d.kp_index);
    return report('Space weather', [
      ...section(undefined, rows(row('Geomagnetic activity', d.storm_level, { note: kp === undefined ? '' : `Kp ${kp.toFixed(1)}`, tone: kp === undefined ? undefined : kp >= 6 ? 'bad' : kp >= 4 ? 'warn' : 'good' }), row('Measured', d.kp_timestamp ? ago(when(str(d.kp_timestamp).replace(/Z?$/, 'Z'))) : ''))),
      ...section('Solar flares', ((d.solar_flares ?? []) as Raw[]).map(f => ({ label: `Class ${f.class}`, value: ago(when(f.peak)), tone: /^X/.test(f.class) ? 'bad' as Tone : /^M/.test(f.class) ? 'warn' as Tone : undefined }))),
      ...section('Bulletins', ((d.alerts ?? []) as Raw[]).slice(0, 6).map(a => ({ label: plain(a.message).replace(/^Space Weather Message Code: \w+ Serial Number: \d+ Issue Time: [\w ]+UTC\s*/i, ''), note: ago(when(str(a.issue_datetime).replace(' ', 'T') + 'Z')) }))),
    ], { summary: kp !== undefined && kp >= 5 ? 'Strong enough for aurora away from the poles, and to disturb GPS and radio.' : undefined, source: 'NOAA Space Weather Prediction Center' });
  },
  async trending(_, s) {
    const d = await ask('/api/oi/trending', s, 15_000);
    if (!d.items?.length) throw new Error('Polymarket did not answer');
    return report('What the world bets on', section(undefined, (d.items as Raw[]).map(t => ({ label: t.question, value: `${Math.round(t.probability > 1 ? t.probability : t.probability * 100)}%`, note: line(`${usd(t.volume)} traded`, `closes ${day(t.closes)}`), url: web(t.url), tool: { id: 'forecast', input: t.question } }))), { source: 'Polymarket' });
  },

  /* ───────── Network ───────── */
  async ip(input, s) {
    const d = await ask(`/api/osint/ip?ip=${q(need(input.trim(), 'an IP address'))}`, s), g = d.geo;
    if (!g) throw new Error('Nothing is known about this address');
    return report(d.ip, [
      ...section(undefined, rows(row('Place', line(g.city, g.region, g.country), place(g, 'lat', 'lon')), row('Provider', g.isp), row('Organisation', g.org), row('Network', g.as_number), row('Time zone', g.timezone))),
      ...section('What it is', rows(row('Proxy or VPN', !!g.is_proxy, { tone: g.is_proxy ? 'warn' : undefined }), row('Data centre', !!g.is_hosting), row('Mobile network', !!g.is_mobile))), ...sanctions(d.sanctions_match),
    ], { source: 'ip-api.com, OFAC' });
  },
  async self(_, s) {
    // The website works this out from the visitor's request; here the phone asks for itself.
    const d = await fetch('https://ipwho.is/', { signal: AbortSignal.any([s, AbortSignal.timeout(12_000)]) }).then(r => r.json()) as Raw;
    if (!d.ip) throw new Error('The address service did not answer');
    return report('My connection', section(undefined, rows(row('Address', d.ip, { tool: { id: 'ip', input: str(d.ip) } }), row('Seems to be in', line(d.city, d.region, d.country), place(d, 'latitude', 'longitude')), row('Provider', d.connection?.isp ?? d.connection?.org), row('Network', d.connection?.asn ? `AS${d.connection.asn}` : ''))), { summary: 'What any site you open can see. The place is worked out from the address and can be a city or more off.', source: 'ipwho.is' });
  },
  async portscan(input, s) {
    const d = await scan(input, s);
    return report(d.target, [
      ...section(undefined, about(d)),
      ...section('Open ports', ((d.ports ?? []) as Raw[]).map(p => (typeof p === 'number' ? { label: String(p) } : { label: `${p.port}${p.transport ? `/${p.transport}` : ''}`, value: line(p.service, p.product, p.version), note: line(p.title, p.vulns?.length ? `${p.vulns.length} known weaknesses` : ''), tone: p.vulns?.length ? 'bad' as Tone : undefined }))),
      ...weak(d.vulns),
    ], { summary: str(d.note) || undefined, source: d.source === 'shodan' ? 'Shodan' : 'Shodan InternetDB' });
  },
  async vuln(input, s) {
    const d = await scan(input, s), ids = ((d.vulns ?? []) as string[]).slice(0, 20);
    const known = await Promise.allSettled(ids.slice(0, 10).map(id => ask(`/api/osint/cve?cve=${q(id)}`, s, 12_000)));
    const list = ids.map((id, i) => { const k = known[i]?.status === 'fulfilled' ? (known[i] as PromiseFulfilledResult<Raw>).value : null; return { id, score: num(k?.cvss), text: str(k?.description) }; }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return report(d.target, [...section(undefined, about(d)), ...section('Known weaknesses', list.map(v => ({ label: v.id, value: v.score !== undefined ? v.score.toFixed(1) : '', note: v.text.slice(0, 220), tone: (v.score ?? 0) >= 7 ? 'bad' as Tone : 'warn' as Tone, tool: { id: 'cve', input: v.id } })))], { summary: list.length ? 'Matched by software version, not tested: the host may already be patched.' : 'Shodan ties no known weakness to this host. That is not proof there is none.', source: 'Shodan, MITRE' });
  },
  async sweep(input, s) {
    const d = await ask(`/api/osint/sweep?ip=${q(need(input.trim(), 'an IP address'))}&cidr=24`, s, 20_000);
    const net = str(d.target_ip).split('.').slice(0, 3).join('.');
    const found = await batchFetch(Array.from({ length: 254 }, (_, i) => `${net}.${i + 1}`), 12, async (ip: string) => {
      s.throwIfAborted();
      const r = await fetch(`https://internetdb.shodan.io/${ip}`, { signal: AbortSignal.any([s, AbortSignal.timeout(8000)]) });
      return r.ok ? await r.json() as Raw : null;
    });
    const hosts = found.filter((h): h is Raw => !!h?.ports?.length);
    return report(`${net}.0/24`, [
      ...section(undefined, rows(row('Place', line(d.center?.city, d.center?.country), place(d.center)), row('Provider', d.center?.isp), row('Hosts with open ports', `${hosts.length} of 254`), row('With known weaknesses', hosts.filter(h => h.vulns?.length).length))),
      ...section('Hosts', hosts.sort((a, b) => b.vulns.length - a.vulns.length).map(h => ({ label: h.ip, value: h.ports.slice(0, 6).join(', '), note: line(classify(h), h.hostnames?.[0], h.vulns?.length ? `${h.vulns.length} known weaknesses` : ''), tone: h.vulns?.length ? 'bad' as Tone : undefined, tool: { id: 'portscan', input: h.ip } }))),
    ], { summary: "Read from Shodan's records. Nothing was sent to these machines.", source: 'Shodan InternetDB' });
  },
  async bgp(input, s) {
    const d = await ask(`/api/osint/bgp?query=${q(need(input.trim(), 'an IP address or AS number'))}`, s, 30_000);
    return report(input.trim().toUpperCase(), generic(Object.fromEntries(Object.entries(d).filter(([k]) => !/^(query|type)$/.test(k)))), { source: 'BGPView, RIPEstat' });
  },
  async mac(input, s) {
    const d = await ask(`/api/osint/mac?mac=${q(need(input.trim(), 'a MAC address'))}`, s, 15_000);
    return report(d.mac ?? input, section(undefined, rows(row('Made by', d.vendor), row('Address', d.address), row('Prefix', d.prefix))), { summary: /not found/i.test(str(d.vendor)) ? 'No maker has registered this prefix. Phones often use a random address to avoid being tracked.' : undefined, source: 'maclookup.app' });
  },

  /* ───────── Websites ───────── */
  async dns(input, s) {
    const d = await ask(`/api/osint/dns?domain=${q(need(host(input), 'a domain'))}`, s, 30_000);
    const recs = (d.records ?? d) as Raw;
    const sections = Object.entries(recs).filter(([, v]) => Array.isArray(v) && v.length).flatMap(([k, v]) => section(k.toUpperCase(), (v as any[]).map(x => (typeof x === 'object' ? { label: str(x.data ?? x.value ?? x.address ?? x.name), note: num(x.TTL ?? x.ttl) ? `Kept ${x.TTL ?? x.ttl} s` : '' } : { label: str(x) }))));
    return report(host(input), sections.length ? sections : generic(d), { summary: sections.length ? undefined : 'No records found', source: 'Google Public DNS' });
  },
  async whois(input, s) {
    const d = await ask(`/api/osint/whois?domain=${q(need(host(input), 'a domain'))}`, s, 40_000), g = d.security_score;
    const ends = when(d.expiration);
    return report(d.domain, [
      ...section(undefined, rows(row('Registered', day(d.registration)), row('Expires', day(d.expiration), { tone: ends && ends - Date.now() < 30 * 86_400_000 ? 'warn' : undefined }), row('Last changed', day(d.last_changed)), row('Name servers', d.rdap?.nameservers), row('Status', ((d.rdap?.status ?? []) as string[]).slice(0, 5)))),
      ...section('Registered through', ((d.rdap?.entities ?? []) as Raw[]).map(e => ({ label: str(e.name || e.org), value: ((e.roles ?? []) as string[]).join(', ') }))), ...headers(d), ...sanctions(d.sanctions_match),
    ], { summary: d.registration ? undefined : 'The registry gave no record for this name.', source: g ? 'RDAP, the site itself' : 'RDAP' });
  },
  async headers(input, s) {
    const d = await ask(`/api/osint/whois?domain=${q(need(host(input), 'a website'))}`, s, 40_000);
    if (!d.http) throw new Error('The site did not answer');
    return report(d.domain, headers(d), { summary: 'Headers a site can send to protect its visitors. Missing ones are worth adding, not a breach.', source: 'The site itself' });
  },
  async certs(input, s) {
    const d = await ask(`/api/osint/certs?domain=${q(need(host(input), 'a domain'))}`, s, 45_000);
    return report(d.domain, [
      ...section(undefined, rows(row('Certificates issued', d.total_certs), row('Names found', d.unique_subdomains))),
      ...section('Subdomains', ((d.subdomains ?? []) as string[]).slice(0, 200).map(x => ({ label: x, tool: { id: 'dns', input: x } }))),
      ...section('Latest certificates', ((d.certificates ?? []) as Raw[]).slice(0, 15).map(c => ({ label: str(c.common_name), value: day(c.not_after), note: /O=([^,]+)/.exec(str(c.issuer))?.[1] ?? '' }))),
    ], { source: 'crt.sh' });
  },

  /* ───────── Threats ───────── */
  async threats(input, s) {
    const d = await ask(`/api/osint/threats?query=${q(need(input.trim(), 'an address, domain or hash'))}`, s, 40_000);
    return report(input.trim(), [
      ...section(undefined, rows(row('Threat level', sentence(str(d.threat_level)), { tone: RISK[d.threat_level] }), row('Reports naming it', d.otx?.pulse_count), row('Tor exit node', d.tor_exit_node, { tone: d.tor_exit_node ? 'warn' : undefined }), row('Country', d.otx?.country), row('Network', d.otx?.asn), row('Registrar', d.otx?.whois?.registrar))),
      ...section('Newest threat reports worldwide', ((d.pulses ?? []) as Raw[]).slice(0, 8).map(p => ({ label: p.name, note: line(p.adversary, ago(when(p.modified ?? p.created))) }))),
    ], { summary: d.threat_level === 'UNKNOWN' ? 'The reputation source did not answer, so this is unknown, not clean.' : undefined, source: 'AlienVault OTX, Tor Project' });
  },
  async cve(input, s) {
    const d = await ask(`/api/osint/cve?cve=${q(need(input.trim().toUpperCase(), 'a CVE number'))}`, s, 20_000);
    return report(d.id, [
      { rows: rows(row('Severity', d.severity ? sentence(d.severity) : 'Not scored', { note: d.cvss ? `CVSS ${d.cvss}` : '', tone: RISK[d.severity] }), row('Kind', d.cwe), row('Published', day(d.published)), row('Updated', day(d.modified))), text: plain(d.description) },
      ...section('Affects', ((d.affected ?? []) as Raw[]).map(a => ({ label: line(a.vendor, a.product), note: (a.versions ?? []).join(', ') }))),
      ...section('References', ((d.references ?? []) as string[]).filter(web).map(u => ({ label: host(u), note: u, url: u }))),
    ], { source: 'MITRE' });
  },
  async kev(_, s) {
    const d = await ask('/api/cyber-threats', s, 30_000);
    return report('Exploited now', section(undefined, ((d.threats ?? []) as Raw[]).map(t => ({ label: line(t.vendor, t.product), value: day(t.date), note: `${t.id}: ${t.name}`, tool: { id: 'cve', input: t.id } }))), { summary: d.threats?.length ? 'Weaknesses attackers are using, added in the last month.' : 'Nothing was added in the last month, or the catalogue did not answer.', source: 'CISA' });
  },
  async hudsonrock(input, s) {
    const d = await ask(`/api/osint/hudsonrock?query=${q(need(input.trim(), 'an email or domain'))}`, s, 40_000);
    return report(d.query, [
      ...section(undefined, rows(row('Exposed', !!d.compromised, { tone: d.compromised ? 'bad' : 'good' }), row('Infected machines', d.totalStealers), row('Employees', d.employees), row('Users', d.users), row('Third parties', d.third_parties))),
      ...section('Infections', ((d.stealers ?? []) as Raw[]).map(x => ({ label: day(x.date_compromised) || 'Date unknown', value: str(x.operating_system), note: line(x.stealer_family, num(x.total_user_services) ? `${x.total_user_services} personal logins` : '', num(x.total_corporate_services) ? `${x.total_corporate_services} work logins` : '') }))),
    ], { summary: d.compromised ? 'Passwords were taken by malware on a computer that used this address. Change them from a clean device and turn on two-step sign-in.' : 'No infected computer in this source used this address.', source: 'Hudson Rock' });
  },
  async leaks(input, s) {
    const d = await ask(`/api/osint/leaks?email=${q(need(input.trim(), 'an email address'))}`, s, 25_000);
    return report(d.email ?? input, [...section(undefined, rows(row('Breaches', d.breaches?.length || 'None found', { tone: d.breached ? 'bad' : 'good' }), row('What leaked', d.data_exposed))), ...section('Where', ((d.breaches ?? []) as string[]).map(b => ({ label: b })))], { source: 'XposedOrNot' });
  },
  async sanctions(input, s) {
    const d = await ask(`/api/osint/sanctions?query=${q(need(input.trim(), 'a name'))}`, s, 60_000);
    return report(d.query, section(undefined, ((d.matches ?? []) as Raw[]).map(m => ({ label: m.name, value: sentence(str(m.schema).replace(/([a-z])([A-Z])/g, '$1 $2')), note: line(((m.countries ?? []) as string[]).map(c => country(c.toUpperCase())).join(', '), ((m.programs ?? []) as string[]).join(', ')), tone: 'bad' as Tone }))), { summary: d.total ? `${d.total} entries with this name. A shared name is not the same person.` : 'No entry with this name.', source: d.source });
  },

  /* ───────── People ───────── */
  async username(input, s) {
    const d = await ask(`/api/osint/username?username=${q(need(input.trim().replace(/^@/, ''), 'a username'))}`, s, 90_000);
    return report(d.username, [
      ...section('Registered at', ((d.found ?? []) as Raw[]).map(f => ({ label: f.site, note: f.url, url: web(f.url) }))),
      ...section(undefined, rows(row('Sites checked', d.checked), row('Not there', d.not_found_count), row('Would not say', (d.blocked?.length ?? 0) + (d.errors?.length ?? 0)), row('Unreliable, left out', d.inconclusive?.length))),
    ], { summary: 'The same handle on two sites can be two people.', source: 'Sherlock' });
  },
  async github(input, s) {
    const d = await ask(`/api/osint/github?user=${q(need(input.trim().replace(/^@/, ''), 'a username'))}`, s, 20_000);
    return report(d.name || d.username, [
      { rows: rows(row('Username', d.username, { url: `https://github.com/${d.username}` }), row('Company', d.company), row('Place', d.location), row('Website', d.blog, { url: web(d.blog) }), row('Repositories', d.public_repos), row('Followers', d.followers), row('Joined', day(d.created_at))), text: str(d.bio) || undefined },
      ...section('Recent repositories', ((d.recent_repos ?? []) as Raw[]).map(r => ({ label: r.name, value: str(r.language), note: ago(when(r.updated)), url: `https://github.com/${d.username}/${r.name}` }))),
    ], { source: 'GitHub' });
  },
  async phone(input, s) {
    const d = await ask(`/api/osint/phone?number=${q(need(input.trim(), 'a number'))}`, s, 10_000);
    return report(d.international ?? input, section(undefined, rows(row('Valid', !!d.valid, { tone: d.valid ? 'good' : 'warn' }), row('Country', d.region, place(d)), row('Country code', d.country_code), row('Within the country', d.national), row('Line', d.line_type === 'MOBILE_OR_LANDLINE' ? 'Mobile or landline' : sentence(str(d.line_type))))), { summary: 'Worked out from the number itself on this phone. Nobody was asked about its owner.' });
  },

  /* ───────── Blockchain ───────── */
  async crypto(input, s) {
    const d = await ask(`/api/osint/crypto?address=${q(need(input.trim(), 'a wallet address'))}`, s, 60_000), a = d.activity ?? {}, sym = str(d.symbol);
    const coin = (n: unknown) => `${(num(n) ?? 0).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${sym}`;
    return report(`${d.chain_label ?? 'Wallet'}`, [
      ...section(undefined, rows(row('Address', d.address), row('Balance', coin(d.balance?.native), { note: num(d.balance?.usd) !== undefined ? usd(d.balance.usd) : '' }), row('Risk', `${sentence(str(d.risk?.level))}`, { note: `${d.risk?.score ?? 0} of 100`, tone: RISK[d.risk?.level] }), row('Sanctions', d.sanctions?.hit ? 'On a sanctions list' : d.sanctions?.screened ? 'Not listed' : 'Could not be checked', { tone: d.sanctions?.hit ? 'bad' : d.sanctions?.screened ? 'good' : 'warn' }), row('Known as', d.labels))),
      ...section('Why this risk', ((d.risk?.factors ?? []) as Raw[]).map(f => ({ label: f.label, note: f.detail, tone: RISK[f.severity] }))),
      ...section('Activity', rows(row('Transactions', num(a.tx_count) !== undefined ? int(a.tx_count) : ''), row('First seen', day(a.first_seen), { note: a.history_complete ? '' : 'in the part read' }), row('Last active', day(a.last_seen)), row('Received', d.flow ? coin(d.flow.total_in) : ''), row('Sent', d.flow ? coin(d.flow.total_out) : ''))),
      ...section('Trades with', ((d.counterparties ?? []) as Raw[]).slice(0, 12).map(c => ({ label: c.address, value: coin(c.value), note: line(c.direction === 'in' ? 'Paid in' : c.direction === 'out' ? 'Paid out' : 'Both ways', `${c.txs} times`), tool: { id: 'crypto', input: c.address } }))),
      ...section('Holds', ((d.tokens ?? []) as Raw[]).slice(0, 20).map(t => ({ label: str(t.name || t.symbol), value: num(t.amount) !== undefined ? num(t.amount)!.toLocaleString('en-US', { maximumFractionDigits: 4 }) : '', note: str(t.symbol) }))),
      ...section('Latest transactions', ((d.transactions ?? []) as Raw[]).slice(0, 20).map(t => ({ label: coin(t.value), value: day(t.time), note: line(({ in: 'Received', out: 'Sent', self: 'To itself' } as Raw)[t.direction], t.counterparty, t.failed ? 'failed' : '') }))),
    ], { summary: d.partial?.length ? `Incomplete: ${d.partial.join('; ')}.` : undefined, source: (d.sources ?? []).join(', ') });
  },
  async chain(input, s) {
    const d = await ask(`/api/chain/daily?days=${Number(input) || 30}`, s, 60_000), t = d.totals ?? {};
    return report('Chain threat brief', [
      ...section(undefined, rows(row('Hacks', t.exploit_count), row('Lost to them', num(t.exploit_losses_usd) ? usd(t.exploit_losses_usd) : ''), row('Critical weaknesses', t.critical_cves), row('Sanctioned wallets', t.sanctioned_wallet_count))),
      ...section('Hacks', ((d.exploits ?? []) as Raw[]).slice(0, 25).map(e => ({ label: e.name, value: num(e.amount_usd) !== undefined ? usd(e.amount_usd) : '', note: line(day(e.date), e.chain, e.technique), url: web(e.source) }))),
      ...section('Weaknesses', ((d.cves ?? []) as Raw[]).slice(0, 20).map(c => ({ label: c.id, value: c.cvss ? String(c.cvss) : '', note: str(c.description).slice(0, 180), tone: RISK[str(c.severity)], tool: { id: 'cve', input: c.id } }))),
      ...section('Sanctioned wallets', ((d.sanctioned_wallets ?? []) as Raw[]).slice(0, 25).map(w => ({ label: w.entity, value: w.asset, note: w.address, tool: { id: 'crypto', input: w.address } }))),
    ], { summary: d.degraded?.length ? `Incomplete: ${d.degraded.join('; ')}.` : `The last ${d.window_days ?? 30} days.`, source: (d.sources ?? []).join(', ') });
  },
};
const weak = (v: unknown) => section('Known weaknesses', ((v ?? []) as string[]).slice(0, 30).map(id => ({ label: id, tone: 'warn' as Tone, tool: { id: 'cve', input: id } })));
const classify = (h: Raw) => { try { const c = classifyDevice(h.ports, h.cpes ?? [], h.tags ?? []).device_type; return c === 'Unknown Host' ? '' : c; } catch { return ''; } };
const HEADER: [string, string][] = [['strict-transport-security', 'Always uses HTTPS'], ['content-security-policy', 'Limits what scripts can run'], ['x-frame-options', 'Cannot be framed by other sites'], ['x-content-type-options', 'File types cannot be guessed'], ['referrer-policy', 'Controls what other sites learn'], ['permissions-policy', 'Limits camera, microphone and place']];
function headers(d: Raw): Section[] {
  const h = d.http?.headers;
  if (!h) return [];
  return section('The site', rows(row('Protection', d.security_score?.grade, { note: `${d.security_score?.score ?? 0} of ${d.security_score?.max ?? 7} points`, tone: /[AB]/.test(d.security_score?.grade) ? 'good' : 'warn' }), row('Server', line(h.server, h['x-powered-by'])), row('Answers at', d.http.final_url), HEADER.map(([k, t]) => ({ label: t, value: h[k] ? 'Yes' : 'No', tone: h[k] ? 'good' as Tone : undefined }))));
}

export async function tool(id: string, input: string, signal: AbortSignal): Promise<Report> {
  const run = TOOL[id];
  if (!run) throw new Error(`No such tool: ${id}`);
  return run(input, signal);
}
export const hasTool = (id: string) => id in TOOL;

/** What is known of a point on the map: the place, its country, the air. */
export async function dossier(lat: number, lng: number): Promise<Report> {
  const [d, a] = await Promise.allSettled([route(`/api/region-dossier?lat=${lat}&lng=${lng}`, { timeoutMs: 25_000 }), weather(lat, lng)]);
  const r: Raw = d.status === 'fulfilled' ? d.value : {}, c = r.country ?? {}, now = a.status === 'fulfilled' ? a.value : [];
  const name = str(r.location?.display_name) || 'Open water';
  return report(name, [
    ...section('Now', now), ...section(undefined, [], { text: str(r.wikipedia?.extract) || undefined }),
    ...section(str(c.name) || str(r.location?.country) || 'Country', Object.entries(c).filter(([k, v]) => !/^(name|flag|lat|lng|code|cca2|cca3)/.test(k) && v !== null && (typeof v !== 'object' || Array.isArray(v))).flatMap(([k, v]) => row(sentence(k), typeof v === 'number' ? int(v) : v))),
    ...section(undefined, row(str(r.head_of_state?.position) || 'Head of state', r.head_of_state?.name)),
  ], { source: line('Open-Meteo', r.wikipedia ? 'Wikipedia' : '', c.name ? 'Wikidata' : '', 'GeoNames') });
}
/** Weather and air at a point, from Open-Meteo: no key, and no account of who asked. */
async function weather(lat: number, lng: number): Promise<Row[]> {
  const p = `latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}`;
  const [w, air] = await Promise.allSettled([
    fetch(`https://api.open-meteo.com/v1/forecast?${p}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_gusts_10m`, { signal: AbortSignal.timeout(10_000) }).then(r => r.json()),
    fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?${p}&current=pm2_5,us_aqi`, { signal: AbortSignal.timeout(10_000) }).then(r => r.json()),
  ]);
  const c = w.status === 'fulfilled' ? w.value.current : null, q = air.status === 'fulfilled' ? air.value.current : null, aqi = num(q?.us_aqi);
  return rows(row('Temperature', num(c?.temperature_2m) !== undefined ? `${Math.round(c.temperature_2m)} °C` : ''), row('Wind', num(c?.wind_speed_10m) !== undefined ? `${Math.round(c.wind_speed_10m)} km/h` : '', { note: num(c?.wind_gusts_10m) ? `gusts ${Math.round(c.wind_gusts_10m)}` : '' }), row('Rain in the last hour', num(c?.precipitation) ? `${c.precipitation} mm` : ''), row('Air quality', aqi !== undefined ? (aqi <= 50 ? 'Good' : aqi <= 100 ? 'Moderate' : aqi <= 150 ? 'Poor for sensitive people' : aqi <= 200 ? 'Unhealthy' : 'Very unhealthy') : '', { note: aqi !== undefined ? `AQI ${Math.round(aqi)}` : '', tone: aqi === undefined ? undefined : aqi <= 50 ? 'good' : aqi <= 150 ? 'warn' : 'bad' }));
}
