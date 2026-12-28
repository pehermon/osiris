/**
 * The layers and tools the app offers. Written out as catalogue.json when the
 * engine is built, so the app can show them before the engine has started.
 */
export interface LayerInfo {
  key: string; title: string; note: string; group: string; symbol: string;
  /** Seconds between redraws. Moving things are placed again every few seconds from their last known course. */
  every: number;
  /** Nothing is asked for below this zoom. */
  minZoom?: number;
  /** Lines and areas rather than points. */
  shape?: 'line' | 'area';
  /** Drawn by the map itself from picture tiles. */
  tiles?: boolean;
  /** The setting it needs before it can show anything. */
  needs?: string;
  on?: boolean;
}

export const LAYERS: LayerInfo[] = [
  { key: 'flights', title: 'Airliners', note: 'Live positions', group: 'Air', symbol: 'airplane', every: 3, on: true },
  { key: 'jets', title: 'Business jets', note: 'Live positions', group: 'Air', symbol: 'airplane.departure', every: 3 },
  { key: 'private', title: 'Private aircraft', note: 'Live positions', group: 'Air', symbol: 'airplane.circle', every: 3 },
  { key: 'military', title: 'Military aircraft', note: 'Broadcasting their position', group: 'Air', symbol: 'shield', every: 3, on: true },

  { key: 'ships', title: 'Ships', note: 'Live AIS in the area on screen', group: 'Sea', symbol: 'ferry', every: 4, minZoom: 4, needs: 'ais' },
  { key: 'ports', title: 'Ports', note: 'Container and energy ports', group: 'Sea', symbol: 'shippingbox', every: 300 },
  { key: 'chokepoints', title: 'Chokepoints', note: 'Hormuz, Suez, Malacca and others', group: 'Sea', symbol: 'arrow.left.and.right', every: 300 },
  { key: 'cables', title: 'Undersea cables', note: 'Internet cables', group: 'Sea', symbol: 'cable.connector', every: 86_400, shape: 'line' },

  { key: 'sat_science', title: 'Stations and telescopes', note: 'ISS, Tiangong, Hubble', group: 'Space', symbol: 'moon.stars', every: 2, on: true },
  { key: 'sat_military', title: 'Military satellites', note: 'Reconnaissance and early warning', group: 'Space', symbol: 'eye', every: 4 },
  { key: 'sat_navigation', title: 'Navigation satellites', note: 'GPS, Galileo, GLONASS, BeiDou', group: 'Space', symbol: 'location.north.line', every: 4 },
  { key: 'sat_earth', title: 'Earth observation', note: 'Weather and imaging', group: 'Space', symbol: 'globe.americas', every: 4 },
  { key: 'sat_comms', title: 'Starlink and comms', note: 'Thousands of satellites', group: 'Space', symbol: 'antenna.radiowaves.left.and.right', every: 5 },

  { key: 'earthquakes', title: 'Earthquakes', note: 'Magnitude 2.5 and up, last day', group: 'Hazards', symbol: 'waveform.path.ecg', every: 60, on: true },
  { key: 'fires', title: 'Fires', note: 'Satellite detections, last day', group: 'Hazards', symbol: 'flame', every: 600 },
  { key: 'weather', title: 'Severe weather', note: 'Official warnings and storms', group: 'Hazards', symbol: 'cloud.bolt', every: 300 },
  { key: 'incidents', title: 'Disaster alerts', note: 'GDACS', group: 'Hazards', symbol: 'exclamationmark.triangle', every: 300 },

  { key: 'war_zones', title: 'Conflict zones', note: 'With their latest headlines', group: 'Conflict', symbol: 'scope', every: 300, on: true },
  { key: 'frontlines', title: 'Ukraine front line', note: 'DeepState', group: 'Conflict', symbol: 'map', every: 1800, shape: 'area' },
  { key: 'news', title: 'News on the map', note: 'Reports placed where they happened', group: 'Conflict', symbol: 'newspaper', every: 180 },
  { key: 'gdelt_events', title: 'GDELT events', note: 'Worldwide event database, every 15 min', group: 'Conflict', symbol: 'dot.radiowaves.left.and.right', every: 600 },

  { key: 'cctv', title: 'Cameras', note: 'Public traffic and city cameras', group: 'Watch', symbol: 'video', every: 120, minZoom: 4 },
  { key: 'live_news', title: 'Live TV news', note: 'Broadcasts from around the world', group: 'Watch', symbol: 'tv', every: 86_400 },
  { key: 'infrastructure', title: 'Nuclear sites', note: 'Flagged when a quake is near', group: 'Watch', symbol: 'atom', every: 900 },
  { key: 'transit', title: 'Buses and trains', note: 'Live, where operators publish it', group: 'Watch', symbol: 'bus', every: 20, minZoom: 8 },

  { key: 'malware', title: 'Malware servers', note: 'Command and control hosts', group: 'Cyber', symbol: 'ladybug', every: 300 },
  { key: 'cyber_attacks', title: 'Botnet servers', note: 'Feodo blocklist and researcher reports', group: 'Cyber', symbol: 'network', every: 300 },
  { key: 'cf_outages', title: 'Internet outages', note: 'Cloudflare Radar', group: 'Cyber', symbol: 'wifi.slash', every: 600, needs: 'cloudflare' },
  { key: 'cf_attacks', title: 'Attack origins', note: 'Cloudflare Radar', group: 'Cyber', symbol: 'bolt.horizontal', every: 600, needs: 'cloudflare' },

  { key: 'rain', title: 'Rain radar', note: 'RainViewer, every 10 min', group: 'Map', symbol: 'cloud.rain', every: 300, tiles: true },
  { key: 'clouds', title: 'Clouds', note: 'Yesterday to now, NASA GIBS', group: 'Map', symbol: 'cloud', every: 3600, tiles: true },
  { key: 'wind', title: 'Wind', note: 'NOAA forecast at the surface', group: 'Map', symbol: 'wind', every: 1800 },
  { key: 'imagery', title: 'Satellite picture', note: 'Esri World Imagery', group: 'Map', symbol: 'photo', every: 86_400, tiles: true },
  { key: 'day_night', title: 'Day and night', note: 'Where the sun is down', group: 'Map', symbol: 'circle.lefthalf.filled', every: 60, shape: 'area' },
  { key: 'relief', title: 'Relief', note: 'Mountains, shaded', group: 'Map', symbol: 'mountain.2', every: 86_400, tiles: true },
];

export interface ToolInfo {
  id: string; title: string; note: string; group: string; symbol: string;
  /** What to type; none for a tool that needs no input. */
  ask?: string;
  keyboard?: 'text' | 'url' | 'email' | 'phone';
  /** Searches the web for a person or an account: the app says so once. */
  person?: boolean;
}

export const TOOLS: ToolInfo[] = [
  { id: 'markets', title: 'Markets', note: 'Indices, oil, metals, crypto and currencies', group: 'World', symbol: 'chart.line.uptrend.xyaxis' },
  { id: 'country_risk', title: 'Country risk', note: 'A hand-made ranking, with open exchanges', group: 'World', symbol: 'flag' },
  { id: 'supply', title: 'Supply chain', note: 'Key suppliers against live hazards', group: 'World', symbol: 'shippingbox.and.arrow.backward' },
  { id: 'space_weather', title: 'Space weather', note: 'Solar flares and geomagnetic storms', group: 'World', symbol: 'sun.max' },
  { id: 'trending', title: 'What the world bets on', note: 'The busiest questions on Polymarket', group: 'World', symbol: 'percent' },

  { id: 'ip', title: 'IP address', note: 'Where it is and who runs it', group: 'Network', symbol: 'mappin.and.ellipse', ask: 'IP address', keyboard: 'url' },
  { id: 'portscan', title: 'Open ports', note: "Shodan's record of the host; nothing is sent to it", group: 'Network', symbol: 'dot.radiowaves.right', ask: 'IP or hostname', keyboard: 'url' },
  { id: 'vuln', title: 'Known weaknesses', note: 'CVEs Shodan ties to the host', group: 'Network', symbol: 'ladybug', ask: 'IP or hostname', keyboard: 'url' },
  { id: 'sweep', title: 'Subnet sweep', note: "Shodan's record of every neighbour", group: 'Network', symbol: 'square.grid.3x3', ask: 'IP address', keyboard: 'url' },
  { id: 'bgp', title: 'BGP route', note: 'Autonomous system and prefixes', group: 'Network', symbol: 'point.3.connected.trianglepath.dotted', ask: 'IP or AS number', keyboard: 'url' },
  { id: 'mac', title: 'MAC address', note: 'Who made the device', group: 'Network', symbol: 'cpu', ask: 'MAC address', keyboard: 'url' },
  { id: 'self', title: 'My connection', note: 'What the internet sees of this phone', group: 'Network', symbol: 'iphone.radiowaves.left.and.right' },

  { id: 'dns', title: 'DNS', note: 'Every record type', group: 'Websites', symbol: 'server.rack', ask: 'Domain', keyboard: 'url' },
  { id: 'whois', title: 'WHOIS', note: 'Registrar, dates and security headers', group: 'Websites', symbol: 'doc.text.magnifyingglass', ask: 'Domain', keyboard: 'url' },
  { id: 'certs', title: 'Certificates and subdomains', note: 'From the public certificate logs', group: 'Websites', symbol: 'lock', ask: 'Domain', keyboard: 'url' },
  { id: 'headers', title: 'Site headers', note: 'Security headers and server software', group: 'Websites', symbol: 'chevron.left.forwardslash.chevron.right', ask: 'Website', keyboard: 'url' },

  { id: 'threats', title: 'Reputation', note: 'An IP, domain or file hash across threat feeds', group: 'Threats', symbol: 'exclamationmark.shield', ask: 'IP, domain or hash', keyboard: 'url' },
  { id: 'cve', title: 'Vulnerability', note: 'One CVE explained', group: 'Threats', symbol: 'ant', ask: 'CVE-2021-44228', keyboard: 'url' },
  { id: 'kev', title: 'Exploited now', note: 'Newest in the CISA catalogue', group: 'Threats', symbol: 'flame', },
  { id: 'hudsonrock', title: 'Stolen credentials', note: 'Infostealer exposure of an email or domain', group: 'Threats', symbol: 'key.slash', ask: 'Email or domain', keyboard: 'email' },
  { id: 'leaks', title: 'Data leaks', note: 'Breaches an email appears in', group: 'Threats', symbol: 'drop.triangle', ask: 'Email', keyboard: 'email' },
  { id: 'sanctions', title: 'Sanctions', note: 'People, companies and ships on lists', group: 'Threats', symbol: 'hand.raised', ask: 'Name' },

  { id: 'username', title: 'Username', note: 'Where a handle is registered', group: 'People', symbol: 'person.text.rectangle', ask: 'Username', keyboard: 'url', person: true },
  { id: 'github', title: 'GitHub', note: 'Profile and repositories', group: 'People', symbol: 'terminal', ask: 'GitHub username', keyboard: 'url', person: true },
  { id: 'phone', title: 'Phone number', note: 'Country, region and line type', group: 'People', symbol: 'phone', ask: '+1 809 555 0100', keyboard: 'phone', person: true },

  { id: 'crypto', title: 'Wallet tracing', note: 'BTC, ETH or SOL: balance, activity, sanctions', group: 'Blockchain', symbol: 'bitcoinsign.circle', ask: 'Wallet address', keyboard: 'url' },
  { id: 'chain', title: 'Chain threat brief', note: 'Hacks, crypto weaknesses, sanctioned wallets', group: 'Blockchain', symbol: 'link' },
];
