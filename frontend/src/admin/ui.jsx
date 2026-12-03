// Small building blocks shared by the admin tabs. Status colours always come
// with an icon and a word, never colour alone.

const STATUS = {
  good:     { color: '#0aac23', icon: '✓', word: 'OK' },
  warning:  { color: '#fbb315', icon: '▲', word: 'Check' },
  critical: { color: '#dc3c3d', icon: '✕', word: 'Down' },
  info:     { color: '#7d8ba1', icon: 'i', word: 'Info' },
};

export function Panel({ children, className = '' }) {
  return <section className={`rounded-xl border border-white/10 bg-white/[0.03] p-4 ${className}`}>{children}</section>;
}

export function StatTile({ label, value, sub }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
      <div className="text-[11px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className="mt-1 text-[22px] font-semibold text-slate-100 tabular-nums">{value}</div>
      {sub ? <div className="text-[11px] text-slate-400 mt-0.5">{sub}</div> : null}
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
      <span className="leading-5">{children}</span>
    </div>
  );
}

/** Icon + word, e.g. ✓ OK / ▲ Rate limited / ✕ Down. */
export function StatusChip({ level = 'info', label }) {
  const s = STATUS[level] || STATUS.info;
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-slate-200 whitespace-nowrap">
      <span aria-hidden="true" className="font-bold" style={{ color: s.color }}>{s.icon}</span>
      {label || s.word}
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
      className={`px-2.5 py-1 rounded-md border text-[12px] disabled:opacity-50 disabled:cursor-not-allowed ${styles[kind] || styles.default}`}>
      {children}
    </button>
  );
}

/** One-choice segmented control: options [{ id, label, disabled?, title? }]. */
export function Segmented({ label, options, value, onChange }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-white/15 overflow-hidden">
      {options.map(o => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id}
          disabled={o.disabled} title={o.title} onClick={() => onChange(o.id)}
          className={`px-2.5 py-1 text-[12px] border-l border-white/10 first:border-l-0 disabled:opacity-40 disabled:cursor-not-allowed ${
            value === o.id ? 'bg-sky-500/25 text-sky-100' : 'bg-white/5 text-slate-300 hover:bg-white/10'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
