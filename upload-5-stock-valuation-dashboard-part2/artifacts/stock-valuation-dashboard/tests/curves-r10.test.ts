// Spot-curve analytics and the correlated range-of-outcomes engine (R10). The linked-statement and reverse-valuation
// tests left with the financial modeling workbench in R16.
import { test } from "node:test";
import assert from "node:assert/strict";
import { discountFactor, bootstrapAnnualPar, svensson } from "../src/lib/curves";
import { runDcf, dcfDefaults, monteCarloDcf } from "../src/lib/valuation-engine";
import { cholesky } from "../src/lib/math";

const near = (a: number, b: number, t = 1e-8) => assert.ok(Math.abs(a - b) < t, `${a} != ${b}`);

test("annual par bootstrap reprices all input bonds", () => {
  const quotes = [0.03, 0.04, 0.05], spots = bootstrapAnnualPar(quotes);
  quotes.forEach((c, i) => near(c * spots.slice(0, i + 1).reduce((s, p) => s + discountFactor(spots, p.years), 0) + discountFactor(spots, i + 1), 1));
});

test("spot discount factors interpolate logarithmically and reject duplicate maturities", () => {
  const p = [{ years: 1, rate: 0.03 }, { years: 3, rate: 0.05 }];
  near(discountFactor(p, 2), Math.sqrt(discountFactor(p, 1) * discountFactor(p, 3)));
  assert.throws(() => discountFactor([p[0], p[0]], 1));
  near(svensson(10, { beta0: 0.04, beta1: 0, beta2: 0, beta3: 0, tau1: 1, tau2: 2 }), Math.expm1(0.04));
});

const base = { price: 15, revenueB: 10, sharesB: 1, cashB: 2, debtB: 0, years: 1, growthPct: 0, exitMultiple: 1 };
const form = { ...dcfDefaults, marginTargetPct: "20", marginNowPct: "20", riskFreePct: "4", erpPct: "5", beta: "1", preTaxDebtPct: "5", taxPct: "25", salesToCapital: "2", stableGrowthPct: "0", stableRocPct: "10" };

test("untyped par curves are not treated as spot discount curves", () => {
  assert.equal(runDcf({ ...base, rfCurve: [{ years: 1, pct: 3 }, { years: 10, pct: 4 }] }, form).termStructure, false);
});

test("correlated scenarios are reproducible and reject invalid correlation inputs", () => {
  const spreads = { growthSdPts: 2, marginSdPts: 2, s2cLogSd: 0.1, rocSdPts: 1, stableGrowthSdPts: 0.1, waccSdPts: 0.1 };
  const opts = { runs: 100, seed: 123 };
  const a = monteCarloDcf(base, form, {}, spreads, opts);
  const b = monteCarloDcf(base, form, {}, spreads, opts);
  assert.deepEqual(a, b);
  assert.equal(a.valid + (a.rejected ?? 0), 100);
  assert.throws(() => monteCarloDcf(base, form, {}, spreads, { ...opts, correlation: [[1, 2], [2, 1]] }));
  assert.throws(() => cholesky([[1, 2], [2, 1]]), "an indefinite matrix has no Cholesky factor");
});
