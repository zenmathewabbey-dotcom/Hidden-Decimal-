// Scores past valuations against what happened next, and turns systematic
// errors into calibration suggestions for future assumptions.

export type SavedValuation = {
  id: number;
  createdAt: Date | string;
  symbol: string;
  price: number;
  benchmarkPrice: number | null;
  valueBase: number | null;
  verdict: string;
  startingGrowthPct: number | null;
  operatingMarginPct: number | null;
  revenueB: number | null;
  revenuePeriodEnd: string | null;
};

export type CurrentFacts = {
  price: number | null;
  benchmarkPrice: number | null;
  revenueB: number | null; // trailing twelve months
  revenuePeriodEnd: string | null;
  latestMarginPct: number | null;
  latestMarginPeriodEnd: string | null;
};

export type ScoredValuation = {
  id: number;
  symbol: string;
  daysElapsed: number;
  stance: "undervalued" | "neutral" | "overvalued" | "unknown";
  priceReturnPct: number | null;
  benchmarkReturnPct: number | null;
  excessReturnPct: number | null;
  gapClosedPct: number | null;
  realizedGrowthPct: number | null;
  growthErrorPts: number | null;
  marginErrorPts: number | null;
  callCorrect: boolean | null;
  matured: boolean;
};

const DAY = 86400000;
const pct = (now: number | null, then: number | null) => (now && then && then > 0 ? (now / then - 1) * 100 : null);
const r1 = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);

export function stanceOf(verdict: string): ScoredValuation["stance"] {
  const v = verdict.toLowerCase();
  if (v.includes("undervalued")) return "undervalued";
  if (v.includes("reasonably priced")) return "neutral";
  if (v.includes("fully priced") || v.includes("above the bull")) return "overvalued";
  return "unknown";
}

export const MATURITY_DAYS = 180;

export function scoreValuation(s: SavedValuation, now: CurrentFacts, today = new Date()): ScoredValuation {
  const created = new Date(s.createdAt);
  const daysElapsed = Math.max(0, Math.round((today.getTime() - created.getTime()) / DAY));
  const priceReturnPct = pct(now.price, s.price);
  const benchmarkReturnPct = pct(now.benchmarkPrice, s.benchmarkPrice);
  const excessReturnPct = priceReturnPct !== null && benchmarkReturnPct !== null ? priceReturnPct - benchmarkReturnPct : null;
  const gapClosedPct = now.price && s.valueBase && s.valueBase !== s.price ? ((now.price - s.price) / (s.valueBase - s.price)) * 100 : null;

  // Realized revenue growth between the revenue period used at save time and the latest one.
  let realizedGrowthPct: number | null = null;
  if (s.revenueB && now.revenueB && s.revenuePeriodEnd && now.revenuePeriodEnd) {
    const span = (Date.parse(now.revenuePeriodEnd) - Date.parse(s.revenuePeriodEnd)) / DAY;
    if (span >= MATURITY_DAYS) realizedGrowthPct = (Math.pow(now.revenueB / s.revenueB, 365 / span) - 1) * 100;
  }
  const growthErrorPts = realizedGrowthPct !== null && s.startingGrowthPct !== null ? s.startingGrowthPct - realizedGrowthPct : null;
  const marginIsNewer = now.latestMarginPeriodEnd !== null && now.latestMarginPeriodEnd > created.toISOString().slice(0, 10);
  const marginErrorPts = marginIsNewer && now.latestMarginPct !== null && s.operatingMarginPct !== null ? s.operatingMarginPct - now.latestMarginPct : null;

  const stance = stanceOf(s.verdict);
  let callCorrect: boolean | null = null;
  if (excessReturnPct !== null && daysElapsed >= 90) {
    if (stance === "undervalued") callCorrect = excessReturnPct > 0;
    else if (stance === "overvalued") callCorrect = excessReturnPct < 0;
    else if (stance === "neutral") callCorrect = Math.abs(excessReturnPct) < 10;
  }

  return {
    id: s.id, symbol: s.symbol, daysElapsed, stance,
    priceReturnPct: r1(priceReturnPct), benchmarkReturnPct: r1(benchmarkReturnPct), excessReturnPct: r1(excessReturnPct),
    gapClosedPct: r1(gapClosedPct), realizedGrowthPct: r1(realizedGrowthPct), growthErrorPts: r1(growthErrorPts),
    marginErrorPts: r1(marginErrorPts), callCorrect, matured: daysElapsed >= MATURITY_DAYS && growthErrorPts !== null,
  };
}

export type Calibration = {
  entries: number;
  matured: number;
  meanGrowthErrorPts: number | null;
  meanMarginErrorPts: number | null;
  hitRatePct: number | null;
  scoredCalls: number;
  meanExcessReturnPct: number | null;
  growthAdjustPts: number | null;
  marginAdjustPts: number | null;
  suggestions: string[];
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const half = (v: number) => Math.round(v * 2) / 2;
export const MIN_SAMPLE = 3;

export function calibrate(scored: ScoredValuation[]): Calibration {
  const matured = scored.filter((s) => s.matured);
  const growthErrs = matured.map((s) => s.growthErrorPts!).filter(Number.isFinite);
  const marginErrs = scored.map((s) => s.marginErrorPts).filter((v): v is number => v !== null);
  const calls = scored.filter((s) => s.callCorrect !== null);
  const excess = scored.map((s) => s.excessReturnPct).filter((v): v is number => v !== null && Number.isFinite(v));
  const mg = mean(growthErrs);
  const mm = mean(marginErrs);
  const suggestions: string[] = [];
  let growthAdjustPts: number | null = null;
  let marginAdjustPts: number | null = null;

  if (growthErrs.length < MIN_SAMPLE) {
    suggestions.push(`Growth calibration needs at least ${MIN_SAMPLE} valuations that are ${MATURITY_DAYS}+ days old with newer reported revenue (${growthErrs.length} so far).`);
  } else if (mg !== null && Math.abs(mg) >= 1) {
    growthAdjustPts = -half(mg);
    suggestions.push(`Across ${growthErrs.length} matured valuations, your starting growth ran ${Math.abs(mg).toFixed(1)} pts ${mg > 0 ? 'above' : 'below'} what companies delivered. Consider ${mg > 0 ? 'lowering' : 'raising'} starting growth by about ${Math.abs(half(mg))} pts.`);
  } else {
    suggestions.push(`Your growth assumptions have been well calibrated (average error ${mg?.toFixed(1)} pts across ${growthErrs.length} valuations).`);
  }
  if (marginErrs.length >= MIN_SAMPLE && mm !== null && Math.abs(mm) >= 1.5) {
    marginAdjustPts = -half(mm);
    suggestions.push(`Assumed operating margins ran ${Math.abs(mm).toFixed(1)} pts ${mm > 0 ? 'above' : 'below'} later reported margins. Consider adjusting margin assumptions by about ${Math.abs(half(mm))} pts.`);
  }
  if (calls.length >= MIN_SAMPLE) {
    const hits = calls.filter((c) => c.callCorrect).length;
    suggestions.push(`${hits} of ${calls.length} verdicts (90+ days old) were right against the market benchmark.`);
  }

  return {
    entries: scored.length,
    matured: matured.length,
    meanGrowthErrorPts: r1(mg),
    meanMarginErrorPts: r1(mm),
    hitRatePct: calls.length ? r1((calls.filter((c) => c.callCorrect).length / calls.length) * 100) : null,
    scoredCalls: calls.length,
    meanExcessReturnPct: r1(mean(excess)),
    growthAdjustPts,
    marginAdjustPts,
    suggestions,
  };
}
