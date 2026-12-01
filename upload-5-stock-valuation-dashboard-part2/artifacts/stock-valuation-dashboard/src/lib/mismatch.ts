// Peer mismatch: how the market prices the company's revenue compared with how it prices its peers', given
// profitability and growth. Peers' enterprise value ÷ revenue is regressed on operating margin (and revenue growth
// when there are enough peers); the company's predicted multiple is compared with its actual one. A company with
// strong margins trading at a low revenue multiple is cheap relative to its sector, and the reverse is expensive.
// This needs few assumptions, so it is a check that is largely independent of the cash-flow forecast.

export type MismatchPeer = { evRevenue: number | null; operatingMarginPct: number | null; revenueGrowth3yPct: number | null };
export type Mismatch = {
  predicted: number;
  actual: number;
  score: number;
  r2: number;
  n: number;
  uses: 'margin' | 'margin and growth';
  reliable: boolean;
};

/** Small ordinary-least-squares fit with an intercept. */
export function ols(X: number[][], y: number[]): { beta: number[]; r2: number } | null {
  if (!X.length || X.length !== y.length || X.some((row) => row.length !== X[0].length)) return null;
  const n = y.length;
  const k = X[0].length + 1;
  if (n < k + 2 || y.some((v) => !Number.isFinite(v)) || X.some((row) => row.some((v) => !Number.isFinite(v)))) return null;
  const design = X.map((row) => [1, ...row]);
  const matrix = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) => design.reduce((sum, row) => sum + row[i] * row[j], 0)));
  const target = Array.from({ length: k }, (_, i) => design.reduce((sum, row, r) => sum + row[i] * y[r], 0));
  const augmented = matrix.map((row, i) => [...row, target[i]]);
  for (let column = 0; column < k; column++) {
    let pivot = column;
    for (let row = column + 1; row < k; row++) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-12) return null;
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    for (let row = 0; row < k; row++) {
      if (row === column) continue;
      const factor = augmented[row][column] / augmented[column][column];
      for (let j = column; j <= k; j++) augmented[row][j] -= factor * augmented[column][j];
    }
  }
  const beta = augmented.map((row, i) => row[k] / row[i]);
  const fit = design.map((row) => row.reduce((sum, value, i) => sum + value * beta[i], 0));
  const average = y.reduce((sum, value) => sum + value, 0) / n;
  const residual = y.reduce((sum, value, i) => sum + (value - fit[i]) ** 2, 0);
  const total = y.reduce((sum, value) => sum + (value - average) ** 2, 0);
  return { beta, r2: total > 0 ? 1 - residual / total : 0 };
}

/** Positive score means the peer-implied revenue multiple is above the actual multiple. */
export function peerMismatch(
  peers: MismatchPeer[],
  company: { marginPct: number; growthPct: number | null; evRevenue: number },
): Mismatch | null {
  if (!(company.evRevenue > 0) || !Number.isFinite(company.marginPct)) return null;
  const usable = peers.filter((peer) => peer.evRevenue != null && peer.evRevenue > 0 && peer.evRevenue < 50
    && peer.operatingMarginPct != null && Number.isFinite(peer.operatingMarginPct));
  if (usable.length < 5) return null;
  const withGrowth = usable.filter((peer) => peer.revenueGrowth3yPct != null && Number.isFinite(peer.revenueGrowth3yPct));
  const useGrowth = withGrowth.length >= 8 && company.growthPct != null && Number.isFinite(company.growthPct);
  const data = useGrowth ? withGrowth : usable;
  const X = data.map((peer) => useGrowth
    ? [peer.operatingMarginPct as number, peer.revenueGrowth3yPct as number]
    : [peer.operatingMarginPct as number]);
  const fit = ols(X, data.map((peer) => peer.evRevenue as number));
  if (!fit) return null;
  const features = useGrowth ? [company.marginPct, company.growthPct as number] : [company.marginPct];
  const predicted = Math.max(0.05, fit.beta[0] + features.reduce((sum, value, i) => sum + value * fit.beta[i + 1], 0));
  return {
    predicted,
    actual: company.evRevenue,
    score: Math.log(predicted / company.evRevenue),
    r2: fit.r2,
    n: data.length,
    uses: useGrowth ? 'margin and growth' : 'margin',
    reliable: fit.beta[1] > 0 && fit.r2 >= 0.15,
  };
}
