// Small building blocks shared by the admin tabs. Status colours always come
// with an icon and a word, never colour alone.
import { useEffect, useState } from 'react';
import { Sparkline } from './charts.jsx';

const STATUS = {
  good:     { color: '#0aac23', icon: '✓', word: 'OK' },
  warning:  { color: '#fbb315', icon: '▲', word: 'Check' },
  critical: { color: '#dc3c3d', icon: '✕', word: 'Down' },
  info:     { color: '#7d8ba1', icon: 'i', word: 'Info' },
};

/** True on a phone-width screen (below Tailwind's sm breakpoint). */
export function useNarrow(query = '(max-width: 639px)') {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return narrow;
}

/** flush: no padding (for a table that runs to the edges). */
export function Panel({ children, className = '', flush = false }) {
  return <section className={`min-w-0 rounded-xl border border-white/10 bg-white/[0.03] ${flush ? 'overflow-hidden' : 'p-3 sm:p-4'} ${className}`}>{children}</section>;
}

export function PanelTitle({ children, aside = null, className = '' }) {
  return (
    <div className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-2 ${className}`}>
      <h3 className="text-[13px] font-semibold text-slate-200">{children}</h3>
      {aside && <span className="text-[12px] text-slate-400">{aside}</span>}
    </div>
  );
}

/**
 * label · value · optional delta (signed, vs a named period; the arrow is
 * green when the change is good, red when bad) · optional sparkline · sub.
 * delta: { diff, text, vs, good: 'up' | 'down' }.
 */
export function StatTile({ label, value, sub, delta = null, trend = null }) {
  let d = null;
  if (delta && Number.isFinite(delta.diff)) {
    const dir = delta.diff > 0 ? 'up' : delta.diff < 0 ? 'down' : 'flat';
    const color = dir === 'flat' ? '#7d8ba1' : dir === (delta.good || 'up') ? STATUS.good.color : STATUS.critical.color;
    d = (
      <div className="flex flex-wrap items-baseline gap-x-1 text-[11px] text-slate-300 mt-0.5 min-w-0">
        <span aria-hidden="true" style={{ color }}>{dir === 'up' ? '▲' : dir === 'down' ? '▼' : '–'}</span>
        <span className="tabular-nums whitespace-nowrap">{dir === 'flat' ? 'no change' : delta.text}</span>
        <span className="text-slate-400">{delta.vs}</span>
      </div>
    );
  }
  return (
    <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.03] px-3 sm:px-4 py-3 flex flex-col">
      <div className="text-[12px] text-slate-400 leading-tight">{label}</div>
      <div className="mt-1 text-[20px] sm:text-[22px] font-semibold text-slate-100 tabular-nums leading-tight break-words">{value}</div>
      {d}
      {trend && trend.length > 1 && <div className="mt-1.5"><Sparkline values={trend} /></div>}
      {sub ? <div className="text-[11px] text-slate-400 mt-1 leading-snug">{sub}</div> : null}
    </div>
  );
}

export function Notice({ level = 'info', children }) {
  const s = STATUS[level] || STATUS.info;
  return (
    <div role={level === 'critical' ? 'alert' : 'status'}
      className="flex items-start gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[12px] text-slate-200"
      style={{ borderLeft: `3px solid ${s.color}` }}>
      <span aria-hidden="true" className="font-bold leading-5" style={{ color: s.color }}>{s.icon}</span>
      <span className="leading-5 min-w-0">{children}</span>
    </div>
  );
}

/** Icon + word, e.g. ✓ OK / ▲ Rate limited / ✕ Down. */
export function StatusChip({ level = 'info', label }) {
  const s = STATUS[level] || STATUS.info;
  return (
    <span className="inline-flex items-start gap-1.5 text-[12px] text-slate-200">
      <span aria-hidden="true" className="font-bold" style={{ color: s.color }}>{s.icon}</span>
      <span>{label || s.word}</span>
    </span>
  );
}

export function Button({ children, onClick, disabled, kind = 'default', type = 'button', title }) {
  const styles = {
    default: 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10',
    primary: 'border-sky-400/40 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30',
    danger:  'border-red-400/30 bg-red-500/10 text-red-200 hover:bg-red-500/20',
  };
  return (
    <button type={type} onClick={onClick} disabled={disabled} title={title}
      className={`px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-md border text-[12px] whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${styles[kind] || styles.default}`}>
      {children}
    </button>
  );
}

/** One-choice segmented control: options [{ id, label, disabled?, title? }]. Scrolls sideways when it does not fit. */
export function Segmented({ label, options, value, onChange }) {
  return (
    <div className="max-w-full overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
      <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-white/15 overflow-hidden">
        {options.map(o => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id}
            disabled={o.disabled} title={o.title} onClick={() => onChange(o.id)}
            className={`px-3 py-1.5 sm:px-2.5 sm:py-1 text-[12px] whitespace-nowrap border-l border-white/10 first:border-l-0 disabled:opacity-40 disabled:cursor-not-allowed ${
              value === o.id ? 'bg-sky-500/25 text-sky-100' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}>
            {o.short ? <><span className="sm:hidden">{o.short}</span><span className="hidden sm:inline">{o.label}</span></> : o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A table on a wide screen, one compact card per row on a phone: the first
 * column is the card's title, `aside` columns sit to its right, the others
 * follow as "label value" pairs that wrap, and `wide` ones get a line each.
 * columns: [{ key, label, align?: 'right', render?(row), td?: extra classes,
 *             aside?, wide?, mobile?: false to leave out on a phone }]
 */
export function DataTable({ columns, rows, rowKey = (r, i) => i, empty = 'None.', footer = null, caption = null }) {
  const narrow = useNarrow();
  const cell = (c, r) => (c.render ? c.render(r) : (r[c.key] ?? '—'));
  if (narrow) {
    const [head, ...rest] = columns.filter(c => c.mobile !== false);
    const asides = rest.filter(c => c.aside);
    const pairs = rest.filter(c => !c.aside && !c.wide);
    const wides = rest.filter(c => c.wide);
    return (
      <div>
        {caption && <h3 className="text-[13px] font-semibold text-slate-200 px-3 pt-3 pb-1">{caption}</h3>}
        {rows.length === 0 ? <p className="px-3 py-5 text-center text-[12px] text-slate-400">{empty}</p> : (
          <ul className="divide-y divide-white/5">
            {rows.map((r, i) => (
              <li key={rowKey(r, i)} className="px-3 py-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 text-[13px] text-slate-100 break-words">{cell(head, r)}</div>
                  {asides.map(c => <div key={c.key} className="shrink-0 text-right text-[13px] text-slate-100 tabular-nums">{cell(c, r)}</div>)}
                </div>
                {pairs.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-x-3.5 gap-y-1 text-[12px]">
                    {pairs.map(c => (
                      <div key={c.key} className="flex flex-wrap items-baseline gap-x-1 min-w-0">
                        <span className="text-slate-400">{c.label}</span>
                        <span className="text-slate-200 tabular-nums break-words">{cell(c, r)}</span>
                      </div>
                    ))}
                  </div>
                )}
                {wides.map(c => <div key={c.key} className="mt-1.5 text-[12px] text-slate-200">{cell(c, r)}</div>)}
              </li>
            ))}
          </ul>
        )}
        {footer && <div className="border-t border-white/10 px-3 py-2 text-[12px] text-slate-300">{footer}</div>}
      </div>
    );
  }
  const pad = (i) => (i === 0 ? 'pl-4 pr-3' : i === columns.length - 1 ? 'pl-3 pr-4' : 'px-3');
  return (
    <div>
      {caption && <h3 className="text-[13px] font-semibold text-slate-200 px-4 pt-3 pb-2">{caption}</h3>}
      <div className="overflow-x-auto">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-slate-400 border-b border-white/10">
              {columns.map((c, i) => (
                <th key={c.key} scope="col" className={`font-normal py-2 ${pad(i)} ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, j) => (
              <tr key={rowKey(r, j)} className="border-t border-white/5 align-top text-slate-200">
                {columns.map((c, i) => (
                  <td key={c.key} className={`py-2 ${pad(i)} ${c.align === 'right' ? 'text-right tabular-nums' : ''} ${c.td || ''}`}>{cell(c, r)}</td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={columns.length} className="px-4 py-6 text-center text-slate-400">{empty}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {footer && <div className="border-t border-white/10 px-4 py-2 text-[12px] text-slate-300">{footer}</div>}
    </div>
  );
}

export const inputClass = 'w-full rounded-md border border-white/15 bg-black/30 px-3 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60 disabled:opacity-50';

/** A labelled form control; hint under it in grey. */
export function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="block text-[11px] text-slate-400 mb-1">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-slate-500 mt-1 leading-snug">{hint}</span> : null}
    </label>
  );
}

/** Modal box over the page; Escape or the backdrop closes it. */
export function Dialog({ title, onClose, children, wide = false }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={`w-full ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'} max-h-[92vh] overflow-y-auto rounded-t-xl sm:rounded-xl border border-white/10 bg-[#0a0e1a] shadow-2xl`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/10 bg-[#0a0e1a] px-4 py-3">
          <h2 className="text-[14px] font-semibold text-slate-100">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-100 text-xl leading-none px-1">×</button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

/** Small toggle chips (filters): options [{ id, label, count? }]. */
export function Chips({ label, options, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)} aria-pressed={value === o.id}
          className={`px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-full border text-[12px] ${value === o.id ? 'border-sky-400/60 bg-sky-500/20 text-sky-100' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
          {o.label}{o.count != null ? <span className="ml-1 text-slate-400 tabular-nums">{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** The tab's own loading / refresh row: note on the left, buttons on the right. */
export function Toolbar({ children, note, onRefresh, loading }) {
  return (
    <div className="flex flex-wrap items-center gap-2 sm:gap-3">
      {children}
      <div className="ml-auto flex items-center gap-3">
        {note ? <span className="text-[12px] text-slate-400 hidden sm:inline">{note}</span> : null}
        {onRefresh && <Button onClick={onRefresh} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</Button>}
      </div>
    </div>
  );
}
