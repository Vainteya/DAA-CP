// The growth models the benchmark compares against, for drawing them.
//
// The fitting itself happens on the server (server/src/lib/complexity.ts);
// this only evaluates the fitted curves at a given n so a chart can draw the
// theory next to the measurements. f(n) must match the server's definitions
// exactly, or the drawn curve would not be the one that was fitted.

import type { GrowthModel, ModelFit } from './types';

export function modelBasis(model: GrowthModel, n: number): number {
  switch (model) {
    case 'n':
      return n;
    case 'n log n':
      return n * Math.log2(n);
    case 'n^2':
      return n * n;
  }
}

/** Time in microseconds that a fitted model predicts at size n. */
export function predictMicroseconds(fit: ModelFit, n: number): number {
  return fit.slope * modelBasis(fit.model, n) + fit.intercept;
}

export const MODEL_LABEL: Record<GrowthModel, string> = {
  n: 'O(n)',
  'n log n': 'O(n log n)',
  'n^2': 'O(n²)',
};

/** "1 KB", "64 KB", "10 MB": benchmark sizes are whole binary units, so no decimals. */
export function formatSizeTick(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${+(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${+(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/** Microseconds in the most readable unit, to three significant figures: "820 µs", "12.3 ms", "1 s". */
export function formatMicroseconds(value: number): string {
  if (!Number.isFinite(value)) return '-';
  const significant = (number: number) => String(+number.toPrecision(3));
  if (value >= 1_000_000) return `${significant(value / 1_000_000)} s`;
  if (value >= 1000) return `${significant(value / 1000)} ms`;
  return `${significant(value)} µs`;
}

/** Powers of ten that cover a range, for a logarithmic time axis. */
export function decadeTicks(values: number[]): { domain: [number, number]; ticks: number[] } {
  const usable = values.filter((value) => Number.isFinite(value) && value > 0);
  if (usable.length === 0) return { domain: [1, 10], ticks: [1, 10] };
  const low = 10 ** Math.floor(Math.log10(Math.min(...usable)));
  const high = 10 ** Math.ceil(Math.log10(Math.max(...usable)));
  const ticks: number[] = [];
  for (let tick = low; tick <= high * 1.0001; tick *= 10) ticks.push(tick);
  return { domain: [low, high === low ? low * 10 : high], ticks };
}

export const CLASSIFICATION_LABEL = {
  linear: 'Linear, as predicted',
  sublinear: 'Below linear (fixed costs)',
  'slightly-superlinear': 'Slightly above linear',
  superlinear: 'Clearly above linear',
} as const;
