import type { ChangeEvent } from 'react';

export type ScenarioKey = 'bear' | 'base' | 'bull';
export type ValuationSignal = 'undervalued' | 'neutral' | 'overvalued';
export type ScenarioField = 'growth' | 'exitMultiple' | 'weight';

export interface ScenarioValues {
  growth: number;
  exitMultiple: number;
  weight: number;
  presentValue: number;
  spreadPct: number;
}

export interface ReverseGrowthComparison {
  requiredGrowth: number;
  baseGrowth: number;
  delta?: number;
}

export interface ReverseMultipleComparison {
  requiredMultiple: number;
  baseMultiple: number;
  delta?: number;
}

export interface ScenarioAnalysisPanelProps {
  scenarios: Record<ScenarioKey, ScenarioValues>;
  marginBand: number;
  weightedValue: number;
  currentPrice: number;
  valuationSignal: ValuationSignal;
  signalExplanation: string;
  reverseGrowthComparison: ReverseGrowthComparison;
  reverseMultipleComparison: ReverseMultipleComparison;
  sensitivityConfidenceCount: number;
  sensitivityCaseTotal?: number;
  onScenarioChange?: (
    scenario: ScenarioKey,
    field: ScenarioField,
    value: number,
  ) => void;
  onMarginBandChange?: (value: number) => void;
  className?: string;
}

type FieldInputProps = {
  label: string;
  value: number;
  suffix: string;
  testId: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  min?: number;
  max?: number;
  invalid?: boolean;
};

function FieldInput({
  label,
  value,
  suffix,
  testId,
  onChange,
  min,
  max,
  invalid = false,
}: FieldInputProps) {
  return (
    <label className="block min-w-0" data-testid={`${testId}-field`}>
      <span className="mb-1.5 block font-data text-[9px] uppercase tracking-[0.11em] text-[hsl(var(--muted-foreground))]">
        {label}
      </span>
      <span className="relative block">
        <input
          className={`field-input h-9 pr-8 text-[12px] ${invalid ? 'border-[hsl(var(--destructive))] bg-[hsl(var(--destructive)/.045)] focus:border-[hsl(var(--destructive))] focus:shadow-[0_0_0_3px_hsl(var(--destructive)/.12)]' : ''}`}
          type="number"
          inputMode="decimal"
          step="any"
          min={min}
          max={max}
          value={Number.isFinite(value) ? value : ''}
          onChange={onChange}
          aria-label={label}
          aria-invalid={invalid}
          data-testid={testId}
        />
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-data text-[10px] text-[hsl(var(--muted-foreground))]">
          {suffix}
        </span>
      </span>
    </label>
  );
}

function formatPercent(value: number, digits = 1) {
  return Number.isFinite(value)
    ? `${value.toLocaleString('en-US', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      })}%`
    : '—';
}

function formatSignedPercent(value: number, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${formatPercent(value, digits)}`;
}

function formatMoney(value: number) {
  return Number.isFinite(value)
    ? `$${value.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`
    : '—';
}

function formatMultiple(value: number) {
  return Number.isFinite(value) ? `${value.toLocaleString('en-US', { maximumFractionDigits: 1 })}×` : '—';
}

function readNumber(event: ChangeEvent<HTMLInputElement>) {
  const value = Number(event.target.value);
  return Number.isFinite(value) ? value : 0;
}

const scenarioMeta: Record<
  ScenarioKey,
  { label: string; description: string; color: string; tint: string; marker: string }
> = {
  bear: {
    label: 'Bear',
    description: 'Compression case',
    color: 'hsl(1 60% 50%)',
    tint: 'hsl(1 60% 50% / .075)',
    marker: 'B',
  },
  base: {
    label: 'Base',
    description: 'Working case',
    color: 'hsl(var(--accent))',
    tint: 'hsl(var(--accent) / .08)',
    marker: 'M',
  },
  bull: {
    label: 'Bull',
    description: 'Execution case',
    color: 'hsl(177 31% 43%)',
    tint: 'hsl(177 31% 43% / .09)',
    marker: 'U',
  },
};

const scenarioOrder: ScenarioKey[] = ['bear', 'base', 'bull'];

export function ScenarioAnalysisPanel({
  scenarios,
  marginBand,
  weightedValue,
  currentPrice,
  valuationSignal,
  signalExplanation,
  reverseGrowthComparison,
  reverseMultipleComparison,
  sensitivityConfidenceCount,
  sensitivityCaseTotal = 25,
  onScenarioChange,
  onMarginBandChange,
  className = '',
}: ScenarioAnalysisPanelProps) {
  const totalWeight = scenarioOrder.reduce(
    (total, scenario) => total + (Number.isFinite(scenarios[scenario]?.weight) ? scenarios[scenario].weight : 0),
    0,
  );
  const weightsWithinBounds = scenarioOrder.every((scenario) => {
    const weight = scenarios[scenario]?.weight;
    return Number.isFinite(weight) && weight >= 0 && weight <= 100;
  });
  const weightsValid = weightsWithinBounds && Math.abs(totalWeight - 100) < 0.05;
  const priceSpread =
    Number.isFinite(weightedValue) && Number.isFinite(currentPrice) && currentPrice !== 0
      ? ((weightedValue / currentPrice) - 1) * 100
      : Number.NaN;
  const bandLow = Number.isFinite(currentPrice) ? currentPrice * (1 - marginBand / 100) : Number.NaN;
  const bandHigh = Number.isFinite(currentPrice) ? currentPrice * (1 + marginBand / 100) : Number.NaN;
  const growthDifference = reverseGrowthComparison.baseGrowth - reverseGrowthComparison.requiredGrowth;
  const multipleDifference = reverseMultipleComparison.requiredMultiple - reverseMultipleComparison.baseMultiple;
  const confidenceRatio =
    sensitivityCaseTotal > 0
      ? Math.min(100, Math.max(0, (sensitivityConfidenceCount / sensitivityCaseTotal) * 100))
      : 0;

  const signalCopy: Record<ValuationSignal, { label: string; className: string }> = {
    undervalued: {
      label: 'Undervalued',
      className: 'border-[hsl(145_48%_38%/.28)] bg-[hsl(145_48%_90%/.65)] text-[hsl(148_55%_28%)]',
    },
    neutral: {
      label: 'Neutral',
      className: 'border-[hsl(38_82%_42%/.28)] bg-[hsl(45_96%_87%/.68)] text-[hsl(38_82%_29%)]',
    },
    overvalued: {
      label: 'Overvalued',
      className: 'border-[hsl(1_60%_50%/.28)] bg-[hsl(3_75%_93%/.72)] text-[hsl(0_62%_34%)]',
    },
  };

  const signal = signalCopy[valuationSignal];
  const updateScenario = (scenario: ScenarioKey, field: ScenarioField) => (event: ChangeEvent<HTMLInputElement>) => {
    onScenarioChange?.(scenario, field, readNumber(event));
  };

  return (
    <section
      className={`metric-card overflow-hidden ${className}`}
      aria-labelledby="scenario-analysis-title"
      data-testid="panel-scenario-analysis"
    >
      <header className="surface-grid border-b border-[hsl(var(--card-border))] px-5 py-5 sm:px-7">
        <div className="flex flex-col justify-between gap-5 md:flex-row md:items-start">
          <div>
            <div className="section-label">05 / Market-multiple scenarios</div>
            <h2
              id="scenario-analysis-title"
              className="mt-2 text-xl font-semibold tracking-[-0.03em]"
            >
              Market-multiple scenarios
            </h2>
            <p className="mt-3 max-w-xl text-xs leading-5 text-[hsl(var(--muted-foreground))]">
              Bear, base and bull cases that vary revenue growth and the exit EV / revenue multiple, weighted by probability.
              Multiples centre on the exit EV / revenue in section 01 (the peer median when available): 0.75× it in the bear case, 1.375× in the bull. This is relative valuation: it assumes a market multiple persists. The weights here also drive the fundamental
              scenarios in section 07.
            </p>
          </div>
          <div
            className={`flex max-w-[320px] items-start gap-2.5 rounded-lg border px-3.5 py-3 ${signal.className}`}
            data-testid="status-valuation-signal"
          >
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-current" />
            <div>
              <div className="font-data text-[10px] font-semibold uppercase tracking-[0.12em]">
                {signal.label}
              </div>
              <div className="mt-1 text-[11px] leading-4 opacity-80">
                {signalExplanation}
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="grid gap-5 p-5 sm:p-7">
        <div className="grid gap-3 md:grid-cols-3" data-testid="scenario-inputs">
          {scenarioOrder.map((scenario) => {
            const values = scenarios[scenario];
            const meta = scenarioMeta[scenario];

            return (
              <article
                key={scenario}
                className="relative overflow-hidden rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--background)/.46)] p-4"
                data-testid={`card-scenario-${scenario}`}
              >
                <div className="absolute inset-y-0 left-0 w-1" style={{ backgroundColor: meta.color }} />
                <div className="flex items-start justify-between gap-3 pl-1">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-7 w-7 items-center justify-center rounded-full font-data text-[10px] font-semibold"
                      style={{ backgroundColor: meta.tint, color: meta.color }}
                    >
                      {meta.marker}
                    </span>
                    <div>
                      <h3 className="text-sm font-semibold">{meta.label}</h3>
                      <p className="mt-0.5 font-data text-[9px] uppercase tracking-[0.08em] text-[hsl(var(--muted-foreground))]">
                        {meta.description}
                      </p>
                    </div>
                  </div>
                  <span className="font-data text-[10px] text-[hsl(var(--muted-foreground))]">
                    {formatPercent(values?.weight ?? 0, 0)}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 pl-1">
                  <FieldInput
                    label="Growth"
                    value={values?.growth ?? 0}
                    suffix="%"
                    testId={`input-${scenario}-growth`}
                    onChange={updateScenario(scenario, 'growth')}
                    min={-99.9}
                  />
                  <FieldInput
                    label="Exit multiple"
                    value={values?.exitMultiple ?? 0}
                    suffix="×"
                    testId={`input-${scenario}-multiple`}
                    onChange={updateScenario(scenario, 'exitMultiple')}
                    min={0}
                  />
                  <FieldInput
                    label="Weight"
                    value={values?.weight ?? 0}
                    suffix="%"
                    testId={`input-${scenario}-weight`}
                    onChange={updateScenario(scenario, 'weight')}
                    min={0}
                    max={100}
                    invalid={!weightsWithinBounds || !weightsValid}
                  />
                </div>
                <div className="mt-4 flex items-end justify-between gap-3 border-t border-[hsl(var(--card-border))] pt-3 pl-1">
                  <div>
                    <div className="font-data text-[9px] uppercase tracking-[0.1em] text-[hsl(var(--muted-foreground))]">
                      PV / share
                    </div>
                    <div className="mt-1 font-data text-sm font-semibold" data-testid={`value-${scenario}-present-value`}>
                      {formatMoney(values?.presentValue ?? Number.NaN)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-data text-[9px] uppercase tracking-[0.1em] text-[hsl(var(--muted-foreground))]">
                      vs current
                    </div>
                    <div
                      className={`mt-1 font-data text-xs font-semibold ${
                        (values?.spreadPct ?? 0) >= 0
                          ? 'text-[hsl(148_55%_28%)]'
                          : 'text-[hsl(var(--destructive))]'
                      }`}
                      data-testid={`value-${scenario}-spread`}
                    >
                      {formatSignedPercent(values?.spreadPct ?? Number.NaN)}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        <div
          className={`flex flex-col gap-3 rounded-lg border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between ${
            weightsValid
              ? 'border-[hsl(var(--card-border))] bg-[hsl(var(--secondary)/.32)]'
              : 'border-[hsl(var(--destructive)/.34)] bg-[hsl(var(--destructive)/.07)]'
          }`}
          data-testid="validation-scenario-weights"
          role={weightsValid ? undefined : 'alert'}
        >
          <div className="flex items-start gap-2.5">
            <span
              className={`mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full font-data text-[9px] ${
                weightsValid
                  ? 'bg-[hsl(145_48%_38%)] text-[hsl(var(--card))]'
                  : 'bg-[hsl(var(--destructive))] text-[hsl(var(--destructive-foreground))]'
              }`}
            >
              {weightsValid ? '✓' : '!'}
            </span>
            <div>
              <div className="font-data text-[10px] font-semibold uppercase tracking-[0.1em]">
                {weightsValid ? 'Scenario weights balanced' : 'Scenario weights need attention'}
              </div>
              <p className="mt-1 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]">
                {weightsValid
                  ? 'The three cases currently sum to 100%.'
                  : !weightsWithinBounds
                    ? 'Each weight must stay between 0% and 100%, and the three cases must sum to 100%.'
                    : `Weights sum to ${formatPercent(totalWeight, 1)}. Adjust them to equal 100% before using the weighted value.`}
              </p>
            </div>
          </div>
          <span
            className={`font-data text-xs font-semibold ${weightsValid ? 'text-[hsl(var(--foreground))]' : 'text-[hsl(var(--destructive))]'}`}
            data-testid="text-scenario-weight-total"
          >
            {formatPercent(totalWeight, 1)} / 100%
          </span>
        </div>

        <div className="grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
          <div className="rounded-lg border border-[hsl(var(--accent)/.28)] bg-[hsl(var(--accent)/.055)] p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="section-label">Weighted output</div>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-data text-3xl font-semibold tracking-[-0.06em]" data-testid="value-weighted-value">
                    {formatMoney(weightedValue)}
                  </span>
                  <span className="font-data text-[10px] text-[hsl(var(--muted-foreground))]">per share</span>
                </div>
              </div>
              <div className="text-right">
                <div className="section-label">Margin of safety</div>
                <div
                  className={`mt-2 font-data text-sm font-semibold ${
                    priceSpread >= 0 ? 'text-[hsl(148_55%_28%)]' : 'text-[hsl(var(--destructive))]'
                  }`}
                  data-testid="value-weighted-vs-price"
                >
                  {Number.isFinite(priceSpread) ? `${priceSpread >= 0 ? '+' : ''}${formatPercent(priceSpread)}` : '—'}
                </div>
              </div>
            </div>
            <div className="mt-5">
              <div className="relative h-2 rounded-full bg-[hsl(var(--card-border))]">
                <div
                  className="absolute left-0 top-0 h-full rounded-full bg-[hsl(var(--accent))] transition-[width]"
                  style={{
                    width: `${Number.isFinite(priceSpread) ? Math.min(100, Math.max(6, 50 + priceSpread / 2)) : 50}%`,
                  }}
                />
                <span
                  className="absolute top-1/2 h-4 w-px -translate-y-1/2 bg-[hsl(var(--foreground))]"
                  style={{ left: '50%' }}
                  title="Current price"
                />
              </div>
              <div className="mt-2 flex justify-between font-data text-[9px] uppercase tracking-[0.08em] text-[hsl(var(--muted-foreground))]">
                <span>below market</span>
                <span>current price · {formatMoney(currentPrice)}</span>
                <span>above market</span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] p-4 sm:p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="section-label">Neutral price band</div>
                <p className="mt-2 max-w-[220px] text-xs leading-5 text-[hsl(var(--muted-foreground))]">
                  Show a symmetric range around the current price.
                </p>
              </div>
              <FieldInput
                label="Band"
                value={marginBand}
                suffix="%"
                testId="input-margin-band"
                onChange={(event) => onMarginBandChange?.(readNumber(event))}
                min={0}
                max={100}
              />
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[hsl(var(--card-border))] pt-3">
              <div>
                <div className="font-data text-[9px] uppercase tracking-[0.1em] text-[hsl(var(--muted-foreground))]">Lower price boundary</div>
                <div className="mt-1 font-data text-sm font-semibold" data-testid="value-margin-low">{formatMoney(bandLow)}</div>
              </div>
              <div className="text-right">
                <div className="font-data text-[9px] uppercase tracking-[0.1em] text-[hsl(var(--muted-foreground))]">Upper price boundary</div>
                <div className="mt-1 font-data text-sm font-semibold" data-testid="value-margin-high">{formatMoney(bandHigh)}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-3 border-t border-[hsl(var(--card-border))] pt-5 sm:grid-cols-2">
          <div className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--background)/.38)] p-4" data-testid="comparison-reverse-growth">
            <div className="flex items-center justify-between gap-3">
              <span className="section-label">Reverse growth</span>
              <span className="font-data text-[10px] text-[hsl(var(--muted-foreground))]">price-implied</span>
            </div>
            <div className="mt-3 flex items-end justify-between gap-3">
              <div>
                <div className="font-data text-2xl font-semibold tracking-[-0.05em]" data-testid="value-required-growth">
                  {formatPercent(reverseGrowthComparison.requiredGrowth)}
                </div>
                <div className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                  vs {formatPercent(reverseGrowthComparison.baseGrowth)} starting growth in your forecast
                </div>
              </div>
              <span
                className={`font-data text-xs font-semibold ${
                  growthDifference > 0
                    ? 'text-[hsl(148_55%_28%)]'
                    : growthDifference < 0
                      ? 'text-[hsl(var(--destructive))]'
                      : 'text-[hsl(var(--muted-foreground))]'
                }`}
                data-testid="value-growth-comparison-delta"
              >
                {growthDifference >= 0 ? '+' : ''}
                {formatPercent(growthDifference)} pp
              </span>
            </div>
            <p className="mt-3 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]" data-testid="text-growth-comparison-explanation">
              {growthDifference > 0
                ? 'Expected/base growth exceeds price-implied growth.'
                : growthDifference < 0
                  ? 'Expected/base growth is below price-implied growth.'
                  : 'Expected/base growth matches price-implied growth.'}
            </p>
          </div>

          <div className="rounded-lg border border-[hsl(var(--card-border))] bg-[hsl(var(--background)/.38)] p-4" data-testid="comparison-reverse-multiple">
            <div className="flex items-center justify-between gap-3">
              <span className="section-label">Reverse multiple</span>
              <span className="font-data text-[10px] text-[hsl(var(--muted-foreground))]">price-implied</span>
            </div>
            <div className="mt-3 flex items-end justify-between gap-3">
              <div>
                <div className="font-data text-2xl font-semibold tracking-[-0.05em]" data-testid="value-required-multiple">
                  {formatMultiple(reverseMultipleComparison.requiredMultiple)}
                </div>
                <div className="mt-1 text-[11px] text-[hsl(var(--muted-foreground))]">
                  vs {formatMultiple(reverseMultipleComparison.baseMultiple)} current
                </div>
              </div>
              <span
                className={`font-data text-xs font-semibold ${
                  multipleDifference > 0
                    ? 'text-[hsl(var(--destructive))]'
                    : multipleDifference < 0
                      ? 'text-[hsl(148_55%_28%)]'
                      : 'text-[hsl(var(--muted-foreground))]'
                }`}
                data-testid="value-multiple-comparison-delta"
              >
                {multipleDifference >= 0 ? '+' : ''}
                {formatMultiple(multipleDifference)}
              </span>
            </div>
            <p className="mt-3 text-[11px] leading-4 text-[hsl(var(--muted-foreground))]" data-testid="text-multiple-comparison-explanation">
              {multipleDifference > 0
                ? "A multiple expansion is required versus today's EV / Revenue."
                : multipleDifference < 0
                  ? "A multiple contraction is implied versus today's EV / Revenue."
                  : "No multiple change is required versus today's EV / Revenue."}
            </p>
          </div>
        </div>
      </div>

      <footer className="flex flex-col gap-3 border-t border-[hsl(var(--card-border))] bg-[hsl(var(--secondary)/.28)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
        <div>
          <div className="section-label">Sensitivity confidence</div>
          <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
            {sensitivityConfidenceCount} of {sensitivityCaseTotal} sensitivity cases produce PV above the current price
          </p>
        </div>
        <div className="flex items-center gap-3 sm:min-w-[220px] sm:justify-end">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[hsl(var(--card-border))] sm:max-w-[130px]">
            <div
              className="h-full rounded-full bg-[hsl(var(--accent))] transition-[width]"
              style={{ width: `${confidenceRatio}%` }}
            />
          </div>
          <span className="font-data text-xs font-semibold" data-testid="value-sensitivity-confidence">
            {formatPercent(confidenceRatio, 0)}
          </span>
        </div>
      </footer>
    </section>
  );
}

export default ScenarioAnalysisPanel;