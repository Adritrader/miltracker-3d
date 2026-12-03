// Column chart for the admin panel: one series, one axis through zero, hover and
// keyboard tooltips, value labels only on the latest and the highest column,
// an optional dashed average line, and a table view underneath.
// Bars: <= 24px, 4px rounded data end (top, or bottom for a negative value).
import { useEffect, useRef, useState } from 'react';

const BAR = '#338ced';        // validated on the dark panel surface (dataviz check)
const BAR_HOVER = '#519ced';
const GRID = '#1e2a3a';
const TEXT = '#7d8ba1';
const AVG = '#cbd5e1';
const PAD = { top: 18, right: 8, bottom: 22, left: 44 };

function niceStep(max, ticks = 4) {
  if (max <= 0) return 1;
  const raw = max / ticks;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

// Column from the zero line (y0) to the value (yv); the value end is rounded
function columnPath(x, y0, yv, w) {
  const h = Math.abs(y0 - yv);
  if (h < 0.5) return '';
  const r = Math.min(4, w / 2, h);
  if (yv <= y0) {
    return `M${x},${y0}L${x},${yv + r}Q${x},${yv} ${x + r},${yv}L${x + w - r},${yv}Q${x + w},${yv} ${x + w},${yv + r}L${x + w},${y0}Z`;
  }
  return `M${x},${y0}L${x},${yv - r}Q${x},${yv} ${x + r},${yv}L${x + w - r},${yv}Q${x + w},${yv} ${x + w},${yv - r}L${x + w},${y0}Z`;
}

/**
 * data: [{ key, tick, label, value }] — tick under the axis, label in the
 * tooltip and table. format(value) → text. title names the single series.
 */
export default function BarChart({ data, format = String, title, height = 200, tickEvery = 1, average = null, averageLabel = 'average', integer = false }) {
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const values = data.map(d => Number(d.value) || 0);
  const maxVal = Math.max(0, ...values);
  const minVal = Math.min(0, ...values);
  // Counts: whole-number steps only (never 0.5 subscriptions)
  const step = integer ? Math.max(1, Math.ceil(niceStep(maxVal - minVal))) : niceStep(maxVal - minVal);
  const top = Math.max(step, Math.ceil(maxVal / step) * step);
  const bottom = Math.floor(minVal / step) * step;
  const ticks = [];
  for (let v = bottom; v <= top + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);

  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const band = plotW / Math.max(1, data.length);
  // Wide bands: 60 % bar, capped at 24px; many narrow bands: leave a 1px gap
  const barW = Math.max(1, Math.min(24, band * 0.6, band - 1));
  const y = (v) => PAD.top + plotH - ((v - bottom) / (top - bottom)) * plotH;
  const y0 = y(0);
  const maxIdx = values.indexOf(maxVal);
  const lastIdx = data.length - 1;
  // Label the highest and the latest column — only the latest when they would overlap
  const labelled = new Set(maxVal > 0 && Math.abs(lastIdx - maxIdx) * band >= 64 ? [maxIdx, lastIdx] : [lastIdx]);
  const hovered = hover != null ? data[hover] : null;
  const showAvg = average != null && Number.isFinite(average) && average !== 0;

  return (
    <figure className="m-0">
      {(title || showAvg) && (
        <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-2 font-sans">
          <span className="text-[13px] font-semibold text-slate-200">{title}</span>
          {showAvg && (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-slate-300">
              <svg width="18" height="4" aria-hidden="true"><line x1="0" x2="18" y1="2" y2="2" stroke={AVG} strokeWidth="1.5" strokeDasharray="4 3" /></svg>
              {averageLabel} {format(average)}
            </span>
          )}
        </figcaption>
      )}
      <div ref={wrapRef} className="relative w-full" onPointerLeave={() => setHover(null)}>
        <svg width={width} height={height} role="img" aria-label={title} className="block overflow-visible">
          {ticks.map(v => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#3a4a60' : GRID} strokeWidth="1" />
              <text x={PAD.left - 6} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill={TEXT} fontFamily="Inter, system-ui, sans-serif">
                {format(v, true)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = PAD.left + band * i + band / 2;
            const v = values[i];
            const barTop = y(v);
            return (
              <g key={d.key}>
                <path d={columnPath(cx - barW / 2, y0, barTop, barW)} fill={hover === i ? BAR_HOVER : BAR} />
                {labelled.has(i) && v > 0 && (
                  <text x={cx} y={barTop - 5} textAnchor="middle" fontSize="11" fill="#cbd5e1" fontFamily="Inter, system-ui, sans-serif">
                    {format(v)}
                  </text>
                )}
                {i % tickEvery === 0 && (
                  <text x={cx} y={height - 6} textAnchor="middle" fontSize="11" fill={TEXT} fontFamily="Inter, system-ui, sans-serif">
                    {d.tick}
                  </text>
                )}
                {/* Hit target: the whole column band, larger than the bar */}
                <rect
                  x={PAD.left + band * i} y={PAD.top} width={band} height={plotH} fill="transparent"
                  tabIndex={0} aria-label={`${d.label}: ${format(v)}`}
                  onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  style={{ outline: 'none', cursor: 'default' }}
                />
              </g>
            );
          })}
          {showAvg && (
            <line pointerEvents="none" x1={PAD.left} x2={width - PAD.right} y1={y(average)} y2={y(average)} stroke={AVG} strokeWidth="1" strokeDasharray="4 4" opacity="0.7" />
          )}
        </svg>
        {hovered && (
          <div
            className="pointer-events-none absolute z-10 rounded-md border border-white/15 bg-[#0b1220] px-2.5 py-1.5 shadow-lg"
            style={{
              left: Math.min(width - 150, Math.max(0, PAD.left + band * hover + band / 2 - 60)),
              top: Math.max(0, y(values[hover]) - 52),
            }}
          >
            <div className="text-[13px] font-sans font-semibold text-slate-100">{format(values[hover])}</div>
            <div className="text-[11px] font-sans text-slate-400 whitespace-nowrap">{hovered.label}</div>
          </div>
        )}
      </div>
      <details className="mt-1">
        <summary className="text-[11px] font-sans text-slate-400 cursor-pointer select-none">Table</summary>
        <table className="mt-1 text-[12px] font-sans text-slate-300">
          <tbody>
            {data.map((d, i) => (
              <tr key={d.key}>
                <td className="pr-4 text-slate-400">{d.label}</td>
                <td className="text-right tabular-nums">{format(values[i])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
