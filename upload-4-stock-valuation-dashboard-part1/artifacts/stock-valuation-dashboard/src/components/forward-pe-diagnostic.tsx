import { calculateForwardPe, type ModelEpsProjection } from '@/lib/forward-pe';

type Props = {
  symbol: string;
  price: number;
  projection: ModelEpsProjection;
  filingEnd: string | null;
  dataGrade: string;
};

export default function ForwardPeDiagnostic({ symbol, price, projection, filingEnd, dataGrade }: Props) {
  const eps = projection.kind === 'available' ? projection.eps : null;
  const pe = calculateForwardPe(price, eps);

  return (
    <div data-testid="panel-forward-pe">
      <div className="grid gap-5 px-5 py-5 sm:grid-cols-[minmax(0,1fr)_minmax(220px,.7fr)] sm:px-7">
        <div>
          <div className="section-label">Hidden Decimal year-one EPS projection</div>
          <p className="mt-1 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
            Automatically recalculated from the latest annual SEC results and the DCF’s first forecast year. It is a model estimate, not analyst consensus or a four-quarter TTM EPS figure.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-md border border-[hsl(var(--card-border))] p-3">
              <div className="field-label">Projected EPS · filing-based share count</div>
              <div className="mt-1 font-data text-lg font-semibold tabular-nums" data-testid="forward-eps-value">
                {eps == null ? 'Unavailable' : `$${eps.toFixed(2)}`}
              </div>
            </div>
            <div className="rounded-md border border-[hsl(var(--card-border))] p-3">
              <div className="field-label">Estimate basis</div>
              <div className="mt-1 text-sm">GAAP-style · year 1</div>
              <div className="mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">
                Base filing period: {filingEnd ?? 'unavailable'}
              </div>
            </div>
          </div>
          <div className="mt-3 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
            Calculation: latest annual net income attributable to common ÷ latest annual revenue, scaled by forecast year-one revenue; then adjusted for the DCF’s operating-margin change after its tax assumption. The denominator uses the filing-based share count, including any explicit mandatory-conversion dilution disclosed by the model; other potential dilution may not be included. This annual earnings/margin baseline is mixed with the DCF’s TTM revenue input.
          </div>
          <div className="mt-2 text-[10px] leading-4 text-[hsl(var(--muted-foreground))]">
            Recent net interest and other below-operating items are carried forward as a share of revenue; one-time investment gains may therefore distort the estimate. Data grade: {dataGrade}. No analyst revision trend or disagreement is available for this model-generated estimate.
          </div>
        </div>

        <div className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--secondary)/.25)] p-4">
          <div className="section-label">P/E on model-projected year-one earnings</div>
          <div className="mt-2 font-data text-3xl font-semibold tabular-nums" data-testid="forward-pe-value">
            {pe.kind === 'available' ? `${pe.value.toFixed(1)}×` : pe.kind === 'not-meaningful' ? 'Not meaningful' : '—'}
          </div>
          <p className="mt-2 text-xs leading-5 text-[hsl(var(--muted-foreground))]">
            {projection.kind === 'unavailable'
              ? projection.reason
              : pe.kind === 'available'
                ? `$${price.toFixed(2)} current share price ÷ $${projection.eps.toFixed(2)} model-projected EPS.`
                : pe.kind === 'not-meaningful'
                  ? 'Projected EPS is zero or negative, so a P/E multiple would be misleading.'
                  : 'A valid current share price is needed to calculate the multiple.'}
          </p>
          <div className="mt-3 border-t border-[hsl(var(--card-border))] pt-3 text-xs leading-5">
            <div>Company: {symbol}</div>
            <div>Estimate source: Hidden Decimal model</div>
          </div>
        </div>
      </div>
      <div className="border-t border-[hsl(var(--card-border))] px-5 py-3 text-xs leading-5 text-[hsl(var(--muted-foreground))] sm:px-7">
        Informational only: this multiple does not change intrinsic value, ranking, or the Buy/Hold/No Call decision. It may differ materially from analyst estimates because it is based on the model assumptions above.
      </div>
    </div>
  );
}
