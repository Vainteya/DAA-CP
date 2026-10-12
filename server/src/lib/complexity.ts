// Compares measured running times with the growth the theory predicts.
//
// Two independent checks, because each can mislead on its own:
//
//   1. The empirical exponent: the slope of log(time) against log(n). Linear
//      growth gives 1, quadratic gives 2. It needs no model, but over a range
//      like 64 KB to 10 MB an n log n algorithm only reads about 1.06, so on
//      its own it cannot separate n from n log n.
//   2. Model fits: time = a * f(n) + b for f(n) = n, n log n and n^2, each
//      fitted by least squares on relative error, so that a 64 KB point
//      counts as much as a 10 MB one. Whichever model leaves the smallest
//      error describes the measurements best.
//
// Time per byte is reported alongside, because it is the most readable form
// of the same question: flat means linear, a steady rise means something
// grows faster than n.
//
// The interpretation text is assembled from these numbers. The only fixed
// text is the theory itself and the known reasons an implementation deviates
// from it, and those are only mentioned when the numbers show a deviation.

import type {
  AlgorithmId,
  BenchmarkPoint,
  GrowthAnalysis,
  GrowthClassification,
  ModelFit,
  TreeAnalysis,
  TreePoint,
} from './types.js';

/** Below this, fixed per-call costs dominate and the points are left out of the fits. */
export const DEFAULT_FIT_FROM_BYTES = 64 * 1024;

const MODELS: Array<{ model: ModelFit['model']; f: (n: number) => number }> = [
  { model: 'n', f: (n) => n },
  { model: 'n log n', f: (n) => n * Math.log2(n) },
  { model: 'n^2', f: (n) => n * n },
];

interface Theory {
  text: string;
  expected: ModelFit['model'];
  /** Why the measurements may rise faster than the theory, offered only if they do. */
  likelyDeviation: string;
}

const THEORY: Record<AlgorithmId, Record<'compress' | 'decompress', Theory>> = {
  huffman: {
    compress: {
      text: 'O(n + k log k): one pass to count bytes, a tree over the k distinct byte values (k is at most 256), and one pass to encode. With k capped by the byte alphabet, this is O(n).',
      expected: 'n',
      likelyDeviation:
        'Nothing in Huffman coding does more work per byte on a larger file, so a rise in time per byte most likely comes from memory: the input and output stop fitting in the CPU caches.',
    },
    decompress: {
      text: 'O(n x average code length): one tree walk per output byte, and the average code length does not depend on n. O(n).',
      expected: 'n',
      likelyDeviation:
        'The work per byte is fixed, so a rise most likely comes from the output buffer outgrowing the CPU caches.',
    },
  },
  lzw: {
    compress: {
      text: 'O(n) expected: one hash-table lookup per input byte, each O(1) on average.',
      expected: 'n',
      likelyDeviation:
        'The dictionary is a hash table that grows to 65,536 entries before it resets. While it is small it stays in the CPU cache; once it is large, lookups miss the cache more often, so each byte costs more on larger inputs even though the number of operations per byte has not changed.',
    },
    decompress: {
      text: 'O(n): each code is expanded by following prefix links, one step per output byte.',
      expected: 'n',
      likelyDeviation:
        'The work per byte is fixed; a rise most likely comes from the 65,536-entry dictionary falling out of the CPU cache.',
    },
  },
  lz77: {
    compress: {
      text: 'O(n x c): at each position the hash-chain search visits at most c = 128 earlier candidates, and a match is at most 258 bytes, so the work per byte is bounded and the total is O(n). A search over the whole 32 KB window would be O(n x w) instead.',
      expected: 'n',
      likelyDeviation:
        'Two effects, neither of which changes the asymptotic class. Until the input is well past the 32 KB window, the hash chains are short and each search is cheap, so time per byte climbs over the small sizes and then levels off once searches routinely reach the 128-candidate cap. Beyond that, the chain array holds four bytes per input byte, which stops fitting in the CPU caches.',
    },
    decompress: {
      text: 'O(n): every output byte is either a literal or a copy of an earlier byte.',
      expected: 'n',
      likelyDeviation: 'The work per byte is fixed; a rise most likely comes from memory traffic.',
    },
  },
  hybrid: {
    compress: {
      text: 'O(n): the LZ77 stage is O(n), and Huffman coding its t tokens (t is at most n) over two alphabets of at most 512 and 30 symbols adds O(t + k log k).',
      expected: 'n',
      likelyDeviation:
        'It runs the LZ77 encoder first, so it inherits LZ77’s pattern: time per byte rises while the 32 KB window fills, then levels off, with memory effects at the largest sizes.',
    },
    decompress: {
      text: 'O(n): one Huffman tree walk per token and one copy step per output byte.',
      expected: 'n',
      likelyDeviation: 'The work per byte is fixed; a rise most likely comes from memory traffic.',
    },
  },
};


/** Ordinary least squares of y on x. */
export function linearRegression(xs: number[], ys: number[]): {
  slope: number;
  intercept: number;
  rSquared: number;
} {
  const count = xs.length;
  const meanX = xs.reduce((total, x) => total + x, 0) / count;
  const meanY = ys.reduce((total, y) => total + y, 0) / count;
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (let index = 0; index < count; index += 1) {
    covariance += (xs[index] - meanX) * (ys[index] - meanY);
    varianceX += (xs[index] - meanX) ** 2;
    varianceY += (ys[index] - meanY) ** 2;
  }
  const slope = varianceX === 0 ? 0 : covariance / varianceX;
  const intercept = meanY - slope * meanX;
  const rSquared = varianceY === 0 ? 1 : (covariance * covariance) / (varianceX * varianceY);
  return { slope, intercept, rSquared };
}

/**
 * Fits time = a * f(n) + b, minimising the squared *relative* error, i.e.
 * weighted least squares with weights 1 / time^2. An intercept below zero has
 * no physical meaning (negative fixed cost), so in that case the fit is
 * redone through the origin.
 */
export function fitModel(
  model: ModelFit['model'],
  ns: number[],
  times: number[],
): ModelFit {
  const f = MODELS.find((candidate) => candidate.model === model)!.f;
  const xs = ns.map(f);
  const weights = times.map((time) => 1 / (time * time));

  let sw = 0;
  let swx = 0;
  let swy = 0;
  let swxx = 0;
  let swxy = 0;
  for (let index = 0; index < xs.length; index += 1) {
    const w = weights[index];
    sw += w;
    swx += w * xs[index];
    swy += w * times[index];
    swxx += w * xs[index] * xs[index];
    swxy += w * xs[index] * times[index];
  }

  let slope: number;
  let intercept: number;
  const determinant = sw * swxx - swx * swx;
  if (determinant !== 0) {
    slope = (sw * swxy - swx * swy) / determinant;
    intercept = (swy - slope * swx) / sw;
  } else {
    slope = swxy / swxx;
    intercept = 0;
  }
  if (intercept < 0) {
    slope = swxy / swxx;
    intercept = 0;
  }

  const predictions = xs.map((x) => slope * x + intercept);
  const relativeResiduals = predictions.map((prediction, index) => (times[index] - prediction) / times[index]);
  const relativeError = Math.sqrt(
    relativeResiduals.reduce((total, residual) => total + residual * residual, 0) /
      relativeResiduals.length,
  );

  const meanTime = times.reduce((total, time) => total + time, 0) / times.length;
  const totalSquares = times.reduce((total, time) => total + (time - meanTime) ** 2, 0);
  const residualSquares = predictions.reduce(
    (total, prediction, index) => total + (times[index] - prediction) ** 2,
    0,
  );
  const rSquared = totalSquares === 0 ? 1 : 1 - residualSquares / totalSquares;

  return { model, slope, intercept, rSquared, relativeError };
}

function percent(value: number, digits = 0): string {
  return `${(value * 100).toFixed(digits)}%`;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Best fit, and whether it is clearly better than the runner-up. */
function pickBest(fits: ModelFit[]): { best: ModelFit; runnerUp: ModelFit; decisive: boolean } {
  const ranked = [...fits].sort((a, b) => a.relativeError - b.relativeError);
  const [best, runnerUp] = ranked;
  // "Clearly" means at least a fifth less error and at least one percentage
  // point less. Below that, the difference is within run-to-run timing noise.
  const decisive =
    best.relativeError <= 0.8 * runnerUp.relativeError &&
    runnerUp.relativeError - best.relativeError >= 0.01;
  return { best, runnerUp, decisive };
}

const MODEL_LABEL: Record<ModelFit['model'], string> = {
  n: 'linear',
  'n log n': 'n log n',
  'n^2': 'quadratic',
};

/**
 * Classifies growth from the exponent and from where time per byte landed
 * between the linear prediction (flat) and the n log n prediction.
 */
export function classifyGrowth(
  exponent: number,
  perByteGrowth: number,
  nLogNPerByteGrowth: number,
): GrowthClassification {
  if (exponent < 0.9) return 'sublinear';
  // 0 = flat, as linear predicts; 1 = the rise n log n predicts.
  const towardsNLogN = (perByteGrowth - 1) / Math.max(nLogNPerByteGrowth - 1, 1e-9);
  if (exponent <= 1.1 && towardsNLogN <= 0.5) return 'linear';
  if (exponent <= 1.3) return 'slightly-superlinear';
  return 'superlinear';
}

/** Chooses where the fitted range starts: 64 KB if enough points lie above it. */
export function chooseFitStart(sizes: number[]): number {
  const sorted = [...sizes].sort((a, b) => a - b);
  const aboveDefault = sorted.filter((size) => size >= DEFAULT_FIT_FROM_BYTES);
  if (aboveDefault.length >= 4) return DEFAULT_FIT_FROM_BYTES;
  // A short run: use the upper half of whatever was measured.
  return sorted[Math.max(0, Math.floor((sorted.length - 1) / 2))] ?? 0;
}

export function analyseGrowth(
  algorithm: AlgorithmId,
  direction: 'compress' | 'decompress',
  points: BenchmarkPoint[],
): GrowthAnalysis {
  const theory = THEORY[algorithm][direction];
  const ordered = points
    .filter((point) => point.algorithm === algorithm)
    .sort((a, b) => a.bytes - b.bytes);

  const fitFromBytes = chooseFitStart(ordered.map((point) => point.bytes));
  const fitted = ordered.filter((point) => point.bytes >= fitFromBytes);
  const ns = fitted.map((point) => point.bytes);
  const times = fitted.map((point) => Math.max(point[direction].medianUs, 1e-9));

  const nanosecondsPerByte = ordered.map((point) => ({
    bytes: point.bytes,
    value: (point[direction].medianUs * 1000) / point.bytes,
  }));

  if (fitted.length < 3) {
    return {
      algorithm,
      direction,
      theory: theory.text,
      expectedModel: theory.expected,
      fitFromBytes,
      exponent: Number.NaN,
      exponentRSquared: Number.NaN,
      fits: [],
      bestModel: theory.expected,
      decisiveFit: false,
      classification: 'linear',
      nanosecondsPerByte,
      perByteGrowth: Number.NaN,
      nLogNPerByteGrowth: Number.NaN,
      interpretation:
        'Too few sizes were measured to fit a growth curve. Run the benchmark with a larger maximum size.',
    };
  }

  const logFit = linearRegression(
    ns.map((n) => Math.log(n)),
    times.map((time) => Math.log(time)),
  );
  const fits = MODELS.map(({ model }) => fitModel(model, ns, times));
  const { best, runnerUp, decisive } = pickBest(fits);

  const firstPerByte = times[0] / ns[0];
  const lastPerByte = times[times.length - 1] / ns[ns.length - 1];
  const perByteGrowth = lastPerByte / firstPerByte;
  // What an n log n algorithm's time per byte would do over the same range.
  const nLogNPerByteGrowth = Math.log2(ns[ns.length - 1]) / Math.log2(ns[0]);
  const classification = classifyGrowth(logFit.slope, perByteGrowth, nLogNPerByteGrowth);

  const linear = fits.find((fit) => fit.model === 'n')!;
  const nLogN = fits.find((fit) => fit.model === 'n log n')!;
  const quadratic = fits.find((fit) => fit.model === 'n^2')!;

  const verb = direction === 'compress' ? 'Compression' : 'Decompression';
  const range = `${formatSize(ns[0])} to ${formatSize(ns[ns.length - 1])}`;
  const sentences: string[] = [];

  sentences.push(
    `${verb} time has a measured exponent of ${logFit.slope.toFixed(2)} over ${range}, where 1.00 is exactly linear and 2.00 quadratic.`,
  );
  const growthText =
    perByteGrowth >= 1 ? `rose by ${percent(perByteGrowth - 1)}` : `fell by ${percent(1 - perByteGrowth)}`;
  sentences.push(
    `Time per byte ${growthText}, from ${(firstPerByte * 1000).toFixed(1)} to ${(lastPerByte * 1000).toFixed(1)} ns. Linear growth would keep it flat; n log n growth would raise it by about ${percent(nLogNPerByteGrowth - 1)} over this range.`,
  );
  sentences.push(
    `Fitted curves leave an average error of ${percent(linear.relativeError, 1)} for linear, ${percent(nLogN.relativeError, 1)} for n log n and ${percent(quadratic.relativeError, 1)} for quadratic${
      decisive
        ? `, so the ${MODEL_LABEL[best.model]} curve describes the measurements best.`
        : `; the ${MODEL_LABEL[best.model]} and ${MODEL_LABEL[runnerUp.model]} fits are too close to tell apart by fit error alone, because over this range n log n is never far from a straight line; the time per byte above is the sharper test.`
    }`,
  );

  switch (classification) {
    case 'linear':
      sentences.push(
        `This matches the theory, ${theory.text.split(':')[0]}${theory.expected === 'n' ? ', which is linear in n' : ''}.`,
      );
      break;
    case 'sublinear':
      sentences.push(
        'Time grew more slowly than the input, which means fixed per-call costs are still a large share of the time even at the top of this range; a larger maximum size would show the linear trend more clearly.',
      );
      break;
    case 'slightly-superlinear':
      sentences.push(
        `The theory predicts linear growth, and the measurements sit a little above it. ${theory.likelyDeviation}`,
      );
      break;
    case 'superlinear':
      sentences.push(
        `That is clearly faster than the linear growth the theory predicts. ${theory.likelyDeviation} On a quiet machine this should shrink; if it does not, it would point to a performance problem in the implementation.`,
      );
      break;
  }

  if (fitFromBytes > ordered[0].bytes) {
    sentences.push(
      `Sizes below ${formatSize(fitFromBytes)} are plotted but left out of the fits: there the fixed cost of each call (allocating tables, writing the header) is a large share of the time.`,
    );
  }

  return {
    algorithm,
    direction,
    theory: theory.text,
    expectedModel: theory.expected,
    fitFromBytes,
    exponent: logFit.slope,
    exponentRSquared: logFit.rSquared,
    fits,
    bestModel: best.model,
    decisiveFit: decisive,
    classification,
    nanosecondsPerByte,
    perByteGrowth,
    nLogNPerByteGrowth,
    interpretation: sentences.join(' '),
  };
}

export function analyseTree(points: TreePoint[]): TreeAnalysis | null {
  const ordered = [...points].sort((a, b) => a.symbols - b.symbols);
  if (ordered.length < 3) return null;

  const ks = ordered.map((point) => point.symbols);
  const times = ordered.map((point) => Math.max(point.build.medianUs, 1e-9));
  const logFit = linearRegression(
    ks.map((k) => Math.log(k)),
    times.map((time) => Math.log(time)),
  );
  const fits = MODELS.map(({ model }) => fitModel(model, ks, times));
  const { best, runnerUp, decisive } = pickBest(fits);
  const linear = fits.find((fit) => fit.model === 'n')!;
  const nLogN = fits.find((fit) => fit.model === 'n log n')!;

  const sentences = [
    `Building the tree took ${times[0].toFixed(2)} µs for ${ks[0]} symbols and ${times[times.length - 1].toFixed(2)} µs for ${ks[ks.length - 1]}, a measured exponent of ${logFit.slope.toFixed(2)}.`,
    `k log k fits with an average error of ${percent(nLogN.relativeError, 1)} and plain k with ${percent(linear.relativeError, 1)}.`,
  ];
  if (decisive && best.model === 'n log n') {
    sentences.push('The k log k curve fits clearly best, as the theory predicts for k − 1 priority-queue merges.');
  } else if (!decisive && (best.model === 'n log n' || runnerUp.model === 'n log n')) {
    sentences.push(
      'The two fits are too close to separate. Between 2 and 256 symbols, log k only grows from 1 to 8, and allocating the queue is a fixed cost in every build (which is also why the exponent is below 1), so the logarithmic factor is hard to see at this scale. The number of operations is still k log k.',
    );
  } else {
    sentences.push(
      `The ${MODEL_LABEL[best.model]} curve fits best, which the theory does not predict; at sub-microsecond times, timer and cache noise is the likely cause.`,
    );
  }
  sentences.push(
    'Whatever the curve, the whole tree costs microseconds and is built once per file, so the cost of Huffman coding a file is governed by its O(n) passes over the data, not by the O(k log k) tree.',
  );

  return {
    theory: 'O(k log k) for k distinct symbols: k − 1 merges, each popping two nodes from a priority queue and pushing one, at O(log k) per operation.',
    exponent: logFit.slope,
    fits,
    bestModel: best.model,
    decisiveFit: decisive,
    interpretation: sentences.join(' '),
  };
}
