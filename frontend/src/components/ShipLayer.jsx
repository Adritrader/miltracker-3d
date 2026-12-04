/**
 * ShipLayer – renders warships as animated Cesium billboard entities
 * with a trail showing each ship's recent route.
 *
 * Trails come from the server (/api/ships/tracks: every point with the time of
 * its AIS report) plus the reports received since. Only the last continuous
 * stretch is drawn — a gap of more than 45 min or a jump faster than 45 kn
 * starts a new one — so a ship that leaves receiver coverage and comes back
 * elsewhere is never joined by a straight line across land.
 */

import { useEffect, useRef, useCallback, useState } from 'react';
import * as Cesium from 'cesium';
import { SHIP_SVG, getShipColor } from '../utils/icons.js';
import { isValidCoord } from '../utils/geoUtils.js';
import { resolveCountry } from '../utils/militaryFilter.js';
import { deleteTrails } from '../utils/trailStore.js';
import { BACKEND } from '../utils/config.js';

const MAX_TRAIL_POINTS = 240;
const TRACK_MAX_MS = 6 * 3600_000;   // same window as backend/services/shipTracks.js
const GAP_MS = 45 * 60_000;
const MAX_KNOTS = 45;
const TRACKS_REFRESH_MS = 3 * 60_000;
const AGE_LABEL_MIN = 30;            // label shows "· 45 min ago" past this
const STALE_MIN = 60;                // icon dimmed past this: not a live position

function distKm(a, b) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Points [{t, lat, lon}] → the newest stretch with no gap and no impossible jump. */
function lastStretch(pts) {
  let start = pts.length - 1;
  while (start > 0) {
    const a = pts[start - 1];
    const b = pts[start];
    const dt = b.t - a.t;
    if (dt > GAP_MS) break;
    const km = distKm(a, b);
    if (dt <= 0 ? km > 0.15 : km / 1.852 / (dt / 3600_000) > MAX_KNOTS) break;
    start--;
  }
  return pts.slice(Math.max(0, start));
}

/** Server route + reports received since, in time order, one point per time. */
function mergeTrack(server = [], live = []) {
  const byTime = new Map();
  for (const p of server) byTime.set(p.t, p);
  for (const p of live) byTime.set(p.t, p);
  return [...byTime.values()].sort((a, b) => a.t - b.t).slice(-MAX_TRAIL_POINTS);
}

function ageMinutes(ship) {
  const t = Date.parse(ship.lastSeen || '');
  return Number.isFinite(t) ? Math.max(0, (Date.now() - t) / 60_000) : null;
}

function ageText(min) {
  if (min < 60) return `${Math.round(min)} min ago`;
  const h = min / 60;
  return `${h < 10 ? h.toFixed(1).replace(/\.0$/, '') : Math.round(h)} h ago`;
}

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

const ShipLayer = ({ viewer, ships, visible, onSelect, isMobile = false, trackedList = null, replayMode = false, historyTrack = {} }) => {
  const entityMapRef   = useRef(new Map());
  const trailEntityRef = useRef(new Map());
  const livePtsRef     = useRef(new Map());   // id → [{t, lat, lon}] reports received in this tab
  const serverTrackRef = useRef(new Map());   // id → [{t, lat, lon}] from /api/ships/tracks
  const trailSigRef    = useRef(new Map());   // id → signature of the drawn trail
  const prevIdsRef     = useRef(new Set());
  const dsCache        = useRef({}); // name → CustomDataSource (O(1) lookup)
  const [tracksVersion, setTracksVersion] = useState(0);

  // LOD constants — ships are always visible regardless of zoom level
  const MAX_RANGE   = 2e7;                    // 20 000 km (full-globe visibility)
  const LABEL_RANGE = isMobile ? 1.2e6 : 3e6;
  const TRAIL_RANGE = isMobile ? 0 : 2.5e6;  // disable trails on mobile

  // Ship trails used to be saved in IndexedDB without report times; drawing
  // them joined old and new positions with straight lines. Remove them once.
  useEffect(() => { deleteTrails('ship'); }, []);

  // Routes from the server (every point with its AIS report time)
  useEffect(() => {
    if (!visible || TRAIL_RANGE === 0) return undefined;
    let stop = false;
    const load = () => fetch(`${BACKEND}/api/ships/tracks`)
      .then(r => (r.ok ? r.json() : null))
      .then(body => {
        if (stop || !body || typeof body !== 'object') return;
        const m = new Map();
        for (const [id, pts] of Object.entries(body)) {
          if (Array.isArray(pts)) m.set(id, pts.map(([ts, lat, lon]) => ({ t: ts * 1000, lat, lon })));
        }
        serverTrackRef.current = m;
        setTracksVersion(v => v + 1);
      })
      .catch(() => { /* offline: keep the live trail */ });
    load();
    const timer = setInterval(load, TRACKS_REFRESH_MS);
    return () => { stop = true; clearInterval(timer); };
  }, [visible, TRAIL_RANGE]);

  const getDS = useCallback((name) => {
    if (!viewer || viewer.isDestroyed()) return null;
    if (dsCache.current[name] && !viewer.dataSources.contains(dsCache.current[name])) {
      dsCache.current[name] = null;
    }
    if (!dsCache.current[name]) {
      const ds = new Cesium.CustomDataSource(name);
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

  // ── Name placement ─────────────────────────────────────────────────────────
  // Ships moored together at a naval base would print their names on top of
  // each other. A name is shown only where it does not cover one already
  // placed — tracked ships first, then live reports, stale ones last — so
  // every ship keeps its icon and zooming in brings the other names back.
  const trackedRef = useRef(trackedList);
  trackedRef.current = trackedList;
  const placeLabelsRef = useRef(false);   // set when ships change: place names again
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return undefined;
    const scene = viewer.scene;
    const fontPx = isMobile ? 17 : 14;
    const nearScale = isMobile ? 1.4 : 1.1;
    const near2 = 5e4 * 5e4;
    const far2 = LABEL_RANGE * LABEL_RANGE;
    // Same curve as Cesium's scaleByDistance (czm_nearFarScalar), with the label's NearFarScalar
    const scaleAt = (d2) => nearScale * (1 - Math.pow(Math.min(1, Math.max(0, (d2 - near2) / (far2 - near2))), 0.2));
    const lastView = new Cesium.Matrix4();
    const scratch = new Cesium.Cartesian2();
    let lastRun = 0;

    const setShown = (e, v) => {
      if (e._nameShown !== v) { e.label.show = v; e._nameShown = v; }
    };
    const rank = (e) => {
      const d = e._milData || {};
      if (trackedRef.current?.has(d.mmsi || d.id)) return 0;
      const age = ageMinutes(d);
      return d.isBaseline || (age != null && age > STALE_MIN) ? 2 : 1;
    };

    const place = () => {
      const cam = viewer.camera.positionWC;
      const occluder = new Cesium.EllipsoidalOccluder(Cesium.Ellipsoid.WGS84, cam);
      const time = viewer.clock.currentTime;
      const cands = [];
      for (const e of entityMapRef.current.values()) {
        if (!e.label) continue;
        const pos = e.position?.getValue(time);
        if (!pos) continue;
        const d2 = Cesium.Cartesian3.distanceSquared(cam, pos);
        const c = d2 < far2 && occluder.isPointVisible(pos) && scene.cartesianToCanvasCoordinates(pos, scratch);
        if (!c) { setShown(e, true); continue; }   // too far or out of sight: Cesium hides it anyway
        const s = scaleAt(d2);
        const text = e.label.text?.getValue(time) || '';
        const w = (text.length * fontPx * 0.6 + 10) * s;
        const h = (fontPx * 1.25 + 6) * s;
        cands.push({ e, r: rank(e), id: e.id, x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y + 22, y1: c.y + 22 + h });
      }
      cands.sort((a, b) => a.r - b.r || (a.id < b.id ? -1 : 1));
      const placed = [];
      for (const b of cands) {
        const free = !placed.some(p => b.x0 < p.x1 + 2 && b.x1 > p.x0 - 2 && b.y0 < p.y1 + 1 && b.y1 > p.y0 - 1);
        if (free) placed.push(b);
        setShown(b.e, free);
      }
    };

    const onRender = () => {
      const now = performance.now();
      if (now - lastRun < 200) return;
      const moved = !Cesium.Matrix4.equalsEpsilon(viewer.camera.viewMatrix, lastView, 1e-7);
      if (!moved && !placeLabelsRef.current) return;
      Cesium.Matrix4.clone(viewer.camera.viewMatrix, lastView);
      placeLabelsRef.current = false;
      lastRun = now;
      place();
    };
    scene.postRender.addEventListener(onRender);
    return () => { if (!scene.isDestroyed()) scene.postRender.removeEventListener(onRender); };
  }, [viewer, isMobile, LABEL_RANGE]);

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
          livePtsRef.current.delete(id);
          trailSigRef.current.delete(id);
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
      const now            = Date.now();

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
        // How old the AIS report is: warships report irregularly and leave
        // receiver coverage, so a position can be minutes or hours old
        const age        = ageMinutes(ship);
        const stale      = age != null && age > STALE_MIN;
        const ageTag     = age != null && age > AGE_LABEL_MIN ? `· ${ageText(age)}` : '';
        const shipLabel  = [countryTag, ship.name || id, ship.isBaseline && '(last known)', ageTag].filter(Boolean).join(' ');
        const tint       = (ship.isBaseline || stale) && !isTracked ? tintBaseline : tintLive;
        const labelColor = isTracked ? cTracked : (ship.isBaseline || stale) ? cBaseline : cShip;

        // ── Trail: server route + reports received since ────────────────────
        const reportT = Date.parse(ship.lastSeen || '');
        let live = livePtsRef.current.get(id);
        if (!live) { live = []; livePtsRef.current.set(id, live); }
        if (Number.isFinite(reportT) && (!live.length || reportT > live[live.length - 1].t)) {
          live.push({ t: reportT, lat: ship.lat, lon: ship.lon });
          while (live.length && (now - live[0].t > TRACK_MAX_MS || live.length > MAX_TRAIL_POINTS)) live.shift();
        }
        const stretch = TRAIL_RANGE > 0 ? lastStretch(mergeTrack(serverTrackRef.current.get(String(id)), live)) : [];
        const sig = stretch.length ? `${stretch.length}:${stretch[0].t}:${stretch[stretch.length - 1].t}` : '';
        const changed = trailSigRef.current.get(id) !== sig;
        trailSigRef.current.set(id, sig);

        const cesiumColor = Cesium.Color.fromCssColorString(color);

        // ── Polyline trail ──────────────────────────────────────────────────
        if (stretch.length >= 2) {
          const pts = stretch.map(p => Cesium.Cartesian3.fromDegrees(p.lon, p.lat, 0));
          if (trailEntityRef.current.has(id)) {
            // Rebuild only when the drawn stretch changed (not on every update at anchor)
            if (changed) trailEntityRef.current.get(id).polyline.positions = new Cesium.ConstantProperty(pts);
          } else {
            const te = trailDS.entities.add({
              id: `ship-trail-${id}`,
              polyline: {
                positions: new Cesium.ConstantProperty(pts),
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
        } else if (trailEntityRef.current.has(id)) {
          // Mobile (no trails), or the ship has only one point since its last gap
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
      placeLabelsRef.current = true;
    }
  }, [viewer, ships, visible, trackedList, isMobile, getDS, tracksVersion]);

  return null;
};

export default ShipLayer;
