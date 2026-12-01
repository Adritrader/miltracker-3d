/**
 * TimelinePanel — compact single-row video-controls bar at the bottom of the globe.
 * Position: fixed bottom-[68px] (above NewsPanel 40px + CoordinateHUD 28px).
 */

import { useCallback, useEffect, useRef, useState } from 'react';

const SPEEDS = [
  { label: '1×',  value: 1  },
  { label: '5×',  value: 5  },
  { label: '20×', value: 20 },
  { label: '60×', value: 60 },
];

function timeAgo(isoStr) {
  if (!isoStr) return '—';
  const s = Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000);
  if (s < 60)  return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60)  return `${m}m`;
  const h = Math.floor(m / 60), rm = m % 60;
  return rm > 0 ? `${h}h${rm}m` : `${h}h`;
}
function fmtUtc(isoStr) {
  if (!isoStr) return '--:--';
  const d = new Date(isoStr);
  return `${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')} UTC`;
}

function Btn({ onClick, title, active, danger, className = '', children }) {
  const base = 'flex items-center justify-center rounded border text-xs transition shrink-0 select-none';
  const clr  = active
    ? 'bg-amber-400/25 border-amber-400/60 text-amber-200 hover:bg-amber-400/40'
    : danger
      ? 'bg-white/5 border-white/10 text-white/50 hover:bg-red-500/20 hover:text-red-300'
      : 'bg-white/5 border-white/10 text-white/50 hover:bg-white/12 hover:text-white';
  return (
    <button onClick={onClick} title={title} className={`${base} ${clr} ${className}`}>
      {children}
    </button>
  );
}

export default function TimelinePanel({
  snapshots = [],
  loadError = null,
  currentIndex = 0,
  playing = false,
  speed = 1,
  replayMode = false,
  currentTs = null,
  controls,
  trackingPanelHeight = 0,
  newsPanelHeight = 40,
  isMobile = false,
  popupOpen = false,
}) {
  const fetchedRef = useRef(false);
  const [minimized, setMinimized] = useState(true);

  // Sit above NewsPanel + TrackingPanel + gaps
  const bottomOffset = 28 + newsPanelHeight + trackingPanelHeight + (trackingPanelHeight > 0 ? 4 : 0) + 4 - (isMobile ? 5 : 0);

  const total   = snapshots.length;
  const startTs = snapshots[0]?.ts ?? null;
  const isLive  = !replayMode || currentIndex >= total - 1;
  const pct     = total > 1 ? (currentIndex / (total - 1)) * 100 : 100;

  useEffect(() => {
    if (fetchedRef.current) return;
    fetchedRef.current = true;
    controls?.requestHistory?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSliderInput = useCallback((e) => {
    controls.seek(Math.round(Number(e.target.value)));
  }, [controls]);

  const onKey = useCallback((e) => {
    if (e.key === 'ArrowLeft')  { e.preventDefault(); controls.seek(currentIndex - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); controls.seek(currentIndex + 1); }
    if (e.key === ' ')          { e.preventDefault(); controls.toggle(); }
  }, [controls, currentIndex]);

  if (minimized) {
    return (
      <div className={`fixed left-0 right-0 ${popupOpen ? 'z-[35]' : 'z-[55]'} flex justify-center pointer-events-auto`} style={{ bottom: bottomOffset + 4, transition: 'bottom 0.15s ease-out' }}>
        <button
          onClick={() => { setMinimized(false); controls?.requestHistory?.({ ifOlderThanMs: 60_000 }); }}
          title="Expand timeline"
          className="group w-full max-w-2xl mx-4 h-7 flex items-center gap-2 px-3 rounded-lg border border-white/10 hover:border-white/20 transition-all"
          style={{ background: 'rgba(5,8,16,0.85)', backdropFilter: 'blur(8px)', cursor: 'pointer' }}
        >
          <span className="font-sans text-[11.5px] font-medium text-slate-400 group-hover:text-slate-200 transition shrink-0">Timeline replay</span>
          <div
            className="flex-1 h-1 rounded-full transition-opacity group-hover:opacity-100 opacity-50"
            style={{
              background: isLive
                ? 'linear-gradient(to right,rgba(52,211,153,0.2),rgba(52,211,153,0.7),rgba(52,211,153,0.2))'
                : `linear-gradient(to right,rgba(251,191,36,0.1),#fbbf24 ${pct}%,rgba(255,255,255,0.08) ${pct}%)`,
            }}
          />
          {isLive ? (
            <span className="shrink-0 font-sans text-[11px] font-semibold text-emerald-400 group-hover:text-emerald-300 transition">Live</span>
          ) : (
            <span className="shrink-0 text-[11px] font-mono text-amber-400/70">{Math.round(pct)}%</span>
          )}
        </button>
      </div>
    );
  }

  return (
    <div className={`fixed left-0 right-0 ${popupOpen ? 'z-[35]' : 'z-[55]'} flex justify-center pointer-events-none`} style={{ bottom: bottomOffset + 4, transition: 'bottom 0.15s ease-out' }}>
      <div className="w-full max-w-2xl mx-4 mb-1 pointer-events-auto select-none">
        <div
          className="rounded-xl border border-white/10 overflow-hidden"
          style={{ background: 'rgba(5,8,16,0.92)', backdropFilter: 'blur(16px)' }}
        >
          <div
            className="h-0.5"
            style={{
              background: isLive
                ? 'rgba(52,211,153,0.55)'
                : `linear-gradient(to right,rgba(251,191,36,0.85) ${pct}%,rgba(255,255,255,0.05) ${pct}%)`,
            }}
          />

          <div className="flex items-center gap-1.5 px-3 py-2">
            <Btn onClick={() => controls.seek(currentIndex - 5)} title="Back 5 frames" className="w-6 h-7">⏪</Btn>
            <Btn
              onClick={controls.toggle}
              title={playing ? 'Pause (Space)' : 'Play (Space)'}
              active={playing}
              className="w-8 h-8 rounded-full text-sm font-bold"
            >
              {playing ? '⏸' : '▶'}
            </Btn>
            <Btn onClick={() => controls.seek(currentIndex + 5)} title="Forward 5 frames" className="w-6 h-7">⏩</Btn>
            <Btn onClick={controls.stop} title="Stop — return to LIVE" danger className="w-6 h-7">⏹</Btn>

            <div className="w-px h-4 bg-white/10 mx-0.5 shrink-0" />

            <span className="hidden sm:block text-[11px] font-mono text-white/30 shrink-0 w-10 text-right">
              {total > 0 ? timeAgo(startTs) : '—'}
            </span>

            <div className="flex-1 min-w-0 mx-1">
              {total > 1 ? (
                <input
                  type="range"
                  min={0}
                  max={total - 1}
                  value={currentIndex}
                  onInput={onSliderInput}
                  onKeyDown={onKey}
                  aria-label="Timeline scrubber"
                  className="w-full h-1.5 rounded-full cursor-pointer focus:outline-none"
                  style={{
                    accentColor: '#fbbf24',
                    background: `linear-gradient(to right,#fbbf24 0%,#fbbf24 ${pct}%,rgba(255,255,255,0.12) ${pct}%,rgba(255,255,255,0.12) 100%)`,
                  }}
                />
              ) : loadError ? (
                <div className="text-[11.5px] font-sans text-slate-400 truncate">
                  {loadError === 'auth' ? 'Log in with a Pro account to replay the last hour' : 'Could not load the last hour — press ↻ to retry'}
                </div>
              ) : (
                <div className="w-full h-1.5 rounded-full bg-white/10 animate-pulse" />
              )}
            </div>

            {isLive ? (
              <span className="shrink-0 flex items-center gap-1 text-[11px] font-semibold font-sans
                               text-emerald-400 bg-emerald-500/15 px-1.5 py-0.5 rounded-full
                               border border-emerald-400/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live
              </span>
            ) : (
              <span className="shrink-0 text-[11px] font-mono text-amber-300/80 hidden sm:block">
                {fmtUtc(currentTs)}
              </span>
            )}

            <div className="w-px h-4 bg-white/10 mx-0.5 shrink-0 hidden sm:block" />

            <div className="hidden sm:flex items-center gap-0.5 shrink-0">
              {SPEEDS.map(({ label, value }) => (
                <button
                  key={value}
                  onClick={() => controls.setSpeed(value)}
                  className={`px-1.5 py-0.5 rounded-md text-[11px] font-sans font-semibold border transition shrink-0
                              ${speed === value
                                ? 'bg-amber-400/30 border-amber-400 text-amber-200'
                                : 'bg-white/5 border-white/10 text-white/30 hover:text-white/70'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="w-px h-4 bg-white/10 mx-0.5 shrink-0" />
            <Btn onClick={() => controls.requestHistory()} title="Load the latest positions" className="w-6 h-6">↻</Btn>
            <Btn onClick={() => setMinimized(true)} title="Minimize" className="w-6 h-6">▼</Btn>
          </div>

          {replayMode && (
            <div className="flex items-center gap-2 px-3 pb-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              <span className="text-[11.5px] font-sans text-amber-300">
                Replay · frame {currentIndex + 1}/{total}
              </span>
              <button
                onClick={controls.stop}
                className="ml-auto text-[11.5px] font-sans font-semibold px-2 py-0.5 rounded-md
                           bg-amber-400/20 border border-amber-400/30 text-amber-200
                           hover:bg-amber-400/40 transition"
              >
                Back to live
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}