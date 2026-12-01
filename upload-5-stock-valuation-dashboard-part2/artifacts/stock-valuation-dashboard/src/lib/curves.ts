/** Spot-curve analytics. Inputs and outputs use annual effective fractional yields. */
export type SpotPoint = { years: number; rate: number };
export function discountFactor(points: SpotPoint[], t: number): number {
  if (!Number.isFinite(t) || t < 0 || !points.length)
    throw new Error("A valid maturity and spot curve are required.");
  const p = [...points].sort((a, b) => a.years - b.years);
  if (
    p.some(
      (v, i) =>
        !Number.isFinite(v.years) ||
        v.years <= 0 ||
        !Number.isFinite(v.rate) ||
        v.rate <= -1 ||
        (i > 0 && v.years === p[i - 1].years),
    )
  )
    throw new Error("Invalid or duplicate spot-curve point.");
  if (t === 0) return 1;
  if (t <= p[0].years) return (1 + p[0].rate) ** -t;
  if (t >= p.at(-1)!.years) return (1 + p.at(-1)!.rate) ** -t;
  const i = p.findIndex((v) => v.years >= t),
    a = p[i - 1],
    b = p[i];
  const lna = -a.years * Math.log1p(a.rate),
    lnb = -b.years * Math.log1p(b.rate);
  return Math.exp(lna + ((lnb - lna) * (t - a.years)) / (b.years - a.years));
}
export function effectiveSpot(points: SpotPoint[], t: number) {
  return discountFactor(points, t) ** (-1 / t) - 1;
}
/** Bootstrap annual coupon par bonds at consecutive integer maturities. Do not feed semiannual quotes here. */
export function bootstrapAnnualPar(parRates: number[]): SpotPoint[] {
  if (!parRates.length || parRates.length > 100)
    throw new Error("Provide 1–100 consecutive annual par rates.");
  let sumDiscounts = 0;
  return parRates.map((coupon, i) => {
    if (!Number.isFinite(coupon) || coupon <= -1)
      throw new Error("Invalid par rate.");
    const df = (1 - coupon * sumDiscounts) / (1 + coupon);
    if (!(df > 0))
      throw new Error("Par quotes imply a nonpositive discount factor.");
    sumDiscounts += df;
    return { years: i + 1, rate: df ** (-1 / (i + 1)) - 1 };
  });
}
/** Svensson parameters expressed in decimal continuously compounded units. */
export function svensson(
  t: number,
  p: {
    beta0: number;
    beta1: number;
    beta2: number;
    beta3: number;
    tau1: number;
    tau2: number;
  },
) {
  if (
    !Number.isFinite(t) ||
    t <= 0 ||
    !Object.values(p).every(Number.isFinite) ||
    p.tau1 <= 0 ||
    p.tau2 <= 0
  )
    throw new Error("Invalid Svensson parameters.");
  const a = t / p.tau1,
    b = t / p.tau2,
    la = -Math.expm1(-a) / a,
    lb = -Math.expm1(-b) / b;
  const continuous =
    p.beta0 +
    p.beta1 * la +
    p.beta2 * (la - Math.exp(-a)) +
    p.beta3 * (lb - Math.exp(-b));
  return Math.expm1(continuous);
}
