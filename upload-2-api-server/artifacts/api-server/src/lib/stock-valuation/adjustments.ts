// R21: register of filing-specific adjustments. The standard XBRL data cannot always be used as it stands. A broad
// "long-term investments" tag may or may not include equity-method stakes, and the conversion terms of a mandatory
// convertible preferred stock are in the prospectus, not in the tagged data. When an analyst has checked such an item
// against a filing, the check is recorded here, with its source and a review date, instead of being written into the
// extraction code for one company.
//
// How a check applies (the same for every entry, and to all of an entry's items together):
// - On the balance sheet it was checked against: verified.
// - On later balance sheets up to the review date: carried forward, provided every item the check relied on is still
//   reported on that balance sheet (a convertible still outstanding, above zero, and no larger than when checked). The
//   amount always comes from the latest filing; what is carried forward is the structure (what the tag includes, the
//   contractual conversion terms). Conversion shares are scaled by the convertible's carrying amount now against the
//   one checked, so preferred shares converted early are not counted twice. A carried-forward check is flagged so the
//   data grade shows it needs a look.
// - On earlier balance sheets, later than the review date, or when any item is missing or has changed: none of the
//   entry applies. The value is withheld, as for any company whose long-term investments have not been checked, rather
//   than applying half a check (for example the investments without the conversion shares).

export type ConvertibleTerms = {
  /** Shares issuable on conversion, billions: at the lowest and highest contractual conversion rates. */
  lowSharesB: number;
  highSharesB: number;
  /** Text shown with the value: liquidation preference, share count and conversion date as filed. */
  description: string;
};

export type FilingAdjustment = {
  cik: number;
  company: string;
  /** The balance sheet the items were checked against, and the filing. */
  checkedBalanceSheet: string;
  source: string;
  /** Last balance-sheet date the check may be carried forward to (about a year after the one checked). */
  reviewBy: string;
  /** The OtherLongTermInvestments total includes equity-method stakes (no overlap), so it is added once at carrying value. */
  investments?: { description: string };
  convertible?: ConvertibleTerms;
};

export const ADJUSTMENTS: FilingAdjustment[] = [
  {
    cik: 1652044,
    company: "Alphabet Inc.",
    checkedBalanceSheet: "2026-06-30",
    source: "Form 10-Q for the quarter ended 30 June 2026 (accession 0001652044-26-000071)",
    reviewBy: "2027-06-30",
    investments: {
      description: "the 30 June 2026 10-Q breaks the non-marketable securities total into $124.259bn of measurement-alternative securities and $7.202bn of equity-method investments and other ($131.461bn), so the total includes the equity-method stakes",
    },
    convertible: {
      lowSharesB: (9.5e6 * 2.252 + 9.5e6 * 2.274) / 1e9,
      highSharesB: (9.5e6 * 2.816 + 9.5e6 * 2.842) / 1e9,
      description: "19 million mandatory convertible preferred shares (Series A and B, 9.5 million each; $1,000 liquidation preference each, $19bn in all) convert by May 2029",
    },
  },
];

export type AdjustmentStatus = "verified" | "carried" | "none";

/** Whether a register entry applies to a balance sheet, and how. `itemEnds` are the dates of the latest reported
 *  values of the items the check relies on (null when one is not reported, or no longer usable); all of them must be on
 *  the latest balance sheet. Pure. */
export function adjustmentStatus(a: FilingAdjustment | undefined, latestBs: string | null, itemEnds: (string | null)[]): AdjustmentStatus {
  if (!a || !latestBs || itemEnds.some((end) => end !== latestBs)) return "none";
  if (latestBs === a.checkedBalanceSheet) return "verified";
  return latestBs > a.checkedBalanceSheet && latestBs <= a.reviewBy ? "carried" : "none";
}

/** Share of the convertible still outstanding: its carrying amount now against the one on the balance sheet checked.
 *  1 when it is not tagged now and was not when checked (nothing to compare; the terms apply as checked). Null when it
 *  is no longer usable: converted (zero or not reported), larger than when checked, or tagged now but not when checked
 *  (the structure changed; terms not checked). Pure. */
export function convertibleScale(atCheck: number | null, latest: number | null): number | null {
  if (atCheck == null) return latest != null && latest > 0 ? null : 1;
  if (!(atCheck > 0) || latest == null || !(latest > 0)) return null;
  const r = latest / atCheck;
  return r > 1.01 ? null : Math.min(1, r);
}

/** Why an entry does not apply, for the withheld note. Pure. */
export function withheldReason(a: FilingAdjustment, latestBs: string | null): string {
  if (latestBs && latestBs > a.reviewBy) return `is more than a year before this one (${latestBs}); re-check them against the latest filing and update the adjustments register`;
  if (latestBs && latestBs < a.checkedBalanceSheet) return `does not cover this earlier balance sheet (${latestBs})`;
  return `no longer matches this balance sheet${latestBs ? ` (${latestBs})` : ""}: an item the check relied on is not reported or has changed (for example preferred stock converted); re-check them against the latest filing`;
}

export const adjustmentFor = (cik: number | string | null | undefined, register = ADJUSTMENTS) =>
  register.find((a) => cik != null && a.cik === Number(cik));
