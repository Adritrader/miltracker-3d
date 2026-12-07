// Charts for the admin panel, drawn as plain SVG at the width of their box, so
// they fit a phone as well as a wide screen.
//   BarChart    an amount per period (one series), optional dashed average
//   TrendChart  a level over time: line + area from zero, value at the end
//   FlowChart   two amounts per period: in above the axis, out below
//   ForecastChart  a level, actual then projected: dashed line + scenario band
//   Sparkline   the small trend inside a stat tile
//   MeterList   named rows with a bar each (funnel, top pages, countries…)
// Colours: blue #338ced (slot 1), orange #e76624 (slot 2) and aqua #00a888
// (slot 3), checked all-pairs with the dataviz palette validator against the
// dark panel (#0c0f17). Text never
// wears a series colour. Every chart has a tooltip for mouse, touch (drag
// sideways) and keyboard (arrow keys), and a table view.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export const COLORS = { blue: '#338ced', orange: '#e76624', aqua: '#00a888' };
const HOVER = { [COLORS.blue]: '#6aaef2', [COLORS.orange]: '#f08a55', [COLORS.aqua]: '#33c2a5' };
const GRID = '#1b2433';
const ZERO = '#3a4a60';
const AXIS = '#8391a7';
const LABEL = '#cbd5e1';
const SURFACE = '#0c0f17';
const AVG = '#cbd5e1';
const FONT = 'Inter, system-ui, sans-serif';
// A rim of the panel colour round value labels, so a line passing behind does not cross the digits
const HALO = { stroke: SURFACE, strokeWidth: 3, strokeLinejoin: 'round', paintOrder: 'stroke' };
const DIGIT_W = 6.6;          // width of one 11px character, for the y-axis gutter

/** [ref, width] — the box's width, 0 until it has been measured. */
function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(Math.floor(el.getBoundingClientRect().width));
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** Axis from min to max (both widened to include 0) in round steps. */
function niceScale(min, max, { integer = false, ticks = 4 } = {}) {
  let lo = Math.min(0, min);
  let hi = Math.max(0, max);
  if (hi === lo) hi = lo + 1;
  const raw = (hi - lo) / ticks;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  let step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
  if (integer) step = Math.max(1, Math.ceil(step));
  lo = Math.floor(lo / step) * step;
  hi = Math.max(step, Math.ceil(hi / step) * step);
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return { lo, hi: out[out.length - 1], ticks: out };
}

const gutter = (labels) => Math.max(24, Math.ceil(Math.max(0, ...labels.map(l => String(l).length)) * DIGIT_W) + 10);

/** Months ('YYYY-MM' keys) over more than one year: the x labels name the year where it changes. */
const MONTH_KEY = /^\d{4}-\d{2}$/;
const monthYears = (data) => data.length > 0 && data.every(d => MONTH_KEY.test(d.key))
  && data[0].key.slice(0, 4) !== data[data.length - 1].key.slice(0, 4);

/** Which columns get an x label: as many as fit without touching, always the latest. */
function tickFilter(data, plotW) {
  const n = data.length;
  const extra = monthYears(data) ? 4 : 0;   // " ’27"
  const gap = Math.max(34, (Math.max(0, ...data.map(d => String(d.tick ?? '').length)) + extra) * DIGIT_W + 16);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / gap))));
  return (i) => (n - 1 - i) % every === 0;
}

/** Keeps an x label inside the chart: anchored at its end near the right edge. */
function tickAnchor(x, text, width) {
  const half = String(text).length * 3.3;
  if (x + half > width) return 'end';
  if (x - half < 0) return 'start';
  return 'middle';
}

/** Index under the pointer / focused by keyboard; cleared by a tap elsewhere. */
function useScrub(n, indexAt, boxRef) {
  const [i, setI] = useState(null);
  useEffect(() => {
    if (i == null) return undefined;
    const away = (e) => { if (!boxRef.current?.contains(e.target)) setI(null); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [i, boxRef]);
  const at = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const k = indexAt(e.clientX - r.left);
    setI(Number.isInteger(k) && k >= 0 && k < n ? k : null);
  };
  return [i, {
    onPointerMove: at,
    onPointerDown: at,
    onPointerLeave: (e) => { if (e.pointerType === 'mouse') setI(null); },
    onFocus: () => setI(v => v ?? n - 1),
    onBlur: () => setI(null),
    onKeyDown: (e) => {
      const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (move) { e.preventDefault(); setI(v => Math.min(n - 1, Math.max(0, (v ?? n - 1) + move))); }
      else if (e.key === 'Home') { e.preventDefault(); setI(0); }
      else if (e.key === 'End') { e.preventDefault(); setI(n - 1); }
      else if (e.key === 'Escape') setI(null);
    },
  }];
}

// Column from the zero line (y0) to the value (yv); only the value end is rounded
function columnPath(x, y0, yv, w) {
  const h = Math.abs(y0 - yv);
  if (h < 0.5) return '';
  const r = Math.min(4, w / 2, h);
  const s = yv <= y0 ? 1 : -1;     // 1: grows up
  return `M${x},${y0}L${x},${yv + s * r}Q${x},${yv} ${x + r},${yv}L${x + w - r},${yv}Q${x + w},${yv} ${x + w},${yv + s * r}L${x + w},${y0}Z`;
}

function Tooltip({ x, y, width, rows, title, note }) {
  const flip = x > width / 2;
  return (
    <div
      className="pointer-events-none absolute z-10 max-w-[230px] rounded-md border border-white/15 bg-[#0b1220]/95 px-2.5 py-1.5 shadow-lg font-sans"
      style={{ left: x, top: y, transform: `translate(${flip ? 'calc(-100% - 12px)' : '12px'}, -50%)` }}
    >
      {rows.map(r => (
        <div key={r.name || 'value'} className="flex items-center gap-1.5 whitespace-nowrap">
          {r.color && <span aria-hidden="true" className={`inline-block ${r.shape === 'line' ? 'w-3 h-[3px] rounded-full' : 'w-2.5 h-2.5 rounded-sm'}`} style={{ background: r.color }} />}
          <span className="text-[13px] font-semibold text-slate-100 tabular-nums">{r.value}</span>
          {r.name && <span className="text-[11px] text-slate-400">{r.name}</span>}
        </div>
      ))}
      <div className="text-[11px] text-slate-400">{title}</div>
      {note && <div className="text-[11px] text-slate-400 whitespace-normal">{note}</div>}
    </div>
  );
}

function ChartTable({ head, rows }) {
  return (
    <details className="mt-1 font-sans">
      <summary className="inline-block py-1 text-[11px] text-slate-400 cursor-pointer select-none hover:text-slate-200">Table</summary>
      <div className="max-h-72 overflow-auto">
        <table className="text-[12px] text-slate-300 tabular-nums">
          <thead>
            <tr>{head.map((h, i) => <th key={i} scope="col" className={`font-normal text-slate-400 pb-1 ${i ? 'text-right pl-5' : 'text-left'}`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, j) => (
              <tr key={j}>{r.map((c, i) => <td key={i} className={i ? 'text-right pl-5' : 'pr-2 text-slate-400 whitespace-nowrap'}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Frame({ title, sub, legend, live, table, children }) {
  return (
    <figure className="m-0 min-w-0">
      {(title || legend) && (
        <figcaption className="mb-2 font-sans">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-[13px] font-semibold text-slate-200">{title}</span>
            {legend && <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-300">{legend}</span>}
          </div>
          {sub && <div className="text-[11px] text-slate-400 mt-0.5">{sub}</div>}
        </figcaption>
      )}
      {children}
      <span className="sr-only" aria-live="polite">{live}</span>
      {table}
    </figure>
  );
}

function AverageKey({ text }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="18" height="4" aria-hidden="true"><line x1="0" x2="18" y1="2" y2="2" stroke={AVG} strokeWidth="1.5" strokeDasharray="4 3" /></svg>
      {text}
    </span>
  );
}

function Swatch({ color, children }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: color }} />
      {children}
    </span>
  );
}

function YAxis({ ticks, y, x0, x1, format }) {
  return ticks.map(v => (
    <g key={v}>
      <line x1={x0} x2={x1} y1={y(v)} y2={y(v)} stroke={v === 0 ? ZERO : GRID} strokeWidth="1" />
      <text x={x0 - 6} y={y(v)} dy="0.32em" textAnchor="end" fontSize="11" fill={AXIS} fontFamily={FONT}>{format(v)}</text>
    </g>
  ));
}

function XTicks({ data, x, show, height, width }) {
  const years = monthYears(data);
  let year = null;
  return data.map((d, i) => {
    if (!show(i)) return null;
    let text = d.tick;
    if (years && d.key.slice(0, 4) !== year) { year = d.key.slice(0, 4); text = `${d.tick} ’${year.slice(2)}`; }
    return <text key={d.key} x={x(i)} y={height - 6} textAnchor={tickAnchor(x(i), text, width)} fontSize="11" fill={AXIS} fontFamily={FONT}>{text}</text>;
  });
}

const svgProps = (label, n) => ({
  role: 'group',
  'aria-label': `${label || 'Chart'}. Use the arrow keys to read each of the ${n} values.`,
  tabIndex: 0,
  className: 'block rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400/60',
  style: { touchAction: 'pan-y' },
});

/**
 * One amount per period. data: [{ key, tick, label, value, note? }] — tick
 * under the axis, label (and note) in the tooltip and the table.
 * format(value, axis) → text.
 */
export function BarChart({ data, format = String, title, sub, height = 200, average = null, averageLabel = 'Average', integer = false, name = 'Value', color = COLORS.blue }) {
  const [ref, width] = useWidth();
  const n = data.length;
  const values = data.map(d => Number(d.value) || 0);
  const showAvg = average != null && Number.isFinite(average) && average !== 0;
  const { lo, hi, ticks } = niceScale(Math.min(...values, 0), Math.max(...values, showAvg ? average : 0, 0), { integer, ticks: height < 170 ? 3 : 4 });
  const pad = { top: 18, right: 4, bottom: 22, left: gutter(ticks.map(v => format(v, true))) };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const y = (v) => pad.top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const band = plotW / Math.max(1, n);
  const barW = Math.max(1, Math.min(24, band * 0.7, band - 2));
  const cx = (i) => pad.left + band * i + band / 2;
  const [hover, scrub] = useScrub(n, (x) => Math.floor((x - pad.left) / band), ref);
  const maxIdx = values.indexOf(Math.max(...values));
  const labelled = new Set([n - 1]);
  if (values[maxIdx] > 0 && (n - 1 - maxIdx) * band >= 56) labelled.add(maxIdx);
  const h = hover != null ? data[hover] : null;

  return (
    <Frame
      title={title} sub={sub}
      legend={showAvg ? <AverageKey text={`${averageLabel} ${format(average)}`} /> : null}
      live={h ? `${h.label}: ${format(values[hover])}` : ''}
      table={<ChartTable head={['', name]} rows={data.map((d, i) => [d.label, format(values[i])])} />}
    >
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} {...svgProps(title, n)} {...scrub}>
            {hover != null && <rect x={pad.left + band * hover} y={pad.top} width={band} height={plotH} fill="#ffffff" opacity="0.04" />}
            <YAxis ticks={ticks} y={y} x0={pad.left} x1={width - pad.right} format={(v) => format(v, true)} />
            {data.map((d, i) => {
              const top = y(values[i]);
              return (
                <g key={d.key}>
                  <path d={columnPath(cx(i) - barW / 2, y(0), top, barW)} fill={hover === i ? HOVER[color] || color : color} />
                  {labelled.has(i) && values[i] > 0 && (
                    <text x={cx(i)} y={top - 5} textAnchor={tickAnchor(cx(i), format(values[i]), width)} fontSize="11" fill={LABEL} fontFamily={FONT} {...HALO}>{format(values[i])}</text>
                  )}
                </g>
              );
            })}
            <XTicks data={data} x={cx} show={tickFilter(data, plotW)} height={height} width={width} />
            {showAvg && (
              <line pointerEvents="none" x1={pad.left} x2={width - pad.right} y1={y(average)} y2={y(average)} stroke={AVG} strokeWidth="1" strokeDasharray="4 4" opacity="0.7" />
            )}
          </svg>
        )}
        {h && (
          <Tooltip x={cx(hover)} y={Math.min(height - 30, Math.max(30, y(values[hover])))} width={width}
            rows={[{ value: format(values[hover]) }]} title={h.label} note={h.note} />
        )}
      </div>
    </Frame>
  );
}

/**
 * A level over time (MRR, paying subscriptions, visitors): 2px line over a
 * light area from zero, the latest value marked and labelled.
 */
export function TrendChart({ data, format = String, title, sub, height = 200, integer = false, average = null, averageLabel = 'Average', name = 'Value', color = COLORS.blue }) {
  const [ref, width] = useWidth();
  const n = data.length;
  const values = data.map(d => Number(d.value) || 0);
  const showAvg = average != null && Number.isFinite(average) && average !== 0;
  const { lo, hi, ticks } = niceScale(0, Math.max(...values, showAvg ? average : 0, 0), { integer, ticks: height < 170 ? 3 : 4 });
  const pad = { top: 22, right: 8, bottom: 22, left: gutter(ticks.map(v => format(v, true))) };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const y = (v) => pad.top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const step = n > 1 ? plotW / (n - 1) : 0;
  const px = (i) => (n > 1 ? pad.left + step * i : pad.left + plotW / 2);
  const [hover, scrub] = useScrub(n, (x) => (n > 1 ? Math.round((x - pad.left) / step) : 0), ref);
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = n > 1 ? `${line}L${px(n - 1).toFixed(1)},${y(0)}L${px(0).toFixed(1)},${y(0)}Z` : '';
  const last = n - 1;
  const h = hover != null ? data[hover] : null;
  const dot = (i, key) => <circle key={key} cx={px(i)} cy={y(values[i])} r="4" fill={color} stroke={SURFACE} strokeWidth="2" />;

  return (
    <Frame
      title={title} sub={sub}
      legend={showAvg ? <AverageKey text={`${averageLabel} ${format(average)}`} /> : null}
      live={h ? `${h.label}: ${format(values[hover])}` : ''}
      table={<ChartTable head={['', name]} rows={data.map((d, i) => [d.label, format(values[i])])} />}
    >
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && n > 0 && (
          <svg width={width} height={height} {...svgProps(title, n)} {...scrub}>
            <YAxis ticks={ticks} y={y} x0={pad.left} x1={width - pad.right} format={(v) => format(v, true)} />
            {area && <path d={area} fill={color} opacity="0.1" />}
            <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            {showAvg && (
              <line pointerEvents="none" x1={pad.left} x2={width - pad.right} y1={y(average)} y2={y(average)} stroke={AVG} strokeWidth="1" strokeDasharray="4 4" opacity="0.7" />
            )}
            <XTicks data={data} x={px} show={tickFilter(data, plotW)} height={height} width={width} />
            {hover != null && <line x1={px(hover)} x2={px(hover)} y1={pad.top} y2={y(0)} stroke={ZERO} strokeWidth="1" />}
            {dot(last, 'end')}
            {hover != null && hover !== last && dot(hover, 'hover')}
            {hover !== last && (
              <text x={px(last) - 6} y={y(values[last]) - 10} textAnchor="end" fontSize="11" fill={LABEL} fontFamily={FONT} {...HALO}>{format(values[last])}</text>
            )}
          </svg>
        )}
        {h && (
          <Tooltip x={px(hover)} y={Math.min(height - 30, Math.max(30, y(values[hover])))} width={width}
            rows={[{ value: format(values[hover]) }]} title={h.label} note={h.note} />
        )}
      </div>
    </Frame>
  );
}

/**
 * Two amounts per period on one axis: `up` above zero (blue), `down` below
 * (orange), e.g. subscriptions started and ended, or income and expenses.
 * data: [{ key, tick, label, up, down, note? }]. format(value, axis) for
 * money; counts by default.
 */
export function FlowChart({ data, title, sub, height = 200, upName = 'New', downName = 'Ended', format = null }) {
  const [ref, width] = useWidth();
  const n = data.length;
  const ups = data.map(d => Number(d.up) || 0);
  const downs = data.map(d => Number(d.down) || 0);
  const { lo, hi, ticks } = niceScale(-Math.max(0, ...downs), Math.max(0, ...ups), { integer: !format, ticks: height < 170 ? 3 : 4 });
  const show = (v, axis = false) => (format ? format(Math.abs(v), axis) : String(Math.abs(Math.round(v))));
  const fmt = (v) => show(v, true);
  const pad = { top: 12, right: 4, bottom: 22, left: gutter(ticks.map(fmt)) };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const y = (v) => pad.top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const band = plotW / Math.max(1, n);
  const barW = Math.max(1, Math.min(24, band * 0.7, band - 2));
  const cx = (i) => pad.left + band * i + band / 2;
  const [hover, scrub] = useScrub(n, (x) => Math.floor((x - pad.left) / band), ref);
  const h = hover != null ? data[hover] : null;
  const sum = (a) => a.reduce((t, v) => t + v, 0);

  return (
    <Frame
      title={title} sub={sub}
      legend={<><Swatch color={COLORS.blue}>{upName} {show(sum(ups))}</Swatch><Swatch color={COLORS.orange}>{downName} {show(sum(downs))}</Swatch></>}
      live={h ? `${h.label}: ${show(ups[hover])} ${upName.toLowerCase()}, ${show(downs[hover])} ${downName.toLowerCase()}` : ''}
      table={<ChartTable head={['', upName, downName]} rows={data.map((d, i) => [d.label, show(ups[i]), show(downs[i])])} />}
    >
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} {...svgProps(title, n)} {...scrub}>
            {hover != null && <rect x={pad.left + band * hover} y={pad.top} width={band} height={plotH} fill="#ffffff" opacity="0.04" />}
            <YAxis ticks={ticks} y={y} x0={pad.left} x1={width - pad.right} format={fmt} />
            {data.map((d, i) => (
              <g key={d.key}>
                <path d={columnPath(cx(i) - barW / 2, y(0), y(ups[i]), barW)} fill={hover === i ? HOVER[COLORS.blue] : COLORS.blue} />
                <path d={columnPath(cx(i) - barW / 2, y(0), y(-downs[i]), barW)} fill={hover === i ? HOVER[COLORS.orange] : COLORS.orange} />
              </g>
            ))}
            <line x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} stroke={ZERO} strokeWidth="1" />
            <XTicks data={data} x={cx} show={tickFilter(data, plotW)} height={height} width={width} />
          </svg>
        )}
        {h && (
          <Tooltip x={cx(hover)} y={pad.top + plotH / 2} width={width} title={h.label} note={h.note}
            rows={[{ value: show(ups[hover]), name: upName, color: COLORS.blue }, { value: show(downs[hover]), name: downName, color: COLORS.orange }]} />
        )}
      </div>
    </Frame>
  );
}

function LineKey({ dashed = false, text }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="18" height="4" aria-hidden="true"><line x1="0" x2="18" y1="2" y2="2" stroke={COLORS.blue} strokeWidth="2" strokeDasharray={dashed ? '4 3' : undefined} /></svg>
      {text}
    </span>
  );
}

/**
 * A level that is measured up to now and projected after: solid line for
 * the actual values, dashed for the expected projection, and a light band
 * between the cautious and strong scenarios. One hue; the styles carry the
 * meaning and the legend names them.
 * data: [{ key, tick, label, actual?, base?, low?, high?, note? }] — the
 * last actual point should also carry base/low/high so the lines join.
 */
export function ForecastChart({ data, format = String, title, sub, height = 240, integer = false, name = 'Value' }) {
  const [ref, width] = useWidth();
  const n = data.length;
  const num = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const all = data.flatMap(d => [num(d.actual), num(d.base), num(d.low), num(d.high)]).filter(v => v != null);
  const { lo, hi, ticks } = niceScale(0, Math.max(0, ...all), { integer, ticks: height < 170 ? 3 : 4 });
  const pad = { top: 22, right: 8, bottom: 22, left: gutter(ticks.map(v => format(v, true))) };
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const y = (v) => pad.top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const step = n > 1 ? plotW / (n - 1) : 0;
  const px = (i) => (n > 1 ? pad.left + step * i : pad.left + plotW / 2);
  const [hover, scrub] = useScrub(n, (x) => (n > 1 ? Math.round((x - pad.left) / step) : 0), ref);
  const path = (key) => {
    let d = '';
    data.forEach((p, i) => { const v = num(p[key]); if (v != null) d += `${d ? 'L' : 'M'}${px(i).toFixed(1)},${y(v).toFixed(1)}`; });
    return d;
  };
  const bandIdx = data.map((p, i) => i).filter(i => num(data[i].low) != null && num(data[i].high) != null);
  const band = bandIdx.length > 1
    ? `${bandIdx.map((i, k) => `${k ? 'L' : 'M'}${px(i).toFixed(1)},${y(num(data[i].high)).toFixed(1)}`).join('')}${[...bandIdx].reverse().map(i => `L${px(i).toFixed(1)},${y(num(data[i].low)).toFixed(1)}`).join('')}Z`
    : '';
  const lastBase = [...data.keys()].reverse().find(i => num(data[i].base) != null);
  const lastActual = [...data.keys()].reverse().find(i => num(data[i].actual) != null);
  const h = hover != null ? data[hover] : null;
  const tipRows = h ? [
    num(h.actual) != null && { value: format(num(h.actual)), name: 'actual', color: COLORS.blue, shape: 'line' },
    num(h.base) != null && num(h.actual) == null && { value: format(num(h.base)), name: 'expected', color: COLORS.blue, shape: 'line' },
  ].filter(Boolean) : [];
  const tipNote = h && num(h.low) != null && num(h.actual) == null ? `Range ${format(num(h.low))} – ${format(num(h.high))}${h.note ? ` · ${h.note}` : ''}` : h?.note;
  const hy = h ? y(num(h.actual) ?? num(h.base) ?? 0) : 0;

  return (
    <Frame
      title={title} sub={sub}
      legend={<>
        <LineKey text="Actual" />
        <LineKey dashed text="Expected" />
        <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-3.5 h-2.5 rounded-sm" style={{ background: COLORS.blue, opacity: 0.25 }} />Cautious – strong</span>
      </>}
      live={h ? `${h.label}: ${tipRows.map(r => `${r.value} ${r.name}`).join(', ')}` : ''}
      table={<ChartTable head={['', `${name} actual`, 'Expected', 'Cautious', 'Strong']} rows={data.map(d => [
        d.label, num(d.actual) != null ? format(num(d.actual)) : '', num(d.base) != null ? format(num(d.base)) : '',
        num(d.low) != null ? format(num(d.low)) : '', num(d.high) != null ? format(num(d.high)) : '',
      ])} />}
    >
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && n > 0 && (
          <svg width={width} height={height} {...svgProps(title, n)} {...scrub}>
            <YAxis ticks={ticks} y={y} x0={pad.left} x1={width - pad.right} format={(v) => format(v, true)} />
            {band && <path d={band} fill={COLORS.blue} opacity="0.16" />}
            <path d={path('base')} fill="none" stroke={COLORS.blue} strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" />
            <path d={path('actual')} fill="none" stroke={COLORS.blue} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            <XTicks data={data} x={px} show={tickFilter(data, plotW)} height={height} width={width} />
            {hover != null && <line x1={px(hover)} x2={px(hover)} y1={pad.top} y2={y(0)} stroke={ZERO} strokeWidth="1" />}
            {lastActual != null && <circle cx={px(lastActual)} cy={y(num(data[lastActual].actual))} r="4" fill={COLORS.blue} stroke={SURFACE} strokeWidth="2" />}
            {lastBase != null && lastBase !== lastActual && (
              <>
                <circle cx={px(lastBase)} cy={y(num(data[lastBase].base))} r="4" fill={SURFACE} stroke={COLORS.blue} strokeWidth="2" />
                {hover !== lastBase && (
                  <text x={px(lastBase) - 8} y={y(num(data[lastBase].base)) - 10} textAnchor="end" fontSize="11" fill={LABEL} fontFamily={FONT} {...HALO}>{format(num(data[lastBase].base))}</text>
                )}
              </>
            )}
            {hover != null && <circle cx={px(hover)} cy={hy} r="4" fill={num(h.actual) != null ? COLORS.blue : SURFACE} stroke={num(h.actual) != null ? SURFACE : COLORS.blue} strokeWidth="2" />}
          </svg>
        )}
        {h && tipRows.length > 0 && (
          <Tooltip x={px(hover)} y={Math.min(height - 30, Math.max(30, hy))} width={width} rows={tipRows} title={h.label} note={tipNote} />
        )}
      </div>
    </Frame>
  );
}

/** Small trend for a stat tile: de-emphasised line, latest point in the accent. */
export function Sparkline({ values, height = 28 }) {
  const [ref, width] = useWidth();
  const n = values.length;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const x = (i) => (n > 1 ? 2 + ((width - 6) * i) / (n - 1) : width / 2);
  const y = (v) => 3 + (height - 6) * (1 - (v - min) / ((max - min) || 1));
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <div ref={ref} className="w-full" style={{ height }} aria-hidden="true">
      {width > 0 && n > 1 && (
        <svg width={width} height={height} className="block">
          <path d={line} fill="none" stroke="#5b6b84" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(n - 1)} cy={y(values[n - 1])} r="3" fill={COLORS.blue} stroke={SURFACE} strokeWidth="1.5" />
        </svg>
      )}
    </div>
  );
}

/**
 * Named rows with a bar each, bars aligned; on a phone the bar drops under
 * the name. rows: [{ key, name, value, figure?, note? }] — figure replaces
 * format(value) as the text, note follows it in grey.
 */
export function MeterList({ rows, format = String, max = null, empty = 'No data.' }) {
  if (!rows.length) return <p className="text-[12px] text-slate-400">{empty}</p>;
  const top = max ?? Math.max(1, ...rows.map(r => Number(r.value) || 0));
  return (
    <ul className="space-y-2.5 sm:space-y-2">
      {rows.map(r => (
        <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(80px,34%)_7.5rem] items-center gap-x-3 gap-y-1 text-[12px]">
          <span className="truncate text-slate-200" title={r.name}>{r.name}</span>
          <span className="order-last col-span-2 sm:order-none sm:col-span-1 block h-1.5 rounded-full bg-[#15263d]" aria-hidden="true">
            <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(1, (Number(r.value) || 0) / top)) * 100}%`, background: COLORS.blue }} />
          </span>
          <span className="text-right tabular-nums text-slate-200 whitespace-nowrap">
            {r.figure ?? format(r.value)}{r.note && <span className="text-slate-400"> · {r.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
