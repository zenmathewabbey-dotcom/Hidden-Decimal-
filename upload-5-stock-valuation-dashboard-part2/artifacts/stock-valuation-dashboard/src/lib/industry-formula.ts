// One valuation formula per industry, and one rule for calling a stock undervalued.
//
// The engines behind each formula already exist (cash-flow model, excess-return model on equity, property cash-flow
// model, pipeline model). This file names them per industry, says in plain terms what each computes, and turns the
// result into a single call.

import type { Archetype } from '@/lib/archetypes';
import type { SpecialKind } from '@/lib/special-models';
import { isExtremeGap } from '@/lib/valuation-diagnostics';

export type Industry = 'mature' | 'cyclical' | 'growth' | 'bank' | 'insurance' | 'reit' | 'utility' | 'biotech' | 'resource';

export const FORMULAS: Record<Industry, { name: string; drives: string; formula: string; simpleRule: string }> = {
  mature: { name: 'Mature company', drives: 'Cash the business generates', formula: 'Free cash flow growing for the forecast years, then at a steady long-run rate, discounted back to today at the required return.', simpleRule: 'low P/E' },
  cyclical: { name: 'Cyclical company', drives: 'Average earnings through a full cycle', formula: 'The same cash-flow formula, but on the median margin of the full record instead of this year\'s, so a boom or a bust year does not set the value.', simpleRule: 'low P/E' },
  growth: { name: 'Growth company', drives: 'Revenue and the margin it can reach', formula: 'Revenue grows over a longer forecast while the operating margin moves to a sustainable level; growth must be paid for with reinvestment; discounted at the required return.', simpleRule: 'low P/E' },
  bank: { name: 'Bank', drives: 'Return on equity', formula: 'Book value plus the value of returns above the cost of equity: in steady state, book value × (return on equity − growth) ÷ (required return − growth).', simpleRule: 'low P/E' },
  insurance: { name: 'Insurer', drives: 'Return on equity through the cycle', formula: 'The bank formula, using the median return on equity of the record so a catastrophe year or a benign year does not set it.', simpleRule: 'low P/E' },
  reit: { name: 'REIT', drives: 'Property cash flow', formula: 'Adjusted funds from operations per share × (1 + growth) ÷ (required return − growth), with growth fading to the long-run rate.', simpleRule: 'low P/E' },
  utility: { name: 'Utility', drives: 'Return on common equity', formula: 'Book value plus the discounted value of returns on common equity above the cost of equity. Historical ROE is only a proxy; this implementation does not ingest regulator-specific rate base and allowed ROE.', simpleRule: 'low P/E' },
  biotech: { name: 'Pre-revenue biotech', drives: 'Cash and drug pipeline', formula: 'Cash + probability of approval × value of peak sales − cash burned before launch. Needs your product inputs.', simpleRule: 'low P/E' },
  resource: { name: 'Natural resources', drives: 'Through-cycle cash flows from proved reserves', formula: 'Discount normalized distributable cash flows over proved reserve life, with production decline, reclamation and commodity-price scenarios; add net cash. No perpetual-growth terminal value.', simpleRule: 'low P/E' },
};

export const INDUSTRY_ORDER: Industry[] = ['mature', 'cyclical', 'growth', 'bank', 'insurance', 'reit', 'utility', 'biotech', 'resource'];

/** Which formula a company gets. Pure. */
export function industryOf(a: Archetype | string | null | undefined, o: { specialKind?: SpecialKind | null; cyclical?: boolean; growth?: boolean } = {}): Industry | null {
  if (a === 'bank') return 'bank';
  if (a === 'insurance') return 'insurance';
  if (a === 'reit') return 'reit';
  if (a === 'utility') return 'utility';
  if (o.specialKind === 'pipeline') return 'biotech';
  if (a === 'commodity' || o.specialKind === 'resource') return 'resource';
  if (a === 'oilfieldServices') return o.cyclical ? 'cyclical' : 'mature';
  if (a === 'unclassified' || a == null || a === '') return null;
  // A volatile margin history can justify normalizing the margin input, but it does not
  // turn a software or other growth business into a cyclical industry. Keep the business
  // model label tied to the archetype; use the margin proposal to describe normalization.
  if (a === 'software' || a === 'preprofit' || o.growth) return 'growth';
  if (o.cyclical) return 'cyclical';
  return 'mature';
}

/** Price at or below this share of value is undervalued; at or above the second, overvalued. */
export const BUY_AT = 0.7;
export const SELL_AT = 1.3;
export type SimpleCall = 'Undervalued' | 'Fairly valued' | 'Overvalued' | 'No value';

/** The single call: price against the formula's value. Pure. */
export function simpleCall(value: number | null | undefined, price: number | null | undefined): SimpleCall {
  if (value == null || price == null || !Number.isFinite(value) || !Number.isFinite(price) || !(value > 0) || !(price > 0)) return 'No value';
  // Same data gate as the main call: a value over 3× or under a third of the price is treated as bad data.
  if (isExtremeGap(value, price)) return 'No value';
  const r = price / value;
  return r <= BUY_AT ? 'Undervalued' : r >= SELL_AT ? 'Overvalued' : 'Fairly valued';
}
