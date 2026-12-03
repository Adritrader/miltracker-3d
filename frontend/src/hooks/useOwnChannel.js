// Is our YouTube channel (LiveWar3D News) broadcasting? Polled every 5 minutes
// while the tab is visible; the backend checks YouTube, not each browser.
import { useEffect, useState } from 'react';
import { BACKEND } from '../utils/config.js';

export const OWN_CHANNEL_URL = 'https://www.youtube.com/@LiveWar3DNews';
const EVERY_MS = 5 * 60_000;

export function useOwnChannel() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      fetch(`${BACKEND}/api/live-channel`)
        .then(r => (r.ok ? r.json() : null))
        .then(d => { if (alive && d) setStatus(d); })
        .catch(() => {});
    };
    load();
    const t = setInterval(load, EVERY_MS);
    document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', load); };
  }, []);
  return status;
}
