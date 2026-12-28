/**
 * The website's dark basemap in the app's colours: near-black land, navy water,
 * slate roads and names. Burgundy is left out on purpose; it marks what the
 * reader should look at, and nothing on the map underneath competes with it.
 */
const INK = '#080B11', WATER = '#0C1728', SHORE = '#152338';
const ROAD = '#18202C', ROAD_BIG = '#222D3D', CASE = '#0B0F16', RAIL = '#141B25';
const BORDER = '#34435A', BORDER_SOFT = '#1E2937', HALO = '#05070B';
const NAME = '#9AA6B8', NAME_BIG = '#C3CBD8', NAME_SOFT = '#5F6C80', SEA_NAME = '#3E5270';

export function mapStyle(theirs) {
  const s = structuredClone(theirs);
  s.name = 'Osiris';
  // House numbers, stadium names and the see-through layers add nothing at this scale.
  s.layers = s.layers.filter(l => !/^(housenumber|poi_|water_shadow|building$|place_continent)/.test(l.id)).map(l => paint(l));
  return s;
}
function paint(l) {
  const id = l.id, p = (l.paint ??= {});
  if (l.type === 'background') p['background-color'] = INK;
  else if (l.type === 'fill') {
    if (id === 'water') p['fill-color'] = WATER;
    else if (id === 'building-top') { p['fill-color'] = '#101722'; p['fill-outline-color'] = '#1A2433'; }
    else if (id === 'landuse_residential') p['fill-color'] = '#0B1018';
    else { p['fill-color'] = '#090D14'; }
  } else if (l.type === 'line') {
    if (id === 'waterway') p['line-color'] = SHORE;
    else if (id === 'boundary_country_outline') { p['line-color'] = '#0F1826'; p['line-width'] = 4; }
    else if (id === 'boundary_country_inner') p['line-color'] = BORDER;
    else if (id.startsWith('boundary')) p['line-color'] = BORDER_SOFT;
    else if (/rail/.test(id)) p['line-color'] = RAIL;
    else if (/aeroway/.test(id)) p['line-color'] = '#1B2534';
    else if (/_case/.test(id)) p['line-color'] = CASE;
    else p['line-color'] = /_(mot|trunk|pri)_/.test(id) ? ROAD_BIG : ROAD;
  } else if (l.type === 'symbol') {
    p['text-halo-color'] = HALO; p['text-halo-width'] = 1;
    p['text-color'] = /^water/.test(id) ? SEA_NAME : /country|capital|r2$|r4$/.test(id) ? NAME_BIG : /state|suburb|hamlet|roadname/.test(id) ? NAME_SOFT : NAME;
    if (p['icon-color']) p['icon-color'] = NAME_SOFT;
    const y = (l.layout ??= {});
    // Names in English where there is one; the reader's flights and quakes are worldwide.
    if (y['text-field'] && !/ref/.test(JSON.stringify(y['text-field']))) y['text-field'] = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
    if (y['text-transform']) y['text-transform'] = 'none';
  }
  return l;
}
