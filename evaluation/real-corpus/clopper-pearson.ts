export type ConfidenceTier = 'observational-low-n' | 'moderate-n' | 'high-n';

export interface ExactBinomialInterval {
  readonly k: number;
  readonly n: number;
  readonly pointEstimate: number | null;
  readonly lower95: number | null;
  readonly upper95: number | null;
  readonly confidenceTier: ConfidenceTier;
}

export interface ExactOneSidedUpperBound {
  readonly k: number;
  readonly n: number;
  readonly rate: number | null;
  readonly upperBound95: number | null;
  readonly confidenceTier: ConfidenceTier;
}

// Lanczos approximation (g = 7, n = 9) for ln(Gamma(z)), accuracy < 1e-13 for z > 0.
const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
] as const;

export function logGamma(z: number): number {
  if (!Number.isFinite(z) || z <= 0) {
    throw new RangeError(`logGamma expects finite z > 0, got ${z}`);
  }
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i]! / (shifted + i);
  }
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 1e-14;
  const fpMin = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

/**
 * Computes the regularized incomplete beta function I_x(a, b) via log-Gamma
 * and Lentz's continued fraction algorithm (double-precision error < 1e-11).
 */
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (!Number.isFinite(x) || x < 0 || x > 1) {
    throw new RangeError(`regularizedIncompleteBeta expects x in [0,1], got ${x}`);
  }
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    throw new RangeError(`regularizedIncompleteBeta expects a,b > 0, got a=${a}, b=${b}`);
  }
  if (x === 0) return 0;
  if (x === 1) return 1;

  const logBt =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  const bt = Math.exp(logBt);
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

function invertIncompleteBeta(target: number, a: number, b: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (regularizedIncompleteBeta(mid, a, b) < target) {
      lo = mid;
    } else {
      hi = mid;
    }
    if (hi - lo < 1e-14) break;
  }
  return (lo + hi) / 2;
}

export function classifyConfidenceTier(n: number): ConfidenceTier {
  if (n < 15) return 'observational-low-n';
  if (n < 60) return 'moderate-n';
  return 'high-n';
}

/**
 * Exact one-sided Clopper-Pearson upper confidence bound at `confidence` (default 0.95).
 * - k = 0: closed-form 1 - (1 - confidence)^(1 / n)
 * - 0 < k < n: solves I_{p_upper}(k + 1, n - k) = confidence
 */
export function clopperPearsonOneSidedUpper(
  k: number,
  n: number,
  confidence = 0.95,
): ExactOneSidedUpperBound {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`n must be non-negative integer, got ${n}`);
  if (!Number.isInteger(k) || k < 0 || k > n) {
    throw new RangeError(`k must be integer in [0, ${n}], got ${k}`);
  }
  if (n === 0) {
    return { k: 0, n: 0, rate: null, upperBound95: null, confidenceTier: 'observational-low-n' };
  }
  let upper: number;
  if (k === 0) {
    upper = 1 - Math.pow(1 - confidence, 1 / n);
  } else if (k === n) {
    upper = 1;
  } else {
    upper = invertIncompleteBeta(confidence, k + 1, n - k);
  }
  return { k, n, rate: k / n, upperBound95: upper, confidenceTier: classifyConfidenceTier(n) };
}

/**
 * Exact two-sided Clopper-Pearson binomial confidence interval at `confidence` (default 0.95).
 */
export function clopperPearsonTwoSided(
  k: number,
  n: number,
  confidence = 0.95,
): ExactBinomialInterval {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`n must be non-negative integer, got ${n}`);
  if (!Number.isInteger(k) || k < 0 || k > n) {
    throw new RangeError(`k must be integer in [0, ${n}], got ${k}`);
  }
  if (n === 0) {
    return {
      k: 0,
      n: 0,
      pointEstimate: null,
      lower95: null,
      upper95: null,
      confidenceTier: 'observational-low-n',
    };
  }
  const alphaHalf = (1 - confidence) / 2;
  const lower = k === 0 ? 0 : invertIncompleteBeta(alphaHalf, k, n - k + 1);
  const upper = k === n ? 1 : invertIncompleteBeta(1 - alphaHalf, k + 1, n - k);
  return {
    k,
    n,
    pointEstimate: k / n,
    lower95: lower,
    upper95: upper,
    confidenceTier: classifyConfidenceTier(n),
  };
}
