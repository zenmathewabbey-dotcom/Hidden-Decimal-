// Business archetypes: how a company makes money decides which valuation method fits.
// Every company is recognized as one of ten types (with secondary tags); types this
// model cannot value properly are flagged instead of being valued with the wrong method.

import type { CompanyClass } from '@/lib/valuation-engine';

export type Archetype = 'mature' | 'software' | 'infrastructure' | 'hardware' | 'media' | 'consumer' | 'industrial' | 'oilfieldServices' | 'telecom' | 'utility' | 'preprofit' | 'commodity' | 'bank' | 'insurance' | 'reit' | 'biotech' | 'unclassified';
export type Support = 'full' | 'partial' | 'none';

export type ArchetypeGuide = {
  label: string;
  support: Support;
  method: string;
  cautions: string[];
  drivers: string[];
};

export const GUIDES: Record<Archetype, ArchetypeGuide> = {
  mature: {
    label: 'Mature operating business', support: 'full',
    method: 'Cash-flow DCF anchored on margins and reinvestment, with multiples as a cross-check.',
    cautions: [],
    drivers: ['Revenue growth', 'Operating margin', 'Reinvestment and return on capital', 'Capital returns to shareholders'],
  },
  software: {
    label: 'Software / platform', support: 'full',
    method: 'Cash-flow DCF; value depends on how long high growth lasts and the margin at scale.',
    cautions: ['Stock compensation is a real cost; check it is not being added back.', 'Research spending builds long-lived assets, so reported margins can understate earning power.', 'Revenue multiples swing with growth expectations; lean on the cash-flow view.'],
    drivers: ['Customers or users', 'Revenue per user or take rate', 'Retention and expansion', 'Gross margin', 'Sales and marketing efficiency'],
  },
  // Version 5.21: software-coded companies that own heavy infrastructure (CoreWeave is filed under 7372, Prepackaged
  // Software, but rents out GPUs in data centres it builds). Partial support: the model has the asset-heavy inputs
  // (economic life, maintenance capital), but not contract-by-contract revenue or project financing.
  infrastructure: {
    label: 'Cloud / data-centre infrastructure', support: 'partial',
    method: 'Cash-flow DCF with capital spending tied to capacity: revenue needs equipment first, the equipment wears out over its economic life, and much of it is paid for with debt.',
    cautions: ['Equipment such as GPUs can become obsolete faster than the accounts assume; set its economic life in the asset-heavy inputs.', 'Signed contracts (backlog) show how much future revenue is committed; compare the forecast with them.', 'Debt secured on specific projects or customer contracts changes what the shareholders really bear; check the non-recourse amount.', 'A few large customers can account for most of the revenue.'],
    drivers: ['Contracted backlog', 'Capacity online', 'Revenue per dollar of equipment', 'Equipment life and replacement', 'Financing cost and leverage', 'Customer concentration'],
  },
  consumer: {
    label: 'Consumer / retail', support: 'full',
    method: 'Cash-flow DCF built on store or unit growth, pricing and margins.',
     cautions: ['Operating lease rent remains in operating expenses and operating lease liabilities are not added to debt; finance leases remain debt. Compare lease treatment consistently across peers.', 'Inventory and working capital can absorb a lot of cash as the business grows.'],
    drivers: ['Stores or units', 'Same-store sales', 'Pricing and mix', 'Gross margin', 'Inventory turns'],
  },
  industrial: {
    label: 'Industrial / manufacturing', support: 'full',
    method: 'Cash-flow DCF on mid-cycle margins, with capital spending tied to capacity.',
    cautions: ['Results are cyclical; value on mid-cycle margins, not the latest year.', 'Capacity needs real capital spending; check sales-to-capital against history.'],
    drivers: ['Units or volume', 'Average selling price', 'Capacity utilization', 'Order backlog', 'Capital intensity'],
  },
  oilfieldServices: {
    label: 'Oilfield services / contract drilling', support: 'partial',
    method: 'Operating-company cash-flow DCF based on rig utilization, contract dayrates, contract backlog, and recurring rig maintenance and upgrades.',
    cautions: ['SIC 1380–1389 covers oilfield services and drilling contractors, not reserve owners; do not use the finite-life reserve model.', 'Rig utilization, dayrates, contract duration, maintenance spending, and debt refinancing drive value. The generic DCF does not forecast rig-level contracts.'],
    drivers: ['Rig utilization', 'Contract dayrates and duration', 'Contract backlog', 'Rig maintenance and upgrades', 'Debt and refinancing'],
  },
  hardware: {
    label: 'Technology hardware', support: 'full',
    method: 'Cash-flow DCF on units, prices and product cycles, valued on mid-cycle margins where results swing.',
    cautions: ['Product and inventory cycles make single-year margins unreliable; check the full record.', 'Research spending and design leadership drive pricing power; a lapse shows up quickly in gross margin.'],
    drivers: ['Units shipped', 'Average selling price and mix', 'Gross margin', 'R&D intensity', 'Installed base and attached services', 'Inventory and product cycle'],
  },
  media: {
    label: 'Media / publishing', support: 'full',
    method: 'Cash-flow DCF on audience, subscription and advertising revenue, with content costs as the main lever.',
    cautions: ['Structural decline in legacy formats can make history a poor guide to growth.', 'Content and rights costs can rise faster than revenue.'],
    drivers: ['Audience or subscribers', 'Revenue per user', 'Advertising demand', 'Content and rights costs', 'Churn'],
  },
  telecom: {
    label: 'Telecom / connectivity', support: 'full',
    method: 'Cash-flow DCF focused on subscribers, ARPU, churn and network capital intensity.',
    cautions: ['Network spending is recurring and material; do not treat maintenance capex as optional.', 'Debt and spectrum commitments can materially affect equity value.'],
    drivers: ['Subscribers', 'ARPU', 'Churn', 'Network capex', 'Spectrum and leverage'],
  },
  utility: {
    label: 'Regulated utility', support: 'partial',
    method: 'Excess-return model on common equity, using historical return on equity as a proxy; a rate-base model requires regulator-approved rate base, allowed ROE and capital structure, which this data feed does not provide.',
    cautions: ['This is not a full regulatory rate-base model. Review rate cases, allowed returns, lag and unrecovered capital spending.', 'Utilities are structurally debt-heavy, so capital structure and refinancing assumptions matter.'],
    drivers: ['Rate-base growth', 'Allowed return on equity', 'Customer/load growth', 'Capital spending', 'Debt and regulatory recovery'],
  },
  preprofit: {
    label: 'Pre-profit / high-growth', support: 'full',
    method: 'Transition DCF: margin path to profitability, cash runway, funding and dilution.',
    cautions: ['Value rests on margins that have not happened yet; test the price-implied margin and breakeven.', 'Funding needs can dilute shareholders before profits arrive.'],
    drivers: ['Revenue growth and scale', 'Gross margin per unit', 'Operating leverage', 'Cash burn and runway', 'Capital raised and dilution'],
  },
  commodity: {
    label: 'Commodity / resources', support: 'partial',
    method: 'Finite-life reserve cash-flow model: discount a documented, through-cycle distributable cash-flow stream over proved reserve life, with decline and commodity-price sensitivity; no perpetual terminal value.',
    cautions: ['The value is unavailable until reserve life and normalized cash flow are entered from current company disclosures and a documented price deck.', 'Reserve estimates, price decks, operating costs, sustaining capital and reclamation assumptions drive the result.', 'SEC standardized measure and PV-10 are comparison points, not fair value.'],
    drivers: ['Production volume', 'Reserves and reserve life', 'Commodity price deck', 'Cost per unit', 'Decline rates and sustaining capital'],
  },
  bank: {
    label: 'Bank / lender', support: 'full',
    method: 'Excess-return model on equity: book value plus the value of returns on equity above the cost of equity, with a dividend-model cross-check.',
    cautions: ['Deposits and borrowing are raw material for a bank, not financing, so enterprise value, WACC and free cash flow to the firm are not used.', 'Credit losses arrive in waves; judge the long-run return on equity across a full cycle.'],
    drivers: ['Loan and deposit growth', 'Net interest margin', 'Credit losses', 'Efficiency ratio', 'Return on equity vs cost of equity', 'Capital ratios'],
  },
  insurance: {
    label: 'Insurance', support: 'full',
    method: 'Excess-return model on equity: book value plus the value of returns on equity above the cost of equity, with a dividend-model cross-check.',
    cautions: ['Float and reserves are liabilities that fund investments; enterprise value and WACC are not used.', 'Reserve changes and catastrophe years move earnings; judge the long-run return on equity across several years.'],
    drivers: ['Premium growth', 'Combined ratio', 'Reserve adequacy', 'Investment yield', 'Return on equity vs cost of equity'],
  },
  reit: {
    label: 'Real estate investment trust', support: 'full',
    method: 'Property cash-flow model: AFFO (funds from operations less recurring capital spending) per share, grown and discounted at the cost of equity, with a dividend-model cross-check.',
    cautions: ['Depreciation makes earnings understate cash generation; FFO and AFFO are the right measures.', 'Buying property looks like heavy capital spending but buys the income itself.', 'A net-asset-value check (property income ÷ market cap rates) needs property-level data from the annual report.'],
    drivers: ['Net operating income', 'Occupancy', 'Rent growth', 'Cap rates', 'AFFO and payout ratio'],
  },
  unclassified: {
    label: 'Classification unavailable', support: 'none',
    method: 'The business model could not be determined from an industry code or reliable financials, so no valuation method is selected.',
    cautions: ['Look up the ticker again, or choose the business type yourself once financial data is available.'],
    drivers: [],
  },
  biotech: {
    label: 'Biotech / pharma', support: 'partial',
    method: 'Risk-weighted product cash-flow model using editable peak sales, probability, launch timing, margin and exclusivity assumptions.',
    cautions: ['Pipeline value is an estimate; phase-level asset and patient data must be checked against the company’s filings.', 'Approval and launch outcomes are binary, and patent expiry ends each product’s cash flows.', 'Pre-revenue estimates are highly sensitive to peak sales, probability and funding needs.'],
    drivers: ['Pipeline by phase', 'Probability of approval', 'Addressable patients', 'Price and market share', 'Patent expiry'],
  },
};

export type ArchetypeTag = { archetype: Archetype; confidence: 'High' | 'Medium' | 'Low'; reason: string };

export type ArchetypeInput = {
  sic: string | null;
  sicDescription: string | null;
  companyName?: string | null;
  financialClass: CompanyClass;
  operatingMarginPct: number;
  rdIntensityPct?: number | null;
  sectorFlag?: string | null;
  marginVolatilityPts?: number | null;
  financialsAvailable: boolean;
  /** Version 5.21: capital spending and equipment in service, % and multiple of revenue (filings). */
  capexPctRevenue?: number | null;
  fixedAssetsToRevenue?: number | null;
};

/** Version 5.21: owns far more equipment than a software business: capital spending at least 75% of revenue, or
 *  equipment in service at least twice revenue. Platforms whose equipment spending is well below revenue stay software. */
export function assetHeavy(x: { capexPctRevenue?: number | null; fixedAssetsToRevenue?: number | null }): boolean {
  return (x.capexPctRevenue != null && x.capexPctRevenue >= 75) || (x.fixedAssetsToRevenue != null && x.fixedAssetsToRevenue >= 2);
}

const inRange = (n: number, lo: number, hi: number) => n >= lo && n <= hi;

function fromSic(sic: number): Archetype | null {
  // SIC 6199 ("Finance Services") is broad and is also assigned to non-financial
  // businesses; do not treat every code in the 6000s as a deposit-taking lender.
  if (inRange(sic, 6020, 6099) || sic === 6211 || [6111, 6141, 6153, 6159, 6162, 6163, 6172].includes(sic)) return 'bank';
  // Insurance carriers are balance-sheet businesses; brokers/agents (SIC 6411) are fee businesses
  // and can be valued with an operating-company DCF.
  if (inRange(sic, 6300, 6399)) return 'insurance';
  if (sic === 6798) return 'reit';
  if (inRange(sic, 2833, 2836) || sic === 8731) return 'biotech';
  // Oilfield service companies (including contract drillers) earn service revenue; they do not own the
  // reserves they drill. Keep them out of the finite-reserve model.
  if (inRange(sic, 1380, 1389)) return 'oilfieldServices';
  // Resource extraction firms have finite reserves. Refiners (2900s) and metal manufacturers (3310s)
  // are cyclical processors, not reserve owners, so do not send them to the reserve model.
  if (inRange(sic, 1000, 1499)) return 'commodity';
  // Version 5.21: 7373 is computer systems design and integration (hardware, software and services together; IonQ is
  // filed here), not packaged software, so it gets no industry rules of its own.
  if (sic === 7373) return null;
  if (inRange(sic, 7370, 7379)) return 'software';
  if (inRange(sic, 3570, 3579) || inRange(sic, 3660, 3679) || inRange(sic, 3820, 3829)) return 'hardware';
  if (inRange(sic, 2710, 2799) || inRange(sic, 4830, 4841) || inRange(sic, 7810, 7841) || inRange(sic, 7310, 7319)) return 'media';
  if (inRange(sic, 4800, 4899)) return 'telecom';
  // SIC 4950s cover refuse, hazardous-waste and sanitary services, not regulated utilities.
  if (inRange(sic, 4950, 4959)) return 'industrial';
  if (inRange(sic, 4900, 4949)) return 'utility';
  if (sic === 4700 || sic === 4724) return 'consumer';
  if (inRange(sic, 5200, 5999) || inRange(sic, 7000, 7099) || inRange(sic, 5800, 5899) || inRange(sic, 2000, 2099) || inRange(sic, 2300, 2399)) return 'consumer';
  // Branded consumer goods made in factories: beverages and tobacco, household and personal-care products,
  // home furnishings, footwear, household appliances and housewares, jewelry, toys and sporting goods, leisure.
  if (inRange(sic, 2100, 2199) || inRange(sic, 2510, 2519) || inRange(sic, 2840, 2844) || sic === 3021 || inRange(sic, 3140, 3149) || inRange(sic, 3630, 3639)
    || inRange(sic, 3910, 3915) || inRange(sic, 3940, 3949) || inRange(sic, 3960, 3961) || sic === 3991 || inRange(sic, 7900, 7999)) return 'consumer';
  if (inRange(sic, 2000, 3999) || inRange(sic, 4000, 4799)) return 'industrial';
  return null;
}

export function classifyArchetype(x: ArchetypeInput) {
  const tags: ArchetypeTag[] = [];
  const sicNum = x.sic ? Number(x.sic) : Number.NaN;
  // Kodiak sells contracted gas-compression services; its SIC 4922 filing code
  // should not route it to a regulated utility equity model.
  const kodiakCompression = sicNum === 4922 && /Kodiak Gas Services/i.test(x.companyName ?? '');
  const bySic = kodiakCompression ? 'industrial' : Number.isFinite(sicNum) ? fromSic(sicNum) : null;
  const industryText = x.sicDescription ? `SEC industry: ${x.sicDescription} (${x.sic}).` : x.sic ? `SEC industry code ${x.sic}.` : '';
  // Version 5.21: the filing code says software, the balance sheet says infrastructure owner.
  const industry: Archetype | null = bySic === 'software' && assetHeavy(x) ? 'infrastructure' : bySic;
  // A known code with no rules of its own (7373) is still a known industry: do not guess biotech or industrial from it.
  const coded = industry != null || sicNum === 7373;

  if (industry === 'infrastructure') tags.push({ archetype: industry, confidence: 'Medium', reason: `${industryText} Filed as software, but ${x.capexPctRevenue != null && x.capexPctRevenue >= 75 ? `capital spending is ${Math.round(x.capexPctRevenue)}% of revenue` : `equipment in service is ${(x.fixedAssetsToRevenue ?? 0).toFixed(1)}× revenue`}, so it is valued as an infrastructure owner.` });
  else if (industry === 'oilfieldServices') tags.push({ archetype: industry, confidence: 'High', reason: `${industryText} This code describes oilfield services and contract drilling, not ownership of the produced reserves.` });
  else if (industry) tags.push({ archetype: industry, confidence: 'High', reason: kodiakCompression ? 'Kodiak provides contracted gas-compression equipment and services; it is not a regulated natural-gas transmission utility.' : industryText });
  if (x.sectorFlag === 'bank' && industry !== 'bank' && industry !== 'insurance') tags.push({ archetype: 'bank', confidence: 'Medium', reason: 'A financial business; value on equity rather than enterprise cash flow.' });
  if (x.sectorFlag === 'reit' && industry !== 'reit') tags.push({ archetype: 'reit', confidence: 'Medium', reason: 'Investment property is most of the balance sheet.' });
  // Financial tags only when real financial data is loaded: never infer a business from leftover inputs.
  if (!x.financialsAvailable) {
    if (!tags.length) return { primary: { archetype: 'unclassified' as Archetype, confidence: 'Low' as const, reason: 'No industry code and no financial data.' }, tags: [], commercialPharma: false, stageKnown: false };
    return { primary: tags[0], tags, commercialPharma: false, stageKnown: false };
  }
  if (x.financialClass === 'preprofit') tags.push({ archetype: 'preprofit', confidence: x.sic ? 'High' : 'Medium', reason: 'Not yet profitable or burning cash.' });
  if (!coded && x.rdIntensityPct != null && x.rdIntensityPct > 30 && x.operatingMarginPct < 0) tags.push({ archetype: 'biotech', confidence: 'Low', reason: 'Very high research spending with losses, typical of drug development.' });
  // Version 5.20: not for loss-makers, whose margins swing as they scale, not with a cycle.
  if (!coded && x.financialClass !== 'preprofit' && x.marginVolatilityPts != null && x.marginVolatilityPts > 8) tags.push({ archetype: 'industrial', confidence: 'Low', reason: 'Highly cyclical margins.' });
  if (!tags.length) tags.push({ archetype: 'mature', confidence: x.sic ? 'Medium' : 'Low', reason: x.sic ? `${industryText} No special industry rules apply.` : 'No industry code yet; judged on financials only.' });

  // Business models this framework cannot value take precedence, then the profit stage, then the industry.
  const order: Archetype[] = ['bank', 'insurance', 'reit', 'biotech', 'preprofit', 'commodity', 'oilfieldServices', 'utility', 'telecom', 'infrastructure', 'software', 'hardware', 'media', 'consumer', 'industrial', 'mature'];
  const sorted = [...tags].sort((a, b) => order.indexOf(a.archetype) - order.indexOf(b.archetype));
  let primary = sorted[0];
  // A profitable pharma company is valued like an operating business; only clinical-stage biotech is unsupported.
  // Use the financial stage, not a single-year margin cutoff, to distinguish commercial pharma
  // from clinical-stage biotech. A marketed-drug company can temporarily report a low margin
  // after an acquisition or launch investment without becoming a pipeline-only biotech.
  const commercialPharma = primary.archetype === 'biotech' && x.financialClass !== 'preprofit';
  if (commercialPharma) primary = { ...primary, reason: `${primary.reason} Profitable, so valued as an operating business with pipeline caveats.` };
  return { primary, tags: sorted, commercialPharma, stageKnown: true };
}

/** Map an archetype to the forecast framework (horizon and methods). */
export function classForArchetype(a: Archetype, financialClass: CompanyClass, commercialPharma: boolean): CompanyClass {
  if (a === 'bank' || a === 'insurance') return 'financial';
  if (a === 'reit') return 'reit';
  if (a === 'preprofit') return 'preprofit';
  if (a === 'unclassified') return 'mature';
  if (a === 'biotech') return commercialPharma ? (financialClass === 'preprofit' ? 'growth' : financialClass) : 'preprofit';
  return financialClass === 'financial' || financialClass === 'reit' ? 'mature' : financialClass;
}

export function guideFor(a: Archetype, commercialPharma: boolean): ArchetypeGuide {
  if (a === 'biotech' && commercialPharma) {
    return { ...GUIDES.biotech, support: 'partial', method: 'Cash-flow DCF for the marketed products; a risk-adjusted pipeline value would refine it.', cautions: GUIDES.biotech.cautions.slice(0, 2) };
  }
  return GUIDES[a];
}

/** Combine the profit-stage guide with the industry guide, e.g. pre-profit + manufacturing. */
export function combinedGuide(primary: Archetype, tags: ArchetypeTag[], commercialPharma: boolean): ArchetypeGuide {
  const base = guideFor(primary, commercialPharma);
  if (primary !== 'preprofit') return base;
  const industry = tags.find((t) => ['industrial', 'oilfieldServices', 'consumer', 'software', 'infrastructure', 'hardware', 'media', 'telecom', 'utility', 'commodity', 'biotech'].includes(t.archetype));
  if (!industry) return base;
  const ind = GUIDES[industry.archetype];
  return {
    label: `${base.label} · ${ind.label}`,
    support: ind.support === 'none' ? 'none' : base.support,
    method: `${base.method} Revenue and costs follow ${ind.label.toLowerCase()} economics.`,
    cautions: [...base.cautions, ...ind.cautions.filter((c) => !/not valid/i.test(c))],
    drivers: [...ind.drivers, ...base.drivers.filter((d) => /cash|capital|dilution/i.test(d))],
  };
}
