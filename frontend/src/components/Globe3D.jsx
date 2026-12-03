/**
 * Globe3D – Main CesiumJS viewer component using Resium
 */

import React, { useRef, useEffect, useCallback, useState } from 'react';
import { Viewer } from 'resium';
import * as Cesium from 'cesium';

// IMPORTANT: Set your Cesium Ion token here or via VITE_CESIUM_ION_TOKEN env var
// Free token at: https://ion.cesium.com/
const _RAW_TOKEN = import.meta.env.VITE_CESIUM_ION_TOKEN || '';
const ION_TOKEN = _RAW_TOKEN && _RAW_TOKEN !== 'your_cesium_ion_token_here' ? _RAW_TOKEN : '';

if (ION_TOKEN) {
  Cesium.Ion.defaultAccessToken = ION_TOKEN;
}

// These must be stable object references — resium treats them as read-only
// props and will destroy+recreate the entire Viewer if they ever change.
// We attach to `window` so the SAME object survives Vite HMR module re-execution;
// without this, every hot-reload in dev creates new objects → Viewer recreated.
if (!window._milCreditContainer) window._milCreditContainer = document.createElement('div');
if (!window._milContextOptions)  window._milContextOptions  = {};
// preserveDrawingBuffer stays off (it forces a buffer copy every frame, which
// hurts mobile GPUs). SITREP screenshots and video read the canvas inside
// scene.postRender, while the frame is still in the drawing buffer — any new
// canvas reader must do the same or it will get a blank image.
Object.assign(window._milContextOptions, { requestWebgl2: true, preserveDrawingBuffer: false });
if (!window._milTerrainProvider) window._milTerrainProvider = new Cesium.EllipsoidTerrainProvider();
const CREDIT_CONTAINER = window._milCreditContainer;
const CONTEXT_OPTIONS  = window._milContextOptions;
const TERRAIN_PROVIDER = window._milTerrainProvider;

// ── Basemap providers (all free, CORS-compatible) ───────────────────────────
function buildImageryProvider(basemap) {
  switch (basemap) {
    case 'satellite':
      // ESRI World Imagery – free, no API key, proper CORS headers for browser tile requests
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        minimumLevel: 0, maximumLevel: 19,
        credit: new Cesium.Credit('\u00a9 Esri, Maxar, Earthstar Geographics, USDA FSA, USGS, Aerogrid, IGN, IGP, and the GIS User Community'),
      });

    // 'sentinel' and 'gibs' were removed from the UI (App maps old saved values
    // to 'dark'); NASA imagery lives in SentinelPortalModal instead.
    case 'relief':
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
        subdomains: ['a', 'b', 'c'],
        minimumLevel: 0, maximumLevel: 17,
        credit: new Cesium.Credit('\u00a9 OpenTopoMap contributors'),
      });
    case 'street':
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        subdomains: ['a', 'b', 'c'],
        minimumLevel: 0, maximumLevel: 19,
        credit: new Cesium.Credit('\u00a9 OpenStreetMap contributors'),
      });
    case 'light':
      // Esri Canvas Light Gray Base — free, no API key, CORS-compatible.
      // CartoDB's basemaps.cartocdn.com now requires an API key (Sept 2025+),
      // so it was replaced with this Esri equivalent to avoid "API KEY REQUIRED" tile watermarks.
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        minimumLevel: 0, maximumLevel: 16,
        credit: new Cesium.Credit('\u00a9 Esri, HERE, Garmin, FAO, NOAA, USGS'),
      });
    case 'night':
    case 'dark':
    default:
      // Esri Canvas Dark Gray Base — free, no API key, CORS-compatible.
      // Replaces CartoDB dark_nolabels, which now requires an API key (Sept 2025+).
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        minimumLevel: 0, maximumLevel: 16,
        credit: new Cesium.Credit('\u00a9 Esri, HERE, Garmin, FAO, NOAA, USGS'),
      });
  }
}

// Esri Canvas Dark Gray Base — initial provider (stable ref for first render)
// NOTE: do NOT construct Cesium.IonImageryProvider directly — its constructor
// is deprecated/unsafe in 1.115 (must use the async .fromAssetId() factory),
// and using it here raced with tile creation causing a black-screen crash
// ("TypeError: Cannot read properties of undefined (reading 'tilingScheme')").
const IMAGERY_PROVIDER = buildImageryProvider('dark');

const Globe3D = ({ onViewerReady, onEntityClick, onClusterClick, spaceView = false, basemap = 'dark', children }) => {
  const viewerRef = useRef(null);
  // Read through a ref: the init effect below must not re-run when it changes
  const clusterClickRef = useRef(onClusterClick);
  clusterClickRef.current = onClusterClick;
  const cameraInitialized = useRef(false);
  const imageryInitialized = useRef(false);   // guard: prevents re-init on spurious re-calls
  const [globeReady, setGlobeReady] = useState(false);
  const overlayRemovedRef = useRef(false);
  const backgroundCleanupRef = useRef(null);

  const handleViewerReady = useCallback((cesiumComponent) => {
    if (!cesiumComponent || !cesiumComponent.cesiumElement) return;
    // Guard: only initialize once — spurious second calls (Resium/Cesium internal
    // re-renders) must NOT reset the imagery layer or any other state.
    if (imageryInitialized.current) return;
    imageryInitialized.current = true;
    const viewer = cesiumComponent.cesiumElement;

    // ── Imagery layer (imageryProvider prop removed in Cesium 1.110) ─────────
    viewer.imageryLayers.removeAll();
    viewer.imageryLayers.add(new Cesium.ImageryLayer(IMAGERY_PROVIDER, { maximumRequestsPerServer: 4 }));

    // ── Visual settings ────────────────────────────────────────────────────
    viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#050810');
    if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = false;
    if (viewer.scene.skyBox)        viewer.scene.skyBox.show        = false;
    if (viewer.scene.sun)           viewer.scene.sun.show           = false;
    if (viewer.scene.moon)          viewer.scene.moon.show          = false;
    viewer.scene.globe.enableLighting      = false;
    viewer.scene.globe.showGroundAtmosphere = false;
    viewer.scene.fog.enabled = false;

    // ── Globe tile performance ──────────────────────────────────────────────
    // SSE 2 = Cesium default; keeps enough tile detail to show country borders.
    // Do NOT raise above 2 or borders/labels vanish at the default camera height.
    viewer.scene.globe.maximumScreenSpaceError = 2;
    viewer.scene.globe.tileCacheSize = window.screen.width >= 1024 ? 300 : 150; // P1: 300 on desktop, 150 on mobile
    viewer.scene.globe.preloadAncestors = true;   // prevents tile holes during pan
    viewer.scene.globe.preloadSiblings = false;

    // ── HiDPI / Retina sharpness ──────────────────────────────────────────
    // By default Cesium renders at 1 CSS-pixel per device pixel, which looks
    // blurry on mobile Retina / 3x screens. Cap at 2× on desktop and 1.5× on
    // phones/tablets: a 3× phone at 2× still renders ~4× the pixels of 1×, which
    // costs battery and frame rate for a difference that is hard to see.
    const coarse = window.matchMedia?.('(pointer: coarse)').matches || window.screen.width < 768;
    viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2);

    // ── Continuous rendering for smooth entity position interpolation ─────
    // Disabled requestRenderMode so CallbackProperty-driven entities animate
    // smoothly every frame instead of only on user-interaction frames.
    viewer.scene.requestRenderMode    = false;
    viewer.clock.shouldAnimate        = true;
    viewer.clock.multiplier           = 1;

    // ── Render quality tuning (P3) ─────────────────────────────────────────
    // Cap to 60fps: on 120/144Hz monitors Cesium renders twice as many frames
    // as needed — halves GPU & JS work per second with no visible difference.
    viewer.targetFrameRate = 60;
    // HDR tone-mapping is expensive and adds no value for flat-coloured SVG icons.
    viewer.scene.highDynamicRange = false;
    // FXAA is a screen-space anti-alias pass that blurs the whole frame each tick.
    // Disabling saves ~3-5% GPU per frame; military icons are small / sharp enough.
    if (viewer.scene.postProcessStages?.fxaa) {
      viewer.scene.postProcessStages.fxaa.enabled = false;
    }
    // MSAA: WebGL2 default is 4x (4 fragment samples per pixel).
    // 1x disables MSAA entirely — ~15% fillrate saving, minor edge aliasing tradeoff.
    if (viewer.scene.msaaSamples !== undefined) viewer.scene.msaaSamples = 1;

    // ── Initial camera position (only on first mount) ─────────────────────
    if (!cameraInitialized.current) {
      cameraInitialized.current = true;

      // Support share-link: ?fly=lat,lon,alt[,headingDeg,pitchDeg]
      // B3/S1: clamp all values to valid ranges — prevents NaN/out-of-range from malicious URLs
      const flyParam = new URLSearchParams(window.location.search).get('fly');
      if (flyParam) {
        const parts = flyParam.split(',').map(Number);
        const [rawLat = 45, rawLon = 10, rawAlt = 8_000_000, hdg = 0, ptch = -90] = parts;
        const lat = Math.min(Math.max(rawLat, -90),    90);
        const lon = Math.min(Math.max(rawLon, -180),  180);
        const alt = Math.min(Math.max(rawAlt,  1000), 2e7);
        if (!isNaN(lat) && !isNaN(lon)) {
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
            orientation: {
              heading: Cesium.Math.toRadians(hdg),
              pitch:   Cesium.Math.toRadians(ptch),
              roll:    0,
            },
            duration: 0, // instant — the link consumer sees the exact view
          });
        } else {
          viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(10, 45, 8_000_000),
            orientation: { heading: 0, pitch: -Cesium.Math.PI_OVER_TWO, roll: 0 },
          });
        }
      } else {
        viewer.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(10, 45, 8_000_000),
          orientation: { heading: 0, pitch: -Cesium.Math.PI_OVER_TWO, roll: 0 },
        });
      }
    }

    // ── Click handler ──────────────────────────────────────────────────────
    const clusterCycle = { key: '', i: 0 };   // which ship of a same-spot cluster opened last
    viewer.screenSpaceEventHandler.setInputAction((click) => {
      // Always clear Cesium's internal selectedEntity to prevent any blue
      // selection-indicator flash (even with selectionIndicator={false} a
      // one-frame repaint can occur if selectedEntity is set internally).
      viewer.selectedEntity = undefined;

      // Use a wider pick area on touch devices to compensate for finger imprecision
      const isTouchDevice = navigator.maxTouchPoints > 0;
      const picked = isTouchDevice
        ? viewer.scene.pick(click.position, 16, 16)
        : viewer.scene.pick(click.position);
      if (Cesium.defined(picked) && Array.isArray(picked.id)) {
        // A cluster badge (several ships at one berth): zoom in until they separate.
        // Ships at the very same position never separate, so close in, each
        // click opens the next one.
        const pos = picked.primitive?.position;
        const members = picked.id.filter(e => e?._milData);
        if (members.length && clusterClickRef.current) {
          // App shows the list of ships in the badge
          const c = pos ? Cesium.Cartographic.fromCartesian(pos) : null;
          clusterClickRef.current(members.map(e => e._milData), {
            x: click.position.x, y: click.position.y,
            lat: c ? Cesium.Math.toDegrees(c.latitude) : null,
            lon: c ? Cesium.Math.toDegrees(c.longitude) : null,
          });
        } else if (members.length && viewer.camera.positionCartographic.height < 30_000) {
          const key = members.map(e => e.id).join(',');
          clusterCycle.i = clusterCycle.key === key ? clusterCycle.i + 1 : 0;
          clusterCycle.key = key;
          onEntityClick?.(members[clusterCycle.i % members.length]._milData);
        } else if (pos) {
          const c = Cesium.Cartographic.fromCartesian(pos);
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, Math.max(viewer.camera.positionCartographic.height * 0.25, 4_000)),
            duration: 1.0,
          });
        }
      } else if (Cesium.defined(picked) && Cesium.defined(picked.id)) {
        const entity = picked.id;
        if (entity._milData) {
          onEntityClick?.(entity._milData);
        }
      } else {
        onEntityClick?.(null);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // ── Right-click: deselect ──────────────────────────────────────────────
    viewer.screenSpaceEventHandler.setInputAction(() => {
      viewer.selectedEntity = undefined;
      onEntityClick?.(null);
    }, Cesium.ScreenSpaceEventType.RIGHT_CLICK);

    // ── Double-click: zoom into entity or globe point ──────────────────────
    viewer.screenSpaceEventHandler.setInputAction((click) => {
      const picked = viewer.scene.pick(click.position);
      if (Cesium.defined(picked) && Cesium.defined(picked.id)) {
        const entity = picked.id;
        if (entity._milData?.lat != null) {
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(
              entity._milData.lon, entity._milData.lat, 800_000
            ),
            duration: 1.4,
          });
        }
      } else {
        // Double-click on globe: zoom into that point
        const ray = viewer.camera.getPickRay(click.position);
        const cartesian = viewer.scene.globe.pick(ray, viewer.scene);
        if (cartesian) {
          const carto = Cesium.Cartographic.fromCartesian(cartesian);
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromRadians(
              carto.longitude, carto.latitude,
              Math.max(viewer.camera.positionCartographic.height * 0.35, 50_000) // U17: floor at 50km to avoid sub-terrain camera
            ),
            duration: 1.2,
          });
        }
      }
    }, Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

    viewerRef.current = viewer;
    onViewerReady?.(viewer);

    // ── Auto-recover from transient render errors ──────────────────────────
    // Mobile browsers under memory/CPU pressure (e.g. heavy third-party ad
    // scripts) can occasionally throw a single bad WebGL/array-size error
    // mid-frame. Cesium's default behaviour is to permanently stop the render
    // loop and show a dead-end "Rendering has stopped" dialog. Instead, try a
    // bounded number of automatic resumes before giving up.
    const canvasSizeValid = () => {
      const c = viewer.scene.canvas;
      return c.clientWidth > 0 && c.clientHeight > 0;
    };

    // Single shared resume poll — visibility, resize and render-error paths all
    // funnel through here so polls never stack, and rendering never restarts
    // while the tab is hidden or the canvas is still 0×0.
    let resumeTimer = null;
    let contextLost = false;
    const scheduleResume = (delay = 200, attemptsLeft = 50) => {
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        if (viewer.isDestroyed() || document.hidden || contextLost) return;
        if (canvasSizeValid()) {
          viewer.useDefaultRenderLoop = true;
        } else if (attemptsLeft > 1) {
          scheduleResume(delay, attemptsLeft - 1);
        }
      }, delay);
    };

    let renderErrorCount = 0;
    viewer.scene.renderError.addEventListener((_scene, error) => {
      renderErrorCount++;
      console.warn(`[Globe3D] render error #${renderErrorCount}`, error);
      if (viewer.isDestroyed()) return;
      // Poll for a valid canvas size instead of a single fixed-delay retry —
      // the 0×0 canvas window from a backgrounded tab can outlast 300ms.
      scheduleResume(300, 20);
    });

    // ── Pause rendering while the tab is backgrounded ──────────────────────
    // Only reproduces in a real mobile browser tab, never in the installed
    // home-screen app: ad scripts there can open a popunder/new tab, which
    // backgrounds this tab and lets mobile Chrome/Firefox collapse the canvas
    // to 0×0 for a moment. Cesium then tries to size internal buffers from
    // that 0 dimension and throws "Invalid array length". Stopping the render
    // loop while hidden — and only resuming once the canvas has a real size
    // again — avoids rendering during that invalid window entirely.
    const handleVisibilityChange = () => {
      if (viewer.isDestroyed()) return;
      if (document.hidden) {
        clearTimeout(resumeTimer);
        viewer.useDefaultRenderLoop = false;
      } else {
        scheduleResume(0);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // ── Pause rendering while the canvas is collapsed (resize/rotation) ────
    // Orientation changes and mobile URL-bar resizes can also briefly report
    // a 0×0 canvas without any visibilitychange — the same "Invalid array
    // length" trigger. Watch the canvas size directly and pause until valid.
    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (viewer.isDestroyed()) return;
        if (!canvasSizeValid()) {
          viewer.useDefaultRenderLoop = false;
          scheduleResume();
        } else if (!viewer.useDefaultRenderLoop && !document.hidden) {
          scheduleResume(0);
        }
      });
      resizeObserver.observe(viewer.scene.canvas);
    }

    // ── Recover from lost/restored WebGL contexts ──────────────────────────
    // Same trigger as above (backgrounding via ad popunders) can also cost the
    // tab its GPU context on low-memory mobile devices.
    const canvas = viewer.scene.canvas;
    const handleContextLost = (e) => {
      e.preventDefault();
      console.warn('[Globe3D] WebGL context lost');
      contextLost = true;
      if (!viewer.isDestroyed()) viewer.useDefaultRenderLoop = false;
    };
    const handleContextRestored = () => {
      console.warn('[Globe3D] WebGL context restored');
      contextLost = false;
      if (!viewer.isDestroyed()) scheduleResume(0);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);
    backgroundCleanupRef.current = () => {
      clearTimeout(resumeTimer);
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
    };

    // ── Kill the blue flash: wait for 3 rendered frames before revealing ───
    // One postRender is not always enough — the first frame may still show
    // Cesium's default navy-blue clear color before imagery tiles paint.
    let frameCount = 0;
    const removeOnce = () => {
      if (overlayRemovedRef.current) return;
      frameCount++;
      if (frameCount < 3) return; // wait for tiles to paint
      overlayRemovedRef.current = true;
      setGlobeReady(true);
      viewer.scene.postRender.removeEventListener(removeOnce);
    };
    viewer.scene.postRender.addEventListener(removeOnce);
  }, [onViewerReady, onEntityClick]);

  // ── Basemap switching ──────────────────────────────────────────────────────
  // D6: ION_TOKEN guard removed — switching must work even when Ion token is set
  // (buildImageryProvider uses free tile URLs, not Ion; Ion is only used for the initial layer)
  const applyBasemap = useCallback((bm) => {
    const viewer = viewerRef.current;
    if (!viewer || !globeReady || viewer.isDestroyed()) return;
    viewer.imageryLayers.removeAll();
    const isDark = bm === 'dark' || bm === 'night';
    // Dark base slightly lifted so borders and the base's own country / sea
    // names read on the HUD background
    viewer.imageryLayers.add(new Cesium.ImageryLayer(buildImageryProvider(bm), {
      maximumRequestsPerServer: 4,
      ...(isDark ? { brightness: 1.25, contrast: 1.15 } : {}),
    }));
    // Dark: add Esri's matching city-label layer (World_Dark_Gray_Reference).
    // It does NOT repeat the country/sea names already baked into the base.
    // The previous overlay (Reference/World_Boundaries_and_Places) carried its
    // own country names; on the 3D globe the two layers load different levels of
    // detail, so every country, sea and many cities showed up twice and offset.
    // Night: the base alone (minimal labels).
    if (bm === 'dark') {
      const labelsProvider = new Cesium.UrlTemplateImageryProvider({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        minimumLevel: 0,
        maximumLevel: 16,
        credit: new Cesium.Credit('\u00a9 Esri'),
      });
      viewer.imageryLayers.add(new Cesium.ImageryLayer(labelsProvider, { brightness: 1.6, maximumRequestsPerServer: 4 }));
    }
    // For satellite basemap add the ESRI reference overlay (city/country labels, borders)
    if (bm === 'satellite') {
      const labelsProvider = new Cesium.UrlTemplateImageryProvider({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        minimumLevel: 0,
        maximumLevel: 16,
        credit: new Cesium.Credit('\u00a9 Esri'),
      });
      viewer.imageryLayers.add(new Cesium.ImageryLayer(labelsProvider, { alpha: 0.8, maximumRequestsPerServer: 4 }));
    }
  }, [globeReady]);

  useEffect(() => { applyBasemap(basemap); }, [basemap, globeReady, applyBasemap]);

  // F-C1: Destroy the Cesium viewer when the component unmounts to prevent
  // memory leaks — frees GPU memory, terrain tiles, imagery providers, and
  // all screen space event handlers in one call.
  useEffect(() => {
    return () => {
      backgroundCleanupRef.current?.();
      backgroundCleanupRef.current = null;
      const viewer = viewerRef.current;
      if (viewer && !viewer.isDestroyed()) {
        viewer.destroy();
      }
      viewerRef.current = null;
    };
  }, []);

  // ── Space View (realistic lighting + atmosphere) reactive to prop ────────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !globeReady || viewer.isDestroyed()) return;

    if (spaceView) {
      viewer.scene.globe.enableLighting = true;
      viewer.scene.globe.showGroundAtmosphere = true;
      if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = true;
      if (viewer.scene.skyBox)        viewer.scene.skyBox.show        = true;
      if (viewer.scene.sun)           viewer.scene.sun.show           = true;
    } else {
      viewer.scene.globe.enableLighting       = false;
      viewer.scene.globe.showGroundAtmosphere = false;
      if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = false;
      if (viewer.scene.skyBox)        viewer.scene.skyBox.show        = false;
      if (viewer.scene.sun)           viewer.scene.sun.show           = false;
    }
  }, [spaceView, globeReady]);

  return (
    <div
      style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: '#050810' }}
    >
      <Viewer
        full
        ref={handleViewerReady}
        terrainProvider={TERRAIN_PROVIDER}
        baseLayer={false}
        scene3DOnly
        creditContainer={CREDIT_CONTAINER}
        contextOptions={CONTEXT_OPTIONS}
        // Cesium's own "Rendering has stopped" overlay would otherwise sit on
        // top of the canvas forever, hiding the automatic recovery below.
        showRenderLoopErrorMessage={false}
        // Disable every widget at construction
        animation={false}
        timeline={false}
        baseLayerPicker={false}
        fullscreenButton={false}
        vrButton={false}
        homeButton={false}
        infoBox={false}
        sceneModePicker={false}
        selectionIndicator={false}
        navigationHelpButton={false}
        navigationInstructionsInitiallyVisible={false}
        geocoder={false}
      >
        {children}
      </Viewer>
      {/* Dark overlay rendered ON TOP of the WebGL canvas — removed once
          scene.postRender fires. This is the only reliable way to kill the
          Cesium blue flash because CSS cannot intercept WebGL clear-color. */}
      {!globeReady && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute', inset: 0,
            background: '#050810',
            zIndex: 10,
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
};

export default Globe3D;
