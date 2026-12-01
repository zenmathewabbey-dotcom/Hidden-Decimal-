import { runDcf, type DcfBaseInputs, type DcfForm, type DcfOverrides } from './valuation-engine';

/** Stress both endpoints of the capital-efficiency path; do not change the
 * decision inputs or choose a scenario according to its stock-price fit. */
export function reinvestmentSensitivity(base: DcfBaseInputs, form: DcfForm, overrides: DcfOverrides = {}) {
  const current = Number(form.salesToCapital) * (overrides.salesToCapitalScale ?? 1);
  if (!form.salesToCapital.trim() || !Number.isFinite(current) || current <= 0) return [];
  return [0.5, 1, 2].map(scale => {
    const run = runDcf(base, form, { ...overrides, salesToCapitalScale: (overrides.salesToCapitalScale ?? 1) * scale });
    return { scale, salesToCapital: current * scale, firstYearReinvestmentB: run.rows[0]?.reinvestment ?? Number.NaN, perShare: run.perShare };
  });
}
