import type { MarketContext } from '@/lib/assumptions';
import { ExternalLink } from 'lucide-react';

type Source = NonNullable<NonNullable<MarketContext['filingResearch']>['annualSource']>;
function EvidenceGroup({ title, items, source }: { title: string; items: string[]; source: Source | null }) {
  return <section className="rounded-lg border border-[hsl(var(--card-border))] p-4">
    <h3 className="font-semibold">{title}</h3>
    {items.length ? <ul className="mt-3 space-y-3 text-sm leading-6">
      {items.map((item, i) => <li key={i} className="border-l-2 border-[hsl(var(--accent))] pl-3 text-[hsl(var(--muted-foreground))]">{item}</li>)}
    </ul> : <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">No matching passage was extracted from the available filing. This is missing evidence, not a clean risk result.</p>}
    {source && <a className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[hsl(var(--accent))]" href={source.url} target="_blank" rel="noreferrer">
      SEC {source.form} · filed {source.filed} · period ended {source.periodEnd} <ExternalLink size={12} />
    </a>}
  </section>;
}

export default function FilingResearchPanel({ research }: { research: NonNullable<MarketContext['filingResearch']> }) {
  const annual = research.annualSource;
  const latest = research.latestSource ?? annual;
  return <div className="px-5 py-5 sm:px-7" data-testid="filing-research">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div><div className="section-label">Primary-source research</div><h2 className="mt-2 text-xl font-semibold tracking-[-0.03em]">Business, outlook & risk evidence</h2></div>
      <span className="text-xs text-[hsl(var(--muted-foreground))]">SEC filing excerpts · not a rating or probability</span>
    </div>
    <div className="grid gap-3 lg:grid-cols-3">
      <EvidenceGroup title="Business & competition" items={[...research.business, ...research.competition]} source={annual} />
      <EvidenceGroup title="Management outlook · forward indicators" items={research.outlook} source={latest} />
      <EvidenceGroup title="Disclosed risks · items to monitor" items={research.risks} source={latest} />
    </div>
    <p className="mt-3 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
      These are keyword-selected excerpts from company-authored SEC filings, not independent verification. Outlook statements are management statements, not consensus forecasts or guarantees; this feed does not provide a complete upcoming-events calendar.
    </p>
  </div>;
}
