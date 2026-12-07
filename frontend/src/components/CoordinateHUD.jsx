/**
 * CoordinateHUD – Bottom status bar
 * Shows: mouse lat/lon on globe · camera altitude · UTC clock · entity counts
 */

import React, { useEffect, useState, useRef, useCallback, memo } from 'react';
import * as Cesium from 'cesium';
import { OWN_CHANNEL_URL } from '../hooks/useOwnChannel.js';

// Red pill shown while our YouTube channel is broadcasting
const LivePill = ({ onClick, compact }) => (
  <button
    onClick={onClick}
    title="Watch LiveWar3D News live"
    className="inline-flex items-center gap-1.5 px-2 h-[20px] rounded-full border border-red-400/50 bg-red-500/15 text-[11px] font-sans font-semibold text-red-200 hover:bg-red-500/25 transition-colors"
  >
    <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" aria-hidden="true" />
    {compact ? 'LIVE' : 'LIVE now · LiveWar3D News'}
  </button>
);

function fmtAlt(m) {
  if (!m || m <= 0) return '—';
  if (m >= 1_000_000) return `${(m / 1_000_000).toFixed(2)} Mm`;
  if (m >= 1_000)     return `${(m / 1_000).toFixed(0)} km`;
  return `${Math.round(m)} m`;
}

function fmtCoord(deg, posLabel, negLabel) {
  if (deg == null) return '—';
  const d = Math.abs(deg);
  const label = deg >= 0 ? posLabel : negLabel;
  return `${d.toFixed(4)}° ${label}`;
}

const Divider = () => <div className="coord-divider" />;

const Seg = ({ label, value, valueClass = 'text-hud-green', children }) => (
  <div className="flex items-center gap-2 px-3 h-full">
    {label && <span className="font-sans text-[11px] text-hud-muted">{label}</span>}
    {value  && <span className={`font-mono text-xs font-bold ${valueClass}`}>{value}</span>}
    {children}
  </div>
);

// Small ghost buttons of the status bar
const BAR_BTN = 'font-sans text-[11px] font-medium px-2 py-0.5 rounded-md border border-white/[0.08] text-slate-400 transition-colors duration-150';

const CoordinateHUD = ({ viewer, aircraftCount = 0, shipCount = 0, liveShipCount = null, conflictCount = 0, connected = false, isMobile = false, onOpenLegal, onNewsletterOpen, onFeedbackOpen, speedUnit = 'kt', onToggleSpeedUnit, channelLive = false, onWatchLive }) => {
  const [coords, setCoords]     = useState(null);   // { lat, lon }
  const [cameraAlt, setCamAlt]  = useState(null);
  const [utcTime, setUtcTime]   = useState('');
  const [shareMsg, setShareMsg] = useState('');  // F-M5: '' | '✓ COPIED' | '⚠ URL UPDATED'
  const handlerRef = useRef(null);

  // UTC clock — 1s tick
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const mm = String(d.getUTCMinutes()).padStart(2, '0');
      const ss = String(d.getUTCSeconds()).padStart(2, '0');
      setUtcTime(`${hh}:${mm}:${ss}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  // Cesium mouse coord + camera altitude
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;

    // Create our own handler so we don't stomp Globe3D's handler
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handlerRef.current = handler;

    let lastCoordUpdate = 0; // throttle to ~10 updates/s — prevents 60 re-renders/s (O1)
    handler.setInputAction((movement) => {
      const now = Date.now();
      if (now - lastCoordUpdate < 100) return;
      lastCoordUpdate = now;
      if (!viewer || viewer.isDestroyed()) return;
      try {
        const ray = viewer.camera.getPickRay(movement.endPosition);
        if (ray) {
          const cartesian = viewer.scene.globe.pick(ray, viewer.scene);
          if (cartesian) {
            const carto = Cesium.Cartographic.fromCartesian(cartesian);
            setCoords({
              lat: Cesium.Math.toDegrees(carto.latitude),
              lon: Cesium.Math.toDegrees(carto.longitude),
            });
          }
        }
        setCamAlt(viewer.camera.positionCartographic.height);
      } catch (_) { /* viewer may be mid-render */ }
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    return () => {
      if (handlerRef.current && !handlerRef.current.isDestroyed()) {
        handlerRef.current.destroy();
        handlerRef.current = null;
      }
    };
  }, [viewer]);

  // Reset camera to default view
  const resetCamera = useCallback(() => {
    if (!viewer || viewer.isDestroyed()) return;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(10, 40, 9_000_000),
      orientation: { heading: 0, pitch: -Cesium.Math.PI_OVER_TWO, roll: 0 },
      duration: 2,
    });
  }, [viewer]);

  // Share current view — writes ?fly=lat,lon,alt,hdgDeg,pitchDeg to URL + clipboard
  const shareView = useCallback(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const carto = viewer.camera.positionCartographic;
    const lat   = Cesium.Math.toDegrees(carto.latitude).toFixed(4);
    const lon   = Cesium.Math.toDegrees(carto.longitude).toFixed(4);
    const alt   = Math.round(carto.height);
    const hdg   = Cesium.Math.toDegrees(viewer.camera.heading).toFixed(1);
    const ptch  = Cesium.Math.toDegrees(viewer.camera.pitch).toFixed(1);
    const url   = new URL(window.location.href);
    url.search  = '';
    url.searchParams.set('fly', `${lat},${lon},${alt},${hdg},${ptch}`);
    window.history.replaceState({}, '', url.toString());
    navigator.clipboard.writeText(url.toString())
      .then(() => setShareMsg('✓ Link copied'))
      .catch(() => {
        // F-M5: clipboard unavailable — show visible feedback, URL already updated in address bar
        console.info('[Share] Clipboard unavailable. URL:', url.toString());
        setShareMsg('Link in address bar');
      })
      .finally(() => setTimeout(() => setShareMsg(''), 2500));
  }, [viewer]);

  return (
    <div
      className="fixed bottom-0 left-0 right-0 z-40 flex items-center"
      style={{
        height: '28px',
        background: 'rgba(5, 8, 16, 0.92)',
        backdropFilter: 'blur(6px)',
        borderTop: '1px solid rgba(30, 42, 58, 0.8)',
      }}
    >
      {/* Connection dot */}
      <div className="flex items-center px-3 h-full border-r border-hud-border/50">
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${connected ? 'bg-hud-green' : 'bg-red-500'}`}
          title={connected ? 'LIVE' : 'OFFLINE'}
        />
      </div>

      {/* Mouse cursor coordinates + camera altitude (desktop only) */}
      {!isMobile && (<>
        <Divider />
        <Seg label="Cursor">
          <span className="font-mono text-[11px] text-hud-green">
            {coords ? fmtCoord(coords.lat, 'N', 'S') : '—'}
          </span>
          <span className="font-mono text-[11px] text-hud-green ml-1">
            {coords ? fmtCoord(coords.lon, 'E', 'W') : ''}
          </span>
        </Seg>
        <Divider />
        <Seg label="Altitude" value={fmtAlt(cameraAlt)} valueClass="text-[11px] text-hud-blue" />
      </>)}

      {/* Entity counts — mobile only: on desktop the left panel already shows them */}
      {isMobile && (<>
      <Divider />
      <div className="flex items-center gap-3 px-3 h-full">
        <span className="font-mono text-xs text-hud-text">
          ▲ <span className="text-hud-blue font-bold">{aircraftCount}</span>
        </span>
        <span className="font-mono text-xs text-hud-text"
          title={liveShipCount != null ? `${liveShipCount} ships with live AIS · ${shipCount - liveShipCount} at last known position` : undefined}>
          ▬ <span className="text-hud-blue font-bold">{shipCount}</span>
          {liveShipCount != null && liveShipCount < shipCount && (
            <span className="text-hud-text/70"> ({liveShipCount} live)</span>
          )}
        </span>
        <span className="font-mono text-xs text-hud-text">
          ◆ <span className="text-orange-400 font-bold">{conflictCount}</span>
        </span>
        {channelLive && onWatchLive && <LivePill onClick={onWatchLive} compact />}
      </div>
      </>)}

      {/* Spacer + our channels (desktop only) */}
      {!isMobile && (
      <div className="flex-1 flex items-center justify-center gap-4 h-full select-none">
        {channelLive && onWatchLive ? (
          <LivePill onClick={onWatchLive} />
        ) : (
          <a
            href={OWN_CHANNEL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-sans text-[11px] text-hud-muted hover:text-[#ff4e45] transition-colors duration-150"
          >
            LiveWar3D News on YouTube
          </a>
        )}
        <a
          href="https://twitter.com/livewar3D"
          target="_blank"
          rel="noopener noreferrer"
          className="font-sans text-[11px] text-hud-muted hover:text-[#1d9bf0] transition-colors duration-150"
        >
          @livewar3D on X
        </a>
      </div>
      )}

      {/* Reset + Share view buttons (desktop only) */}
      {!isMobile && (<>
        <Divider />
        <div className="px-2 h-full flex items-center gap-2">
          {onNewsletterOpen && (
            <button
              onClick={onNewsletterOpen}
              title="Subscribe to the newsletter"
              aria-label="Subscribe to the newsletter"
              className={`${BAR_BTN} hover:border-hud-amber/60 hover:text-hud-amber`}
            >
              ✉
            </button>
          )}
          {onFeedbackOpen && (
            <button
              onClick={onFeedbackOpen}
              title="Send us feedback: a bug, an idea…"
              className={`${BAR_BTN} hover:border-hud-green/60 hover:text-hud-green`}
            >
              Feedback
            </button>
          )}
          <button
            onClick={resetCamera}
            title="Reset camera to the default view"
            className={`${BAR_BTN} hover:border-hud-green/60 hover:text-hud-green`}
          >
            Reset view
          </button>
          <button
            onClick={shareView}
            title="Copy share link for this exact view"
            className={`${BAR_BTN} ${
              shareMsg
                ? (shareMsg.startsWith('✓') ? '!border-hud-green/60 !text-hud-green' : '!border-hud-amber/60 !text-hud-amber')
                : 'hover:border-hud-amber/60 hover:text-hud-amber'
            }`}
          >
            {shareMsg || 'Share view'}
          </button>          <button
            onClick={onToggleSpeedUnit}
            title="Speed unit — click to switch between knots and km/h"
            aria-label={`Speed unit: ${speedUnit === 'kt' ? 'knots' : 'km/h'} (click to switch)`}
            className={`${BAR_BTN} !text-hud-amber hover:border-hud-amber/60`}
          >
            {speedUnit === 'kt' ? 'kt' : 'km/h'}
          </button>        </div>
      </>)}

      {/* UTC Clock */}
      <Divider />
      <div className="flex items-center gap-2 px-3 h-full">
        <span className="font-sans text-[11px] text-hud-muted">UTC</span>
        <span className="font-mono text-xs text-hud-amber font-bold tracking-wider">
          {utcTime}
        </span>
      </div>

      {/* Legal links + reCAPTCHA attribution */}
      {!isMobile && onOpenLegal && (<>
        <Divider />
        <div className="flex items-center gap-3 px-3 h-full font-sans text-[11px]">
          <a href="/about.html" target="_blank" rel="noopener noreferrer" className="text-hud-muted hover:text-hud-green transition-colors">About</a>
          {[['privacy','Privacy'],['cookies','Cookies'],['terms','Terms']].map(([key, label]) => (
            <button
              key={key}
              onClick={() => onOpenLegal(key)}
              className="text-hud-muted transition-colors hover:text-hud-green"
            >
              {label}
            </button>
          ))}
          <span className="text-hud-muted">
            Protected by{' '}
            <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer"
               className="hover:text-slate-400 transition-colors">reCAPTCHA</a>
          </span>
        </div>
      </>) }
    </div>
  );
};

export default memo(CoordinateHUD);
