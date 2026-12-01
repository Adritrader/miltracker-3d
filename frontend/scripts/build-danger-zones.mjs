// Rebuilds frontend/public/data/danger-zones.json from Natural Earth (public domain).
// Not part of the app build — run it by hand when a zone changes:
//   mkdir -p /tmp/ne/data && cd /tmp/ne && npm i --no-save @turf/turf@7
//   for f in ne_50m_admin_0_countries ne_10m_admin_0_countries ne_10m_geography_marine_polys; do
//     curl -sSL -o data/$f.geojson https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/$f.geojson; done
//   cp <repo>/frontend/scripts/build-danger-zones.mjs . && OUT=<repo>/frontend/public/data/danger-zones.json node build-danger-zones.mjs
// Zone ids must match CONFLICT_ZONES in backend/services/aiDanger.js.
import fs from 'node:fs';
import * as turf from '@turf/turf';

const OUT = process.env.OUT || 'danger-zones.json';
const countries50 = JSON.parse(fs.readFileSync('data/ne_50m_admin_0_countries.geojson', 'utf8')).features;
const countries10 = JSON.parse(fs.readFileSync('data/ne_10m_admin_0_countries.geojson', 'utf8')).features;
const marine = JSON.parse(fs.readFileSync('data/ne_10m_geography_marine_polys.geojson', 'utf8')).features;

const country = (a3, hi = false) => {
  const f = (hi ? countries10 : countries50).find(x => x.properties.ADM0_A3 === a3);
  if (!f) throw new Error('country ' + a3);
  return turf.feature(f.geometry);
};
const sea = (name) => {
  const f = marine.find(x => (x.properties.name || x.properties.NAME) === name);
  if (!f) throw new Error('sea ' + name);
  return turf.feature(f.geometry);
};
const union = (...fs) => fs.reduce((a, b) => turf.union(turf.featureCollection([a, b])));
const clip = (f, bbox) => {
  // bboxClip leaves empty / degenerate rings for parts outside the box
  const g = turf.bboxClip(f, bbox).geometry;
  const polys = (g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates])
    .map(p => p.filter(r => r.length >= 4)).filter(p => p.length > 0);
  return turf.feature({ type: 'MultiPolygon', coordinates: polys });
};
const band = (a, b, km) => turf.intersect(turf.featureCollection([turf.buffer(a, km, { units: 'kilometers' }), turf.buffer(b, km, { units: 'kilometers' })]));

// Gaza: the Palestine polygon west of 34.6°E
function gaza() {
  const p = country('PSX', true).geometry;
  const polys = (p.type === 'MultiPolygon' ? p.coordinates : [p.coordinates]).filter(poly => poly[0].every(([lon]) => lon < 34.6));
  return turf.feature({ type: 'MultiPolygon', coordinates: polys });
}

const ZONES = {
  // Crimea is part of RUS in Natural Earth's default worldview; Ukraine by international recognition
  ukraine:       () => union(country('UKR'), clip(country('RUS'), [32.3, 44.3, 36.68, 46.25])),
  gaza:          () => gaza(),
  lebanon:       () => union(country('LBN', true), country('ISR', true)),
  iran_airspace: () => country('IRN'),
  persiangulf:   () => union(sea('Persian Gulf'), sea('Gulf of Oman')),
  red_sea:       () => union(sea('Red Sea'), sea('Bab el Mandeb')),
  iraq_syria:    () => band(country('IRQ'), country('SYR'), 60),
  kuwait:        () => country('KWT', true),
  cyprus:        () => union(country('CYP', true), country('CYN', true)),
  taiwan_strait: () => sea('Taiwan Strait'),
  south_cs:      () => sea('South China Sea'),
  uae_op_zone:   () => country('ARE'),
  north_korea:   () => union(country('PRK'), band(country('PRK'), country('KOR'), 30)),
  syria:         () => country('SYR'),
  somalia:       () => union(sea('Gulf of Aden'), country('SOM'), country('SOL')),
  russia_border: () => {
    const westRu = clip(union(country('RUS'), country('BLR')), [14, 45, 45, 72]);
    const nato = clip(union(country('NOR'), country('FIN'), country('EST'), country('LVA'), country('LTU'), country('POL')), [4, 45, 45, 72]);
    return band(nato, westRu, 70);
  },
  sahel:         () => union(country('MLI'), country('BFA'), country('NER')),
};

const round = (c) => (typeof c[0] === 'number' ? [Math.round(c[0] * 1000) / 1000, Math.round(c[1] * 1000) / 1000] : c.map(round));

const out = { source: 'Natural Earth (public domain), simplified', generated: new Date().toISOString().slice(0, 10), zones: {} };
for (const [id, make] of Object.entries(ZONES)) {
  let f = make();
  f = turf.simplify(f, { tolerance: 0.02, highQuality: true });
  // drop slivers under ~30 km² (islets, buffer artefacts)
  const g = f.geometry;
  const polys = (g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates])
    .filter(p => turf.area(turf.polygon(p)) > 30e6);
  const largest = polys.reduce((a, b) => (turf.area(turf.polygon(b)) > turf.area(turf.polygon(a)) ? b : a));
  let label = turf.centerOfMass(turf.polygon(largest)).geometry.coordinates;
  if (!turf.booleanPointInPolygon(label, turf.polygon(largest))) label = turf.pointOnFeature(turf.polygon(largest)).geometry.coordinates;
  out.zones[id] = { type: 'MultiPolygon', coordinates: round(polys), label: round(label) };
  const pts = polys.reduce((n, p) => n + p.reduce((m, r) => m + r.length, 0), 0);
  console.log(id.padEnd(14), String(polys.length).padStart(2), 'parts', String(pts).padStart(5), 'pts', 'label', round(label).join(','));
}

fs.writeFileSync(OUT, JSON.stringify(out));
console.log('bytes', fs.statSync(OUT).size);
