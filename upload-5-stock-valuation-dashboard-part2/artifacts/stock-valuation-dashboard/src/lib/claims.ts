// Version 5.20: claims on the business that rank ahead of common shareholders, and assets outside it.
/** Version 5.20: claims outside the business, in $bn: what is subtracted, what is added, and a one-line note. Pure. */
export function claimsOf(p: { minorityInterestB?: number | null; equityInvestmentsB?: number | null; redeemableNciB?: number | null; preferredB?: number | null; derivativeLiabilitiesB?: number | null; pensionDeficitB?: number | null }) {
  const pos = (v: number | null | undefined) => (v != null && Number.isFinite(v) && v > 0 ? v : 0);
  const parts: [string, number][] = [
    ["minority shareholders' stake in subsidiaries", pos(p.minorityInterestB)],
    ["outside investors' redeemable stakes in subsidiaries", pos(p.redeemableNciB)],
    ['preferred stock', pos(p.preferredB)],
    ['derivative liabilities such as warrants', pos(p.derivativeLiabilitiesB)],
    // R17: after tax, from the balance sheet's recognized pension and retiree-health deficit.
    ['unfunded pension and retiree-health obligations (after tax)', pos(p.pensionDeficitB)],
  ];
  const less = parts.filter(([, v]) => v >= 0.005);
  const added = pos(p.equityInvestmentsB);
  const net = parts.reduce((a, [, v]) => a + v, 0) - added;
  const list = less.map(([k, v]) => `${k} ($${v.toFixed(2)}bn)`).join(', ');
  const note = `Shareholder value adjusts for claims outside the business: ${list ? `${list} ${less.length > 1 ? 'are' : 'is'} subtracted` : 'nothing is subtracted'}${added >= 0.005 ? ` and non-operating/unconsolidated investments ($${added.toFixed(2)}bn) are added` : ''}.`;
  return { net, note };
}
