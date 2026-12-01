// Small tag after a news source name: tells a ministry statement or a think-tank
// piece from a news report (set per feed in backend/services/newsService.js).
const KINDS = {
  official:   { label: 'Official',      title: 'Government, armed forces or UN statement' },
  specialist: { label: 'Defence press', title: 'Specialist defence / military outlet' },
  analysis:   { label: 'Analysis',      title: 'Think tank, research or OSINT outlet' },
};

export default function SourceKind({ kind }) {
  const k = KINDS[kind];
  if (!k) return null;
  return (
    <span title={k.title} className="inline-flex items-center px-1.5 rounded border border-white/15 bg-white/5 text-[11px] leading-[16px] text-slate-300 font-sans">
      {k.label}
    </span>
  );
}
