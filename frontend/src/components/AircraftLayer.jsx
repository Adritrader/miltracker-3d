/**
 * AircraftLayer – renders military aircraft as animated Cesium billboard entities
 * with a fading historical trail showing each aircraft's trajectory.
 */

import { useEffect, useRef, useCallback } from 'react';
import * as Cesium from 'cesium';
import { aircraftRoleSvg, getAltitudeColor } from '../utils/icons.js';
import { isValidCoord } from '../utils/geoUtils.js';
import { icaoToCountry, getAircraftTypeName, resolveCountry, getAircraftRole, AIRCRAFT_ROLES } from '../utils/militaryFilter.js';
import { saveTrails as idbSaveTrails, loadTrails as idbLoadTrails, pruneOldTrails } from '../utils/trailStore.js';
import { analyseTrajectory } from '../utils/trajectoryAnalysis.js';

/** Build two-line label text for a given aircraft */
function buildLabelText(ac, speedUnit = 'kt', altUnit = 'ft') {
  // Resolve country -> compact ISO tag displayed on canvas (emoji fail on Windows canvas)
  const rawCountry = ac.country || icaoToCountry(ac.icao24 || '');
  const resolved   = rawCountry ? resolveCountry(rawCountry) : null;
  const countryTag = (resolved && resolved.code !== '??') ? `[${resolved.code}]` : '';
  // F-L7: strip non-printable and potentially dangerous chars from callsign before canvas render
  const safeCallsign = (ac.callsign || 'UNKNOWN').replace(/[^\x20-\x7E]/g, '').slice(0, 12) || 'UNKNOWN';
  const line1      = [countryTag, safeCallsign].filter(Boolean).join(' ');

  const typeName = getAircraftTypeName(ac.aircraftType || '');
  const altFt    = ac.altitudeFt != null
    ? ac.altitudeFt
    : Math.round((ac.altitude || 0) * 3.28084);
  const altStr   = ac.on_ground ? 'GND' : altUnit === 'm'
    ? `${Math.round(altFt / 3.28084).toLocaleString()}m`
    : `${Math.round(altFt / 100) * 100}ft`;

  // Speed in user-selected unit
  const rawKt = ac.velocity || 0;
  const spdStr = rawKt > 0
    ? (speedUnit === 'kmh' ? `${Math.round(rawKt * 1.852)}km/h` : `${Math.round(rawKt)}kt`)
    : '';

  // Show route if available (e.g. "ETAR→LTAG")
  const route = (ac.dep_airport && ac.arr_airport)
    ? `${ac.dep_airport}→${ac.arr_airport}`
    : ac.dep_airport ? `${ac.dep_airport}→?` : ac.arr_airport ? `?→${ac.arr_airport}` : '';

  const parts = [typeName || ac.registration, altStr, spdStr, route].filter(Boolean);
  const line2 = parts.join(' · ');

  // Line 3: trajectory-inferred mission (if available)
  const mission = ac._trajAnalysis?.mission;
  const line3 = mission && mission !== 'Insufficient Data' ? `\u25c8 ${mission}` : '';

  const lines = [line1, line2, line3].filter(Boolean);
  return lines.join('\n');
}

// Maximum trail length (one point appended each poll ≈ 30 s)
// 40 points ≈ ~20 minutes of history
const MAX_TRAIL_POINTS = 40;

// Duration (ms) over which entity position is linearly interpolated.
// Matches the aircraft poll interval so movement looks continuous.
const SMOOTH_MS = 10_000;

// Pre-allocated module-level Cesium color constants.
// fromCssColorString() parses a hex string every call — expensive inside a 400-entity loop.
const _C_TRACKED    = Cesium.Color.fromCssColorString('#FFD700');
const _C_NORMAL     = Cesium.Color.fromCssColorString('#00ff88');
const _LABEL_OFFSET = new Cesium.Cartesian2(0, 20);
const _LABEL_BG     = new Cesium.Color(0, 0, 0, 0.55);
const _LABEL_PAD    = new Cesium.Cartesian2(5, 3);

// Aircraft trail point mapper: IndexedDB {x,y,z,a} → runtime {pos, altM}
const acPointFromDB = p => ({ pos: new Cesium.Cartesian3(p.x, p.y, p.z), altM: p.a || 0 });

// Cache SVG icons by (heading rounded to 10°, color, role) to avoid re-encoding on every render.
// Each role has one colour (plus gold when tracked): 36 headings × 8 roles × 2 = ~576 max.
// Safety cap prevents unbounded growth if colors vary unexpectedly (e.g. HMR cycles). (P2)
const MAX_ICON_CACHE = 600;
const _iconCache = new Map();
function getCachedIcon(heading, color, role = 'other') {
  const h = Math.round((heading || 0) / 10) * 10 % 360;
  const key = `${h}_${color}_${role}`;
  if (!_iconCache.has(key)) {
    if (_iconCache.size >= MAX_ICON_CACHE) {
      // LRU eviction: remove oldest entry rather than clearing all (F-M1)
      _iconCache.delete(_iconCache.keys().next().value);
    }
    _iconCache.set(key, aircraftRoleSvg(role, h, color));
  }
  return _iconCache.get(key);
}

// Trails of aircraft not seen in the feed for this long are dropped from memory
const TRAIL_FORGET_MS = 30 * 60 * 1000;

// ── Trails ───────────────────────────────────────────────────────────────────
// All trails live in ONE Cesium.Primitive: one PolylineGeometry per aircraft,
// coloured per vertex (altitude colour, fading towards the tail). The previous
// version created one entity per segment — up to 39 per aircraft, ~19 000 with
// 500 aircraft — and stopped extending a trail once it reached MAX_TRAIL_POINTS.
const _trailColorCache = new Map();
function trailColor(altM) {
  const css = getAltitudeColor(altM);
  let c = _trailColorCache.get(css);
  if (!c) { c = Cesium.Color.fromCssColorString(css); _trailColorCache.set(css, c); }
  return c;
}

function buildTrailPrimitive(trails, range) {
  const ddc = new Cesium.DistanceDisplayConditionGeometryInstanceAttribute(0, range);
  const instances = [];
  for (const pts of trails) {
    const n = pts.length;
    if (n < 2) continue;
    const positions = new Array(n);
    const colors = new Array(n);
    for (let i = 0; i < n; i++) {
      positions[i] = pts[i].pos;
      colors[i] = trailColor(pts[i].altM).withAlpha(0.3 + 0.6 * (i / (n - 1)));
    }
    instances.push(new Cesium.GeometryInstance({
      geometry: new Cesium.PolylineGeometry({
        positions, colors, colorsPerVertex: true, width: 2,
        arcType: Cesium.ArcType.NONE, // straight segments between fixes (was followSurface: false)
      }),
      attributes: { distanceDisplayCondition: ddc },
    }));
  }
  if (instances.length === 0) return null;
  return new Cesium.Primitive({
    geometryInstances: instances,
    appearance: new Cesium.PolylineColorAppearance({ translucent: true }),
    asynchronous: true,
    allowPicking: false,
  });
}

function removePrimitive(viewer, prim) {
  if (!prim) return;
  try {
    if (viewer && !viewer.isDestroyed() && viewer.scene.primitives.contains(prim)) viewer.scene.primitives.remove(prim);
    else if (!prim.isDestroyed()) prim.destroy();
  } catch (_) { /* viewer already torn down */ }
}

const AircraftLayer = ({ viewer, aircraft, visible, onSelect, isMobile = false, trackedList = null, replayMode = false, historyTrack = {}, speedUnit = 'kt', altUnit = 'ft' }) => {
  const entityMapRef    = useRef(new Map()); // icao24 → billboard entity
  const trailPrimRef    = useRef(null);  // Cesium.Primitive with every trail (one draw call)
  const trailPendingRef = useRef(null);  // next trail primitive, swapped in once ready
  const trailPointsRef  = useRef(new Map());         // icao24 → {pos,altM}[] (loaded async from IDB)
  const trailSeenRef    = useRef(new Map());         // icao24 → last time it was in the feed (ms)
  const trajCacheRef    = useRef(new Map()); // icao24 → {len, result} trajectory analysis cache
  const trailRangeRef   = useRef(null);      // TRAIL_RANGE the current trail primitive was built with
  const prevIdsRef      = useRef(new Set());
  const dsCache         = useRef({}); // name → CustomDataSource (O(1) lookup)
  const saveTimerRef    = useRef(null); // debounce IDB writes

  // Load persisted trails from IndexedDB on mount (async, merges with any already-collected points)
  useEffect(() => {
    let cancelled = false;
    pruneOldTrails(); // housekeeping — remove >24 h old trails
    idbLoadTrails('aircraft', acPointFromDB).then(stored => {
      if (cancelled || stored.size === 0) return;
      const cur = trailPointsRef.current;
      for (const [id, pts] of stored.entries()) {
        const existing = cur.get(id);
        if (!trailSeenRef.current.has(id)) trailSeenRef.current.set(id, Date.now());
        if (!existing || existing.length === 0) {
          cur.set(id, pts);
        } else {
          // Prepend stored history before freshly-collected points
          const merged = [...pts, ...existing].slice(-MAX_TRAIL_POINTS);
          cur.set(id, merged);
        }
      }
    });
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Flush trails to IndexedDB immediately when the page is about to close/hide
  useEffect(() => {
    const flush = () => {
      clearTimeout(saveTimerRef.current);
      if (trailPointsRef.current.size > 0) idbSaveTrails('aircraft', trailPointsRef.current);
    };
    const onVisChange = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('beforeunload', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('beforeunload', flush);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // LOD constants — tighter on mobile to preserve frame rate
  const MAX_RANGE      = isMobile ? 2.5e6 : 4.5e6;  // hide billboard beyond this (m)
  const LABEL_RANGE    = isMobile ? 8e5   : 2e6;    // hide label beyond this
  const TRAIL_RANGE    = isMobile ? 4e5   : 9e5;    // hide trail beyond this

  // ── helper: get-or-create named datasource (O(1) via cache ref) ──────────────
  const getDS = useCallback((name) => {
    if (!viewer || viewer.isDestroyed()) return null;
    // Invalidate cached ref if it was removed from the viewer
    if (dsCache.current[name] && !viewer.dataSources.contains(dsCache.current[name])) {
      dsCache.current[name] = null;
    }
    if (!dsCache.current[name]) {
      dsCache.current[name] = new Cesium.CustomDataSource(name);
      viewer.dataSources.add(dsCache.current[name]);
    }
    return dsCache.current[name];
  }, [viewer]);

  // F-C3: Remove all owned DataSources from the viewer on unmount to prevent
  // entity + GPU memory leaks. The viewer is destroyed by Globe3D (F-C1),
  // but doing it here as well guards against partial unmounts.
  useEffect(() => {
    return () => {
      if (!viewer || viewer.isDestroyed()) return;
      removePrimitive(viewer, trailPendingRef.current); trailPendingRef.current = null;
      removePrimitive(viewer, trailPrimRef.current);    trailPrimRef.current = null;
      const names = ['aircraft', 'aircraft-replay-trails'];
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

  // ── Replay trail overlay ──────────────────────────────────────────────
  // When replayMode is active, draw the full historical track for each entity
  // as a bright amber polyline so the entire path is visible at once.
  useEffect(() => {
    if (!viewer) return;
    const ds = getDS('aircraft-replay-trails');
    if (!ds) return;

    if (!replayMode || !historyTrack || Object.keys(historyTrack).length === 0) {
      // Clear replay trails when not in replay mode
      ds.entities.removeAll();
      return;
    }

    ds.entities.suspendEvents();
    try {
      ds.entities.removeAll();
      const AMBER = Cesium.Color.fromCssColorString('#fbbf24');
      for (const [id, points] of Object.entries(historyTrack)) {
        // Only aircraft tracks (ships handled in ShipLayer)
        if (!points || points.length < 2) continue;
        // Check if this id belongs to an aircraft in current snapshot
        const validPoints = points
          .filter(p => p.lat != null && p.lon != null)
          .map(p => Cesium.Cartesian3.fromDegrees(p.lon, p.lat, Math.max((p.alt || 0) * 0.3048, 150)));
        if (validPoints.length < 2) continue;
        ds.entities.add({
          id: `replay-ac-${id}`,
          polyline: {
            positions: new Cesium.ConstantProperty(validPoints),
            width: 2,
            material: new Cesium.PolylineGlowMaterialProperty({
              glowPower: 0.25,
              taperPower: 0.8,
              color: AMBER.withAlpha(0.85),
            }),
            clampToGround: false,
            followSurface: false,
          },
        });
      }
    } finally {
      ds.entities.resumeEvents();
    }
  }, [viewer, replayMode, historyTrack, getDS]);

  // ── main update loop ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!viewer) return;
    const acDS    = getDS('aircraft');
    if (!acDS) return;

    // Always sync datasource visibility first
    acDS.show = visible;
    if (!visible) {
      acDS.entities.removeAll();
      entityMapRef.current.clear();
      removePrimitive(viewer, trailPendingRef.current); trailPendingRef.current = null;
      removePrimitive(viewer, trailPrimRef.current);    trailPrimRef.current = null;
      prevIdsRef.current = new Set();
      return;
    }

    const currentIds = new Set(aircraft.map(a => a.id));

    acDS.entities.suspendEvents();
    let trailsDirty = !trailPrimRef.current && !trailPendingRef.current;
    const trailSets = [];
    try {

      // ── Remove entities for aircraft that disappeared ─────────────────────
      for (const id of prevIdsRef.current) {
        if (!currentIds.has(id)) {
          // Remove immediately when aircraft leaves ADS-B feed
          const acEnt = entityMapRef.current.get(id);
          if (acEnt) acDS.entities.remove(acEnt);
          entityMapRef.current.delete(id);
          trajCacheRef.current.delete(id);
          trailsDirty = true; // its trail is no longer drawn
        }
      }
      prevIdsRef.current = currentIds;

      // Pre-allocate DistanceDisplayCondition and NearFarScalar once per effect run.
      // Cesium treats these as immutable data objects — the same instance can safely be
      // shared across all entities created/updated in this cycle, cutting ~1 200+ GC
      // allocations per 30-s poll when tracking 400 aircraft.
      const ddcEntity = new Cesium.DistanceDisplayCondition(0, MAX_RANGE);
      const ddcLabel  = new Cesium.DistanceDisplayCondition(0, LABEL_RANGE);
      const nfsEntity = new Cesium.NearFarScalar(5e4, 1.2, MAX_RANGE, 0.4);
      const nfsLabel  = new Cesium.NearFarScalar(5e4, isMobile ? 1.4 : 1.1, LABEL_RANGE, 0.0);

      // ── Add / update aircraft + trails ────────────────────────────────────
      const nowMs = Date.now();
      for (const ac of aircraft) {
        if (!isValidCoord(ac.lat, ac.lon)) continue;

        const altM     = Math.max(ac.altitude || 0, 100);
        const position = Cesium.Cartesian3.fromDegrees(ac.lon, ac.lat, altM);
        const isTracked = trackedList?.has(ac.id);
        const role      = getAircraftRole(ac.aircraftType);
        const iconColor = isTracked ? '#FFD700' : AIRCRAFT_ROLES[role].color;
        const iconUri   = getCachedIcon(ac.heading, iconColor, role);

        // ── Append to trail history ─────────────────────────────────────────
        trailSeenRef.current.set(ac.id, nowMs);
        if (!trailPointsRef.current.has(ac.id)) {
          trailPointsRef.current.set(ac.id, []);
        }
        const pts = trailPointsRef.current.get(ac.id);

        // Only append if moved at least ~100 m (skip GPS jitter while on ground)
        const lastPt = pts[pts.length - 1];
        const moved = !lastPt || Cesium.Cartesian3.distance(lastPt.pos, position) > 100;
        if (moved) {
          pts.push({ pos: position, altM });
          if (pts.length > MAX_TRAIL_POINTS) pts.splice(0, pts.length - MAX_TRAIL_POINTS);
        }

        if (moved) trailsDirty = true;
        if (pts.length >= 2) trailSets.push(pts);

        // ── Trajectory analysis (cached — recompute only when trail grows) ─
        const trajCache = trajCacheRef.current.get(ac.id);
        if (!trajCache || trajCache.len !== pts.length) {
          const analysis = analyseTrajectory(pts, ac.aircraftType, role === 'helicopter');
          trajCacheRef.current.set(ac.id, { len: pts.length, result: analysis });
          ac._trajAnalysis = analysis;
        } else {
          ac._trajAnalysis = trajCache.result;
        }

        // ── Billboard / label ──────────────────────────────────────────────
        if (entityMapRef.current.has(ac.id)) {
          const entity = entityMapRef.current.get(ac.id);
          // Smooth position transition: lerp from current displayed position
          // to the new position over SMOOTH_MS so entities glide instead of snap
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
          // Skip allocating new ConstantProperty if icon/label text didn't change (reduces GC pressure)
          if (entity.billboard && entity._lastIcon !== iconUri) {
            entity.billboard.image = iconUri;
            entity._lastIcon = iconUri;
          }
          const newLabel = buildLabelText(ac, speedUnit, altUnit);
          if (entity.label && entity._lastLabel !== newLabel) {
            entity.label.text = new Cesium.ConstantProperty(newLabel);
            entity._lastLabel = newLabel;
          }
          if (entity.label && entity._lastTracked !== isTracked) {
            entity.label.fillColor = isTracked ? _C_TRACKED : _C_NORMAL;
            entity._lastTracked = isTracked;
          }
          entity._milData = ac;
        } else {
          // Create smooth-moving entity — position driven by a lerp CallbackProperty
          const tr = { from: position, to: position, start: Date.now() };
          const posCallback = new Cesium.CallbackProperty(() => {
            const elapsed = Date.now() - tr.start;
            const t = Math.min(elapsed / SMOOTH_MS, 1);
            if (t >= 1) return tr.to;
            return Cesium.Cartesian3.lerp(tr.from, tr.to, t, new Cesium.Cartesian3());
          }, false);
          const labelText = buildLabelText(ac, speedUnit, altUnit);
          const entity = acDS.entities.add({
            id: `aircraft-${ac.id}`,
            position: posCallback,
            billboard: {
              image: iconUri,
              width:  isMobile ? 32 : 46,
              height: isMobile ? 32 : 46,
              verticalOrigin:   Cesium.VerticalOrigin.CENTER,
              horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
              // Shrink at distance but stay visible — 46px at close range, ~25px at far range
              scaleByDistance: nfsEntity,
              distanceDisplayCondition: ddcEntity,
              disableDepthTestDistance: 2e6,
            },
            label: {
              text: labelText,
              font: `bold ${isMobile ? 17 : 14}px "Share Tech Mono", monospace`,
              fillColor: isTracked ? _C_TRACKED : _C_NORMAL,
              outlineColor: Cesium.Color.BLACK,
              outlineWidth: 3,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              verticalOrigin: Cesium.VerticalOrigin.TOP,
              pixelOffset: _LABEL_OFFSET,
              scaleByDistance: nfsLabel,
              distanceDisplayCondition: ddcLabel,
              showBackground: true,
              backgroundColor: _LABEL_BG,
              backgroundPadding: _LABEL_PAD,
              disableDepthTestDistance: 2e6,
            },
          });
          entity._milData    = ac;
          entity._transition = tr;
          entity._lastIcon   = iconUri;   // track to skip redundant billboard updates
          entity._lastLabel  = labelText; // track to skip redundant ConstantProperty allocs
          entityMapRef.current.set(ac.id, entity);
        }
      }
    } finally {
      acDS.entities.resumeEvents();
      // Forget trails of aircraft gone from the feed for TRAIL_FORGET_MS, so
      // the map (and the IndexedDB rewrite every 15 s) doesn't grow without
      // bound over a long session. Short gaps keep their trail.
      const cutoff = Date.now() - TRAIL_FORGET_MS;
      for (const [id, seen] of trailSeenRef.current) {
        if (seen < cutoff) {
          trailSeenRef.current.delete(id);
          trailPointsRef.current.delete(id);
        }
      }
      // Persist ALL trails to IndexedDB (unlimited storage, debounced 5 s)
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => idbSaveTrails('aircraft', trailPointsRef.current), 15_000);
    }

    // ── Trails: rebuild the single primitive only when a trail changed ─────
    // The old primitive stays on screen until the new one (built in a worker)
    // is ready, so trails never flicker.
    if (trailsDirty || trailRangeRef.current !== TRAIL_RANGE) {
      trailRangeRef.current = TRAIL_RANGE;
      removePrimitive(viewer, trailPendingRef.current);
      trailPendingRef.current = null;
      const next = buildTrailPrimitive(trailSets, TRAIL_RANGE);
      if (!next) {
        removePrimitive(viewer, trailPrimRef.current);
        trailPrimRef.current = null;
      } else {
        viewer.scene.primitives.add(next);
        trailPendingRef.current = next;
        const swap = () => {
          if (viewer.isDestroyed() || trailPendingRef.current !== next) {
            viewer.isDestroyed() || viewer.scene.postRender.removeEventListener(swap);
            return;
          }
          if (!next.ready) return;
          viewer.scene.postRender.removeEventListener(swap);
          removePrimitive(viewer, trailPrimRef.current);
          trailPrimRef.current = next;
          trailPendingRef.current = null;
        };
        viewer.scene.postRender.addEventListener(swap);
      }
    }
  }, [viewer, aircraft, visible, trackedList, speedUnit, altUnit, isMobile, getDS]);

  // ── Click selection handled centrally by Globe3D's screenSpaceEventHandler ─
  // (§0.18: removed per-layer handler — Globe3D picks _milData and calls onEntityClick)

  return null;
};

export default AircraftLayer;
