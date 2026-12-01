/**
 * MapLayerSwitcher – compact map basemap selector
 * 6 free basemaps, no API key required
 */
import React, { useState, memo } from 'react';

export const BASEMAPS = {
  dark: {
    label: 'Dark',
    icon: '🌑',
    desc: 'Dark tactical',
  },
  satellite: {
    label: 'Satellite',
    icon: '🛰',
    desc: 'ESRI World Imagery',
  },
  relief: {
    label: 'Relief',
    icon: '🏔',
    desc: 'Topographic relief',
  },
  street: {
    label: 'Street',
    icon: '🗺',
    desc: 'OpenStreetMap',
  },
  light: {
    label: 'Light',
    icon: '⬜',
    desc: 'Light minimal',
  },
  night: {
    label: 'Night',
    icon: '🌙',
    desc: 'Dark, countries only',
  },
};

const MapLayerSwitcher = ({ basemap, onBasemapChange, isMobile = false }) => {
  const [open, setOpen] = useState(false);
  const current = BASEMAPS[basemap] || BASEMAPS.dark;

  return (
    <div className="relative">
      {/* Expanded panel — floats upward from toggle button */}
      {open && (
        <div className="hud-panel mb-2 p-1.5" style={{ minWidth: 168 }} role="menu" aria-label="Map style">
          <div className="px-2 pt-1 pb-1.5 font-sans text-[11px] font-semibold uppercase tracking-[0.08em] text-hud-muted">Map style</div>
          <div className="flex flex-col gap-0.5">
            {Object.entries(BASEMAPS).map(([key, bm]) => (
              <button
                key={key}
                role="menuitemradio"
                aria-checked={basemap === key}
                onClick={() => { onBasemapChange(key); setOpen(false); }}
                className={`flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left font-sans transition-colors ${
                  basemap === key ? 'bg-white/[0.08] text-slate-100' : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.05]'
                }`}
              >
                <span className="text-sm leading-none w-4 text-center" aria-hidden="true">{bm.icon}</span>
                <span className="flex flex-col">
                  <span className="text-[12.5px] font-medium leading-tight">{bm.label}</span>
                  <span className="text-[11px] text-hud-muted leading-tight">{bm.desc}</span>
                </span>
                {basemap === key && <span className="ml-auto text-hud-green text-xs" aria-hidden="true">✓</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Toggle button */}
      <button
        onClick={() => setOpen(o => !o)}
        className={`ui-chip ${isMobile ? 'px-2.5' : ''}`}
        title="Change map style"
        aria-label={`Map style: ${current.label}`}
        aria-expanded={open}
      >
        <span className="text-sm leading-none" aria-hidden="true">{current.icon}</span>
        {!isMobile && <span>{current.label}</span>}
      </button>
    </div>
  );
};

export default memo(MapLayerSwitcher);
