/** Probability distributions (jStat) used for p-values. */
import jstatModule from 'jstat'

const jStat: any = (jstatModule as any)?.jStat ?? jstatModule

export function tTwoSided (t: number, df: number): number {
  if (!Number.isFinite(t) || df <= 0) return NaN
  return Math.min(1, 2 * (1 - jStat.studentt.cdf(Math.abs(t), df)))
}

export function fUpper (f: number, d1: number, d2: number): number {
  if (!Number.isFinite(f) || d1 <= 0 || d2 <= 0) return NaN
  return Math.max(0, 1 - jStat.centralF.cdf(f, d1, d2))
}

export function normTwoSided (z: number): number {
  if (!Number.isFinite(z)) return NaN
  return Math.min(1, 2 * (1 - jStat.normal.cdf(Math.abs(z), 0, 1)))
}
