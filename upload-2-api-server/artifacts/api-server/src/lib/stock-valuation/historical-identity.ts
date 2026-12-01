/** Known ticker-identity hazards. This is a blocking list, not a complete historical security master. */
export function historicalIdentityIssue(symbol: string, asOf: string | null): string | null {
  if (!asOf) return null;
  const s = symbol.toUpperCase();
  if ((s === 'BBBY' || s === 'BBBYQ') && asOf <= '2023-09-29')
    return 'Legacy Bed Bath & Beyond requires CIK 0000886158 and its original security price history. Current ticker mappings cannot establish that identity. Historical valuation withheld.';
  if (s === 'SIVB' || s === 'SIVBQ')
    return 'Legacy SVB Financial requires CIK 0000719739 and verified pre-suspension/OTC price history. Historical valuation withheld pending security-level data.';
  return null;
}
