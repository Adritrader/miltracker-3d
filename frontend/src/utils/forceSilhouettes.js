/**
 * Flat side-view silhouettes for the "Military strength" card (and the
 * nuclear badge on the globe). Original drawings, one colour (currentColor);
 * vehicles and ships face right in a 64×28 box. Plain data so it can be used
 * by React and by plain SVG strings alike.
 *   kind → { box: viewBox, paths: [d, …], holes?: d (cut out with evenodd) }
 */

const circle = (x, y, r) => `M${x - r},${y} a${r},${r} 0 1 0 ${2 * r},0 a${r},${r} 0 1 0 ${-2 * r},0 Z`;

/** Radiation trefoil centred in a 28×28 box: a hub and three blades. */
function trefoil() {
  const c = 14; const r0 = 4.2; const r1 = 12.6;
  const pt = (r, deg) => { const a = (deg * Math.PI) / 180; return `${(c + r * Math.cos(a)).toFixed(2)},${(c + r * Math.sin(a)).toFixed(2)}`; };
  const blade = (mid) => `M${pt(r0, mid - 30)} L${pt(r1, mid - 30)} A${r1},${r1} 0 0 1 ${pt(r1, mid + 30)} L${pt(r0, mid + 30)} A${r0},${r0} 0 0 0 ${pt(r0, mid - 30)} Z`;
  return [circle(c, c, 2.6), blade(-90), blade(30), blade(150)].join(' ');
}

// Road wheels of the tank, cut out of its track
const WHEELS = [9, 16, 23, 30, 37, 44, 51];

export const SILHOUETTES = {
  // Top view (planform): a swept-wing fighter, nose right
  fighter: {
    box: '0 0 64 28',
    paths: ['M57,14 L50,12.4 L37,12 L25,2.5 L21.5,2.5 L24,11.6 L16,11.6 L11.5,6.5 L8.5,6.5 L10,11.8 L6,12.6 L6,15.4 L10,16.2 L8.5,21.5 L11.5,21.5 L16,16.4 L24,16.4 L21.5,25.5 L25,25.5 L37,16 L50,15.6 Z'],
  },
  helicopter: {
    box: '0 0 64 28',
    paths: [
      'M6,3.2 H58 V4.6 H6 Z',                                   // main rotor
      'M31,4.6 H33.2 V9.4 H31 Z',                               // mast
      'M51,17.5 C51,14 48.5,12 45,11.6 L40.5,9.2 L33.5,8.8 L29,10.8 L25,12.2 L9,13.4 L6.2,8 L3.6,8 L4.6,15.6 L25,16.6 L28,19.6 L46,19.6 C49.2,19.6 51,18.8 51,17.5 Z',
      'M27,17.2 H39 V18.8 H27 Z',                               // stub wing
      'M30.3,18.6 H36.7 A1.3,1.3 0 0 1 36.7,21.2 H30.3 A1.3,1.3 0 0 1 30.3,18.6 Z', // rocket pod
      'M47,19.4 L50.6,20.8 V21.6 L47,20.6 Z',                   // chin gun
      'M29.4,20.4 H30.6 V22.6 H29.4 Z', 'M43.4,19.6 H44.6 V22.6 H43.4 Z',
      circle(30, 24, 1.6), circle(44, 24, 1.6),
      'M1.8,5.4 L6.4,11.4 L5.8,11.9 L1.2,5.9 Z',                // tail rotor
    ],
  },
  tank: {
    box: '0 0 64 28',
    paths: [
      'M4,18.5 L8,13.5 L50,13.5 L58,16.5 L56,18.5 Z',            // hull
      'M18,13.5 L21,8.6 L38,7.8 L44.5,9.6 L45.5,13.5 Z',         // turret
      'M44,9.4 H61 V11.2 H44 Z', 'M59.3,8.8 H62.2 V11.8 H59.3 Z', // gun and muzzle brake
      'M26.5,7.9 H32 V6.2 H26.5 Z',                              // cupola
      'M21.6,8.6 L18.6,1.6 L19.2,1.4 L22.3,8.4 Z',               // antenna
      ...WHEELS.map(x => circle(x, 22.25, 0.9)),                 // wheel hubs
    ],
    holes: `M8.75,18.5 H51.25 A3.75,3.75 0 0 1 51.25,26 H8.75 A3.75,3.75 0 0 1 8.75,18.5 Z ${WHEELS.map(x => circle(x, 22.25, 2.5)).join(' ')}`,
  },
  carrier: {
    box: '0 0 64 28',
    paths: [
      'M1,14.6 H63 V16.2 H1 Z',                                 // flight deck
      'M3,16.2 H62 L58.5,22.5 H8 L3,18 Z',                       // hull
      'M38,8.5 H46 V14.6 H38 Z', 'M39,6.2 H45.5 V8.5 H39 Z',     // island
      'M40.6,6.2 L41.6,2.6 H42.8 L43.8,6.2 Z', 'M42,0.8 H42.5 V2.6 H42 Z',
      'M10,13.4 H15 L16,14.6 H9.4 Z', 'M20,13.4 H25 L26,14.6 H19.4 Z', 'M51,13.4 H55.5 L56.5,14.6 H50.4 Z', // aircraft on deck
    ],
  },
  destroyer: {
    box: '0 0 64 28',
    paths: [
      'M2,17.4 L61,16.2 L57.5,22.4 H6.5 Z',                      // hull
      'M24,17 V11.4 H31 V9.2 H38.5 V11.4 H41 V17 Z',             // superstructure and bridge
      'M31.6,9.2 L33.2,3.6 H34.8 L36.4,9.2 Z', 'M33.7,0.8 H34.3 V3.6 H33.7 Z', // pyramid mast
      'M16,17.2 V12.8 H22.5 V17.2 Z', 'M18,12.8 L18.8,10.6 H21.2 L21.8,12.8 Z', // aft block and funnel
      'M9,17.4 V15.2 H15.5 V17.4 Z',                             // hangar
      'M47,16.4 V14.6 L48.6,13.8 H51.4 V16.4 Z', 'M51,14.4 H56.5 V15.2 H51 Z', // bow gun
    ],
  },
  frigate: {
    box: '0 0 64 28',
    paths: [
      'M8,17.6 L55,16.6 L52.2,22 H11.5 Z',
      'M24,17.2 V12 H30.5 V10 H36.5 V12 H39 V17.2 Z',
      'M31.2,10 L32.4,5.4 H33.6 L34.8,10 Z', 'M32.7,3 H33.3 V5.4 H32.7 Z',
      'M14,17.4 V13.6 H23 V17.4 Z',
      'M43,16.6 V15 L44.4,14.3 H46.8 V16.6 Z', 'M46.5,14.9 H50.8 V15.6 H46.5 Z',
    ],
  },
  corvette: {
    box: '0 0 64 28',
    paths: [
      'M14,17.8 L50,17 L47.6,21.6 H17 Z',
      'M26,17.4 V12.8 H32 V10.8 H37 V17.4 Z',
      'M32.8,10.8 L33.7,7.2 H34.5 L35.4,10.8 Z', 'M33.85,5 H34.35 V7.2 H33.85 Z',
      'M40.5,17 V15.6 L41.6,15 H43.6 V17 Z', 'M43.4,15.5 H46.6 V16.1 H43.4 Z',
    ],
  },
  submarine: {
    box: '0 0 64 28',
    paths: [
      'M4,17.6 C7,14.4 12,13.4 16,13.4 H50 C56.5,13.4 60.5,15.2 60.5,17.6 C60.5,20 56.5,21.8 50,21.8 H16 C12,21.8 7,20.8 4,17.6 Z',
      'M36,13.6 L37,7 H43.5 L44.5,13.6 Z', 'M35.6,9.6 H45 V10.5 H35.6 Z', // sail and sail planes
      'M40,3.4 H41 V7 H40 Z',                                    // periscope
      'M5.4,17.4 L2,12.6 H4.4 L8.4,16.2 Z', 'M5.4,17.8 L2,22.6 H4.4 L8.4,19 Z', // rudders
    ],
  },
  amphibious: {
    box: '0 0 64 28',
    paths: [
      'M2,12.6 H60 V14 H2 Z',                                    // flight deck
      'M2,14 H61 L58,22 H4.5 L2,19.5 Z',                         // tall hull
      'M40,6.6 H47 V12.6 H40 Z', 'M41.8,6.6 L42.9,3 H44.1 L45.2,6.6 Z', 'M43.3,1.2 H43.7 V3 H43.3 Z', // island
      'M9,11.2 H16.6 V11.8 H9 Z', 'M11.4,11.8 H14.4 V12.6 H11.4 Z', // helicopters on deck
      'M21,11.2 H28.6 V11.8 H21 Z', 'M23.4,11.8 H26.4 V12.6 H23.4 Z',
    ],
  },
  // Standing infantryman with rifle, 20×28
  soldier: {
    box: '0 0 20 28',
    paths: [
      'M7,3.8 C7,1.7 8.6,0.6 10.4,0.6 C12.4,0.6 13.8,1.8 13.8,3.8 L14.8,4.5 H6.2 Z', // helmet
      'M8,4.5 H13.2 V7 C13.2,8 12.2,8.7 10.6,8.7 C9,8.7 8,8 8,7 Z',  // face
      'M6.4,9.4 H14.8 L15.8,17 H5.4 Z',                             // torso
      'M3.2,16 L16.8,9.5 L17.4,10.6 L3.8,17.1 Z',                   // rifle
      'M5.8,17 H10 L9.6,26 H6.4 Z', 'M10.8,17 H15.2 L14.8,26 H11.4 Z', // legs
      'M5.6,25.8 H10.1 V27.4 H5.6 Z', 'M11.2,25.8 H15.8 V27.4 H11.2 Z', // boots
    ],
  },
  nuclear: { box: '0 0 28 28', paths: [trefoil()] },
};

/** The same silhouette as an SVG string (for Cesium billboards and previews). */
export function silhouetteSvg(kind, { color = '#fff', size = 28 } = {}) {
  const s = SILHOUETTES[kind];
  const [, , w, h] = s.box.split(' ').map(Number);
  const body = s.paths.map(d => `<path d="${d}"/>`).join('') + (s.holes ? `<path fill-rule="evenodd" d="${s.holes}"/>` : '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${s.box}" width="${(size * w) / h}" height="${size}" fill="${color}">${body}</svg>`;
}
