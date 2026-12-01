/**
 * ShipLayer – renders warships as animated Cesium billboard entities
 * with a fading historical trail showing each ship's trajectory.
 */

import { useEffect, useRef, useCallback } from 'react';
import * as Cesium from 'cesium';
import { SHIP_SVG, getShipColor } from '../utils/icons.js';
import { isValidCoord } from '../utils/geoUtils.js';
import { resolveCountry } from '../utils/militaryFilter.js';
import { saveTrails as idbSaveTrails, loadTrails as idbLoadTrails } from '../utils/trailStore.js';

const MAX_TRAIL_POINTS = 60;         // ~30 min of history at 30-s intervals

// Duration (ms) over which entity position is linearly interpolated.
// Ships move slowly so a 20-second lerp window is smooth and realistic.
const SMOOTH_MS = 20_000;

// Cache ship SVG icons keyed by (heading rounded to 10°, color).
// 36 headings × ~5 colors = 180 max entries.  LRU eviction keeps memory stable.
const MAX_SHIP_ICON_CACHE = 200;
const _shipIconCache = new Map();
function getCachedShipIcon(heading, color) {
  const h   = Math.round((heading || 0) / 10) * 10 % 360;
  const key = `${h}_${color}`;
  if (!_shipIconCache.has(key)) {
    if (_shipIconCache.size >= MAX_SHIP_ICON_CACHE) {
      // LRU: evict oldest entry (Maps preserve insertion order)
      _shipIconCache.delete(_shipIconCache.keys().next().value);
    }
    _shipIconCache.set(key, SHIP_SVG(h, color));
  }
  return _shipIconCache.get(key);
}

// Ship trail point mapper: IndexedDB {x,y,z} → Cesium.Cartesian3
const shipPointFromDB = p => new Cesium.Cartesian3(p.x, p.y, p.z);

// Badge for several ships at one spot (see clustering in getDS)
const _clusterIcons = new Map();
function shipClusterIcon(n) {
  const key = n > 9 ? '9+' : String(n);
  if (!_clusterIcons.has(key)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30"><circle cx="15" cy="15" r="13" fill="rgba(5,8,16,0.9)" stroke="#38bdf8" stroke-width="2"/><text x="15" y="16" text-anchor="middle" dominant-baseline="middle" font-family="Inter, system-ui, sans-serif" font-weight="700" font-size="12" fill="#e0f2fe">${key}</text></svg>`;
    _clusterIcons.set(key, `data:image/svg+xml,${encodeURIComponent(svg)}`);
  }
  return _clusterIcons.get(key);
}

const ShipLayer = ({ viewer, ships, visible, onSelect, isMobile = false, trackedList = null, replayMode = false, historyTrack = {} }) => {
  const entityMapRef   = useRef(new Map());
  const trailEntityRef = useRef(new Map());
  const trailPointsRef = useRef(new Map());
  const prevIdsRef     = useRef(new Set());
  const dsCache        = useRef({}); // name → CustomDataSource (O(1) lookup)
  const saveTimerRef   = useRef(null); // debounce IDB writes (10s)

  // Load persisted trails from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    idbLoadTrails('ship', shipPointFromDB).then(stored => {
      if (cancelled || stored.size === 0) return;
      const cur = trailPointsRef.current;
      for (const [id, pts] of stored.entries()) {
        const existing = cur.get(id);
        if (!existing || existing.length === 0) {
          cur.set(id, pts);
        } else {
          const merged = [...pts, ...existing].slice(-MAX_TRAIL_POINTS);
          cur.set(id, merged);
        }
      }
    });
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Flush trails to IndexedDB immediately when page hides/closes
  useEffect(() => {
    const flush = () => {
      clearTimeout(saveTimerRef.current);
      if (trailPointsRef.current.size > 0) idbSaveTrails('ship', trailPointsRef.current);
    };
    const onVisChange = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('beforeunload', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('beforeunload', flush);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // LOD constants — ships are always visible regardless of zoom level
  const MAX_RANGE   = 2e7;                    // 20 000 km (full-globe visibility)
  const LABEL_RANGE = isMobile ? 1.2e6 : 3e6;
  const TRAIL_RANGE = isMobile ? 0 : 2.5e6;  // disable trails on mobile

  const getDS = useCallback((name) => {
    if (!viewer || viewer.isDestroyed()) return null;
    if (dsCache.current[name] && !viewer.dataSources.contains(dsCache.current[name])) {
      dsCache.current[name] = null;
    }
    if (!dsCache.current[name]) {
      const ds = new Cesium.CustomDataSource(name);
      // Ships moored together at a naval base (real AIS: Haakonsvern, Kiel, Toulon…)
      // would draw a pile of overlapping icons and labels: merge icons that
      // actually overlap into one badge with the count. Click zooms in.
      if (name === 'ships') {
        ds.clustering.enabled = true;
        ds.clustering.pixelRange = 18;
        ds.clustering.minimumClusterSize = 2;
        ds.clustering.clusterEvent.addEventListener((entities, cluster) => {
          cluster.label.show = false;
          cluster.billboard.id = cluster.label.id;   // Cesium puts the member list on the label only
          cluster.billboard.show = true;
          cluster.billboard.image = shipClusterIcon(entities.length);
          cluster.billboard.width = 30;
          cluster.billboard.height = 30;
          cluster.billboard.verticalOrigin = Cesium.VerticalOrigin.CENTER;
          cluster.billboard.disableDepthTestDistance = Number.POSITIVE_INFINITY;
        });
      }
      dsCache.current[name] = ds;
      viewer.dataSources.add(ds);
    }
    return dsCache.current[name];
  }, [viewer]);

  // F-C3: Remove all owned DataSources on unmount
  useEffect(() => {
    return () => {
      if (!viewer || viewer.isDestroyed()) return;
      const names = ['ships', 'ship-trails', 'ship-replay-trails'];
      for (const name of names) {
        const ds = dsCache.current[name];
        if (ds) {
          try { viewer.dataSources.remove(ds, true); } catch (_) {}
          dsCache.current[name] = null;
        }
      }
    };
  }, [viewer]);

  // visibility is managed inside the main render loop below

  // ── Replay trail overlay ───────────────────────────────────────────────────
  // Renders full historical track for each ship when timeline replay is active.
  useEffect(() => {
    if (!viewer) return;
    const ds = getDS('ship-replay-trails');
    if (!ds) return;

    if (!replayMode || !historyTrack || Object.keys(historyTrack).length === 0) {
      ds.entities.removeAll();
      return;
    }

    ds.entities.suspendEvents();
    try {
      ds.entities.removeAll();
      const CYAN = Cesium.Color.fromCssColorString('#22d3ee');
      for (const [id, points] of Object.entries(historyTrack)) {
        if (!points || points.length < 2) continue;
        const validPoints = points
          .filter(p => p.lat != null && p.lon != null)
          .map(p => Cesium.Cartesian3.fromDegrees(p.lon, p.lat, 10));
        if (validPoints.length < 2) continue;
        ds.entities.add({
          id: `replay-ship-${id}`,
          polyline: {
            positions: new Cesium.ConstantProperty(validPoints),
            width: 2.5,
            material: new Cesium.PolylineGlowMaterialProperty({
              glowPower: 0.2,
              taperPower: 0.9,
              color: CYAN.withAlpha(0.80),
            }),
            clampToGround: true,
            followSurface: true,
          },
        });
      }
    } finally {
      ds.entities.resumeEvents();
    }
  }, [viewer, replayMode, historyTrack, getDS]);

  // ── Main update loop ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!viewer) return;
    const shipDS  = getDS('ships');
    const trailDS = getDS('ship-trails');
    if (!shipDS || !trailDS) return;

    // Always sync datasource visibility first
    shipDS.show  = visible;
    trailDS.show = visible;
    if (!visible) {
      shipDS.entities.removeAll();
      trailDS.entities.removeAll();
      entityMapRef.current.clear();
      trailEntityRef.current.clear();
      prevIdsRef.current = new Set();
      return;
    }

    const currentIds = new Set(ships.map(s => s.mmsi || s.id));

    shipDS.entities.suspendEvents();
    trailDS.entities.suspendEvents();
    try {
      // Remove stale entities
      for (const id of prevIdsRef.current) {
        if (!currentIds.has(id)) {
          const entity    = entityMapRef.current.get(id);
          const trailEnt  = trailEntityRef.current.get(id);
          if (entity)   shipDS.entities.remove(entity);
          if (trailEnt) trailDS.entities.remove(trailEnt);
          entityMapRef.current.delete(id);
          trailEntityRef.current.delete(id);
          trailPointsRef.current.delete(id);
        }
      }
      prevIdsRef.current = currentIds;

      // Pre-allocate stable Cesium value objects once per effect run (not inside the loop)
      // to avoid ~600+ short-lived GC allocations per ship update cycle.
      const ddcTrail  = new Cesium.DistanceDisplayCondition(0, TRAIL_RANGE);
      const ddcEntity = new Cesium.DistanceDisplayCondition(0, MAX_RANGE);
      const ddcLabel  = new Cesium.DistanceDisplayCondition(0, LABEL_RANGE);
      const nfsEntity = new Cesium.NearFarScalar(5e4, 1.2, MAX_RANGE, 0.4);
      const nfsLabel  = new Cesium.NearFarScalar(5e4, isMobile ? 1.4 : 1.1, LABEL_RANGE, 0.0);
      const labelOff  = new Cesium.Cartesian2(0, 22);
      const labelBg   = new Cesium.Color(0, 0, 0, 0.55);
      const labelPad  = new Cesium.Cartesian2(5, 3);
      const cTracked  = Cesium.Color.fromCssColorString('#FFD700');
      const cShip     = Cesium.Color.fromCssColorString('#00aaff');
      // Baseline vessels (no live AIS — last known homeport/deployment) are
      // dimmed so they don't read as live positions
      const cBaseline      = Cesium.Color.fromCssColorString('#8aa4b8').withAlpha(0.75);
      const tintLive       = Cesium.Color.WHITE;
      const tintBaseline   = new Cesium.Color(1, 1, 1, 0.45);

      // Add / update ships + trails
      for (const ship of ships) {
        if (!isValidCoord(ship.lat, ship.lon)) continue;
        const id       = ship.mmsi || ship.id;
        const position = Cesium.Cartesian3.fromDegrees(ship.lon, ship.lat, 0);
        const isTracked = trackedList?.has(id);
        const color    = isTracked ? '#FFD700' : getShipColor(ship.flag);
        const iconUri  = getCachedShipIcon(ship.heading || 0, color);

        // Build label: [FLAG_ISO] NAME
        const rawFlag    = ship.flag || ship.country || '';
        const resolved   = rawFlag ? resolveCountry(rawFlag) : null;
        const countryTag = (resolved && resolved.code !== '??') ? `[${resolved.code}]` : '';
        const shipLabel  = [countryTag, ship.name || id, ship.isBaseline && '(last known)'].filter(Boolean).join(' ');
        const tint       = ship.isBaseline && !isTracked ? tintBaseline : tintLive;
        const labelColor = isTracked ? cTracked : ship.isBaseline ? cBaseline : cShip;

        // ── Trail history ───────────────────────────────────────────────────
        if (!trailPointsRef.current.has(id)) trailPointsRef.current.set(id, []);
        const pts  = trailPointsRef.current.get(id);
        const last = pts[pts.length - 1];
        // Minimum movement: 200 m (filters GPS jitter while at anchor)
        const moved = !last || Cesium.Cartesian3.distance(last, position) > 200;
        if (moved) {
          pts.push(position);
          if (pts.length > MAX_TRAIL_POINTS) pts.splice(0, pts.length - MAX_TRAIL_POINTS);
        }

        const cesiumColor = Cesium.Color.fromCssColorString(color);

        // ── Polyline trail ──────────────────────────────────────────────────
        if (TRAIL_RANGE > 0 && pts.length >= 2) {
          if (trailEntityRef.current.has(id)) {
            // Only rebuild positions when trail actually grew (ship moved).
            // Without this guard, every update recreates a ConstantProperty
            // and copies the whole pts array even when the ship is at anchor.
            if (moved) {
              trailEntityRef.current.get(id).polyline.positions =
                new Cesium.ConstantProperty(pts.slice());
            }
          } else {
            const te = trailDS.entities.add({
              id: `ship-trail-${id}`,
              polyline: {
                positions: new Cesium.ConstantProperty(pts.slice()),
                width: 1.5,
                material: new Cesium.PolylineGlowMaterialProperty({
                  glowPower: 0.10,
                  taperPower: 1.0,
                  color: cesiumColor.withAlpha(0.65),
                }),
                clampToGround: true,
                distanceDisplayCondition: ddcTrail,
              },
            });
            trailEntityRef.current.set(id, te);
          }
        } else if (TRAIL_RANGE === 0 && trailEntityRef.current.has(id)) {
          trailDS.entities.remove(trailEntityRef.current.get(id));
          trailEntityRef.current.delete(id);
        }

        // ── Billboard / label ───────────────────────────────────────────────
        if (entityMapRef.current.has(id)) {
          const entity = entityMapRef.current.get(id);
          // Smooth position transition: lerp from current displayed position
          if (!entity._transition) {
            // Old entity (no CallbackProperty yet) — replace position with lerp-driven one
            const tr0 = { from: position, to: position, start: Date.now() };
            entity._transition = tr0;
            entity.position = new Cesium.CallbackProperty(() => {
              const elapsed = Date.now() - tr0.start;
              const t = Math.min(elapsed / SMOOTH_MS, 1);
              if (t >= 1) return tr0.to;
              return Cesium.Cartesian3.lerp(tr0.from, tr0.to, t, new Cesium.Cartesian3());
            }, false);
          }
          const tr  = entity._transition;
          const cur = entity.position?.getValue?.(Cesium.JulianDate.now());
          tr.from   = (cur && isFinite(cur.x)) ? Cesium.Cartesian3.clone(cur) : tr.to;
          tr.to     = position;
          tr.start  = Date.now();
          if (entity.billboard) entity.billboard.image = iconUri;
          if (entity.billboard) entity.billboard.color = tint;
          if (entity.label)     entity.label.text = new Cesium.ConstantProperty(shipLabel);
          if (entity.label)     entity.label.fillColor = labelColor;
          entity._milData = { ...ship, type_entity: 'ship' };
        } else {
          // Create smooth-moving entity — position driven by a lerp CallbackProperty
          const tr = { from: position, to: position, start: Date.now() };
          const posCallback = new Cesium.CallbackProperty(() => {
            const elapsed = Date.now() - tr.start;
            const t = Math.min(elapsed / SMOOTH_MS, 1);
            if (t >= 1) return tr.to;
            return Cesium.Cartesian3.lerp(tr.from, tr.to, t, new Cesium.Cartesian3());
          }, false);
          const entity = shipDS.entities.add({
            id: `ship-${id}`,
            position: posCallback,
            billboard: {
              image: iconUri,
              width:  isMobile ? 32 : 46,
              height: isMobile ? 32 : 46,
              // Baseline vessels dimmed to indicate "last known position"
              color: tint,
              verticalOrigin:   Cesium.VerticalOrigin.CENTER,
              horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
              scaleByDistance: nfsEntity,
              distanceDisplayCondition: ddcEntity,
              disableDepthTestDistance: 2e6,
            },
            label: {
              text: shipLabel,
              font: `bold ${isMobile ? 17 : 14}px "Share Tech Mono", monospace`,
              fillColor: labelColor,
              outlineColor: Cesium.Color.BLACK,
              outlineWidth: 3,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              verticalOrigin: Cesium.VerticalOrigin.TOP,
              pixelOffset: labelOff,
              scaleByDistance: nfsLabel,
              distanceDisplayCondition: ddcLabel,
              showBackground: true,
              backgroundColor: labelBg,
              backgroundPadding: labelPad,
              disableDepthTestDistance: 2e6,
            },
          });
          entity._milData = { ...ship, type_entity: 'ship' };
          entity._transition = tr;
          entityMapRef.current.set(id, entity);
        }
      }
    } finally {
      shipDS.entities.resumeEvents();
      trailDS.entities.resumeEvents();
      // Persist trails to IndexedDB (debounced 5s)
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => idbSaveTrails('ship', trailPointsRef.current), 15_000);
    }
  }, [viewer, ships, visible, trackedList, isMobile, getDS]);

  return null;
};

export default ShipLayer;
