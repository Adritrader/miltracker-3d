// List of the ships inside a cluster badge (several warships at one base or
// berth). Opened by clicking the badge; pick a ship to open its card.
import { useEffect } from 'react';
import { resolveCountry } from '../utils/militaryFilter.js';
import { timeAgo } from '../utils/geoUtils.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export default function ShipClusterList({ cluster, onPick, onZoom, onClose, isMobile = false }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ships = [...cluster.ships].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const style = isMobile
    ? { left: 8, right: 8, bottom: 84 }
    : { left: clamp(cluster.x + 16, 8, window.innerWidth - 312), top: clamp(cluster.y - 24, 72, window.innerHeight - 420) };

  return (
    <div role="dialog" aria-label={`${ships.length} ships at this spot`} style={style}
      className={`fixed z-[300] ${isMobile ? '' : 'w-[300px]'} rounded-xl border border-sky-400/30 bg-[#0b1220]/95 shadow-2xl backdrop-blur font-sans`}>
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10">
        <span className="text-[13px] font-semibold text-slate-100">{ships.length} ships here</span>
        <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-100 text-lg leading-none">×</button>
      </div>
      <ul className="max-h-[300px] overflow-y-auto py-1">
        {ships.map((s) => {
          const id = s.mmsi || s.id;
          const country = s.flag ? resolveCountry(s.flag) : null;
          const code = country && country.code !== '??' ? country.code : '';
          return (
            <li key={id}>
              <button onClick={() => onPick(s)}
                className="w-full text-left px-3.5 py-2 hover:bg-white/5 focus:bg-white/5 focus:outline-none">
                <div className="text-[13px] text-slate-100 truncate">
                  {code && <span className="text-sky-300 font-mono mr-1.5">{code}</span>}
                  {s.name || id}
                </div>
                <div className="text-[11px] text-slate-400">
                  {s.lastSeen ? `Last AIS report ${timeAgo(s.lastSeen)}` : 'No report time'}
                  {Number(s.velocity) > 0.5 ? ` · ${Math.round(Number(s.velocity))} kn` : ' · stationary'}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      {cluster.lat != null && (
        <div className="px-3.5 py-2.5 border-t border-white/10">
          <button onClick={onZoom} className="text-[12px] text-sky-300 hover:text-sky-200">Zoom in here →</button>
        </div>
      )}
    </div>
  );
}
