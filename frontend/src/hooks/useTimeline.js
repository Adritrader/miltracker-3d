/**
 * useTimeline – manages position-replay state for MilTracker 3D.
 *
 * requestHistory() loads the last hour from GET /api/timeline (Pro, checked on
 * the server): up to 120 frames, one every ~30 s, in the compact format of
 * backend/services/positionTracker.js. decodeReplay() turns it back into the
 * same objects the live layers use (altitude, type, country…), so a replayed
 * aircraft looks exactly like a live one.
 *
 * During playback the hook auto-advances currentIndex at an interval inversely
 * proportional to the chosen speed multiplier.
 *
 * Returned values:
 *   snapshots    – full array (from server)
 *   replayMode   – boolean: true while user is scrubbing / playing
 *   currentIndex – which snapshot is rendered
 *   playing      – whether the playhead is auto-advancing
 *   speed        –  1 | 5 | 20 | 60 | 120  (× real-time)
 *   progress     – 0…1  (slider value)
 *   currentTs    – ISO string of the displayed snapshot's timestamp
 *   replayAircraft / replayShips – arrays to use instead of live data
 *   controls: { play, pause, stop, seek, setSpeed, toggle, requestHistory }
 */

import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { authFetch } from '../utils/authFetch.js';
import { BACKEND } from '../utils/config.js';

/** Compact /api/timeline payload → [{ ts, aircraft: [...], ships: [...] }] */
export function decodeReplay(data) {
  if (!data || data.v !== 2 || !Array.isArray(data.frames)) return [];
  const metaA = data.meta?.a || {};
  const metaS = data.meta?.s || {};
  return data.frames.map(f => ({
    ts: f.ts,
    aircraft: (f.a || []).map(([id, lat, lon, heading, altFt, velocity, onGround]) => {
      const [callsign = '', aircraftType = '', country = '', registration = ''] = metaA[id] || [];
      return {
        id, icao24: id, lat, lon, heading, velocity,
        altitudeFt: altFt, altitude: altFt / 3.28084,
        on_ground: !!onGround, callsign, aircraftType, country, registration,
        type_entity: 'aircraft',
      };
    }),
    ships: (f.s || []).map(([id, lat, lon, heading, velocity]) => {
      const [name = '', flag = ''] = metaS[id] || [];
      return { id, mmsi: id, lat, lon, heading, velocity, name, flag, type: 'Military', type_entity: 'ship' };
    }),
  }));
}

// Base interval (ms) between snapshot advances when speed = 1×
// Each snapshot is ~30s of real time.  At 1× we want 30 000 ms steps.
const BASE_REAL_MS = 30_000; // real milliseconds each snapshot represents

export function useTimeline() {
  const [snapshots, setSnapshots]   = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [playing, setPlaying]       = useState(false);
  const [replayMode, setReplayMode] = useState(false);
  const [speed, setSpeedState]      = useState(1);

  const timerRef  = useRef(null);
  const speedRef  = useRef(1);
  const indexRef  = useRef(0);
  const totalRef  = useRef(0);
  const replayModeRef = useRef(false); // kept in sync to avoid stale closures (B10/O11)

  // Keep refs in sync
  useEffect(() => { speedRef.current = speed; }, [speed]);
  useEffect(() => { indexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { totalRef.current = snapshots.length; }, [snapshots]);
  useEffect(() => { replayModeRef.current = replayMode; }, [replayMode]);

  // ── helpers ──────────────────────────────────────────────────────────────
  const stopTimer = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  const startTimer = useCallback(() => {
    stopTimer();
    const intervalMs = Math.max(50, BASE_REAL_MS / speedRef.current);
    timerRef.current = setInterval(() => {
      setCurrentIndex(prev => {
        const next = prev + 1;
        if (next >= totalRef.current) {
          // Reached live — stop replay
          setPlaying(false);
          setReplayMode(false);
          stopTimer();
          return totalRef.current - 1;
        }
        return next;
      });
    }, intervalMs);
  }, [stopTimer]);

  // ── controls ─────────────────────────────────────────────────────────────
  // Pro feature: the server checks the plan with the access token.
  // { ifOlderThanMs } skips the request when the data is still fresh.
  const fetchedAtRef = useRef(0);
  const loadingRef = useRef(false);
  const [loadError, setLoadError] = useState(null);
  const requestHistory = useCallback(async ({ ifOlderThanMs = 0 } = {}) => {
    if (loadingRef.current) return;
    if (ifOlderThanMs && Date.now() - fetchedAtRef.current < ifOlderThanMs) return;
    loadingRef.current = true;
    try {
      const r = await authFetch(`${BACKEND}/api/timeline`);
      if (!r.ok) { setLoadError(r.status === 401 || r.status === 403 ? 'auth' : 'error'); return; }
      const snaps = decodeReplay(await r.json());
      fetchedAtRef.current = Date.now();
      setLoadError(null);
      if (snaps.length === 0) return;
      setSnapshots(snaps);
      // Keep the playhead while replaying; otherwise sit at the newest frame
      setCurrentIndex(prev => (replayModeRef.current ? Math.min(prev, snaps.length - 1) : snaps.length - 1));
    } catch {
      setLoadError('error');
    } finally {
      loadingRef.current = false;
    }
  }, []);

  const play = useCallback(() => {
    if (snapshots.length === 0) return;
    setReplayMode(true);
    setPlaying(true);
    // If already at end, rewind first
    setCurrentIndex(prev => (prev >= snapshots.length - 1 ? 0 : prev));
    startTimer();
  }, [snapshots.length, startTimer]);

  const pause = useCallback(() => {
    setPlaying(false);
    stopTimer();
  }, [stopTimer]);

  const stop = useCallback(() => {
    stopTimer();
    setPlaying(false);
    setReplayMode(false);
    setCurrentIndex(snapshots.length > 0 ? snapshots.length - 1 : 0);
  }, [stopTimer, snapshots.length]);

  const seek = useCallback((idx) => {
    const clamped = Math.max(0, Math.min(idx, snapshots.length - 1));
    setCurrentIndex(clamped);
    setReplayMode(true);
    setPlaying(false);
    stopTimer();
  }, [snapshots.length, stopTimer]);

  const setSpeed = useCallback((s) => {
    setSpeedState(s);
    speedRef.current = s;
    // Restart timer with new interval if playing
    if (playing) startTimer();
  }, [playing, startTimer]);

  const toggle = useCallback(() => {
    if (playing) pause(); else play();
  }, [playing, pause, play]);

  // ── cleanup ───────────────────────────────────────────────────────────────
  useEffect(() => () => stopTimer(), [stopTimer]);

  // ── derived values ────────────────────────────────────────────────────────
  const current = snapshots[currentIndex];
  const currentTs = current?.ts ?? null;
  const progress  = snapshots.length > 1 ? currentIndex / (snapshots.length - 1) : 1;

  const replayAircraft = useMemo(() => {
    if (!replayMode || !current) return null;
    return current.aircraft || [];
  }, [replayMode, current]);

  const replayShips = useMemo(() => {
    if (!replayMode || !current) return null;
    return current.ships || [];
  }, [replayMode, current]);

  // For trail rendering: accumulate aircraft/ship positions up to currentIndex.
  // Incremental update when index advances; full rebuild on seek backwards (P1).
  const historyTrackRef   = useRef({});
  const prevTrackIndexRef = useRef(-1);
  const prevSnapshotsRef  = useRef(null);

  const historyTrack = useMemo(() => {
    if (!replayMode || snapshots.length === 0) {
      historyTrackRef.current = {};
      prevTrackIndexRef.current = -1;
      prevSnapshotsRef.current = null;
      return {};
    }
    const MAX_TRAIL_PTS = 60; // F-L17: cap trail to avoid unbounded memory growth
    // Full rebuild when seeking backwards or when the snapshots array grows/changes
    const needFullRebuild =
      currentIndex < prevTrackIndexRef.current ||
      snapshots.length !== (prevSnapshotsRef.current?.length ?? -1); // F-M4: compare by length, not reference
    if (needFullRebuild) {
      const track = {};
      for (const snap of snapshots.slice(0, currentIndex + 1)) {
        for (const ac of (snap.aircraft || [])) {
          if (!track[ac.id]) track[ac.id] = [];
          track[ac.id].push({ lat: ac.lat, lon: ac.lon, heading: ac.heading, ts: snap.ts });
          if (track[ac.id].length > MAX_TRAIL_PTS) track[ac.id].splice(0, track[ac.id].length - MAX_TRAIL_PTS);
        }
        for (const sh of (snap.ships || [])) {
          if (!track[sh.id]) track[sh.id] = [];
          track[sh.id].push({ lat: sh.lat, lon: sh.lon, heading: sh.heading, ts: snap.ts });
          if (track[sh.id].length > MAX_TRAIL_PTS) track[sh.id].splice(0, track[sh.id].length - MAX_TRAIL_PTS);
        }
      }
      historyTrackRef.current = track;
    } else {
      // Incremental: only process snapshots added since last computation
      const startFrom = prevTrackIndexRef.current < 0 ? 0 : prevTrackIndexRef.current + 1;
      const track = historyTrackRef.current;
      for (let i = startFrom; i <= currentIndex; i++) {
        const snap = snapshots[i];
        if (!snap) continue;
        for (const ac of (snap.aircraft || [])) {
          if (!track[ac.id]) track[ac.id] = [];
          track[ac.id].push({ lat: ac.lat, lon: ac.lon, heading: ac.heading, ts: snap.ts });
          if (track[ac.id].length > MAX_TRAIL_PTS) track[ac.id].splice(0, track[ac.id].length - MAX_TRAIL_PTS);
        }
        for (const sh of (snap.ships || [])) {
          if (!track[sh.id]) track[sh.id] = [];
          track[sh.id].push({ lat: sh.lat, lon: sh.lon, heading: sh.heading, ts: snap.ts });
          if (track[sh.id].length > MAX_TRAIL_PTS) track[sh.id].splice(0, track[sh.id].length - MAX_TRAIL_PTS);
        }
      }
    }
    prevTrackIndexRef.current = currentIndex;
    prevSnapshotsRef.current = snapshots;
    return { ...historyTrackRef.current }; // new object ref triggers downstream re-render
  }, [replayMode, snapshots, currentIndex]);

  return {
    snapshots,
    loadError,
    replayMode,
    currentIndex,
    playing,
    speed,
    progress,
    currentTs,
    replayAircraft,
    replayShips,
    historyTrack,
    controls: { play, pause, stop, seek, setSpeed, toggle, requestHistory },
  };
}
