/**
 * CameraModal – viewer for live cameras and live news TV (YouTube embeds).
 * The backend re-checks every stream every 30 min and drops the dead ones; the
 * footer says who runs the stream and when it was last confirmed live, and links
 * to YouTube in case the embed is blocked (some networks or browsers block it).
 */

import { useState } from 'react';
import { useDialog } from '../hooks/useDialog.js';
import { zoneOf, CAMERA_KINDS } from '../utils/cameraZones.js';

function ago(iso) {
  if (!iso) return null;
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return `${h} h ago`;
}

const CameraModal = ({ camera, onClose }) => {
  const [loaded, setLoaded] = useState(false);
  const dialogRef = useDialog(onClose, { open: !!camera });
  if (!camera) return null;

  const zone = zoneOf(camera.conflictZone);
  const kind = CAMERA_KINDS[camera.kind] || CAMERA_KINDS.webcam;
  const isImage = camera.feedType === 'IMAGE';
  const checked = ago(camera.checkedAt);

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-3"
      style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${kind.badge}: ${camera.name}`}
        tabIndex={-1}
        className="relative flex flex-col rounded-xl overflow-hidden outline-none w-full"
        style={{
          maxWidth: 880,
          background: 'rgba(8,12,20,0.98)',
          border: '1px solid rgba(255,255,255,0.12)',
          boxShadow: `0 20px 60px rgba(0,0,0,0.6), 0 0 0 1px ${zone.color}22`,
        }}
      >
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-white/10">
          <span className="w-1 self-stretch rounded-full shrink-0" style={{ background: zone.color }} aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <div className="font-sans font-semibold text-[15px] text-white truncate">{camera.name}</div>
            <div className="font-sans text-[12px] text-slate-400 truncate">
              {zone.label} · {camera.location}
            </div>
          </div>
          <span
            className="shrink-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold border"
            style={{ color: '#fca5a5', borderColor: 'rgba(248,113,113,0.35)', background: 'rgba(248,113,113,0.1)' }}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" aria-hidden="true" />
            {kind.badge}
          </span>
          <button
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        </div>

        {/* Feed */}
        <div className="relative bg-black" style={{ aspectRatio: '16/9' }}>
          {!loaded && !isImage && (
            <div className="absolute inset-0 flex items-center justify-center text-[13px] text-slate-500 font-sans">
              Connecting to stream…
            </div>
          )}
          {isImage ? (
            <img src={camera.feedUrl} alt={camera.name} className="w-full h-full object-contain block" />
          ) : (
            <iframe
              src={camera.feedUrl}
              title={camera.name}
              className="absolute inset-0 w-full h-full border-0"
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
              onLoad={() => setLoaded(true)}
            />
          )}
        </div>

        {/* Footer: provenance + fallback */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 border-t border-white/10 text-[12px] font-sans text-slate-400">
          <span>{camera.note || kind.note}</span>
          {camera.source && <span>Stream: <span className="text-slate-200">{camera.source}</span> on YouTube</span>}
          {checked && <span>Confirmed live {checked}</span>}
          {camera.watchUrl && (
            <a
              href={camera.watchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto text-sky-300 hover:text-sky-200 underline-offset-2 hover:underline"
            >
              Not loading? Watch on YouTube ↗
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

export default CameraModal;
