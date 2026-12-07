/**
 * ForcesCard – the body of the entity popup for a country of the "Military
 * strength" layer: spending, troops, equipment with silhouettes, warheads.
 * Bars compare each figure with the largest among the countries on the map;
 * every block names its source and year.
 */
import { SILHOUETTES } from '../utils/forceSilhouettes.js';
import { formatUsd, formatCount, formatCompact } from '../utils/militaryStrength.js';

const VIOLET = '#a78bfa';

/** One silhouette, `height` px tall, width from its box. */
export function Silhouette({ kind, height = 24, className = '' }) {
  const s = SILHOUETTES[kind];
  if (!s) return null;
  const [, , w, h] = s.box.split(' ').map(Number);
  return (
    <svg viewBox={s.box} width={(height * w) / h} height={height} fill="currentColor" className={className} aria-hidden="true" focusable="false">
      {s.paths.map((d, i) => <path key={i} d={d} />)}
      {s.holes && <path fillRule="evenodd" d={s.holes} />}
    </svg>
  );
}

/** Thin bar: this figure against the largest on the map. */
function Bar({ value, max, title }) {
  const pct = max > 0 && value > 0 ? Math.max(2, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="h-[4px] rounded-full bg-white/[0.07] overflow-hidden" title={title}>
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: VIOLET }} />
    </div>
  );
}

const Heading = ({ children, source }) => (
  <div className="flex items-baseline justify-between gap-2 mb-1.5">
    <h3 className="font-sans text-[11px] font-semibold uppercase tracking-[0.08em] text-violet-300">{children}</h3>
    {source && <span className="font-sans text-[10px] text-slate-500">{source}</span>}
  </div>
);

// Equipment tiles; `always` ones show even at zero (dimmed), the rest only when the country has some
const TILES = [
  { key: 'combatAircraft', icon: 'fighter', label: 'Combat aircraft', always: true },
  { key: 'attackHelicopters', icon: 'helicopter', label: 'Attack helicopters', always: true },
  { key: 'tanks', icon: 'tank', label: 'Main battle tanks', always: true },
  { key: 'carriers', icon: 'carrier', label: 'Aircraft carriers', always: true },
  { key: 'cruisers', icon: 'destroyer', label: 'Cruisers' },
  { key: 'destroyers', icon: 'destroyer', label: 'Destroyers', always: true },
  { key: 'frigates', icon: 'frigate', label: 'Frigates', always: true },
  { key: 'corvettes', icon: 'corvette', label: 'Corvettes' },
  { key: 'submarines', icon: 'submarine', label: 'Submarines', always: true },
  { key: 'amphibious', icon: 'amphibious', label: 'Amphibious ships' },
];

export default function ForcesCard({ entity: c }) {
  const e = c.equipment || {};
  const stats = c.stats || {};
  const of = c.countryCount;
  const st = (m) => stats[m] || {};
  const src = Object.fromEntries((c.sources || []).map(s => [s.id, s]));
  const p = c.personnel;
  const n = c.nuclear;

  const tiles = c.equipment ? TILES.map(t => {
    const value = t.key === 'submarines' ? (e.subsNuclear || 0) + (e.subsOther || 0) : e[t.key];
    const note = t.key === 'submarines' && e.subsNuclear ? `${formatCount(e.subsNuclear)} nuclear`
      : e.notes?.[t.key] ? e.notes[t.key].toLowerCase() : null;
    return { ...t, value, note };
  }).filter(t => t.always || t.value > 0) : [];

  const people = p ? [
    { key: 'active', label: 'Active', value: p.active, opacity: 1 },
    { key: 'reserve', label: 'Reserve', value: p.reserve, opacity: 0.55 },
    { key: 'paramilitary', label: 'Paramilitary', value: p.paramilitary, opacity: 0.28 },
  ] : [];
  const peopleTotal = people.reduce((s, x) => s + (x.value || 0), 0);

  return (
    <div className="space-y-3 px-1 pt-2 pb-1">
      {/* Spending: the headline figure */}
      <section className="rounded-lg border border-violet-400/25 bg-violet-500/[0.07] px-3 py-2.5">
        <Heading source={c.spending ? `SIPRI ${c.spending.year}` : null}>Military spending</Heading>
        {c.spending ? (
          <>
            <div className="flex items-end justify-between gap-2">
              <div className="min-w-0">
                <span className="font-mono text-[28px] font-bold leading-none text-white">{formatUsd(c.spending.usd)}</span>
                <div className="font-sans text-[12px] text-slate-400 mt-1">a year{c.spending.pctGdp != null ? ` · ${c.spending.pctGdp}% of GDP` : ''}</div>
              </div>
              {c.rank && (
                <div className="text-right shrink-0">
                  <div className="font-mono text-[20px] font-bold leading-none text-violet-200">#{c.rank}</div>
                  <div className="font-sans text-[10px] text-slate-400">in the world</div>
                </div>
              )}
            </div>
            <div className="mt-2">
              <Bar value={c.spending.usd} max={st('spending').max} title={`Against the largest: ${st('spending').leaderName || ''}`} />
              {st('spending').leaderName && st('spending').leaderName !== c.name && (
                <div className="mt-1 font-sans text-[10px] text-slate-500">
                  {Math.round((c.spending.usd / st('spending').max) * 100)}% of {st('spending').leaderName}
                </div>
              )}
            </div>
          </>
        ) : (
          <p className="font-sans text-[12px] text-slate-400">Not reported in the SIPRI figures published by the World Bank.</p>
        )}
      </section>

      {/* Personnel */}
      {p && (
        <section>
          <Heading source={p.year ? `IISS ${p.year}` : 'IISS'}>Personnel</Heading>
          <div className="flex items-center gap-3">
            <Silhouette kind="soldier" height={40} className="text-slate-200 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-[22px] font-bold leading-none text-white">{formatCompact(p.active)}</span>
                {st('active').rank && <span className="font-mono text-[12px] text-violet-200">#{st('active').rank}<span className="text-slate-500"> of {of}</span></span>}
              </div>
              <div className="font-sans text-[11px] text-slate-400">active troops</div>
            </div>
          </div>
          {peopleTotal > 0 && (
            <>
              <div className="mt-2 flex h-[8px] gap-[2px] rounded-full overflow-hidden" role="img"
                aria-label={people.map(x => `${x.label} ${formatCount(x.value)}`).join(', ')}>
                {people.filter(x => x.value > 0).map(x => (
                  <div key={x.key} style={{ flexGrow: x.value, background: VIOLET, opacity: x.opacity }} />
                ))}
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-1">
                {people.map(x => (
                  <div key={x.key} className="min-w-0">
                    <div className="flex items-center gap-1 font-sans text-[10px] text-slate-400">
                      <span className="w-2 h-2 rounded-sm shrink-0" style={{ background: VIOLET, opacity: x.opacity }} />{x.label}
                    </div>
                    <div className="font-mono text-[12px] font-bold text-slate-100">{formatCompact(x.value)}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {/* Equipment, with silhouettes */}
      {tiles.length > 0 && (
        <section>
          <Heading source="approx. · IISS 2020, Flight Global 2023">Equipment</Heading>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {tiles.map(t => (
              <div key={t.key} className={`rounded-md border border-white/[0.07] bg-white/[0.025] px-2 pt-2 pb-2 ${t.value ? '' : 'opacity-40'}`}>
                <div className="h-[26px] flex items-end">
                  <Silhouette kind={t.icon} height={26} className={t.value ? 'text-slate-200' : 'text-slate-500'} />
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-1">
                  <span className="font-mono text-[18px] font-bold leading-none text-white">{formatCompact(t.value ?? 0)}</span>
                  {st(t.key).rank && <span className="font-mono text-[10px] text-violet-200">#{st(t.key).rank}</span>}
                </div>
                <div className="font-sans text-[11px] leading-tight text-slate-400 mt-0.5 mb-1.5">
                  {t.label}{t.note && <span className="text-slate-500"> · {t.note}</span>}
                </div>
                <Bar value={t.value} max={st(t.key).max} title={st(t.key).leaderName ? `Largest: ${st(t.key).leaderName} (${formatCount(st(t.key).max)})` : undefined} />
              </div>
            ))}
          </div>
          {c.note && <p className="mt-1.5 font-sans text-[11px] leading-snug text-amber-200/85">{c.note}</p>}
        </section>
      )}

      {/* Nuclear */}
      {n && (
        <section className="flex items-center gap-3 rounded-lg border border-amber-400/30 bg-amber-500/[0.08] px-3 py-2.5">
          <Silhouette kind="nuclear" height={38} className="text-amber-300 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-[22px] font-bold leading-none text-amber-100">{formatCount(n.total)}</span>
              {st('warheads').rank && <span className="font-mono text-[12px] text-amber-200">#{st('warheads').rank}<span className="text-amber-100/50"> of 9</span></span>}
            </div>
            <div className="font-sans text-[11px] text-amber-100/75">
              nuclear warheads · {formatCount(n.deployed)} deployed{n.year ? ` · SIPRI ${n.year}` : ''}
            </div>
          </div>
        </section>
      )}

      <p className="font-sans text-[10px] leading-snug text-slate-500">
        Approximate public estimates. Bars compare with the largest of the {of} countries on the map; # is the place among them
        (spending: in the world).{' '}
        {[c.spending && 'spending', p && 'personnel', c.equipment && 'equipment', n && 'nuclear'].filter(id => id && src[id]).map((id, i) => (
          <span key={id}>{i ? ' · ' : ''}<a href={src[id].url} target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-200">{src[id].name}</a></span>
        ))}
        {src.equipment ? ` (${src.equipment.licence}).` : ''}
      </p>
    </div>
  );
}
