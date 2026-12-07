/**
 * CountryForcesLayer – one circle per major military power, its area
 * proportional to the yearly military spending (SIPRI). A click opens the
 * country's figures in the entity popup (type 'forces'). Static data, loaded
 * the first time the layer is shown: utils/militaryStrength.js.
 */
import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import { loadMilitaryStrength, formatUsd, FORCES_COLOR } from '../utils/militaryStrength.js';

const MAX_PX = 30;   // the largest spender
const MIN_PX = 8;    // floor, so small spenders stay clickable

/** Names on the globe from afar for the largest spenders only, the rest when zoomed in. */
const labelRange = (rank) => (rank && rank <= 10 ? 2.4e7 : rank && rank <= 25 ? 9e6 : 4.5e6);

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

    const color = Cesium.Color.fromCssColorString(FORCES_COLOR);
    const top = Math.max(...data.countries.map(c => c.spending?.usd || 0));
    ds.entities.suspendEvents();
    for (const c of data.countries) {
      const usd = c.spending?.usd;
      // Area ∝ spending; no reported figure → an empty ring at the floor size
      const px = usd ? Math.max(MIN_PX, Math.sqrt(usd / top) * MAX_PX) : MIN_PX;
      ds.entities.add({
        id: `forces-${c.iso3}`,
        position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, 100),
        point: {
          pixelSize: px,
          color: usd ? color.withAlpha(0.35) : Cesium.Color.TRANSPARENT,
          outlineColor: color,
          outlineWidth: 2,
          scaleByDistance: new Cesium.NearFarScalar(1.5e6, 1.3, 2e7, 0.75),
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
          showBackground: true,
          backgroundColor: new Cesium.Color(0, 0, 0, 0.55),
          backgroundPadding: new Cesium.Cartesian2(5, 3),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, labelRange(c.rank)),
          disableDepthTestDistance: 2e6,
        },
        _milData: { ...c, type: 'forces', id: c.iso3, sources: data.sources },
      });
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
