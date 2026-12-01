/** Small deterministic linear algebra. Reject malformed/singular inputs; never repair silently. */
export type Matrix = number[][];
export function finiteVector(x: number[], name = "vector") {
  if (
    !Array.isArray(x) ||
    !x.length ||
    x.some((v) => typeof v !== "number" || !Number.isFinite(v))
  )
    throw new Error(`Invalid ${name}.`);
}
export function square(a: Matrix) {
  if (
    !Array.isArray(a) ||
    !a.length ||
    a.length > 100 ||
    a.some(
      (r) =>
        !Array.isArray(r) ||
        r.length !== a.length ||
        r.some((v) => typeof v !== "number" || !Number.isFinite(v)),
    )
  )
    throw new Error("A finite square matrix of order 1–100 is required.");
}
export const dot = (a: number[], b: number[]) =>
  a.reduce((s, v, i) => s + v * b[i], 0);
export const matVec = (a: Matrix, b: number[]) => a.map((r) => dot(r, b));
export function cholesky(a: Matrix): Matrix {
  square(a);
  const n = a.length,
    l = a.map(() => Array(n).fill(0) as number[]);
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      if (Math.abs(a[i][j] - a[j][i]) > 1e-10 * Math.max(1, Math.abs(a[i][j])))
        throw new Error("Covariance must be symmetric.");
      let v = a[i][j];
      for (let k = 0; k < j; k++) v -= l[i][k] * l[j][k];
      if (i === j) {
        if (!(v > 1e-14)) throw new Error("Matrix must be positive definite.");
        l[i][j] = Math.sqrt(v);
      } else l[i][j] = v / l[j][j];
    }
  return l;
}
export function solve(a: Matrix, b: number[]) {
  square(a);
  finiteVector(b);
  if (b.length !== a.length) throw new Error("Matrix dimensions do not match.");
  const n = a.length,
    m = a.map((r, i) => [...r, b[i]]);
  for (let j = 0; j < n; j++) {
    let pivot = j;
    for (let i = j + 1; i < n; i++)
      if (Math.abs(m[i][j]) > Math.abs(m[pivot][j])) pivot = i;
    if (Math.abs(m[pivot][j]) < 1e-14) throw new Error("Singular matrix.");
    [m[j], m[pivot]] = [m[pivot], m[j]];
    const d = m[j][j];
    for (let k = j; k <= n; k++) m[j][k] /= d;
    for (let i = 0; i < n; i++)
      if (i !== j) {
        const c = m[i][j];
        for (let k = j; k <= n; k++) m[i][k] -= c * m[j][k];
      }
  }
  return m.map((r) => r[n]);
}
export function seededNormal(seed = 20261021) {
  let s = seed >>> 0;
  const u = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}
export function percentile(xs: number[], q: number) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b),
    p = (s.length - 1) * q,
    i = Math.floor(p);
  return s[i] + (s[Math.ceil(p)] - s[i]) * (p - i);
}
