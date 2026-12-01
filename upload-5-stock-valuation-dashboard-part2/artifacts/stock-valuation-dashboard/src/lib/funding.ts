// Version 5.21: funding facts from the filings, beside the forecast's funding scenario.

/**
 * How long today's cash and investments last at last year's actual cash burn: operating cash flow less capital
 * spending, as reported (stock pay is not cash, so it is not in the burn). This is a fact from the filings; the
 * forecast's funding need is a scenario that counts stock pay as a cost and pays for growth at the assumed
 * sales-to-capital. Returns null when either figure is missing; years is null when last year's cash flow was positive.
 * Pure.
 */
export function reportedRunway(freeCashFlowB: number | null | undefined, cashB: number | null | undefined): { burnB: number; years: number | null } | null {
  if (freeCashFlowB == null || !Number.isFinite(freeCashFlowB) || cashB == null || !Number.isFinite(cashB)) return null;
  if (freeCashFlowB >= 0) return { burnB: 0, years: null };
  return { burnB: -freeCashFlowB, years: Math.max(0, cashB) / -freeCashFlowB };
}
