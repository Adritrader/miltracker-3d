/**
 * DangerZoneLayer – conflict / tension zones + alert markers.
 *
 * Zone shapes come from /data/danger-zones.json, built from Natural Earth (public
 * domain) by frontend/scripts/build-danger-zones.mjs: real country borders for
 * land zones, named sea areas for maritime ones (they follow the coast instead of
 * cutting across land) and computed border bands (Iraq–Syria, NATO–Russia).
 * The hand-drawn outlines used before had a dozen vertices each — "Ukraine"
 * covered Moldova, the Red Sea crossed Egypt and Saudi Arabia.
 *
 * Style: a light fill tinted by severity, a crisp border on the ground (dashed
 * for 'medium' watch areas), and the centre pin with name + 72 h report count.
 * A zone without geometry (new id on the backend) falls back to its radius.
 */

import { useEffect, useRef, useCallback, useState } from 'react';
import * as Cesium from 'cesium';
import { ALERT_SVG } from '../utils/icons.js';

const SEV = {
  critical: { hex: '#ff4d4d', fill: 0.13, lineW: 2.4, dashed: false },
  high:     { hex: '#ff8a3d', fill: 0.10, lineW: 2.0, dashed: false },
  medium:   { hex: '#ffc24d', fill: 0.07, lineW: 1.8, dashed: true },
  low:      { hex: '#4ade80', fill: 0.05, lineW: 1.5, dashed: true },
};

// Loaded once per page, shared by every mount
let geoPromise = null;
function loadZoneGeometry() {
  if (!geoPromise) {
    geoPromise = fetch('/data/danger-zones.json')
      .then(r => (r.ok ? r.json() : { zones: {} }))
      .then(d => d.zones || {})
      .catch(() => { geoPromise = null; return {}; });
  }
  return geoPromise;
}

/** Approximate geodetic circle ring [[lon, lat], …] for zones without geometry */
function circleRing(lat, lon, radiusKm, N = 72) {
  const ring = [];
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * 2 * Math.PI;
    ring.push([lon + (radiusKm / (111.32 * cosLat)) * Math.sin(a), lat + (radiusKm / 111.32) * Math.cos(a)]);
  }
  return ring;
}

const toCartesian = (ring) => Cesium.Cartesian3.fromDegreesArray(ring.flat());

/** Build a small SVG data-URI icon for the zone centre pin */
function centerPinSVG(color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">
    <circle cx="14" cy="14" r="11" fill="rgba(8,14,26,0.78)" stroke="${color}" stroke-width="1.8"/>
    <circle cx="14" cy="14" r="4"  fill="${color}" opacity="0.9"/>
    <line x1="14" y1="3"  x2="14" y2="8"  stroke="${color}" stroke-width="1.4" opacity="0.7"/>
    <line x1="14" y1="20" x2="14" y2="25" stroke="${color}" stroke-width="1.4" opacity="0.7"/>
    <line x1="3"  y1="14" x2="8"  y2="14" stroke="${color}" stroke-width="1.4" opacity="0.7"/>
    <line x1="20" y1="14" x2="25" y2="14" stroke="${color}" stroke-width="1.4" opacity="0.7"/>
  </svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
const _pinCache = {};
function getCenterPin(sev) {
  if (!_pinCache[sev]) _pinCache[sev] = centerPinSVG(SEV[sev]?.hex || '#ff6600');
  return _pinCache[sev];
}

const DangerZoneLayer = ({ viewer, dangerZones, alerts, visible }) => {
  const [geo, setGeo] = useState(null);
  useEffect(() => {
    let alive = true;
    loadZoneGeometry().then(g => { if (alive) setGeo(g); });
    return () => { alive = false; };
  }, []);
  const zoneEntitiesRef  = useRef([]);
  const alertEntitiesRef = useRef([]);
  const dsRef = useRef(null);

  const getDS = useCallback(() => {
    if (!viewer || viewer.isDestroyed()) return null;
    if (dsRef.current && !viewer.dataSources.contains(dsRef.current)) dsRef.current = null;
    if (!dsRef.current) {
      dsRef.current = new Cesium.CustomDataSource('danger_zones');
      viewer.dataSources.add(dsRef.current);
    }
    return dsRef.current;
  }, [viewer]);

  // F-C3: Remove DataSource on unmount
  useEffect(() => {
    return () => {
      if (!viewer || viewer.isDestroyed()) return;
      if (dsRef.current) {
        try { viewer.dataSources.remove(dsRef.current, true); } catch (_) {}
        dsRef.current = null;
      }
    };
  }, [viewer]);

  // ── Single unified effect for zones + alerts ─────────────────────────
  // Two separate effects sharing one datasource caused race conditions:
  // each effect could overwrite ds.show set by the other. One effect = no race.
  useEffect(() => {
    if (!viewer) return;
    const ds = getDS();
    if (!ds) return;

    // Always removeAll first — guaranteed clean slate, no stale entities
    ds.entities.removeAll();
    zoneEntitiesRef.current = [];
    alertEntitiesRef.current = [];
    ds.show = visible;

    if (!visible) return; // nothing more to do when layer is toggled off

    // ── Draw danger zones ───────────────────────────────────────────────
    for (const zone of dangerZones) {
      const s   = SEV[zone.severity] || SEV.medium;
      const col = Cesium.Color.fromCssColorString(s.hex);

      // Polygons as [outer, ...holes] rings of [lon, lat]; circle when no geometry yet
      const polys = geo?.[zone.id]?.coordinates || (geo ? [[circleRing(zone.lat, zone.lon, zone.radius)]] : []);

      polys.forEach((rings, pi) => {
        // 1a. Fill on the ground, tinted by severity
        try {
          zoneEntitiesRef.current.push(ds.entities.add({
            id: `zone-fill-${zone.id}-${pi}`,
            polygon: {
              hierarchy: new Cesium.PolygonHierarchy(
                toCartesian(rings[0]),
                rings.slice(1).map(h => new Cesium.PolygonHierarchy(toCartesian(h))),
              ),
              material: col.withAlpha(s.fill),
              classificationType: Cesium.ClassificationType.BOTH,
            },
          }));
        } catch { /* skip */ }
        // 1b. Border of every ring, draped on the ground
        rings.forEach((ring, ri) => {
          try {
            zoneEntitiesRef.current.push(ds.entities.add({
              id: `zone-border-${zone.id}-${pi}-${ri}`,
              polyline: {
                positions: toCartesian(ring),
                width: s.lineW,
                clampToGround: true,
                material: s.dashed
                  ? new Cesium.PolylineDashMaterialProperty({ color: col.withAlpha(0.95), dashLength: 14 })
                  : col.withAlpha(0.9),
              },
            }));
          } catch { /* skip */ }
        });
      });

      // 2. Centre pin + label
      try {
        const pinE = ds.entities.add({
          id: `zone-pin-${zone.id}`,
          position: Cesium.Cartesian3.fromDegrees(zone.lon, zone.lat, 500),
          billboard: {
            image: getCenterPin(zone.severity),
            width: 26, height: 26,
            verticalOrigin: Cesium.VerticalOrigin.CENTER,
            disableDepthTestDistance: 2e6,
            scaleByDistance: new Cesium.NearFarScalar(1.5e6, 1.1, 1.5e7, 0.6),
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 2e7),
          },
          label: {
            // Report count = geolocated news inside the zone over 72 h (backend);
            // older backends don't send it
            text: zone.recentReports > 0
              ?`${zone.name.toUpperCase()}\n${zone.recentReports} REPORT${zone.recentReports === 1 ? '' : 'S'} · 72H`
              : zone.name.toUpperCase(),
            font: 'bold 12px "Share Tech Mono", monospace',
            fillColor: col,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -28),
            disableDepthTestDistance: 2e6,
            showBackground: true,
            backgroundColor: new Cesium.Color(0, 0, 0, 0.65),
            backgroundPadding: new Cesium.Cartesian2(7, 4),
            scaleByDistance: new Cesium.NearFarScalar(1.5e6, 1.0, 1.4e7, 0.55),
          },
        });
        zoneEntitiesRef.current.push(pinE);
      } catch { /* skip */ }
    }

    // ── Draw alert markers ──────────────────────────────────────────────
    for (let i = 0; i < Math.min((alerts || []).length, 20); i++) {
      const alert = alerts[i];
      if (!alert.lat || !alert.lon) continue;
      const s = SEV[alert.severity] || SEV.medium;
      const alertIcon = ALERT_SVG(s.hex);
      try {
        const entity = ds.entities.add({
          id: `alert-${alert.id != null ? alert.id : 'a'}-${i}`,
          position: Cesium.Cartesian3.fromDegrees(alert.lon, alert.lat, 500),
          billboard: {
            image: alertIcon,
            width: 26, height: 26,
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            disableDepthTestDistance: 2e6,
            scaleByDistance: new Cesium.NearFarScalar(1e5, 1.3, 1e7, 0.4),
          },
        });
        entity._alertData = alert;
        entity._milData   = { ...alert, type: 'alert' };
        alertEntitiesRef.current.push(entity);
      } catch { /* skip */ }
    }
  }, [viewer, dangerZones, alerts, visible, getDS, geo]);

  return null;
};

export default DangerZoneLayer;
