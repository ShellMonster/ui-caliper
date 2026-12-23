// Lanczos approximation coefficients (g = 7, n = 9) for IEEE-754 double-precision logGamma.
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
];

function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i] / (zm1 + i);
  }
  const t = zm1 + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  if (k === 0 || k === n) return 0;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

function upperBinomialLogTail(k: number, n: number): number {
  const nLn2 = n * Math.LN2;
  let logTerm = logChoose(n, k) - nLn2;
  const maxLog = logTerm;
  let scaledSum = 1;
  for (let j = k; j < n; j++) {
    logTerm += Math.log(n - j) - Math.log(j + 1);
    const diff = logTerm - maxLog;
    if (diff < -42) break;
    scaledSum += Math.exp(diff);
  }
  return maxLog + Math.log(scaledSum);
}

/**
 * Exact log-space two-tailed binomial p-value under H0: p = 0.5:
 * `p2 = min(1, 2 * sum_{j=hi..n} C(n, j) * 2^(-n))`, where `hi = max(k, n - k)`.
 * Preserves full IEEE-754 dynamic range (`p(49,50) ≈ 9.059e-14`) and handles large `n`
 * (`p(4097,8192) ≈ 0.9912`) without underflow or clamping.
 */
export function exactTwoTailedBinomialPValue(k: number, n: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n <= 0 || k < 0 || k > n) {
    return 1;
  }
  const hi = Math.max(k, n - k);
  if (hi * 2 <= n) return 1;
  const logTwoTail = Math.LN2 + upperBinomialLogTail(hi, n);
  return logTwoTail >= 0 ? 1 : Math.exp(logTwoTail);
}

/**
 * Upper-tail consensus p-value for majority-mode concentration under H0: p <= 0.5:
 * - For `modeCount <= n / 2` (e.g. uniform 1/10 across 10 slots), NEVER reflects to `n - modeCount`;
 *   returns `1` because there is NO majority concentration!
 * - For `modeCount > n / 2`, returns `min(1, 2 * P(Bin(n, 0.5) >= modeCount))` (the NIST/contract
 *   post-hoc majority upper bound `p2`, e.g. `9/10 -> 0.021484375`).
 */
export function exactUpperTailConsensusPValue(modeCount: number, n: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(modeCount) || n <= 0 || modeCount < 0 || modeCount > n) {
    return 1;
  }
  if (modeCount * 2 <= n) return 1;
  const logTwoTail = Math.LN2 + upperBinomialLogTail(modeCount, n);
  return logTwoTail >= 0 ? 1 : Math.exp(logTwoTail);
}
