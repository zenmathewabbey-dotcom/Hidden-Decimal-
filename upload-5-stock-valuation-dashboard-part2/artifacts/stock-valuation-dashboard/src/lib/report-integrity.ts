type ReportDecision = {
  base: number; conservative: number; bull: number; buyBelow: number;
  methods: { value: number; weight: number }[];
};

/** Presentation invariants, independent of whether the economic assumptions are
 * correct. A failed invariant must prevent exporting an internally conflicting report. */
export function reportIntegrity(s: ReportDecision, cardValue: number | null, call: { action: string; buyBelow: number; sellAbove: number }): string[] {
  if (cardValue == null || call.action === 'No call') return [];
  const equal = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.005;
  const active = s.methods.filter(m => m.weight > 0);
  const issues: string[] = [];
  if (!equal(active.reduce((v, m) => v + m.weight, 0), 1) || !equal(active.reduce((v, m) => v + m.value * m.weight, 0), s.base)) issues.push('Method weights do not reconcile to the decision value.');
  if (!equal(cardValue, s.base)) issues.push('Top-card and summary decision values differ.');
  if (!equal(call.buyBelow, s.buyBelow) || !equal(call.sellAbove, s.bull)) issues.push('Decision thresholds differ from the displayed range.');
  if (!(Number.isFinite(s.conservative) && s.conservative <= s.base && s.base <= s.bull)) issues.push('The scenario range is incomplete or does not contain the decision value.');
  return issues;
}
