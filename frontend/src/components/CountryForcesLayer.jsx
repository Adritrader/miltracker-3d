/**
 * CountryForcesLayer – one glowing circle per major military power, its area
 * proportional to the yearly military spending (SIPRI), with a radiation
 * badge on the nuclear-armed states. A click opens the country's card in the
 * entity popup (type 'forces', ForcesCard). Static data, loaded the first
 * time the layer is shown: utils/militaryStrength.js.
 */
import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import { loadMilitaryStrength, formatUsd, forcesCards, FORCES_COLOR } from '../utils/militaryStrength.js';
import { silhouetteSvg } from '../utils/forceSilhouettes.js';

const MAX_PX = 46;   // ring of the largest spender
const MIN_PX = 11;   // floor, so small spenders stay visible and clickable
const RING = 0.6;    // ring diameter / image size: the rest is glow

/** Names on the globe from afar for the largest spenders only, the rest when zoomed in. */
const labelRange = (rank) => (rank && rank <= 10 ? 2.4e7 : rank && rank <= 25 ? 9e6 : 4.5e6);

const svgUri = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
/** A ring with a soft glow; hollow when the country reports no spending. */
function circleImage(filled) {
  const c = FORCES_COLOR;
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
<defs><radialGradient id="g"><stop offset="0" stop-color="${c}" stop-opacity="${filled ? 0.7 : 0.25}"/><stop offset="0.6" stop-color="${c}" stop-opacity="${filled ? 0.35 : 0.12}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>
<circle cx="50" cy="50" r="50" fill="url(#g)"/>
<circle cx="50" cy="50" r="${RING * 50 - 2}" fill="${filled ? c : 'none'}" fill-opacity="0.4" stroke="#c4b5fd" stroke-width="4"/>
${filled ? `<circle cx="50" cy="50" r="3.5" fill="#fff" fill-opacity="0.85"/>` : ''}</svg>`);
}
/** Amber radiation trefoil on a dark disc. */
function nuclearBadge() {
  const inner = silhouetteSvg('nuclear', { color: '#fbbf24', size: 20 }).replace(/^<svg[^>]*>|<\/svg>$/g, '');
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">
<circle cx="14" cy="14" r="13.2" fill="#140d02" fill-opacity="0.9" stroke="#fbbf24" stroke-width="1.4"/>
<g transform="translate(4 4) scale(0.7143)" fill="#fbbf24">${inner}</g></svg>`);
}

const CountryForcesLayer = ({ viewer, visible }) => {
  const dsRef = useRef(null);
  const [data, setData] = useState(null);

  // Load on first show only: most visitors never turn the layer on
  useEffect(() => {
    if (!visible || data) return undefined;
    let alive = true;
    loadMilitaryStrength().then(d => { if (alive && d.countries.length) setData(d); });
    return () => { alive = false; };
  }, [visible, data]);

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return undefined;
    if (dsRef.current && !viewer.dataSources.contains(dsRef.current)) dsRef.current = null;
    if (!dsRef.current) {
      dsRef.current = new Cesium.CustomDataSource('country_forces');
      viewer.dataSources.add(dsRef.current);
    }
    const ds = dsRef.current;
    ds.show = visible;
    if (!data || ds.entities.values.length) return undefined;

    const cards = forcesCards(data);
    const top = Math.max(...data.countries.map(c => c.spending?.usd || 0));
    const filledImg = circleImage(true);
    const hollowImg = circleImage(false);
    const badgeImg = nuclearBadge();
    const scale = new Cesium.NearFarScalar(1.5e6, 1.3, 2e7, 0.75);

    ds.entities.suspendEvents();
    for (const c of data.countries) {
      const usd = c.spending?.usd;
      // Area ∝ spending; no reported figure → an empty ring at the floor size
      const px = usd ? Math.max(MIN_PX, Math.sqrt(usd / top) * MAX_PX) : MIN_PX;
      const milData = cards[c.iso3];
      const position = Cesium.Cartesian3.fromDegrees(c.lon, c.lat, 100);
      ds.entities.add({
        id: `forces-${c.iso3}`,
        position,
        billboard: {
          image: usd ? filledImg : hollowImg,
          width: px / RING,
          height: px / RING,
          scaleByDistance: scale,
          disableDepthTestDistance: 2e6,
        },
        label: {
          text: usd ? `${c.name}  ${formatUsd(usd)}` : c.name,
          font: '600 12px "Share Tech Mono", monospace',
          fillColor: Cesium.Color.fromCssColorString('#ece8ff'),
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.TOP,
          pixelOffset: new Cesium.Cartesian2(0, px * 0.65 + 5),
          pixelOffsetScaleByDistance: scale,   // stays under the ring as it scales
          showBackground: true,
          backgroundColor: new Cesium.Color(0, 0, 0, 0.55),
          backgroundPadding: new Cesium.Cartesian2(5, 3),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, labelRange(c.rank)),
          disableDepthTestDistance: 2e6,
        },
        _milData: milData,
      });
      if (c.nuclear) {
        // Badge on the ring's upper right; opens the same card
        ds.entities.add({
          id: `forces-${c.iso3}-nuclear`,
          position,
          billboard: {
            image: badgeImg,
            width: 17,
            height: 17,
            pixelOffset: new Cesium.Cartesian2(px * 0.5 + 4, -(px * 0.5 + 3)),
            pixelOffsetScaleByDistance: scale,
            scaleByDistance: scale,
            disableDepthTestDistance: 2e6,
          },
          _milData: milData,
        });
      }
    }
    ds.entities.resumeEvents();
    return undefined;
  }, [viewer, visible, data]);

  // Remove the data source with the layer
  useEffect(() => () => {
    if (viewer && !viewer.isDestroyed() && dsRef.current) viewer.dataSources.remove(dsRef.current, true);
    dsRef.current = null;
  }, [viewer]);

  return null;
};

export default CountryForcesLayer;
